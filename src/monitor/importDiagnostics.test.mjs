import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let parseJsonWithDiagnostics, ImportDiagnosticError, isImportDiagnosticError, MAX_IMPORT_ISSUES
let normalizeDocument, readDrawingFile, extractImportDiagnostics, fileProblem
let emptyProject

before(async () => {
  globalThis.document = { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 10 }) }) }) }
  globalThis.Image = class {
    src = ''
    naturalWidth = 10
    naturalHeight = 10
    decode() { return Promise.resolve() }
    removeAttribute(name) { if (name === 'src') this.src = '' }
  }
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return '\0test-style:' + id + '.js' },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({
    parseJsonWithDiagnostics,
    ImportDiagnosticError,
    isImportDiagnosticError,
    MAX_IMPORT_ISSUES
  } = await server.ssrLoadModule('/src/monitor/importDiagnostics.ts'))
  ;({ normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts'))
  ;({ readDrawingFile, extractImportDiagnostics, fileProblem } = await server.ssrLoadModule('/src/monitor/openFile.ts'))
  ;({ emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
})

after(async () => { await server?.close() })

test('DX-20261223-02: JSON 语法错误精准定位行号、列号与脱敏片段（截断/尾逗号/缺引号/二进制）', () => {
  // 1. 对象尾逗号：第 4 行第 1 列 '}'
  const trailingComma = '{\n  "schemaVersion": 2,\n  "children": [],\n}'
  assert.throws(
    () => parseJsonWithDiagnostics(trailingComma),
    err => {
      assert.ok(isImportDiagnosticError(err))
      assert.equal(err.kind, 'syntax')
      assert.match(err.message, /文件不是有效的 JSON/)
      assert.match(err.message, /第 4 行，第 1 列/)
      assert.equal(err.issues.length, 1)
      assert.equal(err.issues[0].line, 4)
      assert.equal(err.issues[0].column, 1)
      assert.match(err.issues[0].message, /尾逗号/)
      assert.ok(err.issues[0].snippet)
      return true
    }
  )

  // 2. 数组尾逗号：第 2 行第 22 列 ']'
  const arrayTrailingComma = '{\n  "children": [1, 2, ]\n}'
  assert.throws(
    () => parseJsonWithDiagnostics(arrayTrailingComma),
    err => {
      assert.ok(err instanceof ImportDiagnosticError)
      assert.equal(err.issues[0].line, 2)
      assert.equal(err.issues[0].column, 22)
      assert.match(err.issues[0].message, /尾逗号/)
      return true
    }
  )

  // 3. 截断字符串
  const truncated = '{\n  "project": {\n    "name": "未闭合站名'
  assert.throws(
    () => parseJsonWithDiagnostics(truncated),
    err => {
      assert.ok(err instanceof ImportDiagnosticError)
      assert.equal(err.issues[0].line, 3)
      assert.match(err.issues[0].message, /截断|双引号/)
      return true
    }
  )

  // 4. 缺少双引号的属性名
  const unquoted = '{\n  project: {}\n}'
  assert.throws(
    () => parseJsonWithDiagnostics(unquoted),
    err => {
      assert.ok(err instanceof ImportDiagnosticError)
      assert.equal(err.issues[0].line, 2)
      assert.equal(err.issues[0].column, 3)
      assert.match(err.issues[0].message, /双引号/)
      return true
    }
  )

  // 5. 含二进制 NUL 字节的非 JSON 文件
  const binary = '{"ok":\u00001}'
  assert.throws(
    () => parseJsonWithDiagnostics(binary),
    err => {
      assert.ok(err instanceof ImportDiagnosticError)
      assert.equal(err.issues[0].code, 'JSON_BINARY')
      assert.equal(err.issues[0].line, 1)
      assert.equal(err.issues[0].column, 7)
      assert.ok(err.issues[0].snippet.includes('\\u0000'), '控制字符必须安全转义展示')
      return true
    }
  )

  // 6. 极长单行上下文片段必须安全截断（<= 80 字符）
  const longBad = `{"a":"${'x'.repeat(200)}", bad: 1}`
  assert.throws(
    () => parseJsonWithDiagnostics(longBad),
    err => {
      assert.ok(err instanceof ImportDiagnosticError)
      assert.ok(err.issues[0].snippet.length <= 80)
      return true
    }
  )
})

test('DX-20261223-02: Schema 多处字段异常一次聚合返回精确 JSON 路径列表', () => {
  const badDoc = {
    schemaVersion: 2,
    project: {
      ...emptyProject('坏文件工程'),
      name: '',
      background: 'not-a-color',
      routing: { parallelLaneSpacing: 999, maxLaneEdges: 1 },
      sources: [
        { id: 'src-1', name: '远端源', kind: 'http', url: 'ftp://invalid.example/data', intervalMs: 1000, staleMs: 5000 }
      ],
      entities: [],
      points: [
        {
          id: 'pt-1', name: '电流', entityId: 'missing-ent', sourceId: 'missing-src',
          key: 'a.b', type: 'number', unit: 'A', precision: 1, trueText: '合', falseText: '分',
          simulation: { mode: 'sine', value: 10, amplitude: 1, periodSec: 10 }
        }
      ]
    },
    children: [
      { tag: 'Rect', uuid: 'r1', name: '坏矩形', position: [0, 'bad'], width: 20, height: 20 },
      {
        tag: 'Img', uuid: 'i1', name: '坏端口设备', size: [40, 40],
        src: 'data:image/svg+xml,%3Csvg%2F%3E',
        userData: { ellipseData: [{ x: 'oops', y: 10 }] }
      },
      {
        tag: 'Line', uuid: 'w1', name: '坏接线', points: [[0, 0], [100, 0]],
        userData: { role: 'wire', connections: { end: { targetId: 'i1', portIndex: 9 } } }
      },
      {
        tag: 'Group', uuid: 'g1', name: '嵌套组',
        children: [
          { tag: 'Img', uuid: 'nested-bad', src: 'https://untrusted.invalid/a.svg', size: [20, 20] }
        ]
      }
    ]
  }

  let caught
  try {
    normalizeDocument(badDoc)
  } catch (err) {
    caught = err
  }
  assert.ok(isImportDiagnosticError(caught))
  assert.equal(caught.kind, 'schema')
  assert.equal(caught.truncated, false)

  const paths = caught.issues.map(i => i.path)
  assert.ok(paths.includes('project.name'), `缺少 project.name，实测 ${paths.join(', ')}`)
  assert.ok(paths.includes('project.background'))
  assert.ok(paths.includes('project.routing.parallelLaneSpacing'))
  assert.ok(paths.includes('project.routing.maxLaneEdges'))
  assert.ok(paths.includes('project.sources[0].url'))
  assert.ok(paths.includes('project.points[0].entityId'))
  assert.ok(paths.includes('project.points[0].sourceId'))
  assert.ok(paths.includes('children[0].position'))
  assert.ok(paths.includes('children[1].userData.ellipseData[0].x'))
  assert.ok(paths.includes('children[2].userData.connections.end.portIndex'))
  assert.ok(paths.includes('children[3].children[0].src'))
  assert.match(caught.message, /共发现 \d+ 处问题/)
})

test('DX-20261223-02: 超大量坏节点错误聚合严格受上限截断（MAX_IMPORT_ISSUES=30），防止 DoS 放大', () => {
  const manyBad = {
    schemaVersion: 2,
    project: emptyProject('超大坏文件'),
    children: Array.from({ length: 150 }, (_, i) => ({
      tag: 'Rect',
      uuid: `bad-${i}`,
      position: [i, 'nan'],
      width: 10,
      height: 10
    }))
  }

  let caught
  const t0 = performance.now()
  try {
    normalizeDocument(manyBad)
  } catch (err) {
    caught = err
  }
  const elapsed = performance.now() - t0
  assert.ok(isImportDiagnosticError(caught))
  assert.equal(caught.issues.length, MAX_IMPORT_ISSUES)
  assert.equal(caught.truncated, true)
  assert.match(caught.message, /30\+ 处问题/)
  assert.equal(caught.issues[0].path, 'children[0].position')
  assert.equal(caught.issues[29].path, 'children[29].position')
  assert.ok(elapsed < 500, `超限截断后耗时应极短，实测 ${elapsed}ms`)
})

test('DX-20261223-02: readDrawingFile 与 extractImportDiagnostics 对截断文件返回完整行列与结构化明细', async () => {
  const fakeFile = {
    size: 40,
    async arrayBuffer() {
      return new TextEncoder().encode('{\n  "schemaVersion": 2,\n  "children": [\n').buffer
    }
  }
  let caught
  try {
    await readDrawingFile(fakeFile)
  } catch (err) {
    caught = err
  }
  assert.ok(isImportDiagnosticError(caught))
  const detail = extractImportDiagnostics(caught)
  assert.equal(detail.issues.length, 1)
  assert.equal(detail.issues[0].line, 4)
  assert.match(fileProblem(caught), /文件不是有效的 JSON（第 4 行/)
})
