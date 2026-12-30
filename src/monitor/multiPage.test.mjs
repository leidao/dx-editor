import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { createServer } from 'vite'

function createMemoryStorage() {
  const map = new Map()
  return {
    get length() { return map.size },
    key: i => Array.from(map.keys())[i] ?? null,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
    clear: () => { map.clear() }
  }
}

let server
let model, pagesMod, docMod, refsMod, inspectMod, tagSearchMod, importDiagMod
let chengjiangStation, stationExample
let EditorView, EditorEvent, Rect, ToolPasteGraph, ToolOperationGraph

const VALID_SVG =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect x="4" y="4" width="32" height="32" stroke="#1B68D7" fill="none"/></svg>'
  )

before(async () => {
  const winListeners = new Map()
  globalThis.window = {
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set())
      winListeners.get(type).add(fn)
    },
    removeEventListener: (type, fn) => {
      winListeners.get(type)?.delete(fn)
    },
    dispatchEvent: () => true,
    devicePixelRatio: 1,
    alert: () => {},
    confirm: () => true,
    matchMedia: () => ({ matches: false })
  }
  globalThis.localStorage = createMemoryStorage()
  globalThis.getComputedStyle = () => ({ position: 'relative', display: 'block' })
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = () => {}
  globalThis.HTMLElement = class {}
  globalThis.PointerEvent = class {
    constructor(type, init = {}) {
      this.type = type
      Object.assign(this, init)
    }
  }
  globalThis.document = {
    querySelectorAll: () => [],
    fonts: {
      addEventListener() {},
      removeEventListener() {}
    },
    createElement: tag => {
      if (tag === 'canvas') {
        return {
          width: 800,
          height: 600,
          clientWidth: 800,
          clientHeight: 600,
          style: {},
          remove() {},
          getContext: () => ({
            save() {}, restore() {}, clearRect() {}, scale() {}, translate() {}, rotate() {},
            beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, closePath() {},
            arc() {}, rect() {}, fillRect() {}, strokeRect() {}, drawImage() {}, setLineDash() {},
            fillText() {}, strokeText() {},
            measureText: text => ({ width: String(text ?? '').length * 10 })
          })
        }
      }
      return { style: {}, remove() {}, focus() {}, select() {}, addEventListener() {}, removeEventListener() {} }
    }
  }
  globalThis.Image = class {
    src = ''
    onload = null
    onerror = null
    complete = true
    naturalWidth = 40
    naturalHeight = 40
    decode() { return Promise.resolve() }
    removeAttribute(name) {
      if (name === 'src') this.src = ''
    }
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
    resolve: { alias: { '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  model = await server.ssrLoadModule('/src/monitor/model.ts')
  pagesMod = await server.ssrLoadModule('/src/monitor/pages.ts')
  docMod = await server.ssrLoadModule('/src/monitor/document.ts')
  refsMod = await server.ssrLoadModule('/src/monitor/references.ts')
  inspectMod = await server.ssrLoadModule('/src/monitor/inspection.ts')
  tagSearchMod = await server.ssrLoadModule('/src/monitor/tagSearch.ts')
  importDiagMod = await server.ssrLoadModule('/src/monitor/importDiagnostics.ts')
  ;({ chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ stationExample } = await server.ssrLoadModule('/src/monitor/example.ts'))
  ;({ EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ EditorEvent } = await server.ssrLoadModule('/src/dxEditor/event/index.ts'))
  ;({ Rect } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ default: ToolPasteGraph } = await server.ssrLoadModule('/src/dxEditor/tools/pasteGraph.ts'))
  ;({ default: ToolOperationGraph } = await server.ssrLoadModule('/src/dxEditor/tools/operationGraph.ts'))
})

beforeEach(() => {
  globalThis.localStorage.clear()
})

after(async () => {
  await server?.close()
})

function createContainer() {
  const domListeners = new Map()
  return {
    clientWidth: 800,
    clientHeight: 600,
    style: { position: 'relative' },
    classList: {
      set: new Set(),
      forEach(fn) { this.set.forEach(fn) },
      add(v) { this.set.add(v) },
      remove(v) { this.set.delete(v) }
    },
    children: [],
    appendChild(child) { this.children.push(child) },
    contains: () => true,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
    addEventListener(type, fn) {
      if (!domListeners.has(type)) domListeners.set(type, new Set())
      domListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      domListeners.get(type)?.delete(fn)
    }
  }
}

function createRealEditor(t, onError) {
  const errors = []
  const editor = new EditorView({
    container: createContainer(),
    reportError: msg => {
      errors.push(msg)
      onError?.(msg)
    },
    requestDiscard: async () => true
  })
  editor.tool.register(new ToolOperationGraph(editor))
  editor.tool.register(new ToolPasteGraph(editor))
  editor.tool.setActiveTool('operationGraph')
  t.after(() => editor.destroy())
  return { editor, errors }
}

function makeRectJson(uuid, x = 20, y = 30, extra = {}) {
  return {
    tag: 'Rect',
    uuid,
    name: `矩形-${uuid}`,
    position: [x, y],
    width: 60,
    height: 40,
    ...extra
  }
}

test('T1-1 单页零破坏：normalizeDocument 与 EditorView.getDocument 严格只输出三键，无冗余多页字段', t => {
  const singleInputs = [
    { schemaVersion: 2, project: model.emptyProject('空单页'), children: [] },
    stationExample(),
    chengjiangStation(),
    // 内存中带 undefined 属性也绝不泄漏到输出键集合
    { schemaVersion: 2, project: model.emptyProject('内存单页'), children: [makeRectJson('r-1')], pages: undefined, activePageId: undefined }
  ]

  const { editor } = createRealEditor(t)
  // 默认启动加载澄江 110kV 单页案例，严格三键
  assert.deepEqual(Object.keys(editor.getDocument()), ['schemaVersion', 'project', 'children'])
  assert.equal('pages' in editor.getDocument(), false)
  assert.equal('activePageId' in editor.getDocument(), false)

  for (const input of singleInputs) {
    const normalized = docMod.normalizeDocument(input)
    assert.deepEqual(Object.keys(normalized), ['schemaVersion', 'project', 'children'])
    assert.equal('pages' in normalized, false)
    assert.equal('activePageId' in normalized, false)
    assert.equal(pagesMod.isMultiPageDrawing(normalized), false)

    const allPages = pagesMod.getAllDrawingPages(normalized)
    assert.equal(allPages.length, 1)
    assert.equal(allPages[0].id, pagesMod.DEFAULT_MAIN_PAGE_ID)
    assert.equal(allPages[0].name, pagesMod.DEFAULT_MAIN_PAGE_NAME)
    assert.equal(pagesMod.getActiveDrawingPage(normalized).id, pagesMod.DEFAULT_MAIN_PAGE_ID)

    editor.importJson(normalized)
    const exported = editor.getDocument()
    assert.deepEqual(Object.keys(exported), ['schemaVersion', 'project', 'children'])
    assert.equal('pages' in exported, false)
    assert.equal('activePageId' in exported, false)
  }

  // 单页预检与设备检索均不附加 pageId / pageName 污染字段
  const brokenSingle = {
    schemaVersion: 2,
    project: model.emptyProject('单页检查'),
    children: [{ tag: 'Line', uuid: 'w-single', name: '未接导线', position: [0, 0], points: [[0, 0], [50, 0]] }]
  }
  const singleInspection = inspectMod.inspectDrawing(brokenSingle)
  assert.equal(singleInspection.findings.length, 1)
  assert.equal('pageId' in singleInspection.findings[0], false)
  assert.equal('pageName' in singleInspection.findings[0], false)

  const singleEntries = tagSearchMod.buildDrawingDeviceTagIndex(stationExample())
  assert.ok(singleEntries.length > 0)
  for (const entry of singleEntries) {
    assert.equal('pageId' in entry, false)
    assert.equal('pageName' in entry, false)
  }
})

test('T1-2 多页沙箱与安全边界：页数上限、ID/名称校验、跨页全局 UUID、10000 图元上限、禁跨页连线与 activePageId 校验', () => {
  const baseProject = model.emptyProject('沙箱工程')

  // 1) 超 20 页拒收、0 页拒收、非数组拒收
  assert.throws(
    () => docMod.normalizeDocument({ schemaVersion: 2, project: baseProject, children: [], pages: [] }),
    err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'EMPTY_PAGES')
  )
  assert.throws(
    () => docMod.normalizeDocument({ schemaVersion: 2, project: baseProject, children: [], pages: 'invalid' }),
    err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'INVALID_PAGES')
  )
  const over20Pages = Array.from({ length: 21 }, (_, idx) => ({
    id: `page-${idx + 1}`,
    name: `第 ${idx + 1} 页`,
    children: []
  }))
  assert.throws(
    () => docMod.normalizeDocument({ schemaVersion: 2, project: baseProject, children: [], pages: over20Pages }),
    err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'TOO_MANY_PAGES')
  )
  // 恰好 20 页合法通过
  const exact20 = docMod.normalizeDocument({
    schemaVersion: 2,
    project: baseProject,
    children: [],
    pages: over20Pages.slice(0, 20)
  })
  assert.equal(exact20.pages.length, 20)
  assert.equal(exact20.activePageId, 'page-1')

  // 2) 重复 page.id、非法 page.id、原型保留字、非法 page.name 拒收
  assert.throws(
    () =>
      docMod.normalizeDocument({
        schemaVersion: 2,
        project: baseProject,
        children: [],
        pages: [
          { id: 'dup-page', name: '页一', children: [] },
          { id: 'dup-page', name: '页二', children: [] }
        ]
      }),
    err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'DUPLICATE_PAGE_ID')
  )
  for (const badId of ['', 'bad id', 'page/1', 'constructor', '__proto__', 'prototype', 'toString', 'a'.repeat(129)]) {
    assert.throws(
      () =>
        docMod.normalizeDocument({
          schemaVersion: 2,
          project: baseProject,
          children: [],
          pages: [
            { id: badId, name: '页一', children: [] },
            { id: 'page-ok', name: '页二', children: [] }
          ]
        }),
      err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'INVALID_PAGE_ID')
    )
  }
  for (const badName of ['', '   ', '名'.repeat(41), '含换行\n页', '含空字节\u0000页', '含DEL\x7f页']) {
    assert.throws(
      () =>
        docMod.normalizeDocument({
          schemaVersion: 2,
          project: baseProject,
          children: [],
          pages: [
            { id: 'p-1', name: badName, children: [] },
            { id: 'p-2', name: '正常页', children: [] }
          ]
        }),
      err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'INVALID_PAGE_NAME')
    )
  }

  // 3) 跨页重复 uuid（含嵌套 Group 内子图元冲突）拒收
  assert.throws(
    () =>
      docMod.normalizeDocument({
        schemaVersion: 2,
        project: baseProject,
        children: [],
        pages: [
          { id: 'p-1', name: '页1', children: [makeRectJson('shared-uuid')] },
          {
            id: 'p-2',
            name: '页2',
            children: [{ tag: 'Group', uuid: 'g-p2', name: '组', children: [makeRectJson('shared-uuid')] }]
          }
        ]
      }),
    err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'DUPLICATE_UUID')
  )

  // 4) 跨页总图元数上限 10000，且顶层镜像 root.children 不重复计入 totalCount
  const makeBatch = (prefix, count) =>
    Array.from({ length: count }, (_, i) => ({
      tag: 'Rect',
      uuid: `${prefix}-${i}`,
      position: [0, 0],
      width: 10,
      height: 10
    }))
  const p1SixThousand = makeBatch('p1', 6000)
  const p2FourThousand = makeBatch('p2', 4000)
  // 6000 + 4000 = 10000，且 root.children 镜像放了 6000 个 —— 绝不双倍计数，100% 放行
  const maxAllowedDoc = docMod.normalizeDocument({
    schemaVersion: 2,
    project: baseProject,
    children: p1SixThousand,
    pages: [
      { id: 'p-1', name: '页1', children: p1SixThousand },
      { id: 'p-2', name: '页2', children: p2FourThousand }
    ],
    activePageId: 'p-1'
  })
  assert.equal(maxAllowedDoc.pages[0].children.length + maxAllowedDoc.pages[1].children.length, 10000)

  // 再多 1 个（6000 + 4001 = 10001）立即拦截 TOO_MANY_OBJECTS
  assert.throws(
    () =>
      docMod.normalizeDocument({
        schemaVersion: 2,
        project: baseProject,
        children: [],
        pages: [
          { id: 'p-1', name: '页1', children: p1SixThousand },
          { id: 'p-2', name: '页2', children: [...p2FourThousand, makeRectJson('p2-overflow')] }
        ]
      }),
    err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'TOO_MANY_OBJECTS')
  )

  // 5) 导线跨页连接另一页 targetId 严禁通过
  assert.throws(
    () =>
      docMod.normalizeDocument({
        schemaVersion: 2,
        project: baseProject,
        children: [],
        pages: [
          {
            id: 'p-1',
            name: '页1',
            children: [
              {
                tag: 'Img',
                uuid: 'dev-on-p1',
                name: '设备',
                position: [0, 0],
                size: [40, 40],
                src: VALID_SVG,
                userData: { ellipseData: [{ x: 20, y: 20 }], portSize: [40, 40] }
              }
            ]
          },
          {
            id: 'p-2',
            name: '页2',
            children: [
              {
                tag: 'Line',
                uuid: 'wire-on-p2',
                name: '跨页导线',
                position: [0, 0],
                points: [[0, 0], [50, 0]],
                userData: {
                  role: 'wire',
                  connections: { start: { targetId: 'dev-on-p1', portIndex: 0 } }
                }
              }
            ]
          }
        ]
      }),
    err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'INVALID_WIRE_TARGET')
  )

  // 6) activePageId 缺失或不在 pages 中，或单页孤立传入 activePageId，均报 INVALID_ACTIVE_PAGE
  assert.throws(
    () =>
      docMod.normalizeDocument({
        schemaVersion: 2,
        project: baseProject,
        children: [],
        pages: [
          { id: 'p-1', name: '页1', children: [] },
          { id: 'p-2', name: '页2', children: [] }
        ],
        activePageId: 'p-nonexistent'
      }),
    err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'INVALID_ACTIVE_PAGE')
  )
  assert.throws(
    () =>
      docMod.normalizeDocument({
        schemaVersion: 2,
        project: baseProject,
        children: [],
        activePageId: 'p-orphan'
      }),
    err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'INVALID_ACTIVE_PAGE')
  )

  // 7) userData.pageLink 非法字段拒绝；合法断链（目标页已删/自环/聚焦实体已删）放行并由 inspectDrawing 报 warning
  assert.throws(
    () =>
      docMod.normalizeDocument({
        schemaVersion: 2,
        project: baseProject,
        children: [makeRectJson('r-bad-link', 0, 0, { userData: { pageLink: { targetPageId: 'p-2', url: 'https://evil' } } })]
      }),
    err => importDiagMod.isImportDiagnosticError(err) && err.issues.some(i => i.code === 'UNKNOWN_FIELD')
  )

  const brokenLinksDoc = docMod.normalizeDocument({
    schemaVersion: 2,
    project: baseProject,
    children: [],
    pages: [
      {
        id: 'p-1',
        name: '总览页',
        children: [
          makeRectJson('link-missing-page', 10, 10, {
            userData: { pageLink: { targetPageId: 'p-deleted' } }
          }),
          makeRectJson('link-self', 80, 10, {
            userData: { pageLink: { targetPageId: 'p-1' } }
          })
        ]
      },
      {
        id: 'p-2',
        name: '细节页',
        children: [
          makeRectJson('link-missing-entity', 10, 10, {
            userData: { pageLink: { targetPageId: 'p-1', focusEntityId: 'ent-deleted' } }
          })
        ]
      }
    ],
    activePageId: 'p-2'
  })
  assert.deepEqual(brokenLinksDoc.children, brokenLinksDoc.pages[1].children)
  assert.equal(pagesMod.findObjectPage(brokenLinksDoc, 'link-missing-entity')?.id, 'p-2')

  const inspection = inspectMod.inspectDrawing(brokenLinksDoc)
  const warnings = inspection.findings.filter(f => f.level === 'warning')
  assert.equal(warnings.length, 3)
  assert.ok(warnings.some(w => w.uuid === 'link-missing-page' && w.pageId === 'p-1' && w.pageName === '总览页' && /目标页不存在/.test(w.reason)))
  assert.ok(warnings.some(w => w.uuid === 'link-self' && w.pageId === 'p-1' && /自身/.test(w.reason)))
  assert.ok(warnings.some(w => w.uuid === 'link-missing-entity' && w.pageId === 'p-2' && w.pageName === '细节页' && /实体不存在/.test(w.reason)))
  assert.equal(inspectMod.filterFindings(inspection.findings, 'warning', '细节页').length, 1)
})

test('T1-3 clonePageWithFreshUuids 与跨页索引/搜索：全量重分 UUID、保持页内导线完好、清理自环 pageLink 与跨页聚合', () => {
  const sourcePage = {
    id: 'p-src',
    name: '源页面',
    children: [
      {
        tag: 'Img',
        uuid: 'img-orig',
        name: '断路器',
        position: [100, 100],
        size: [40, 40],
        src: VALID_SVG,
        userData: {
          ellipseData: [{ x: 20, y: 40 }],
          portSize: [40, 40],
          pageLink: { targetPageId: 'p-new' } // 若克隆目标页 ID 恰好为 p-new，应自动清除防自环
        }
      },
      {
        tag: 'Line',
        uuid: 'bus-orig',
        name: '母线',
        position: [60, 220],
        points: [[0, 0], [120, 0]],
        userData: { role: 'busbar' }
      },
      {
        tag: 'Line',
        uuid: 'wire-orig',
        name: '连接线',
        position: [120, 140],
        points: [[0, 0], [0, 80]],
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'img-orig', portIndex: 0 },
            end: { targetId: 'bus-orig', segmentIndex: 0, ratio: 0.5 }
          }
        }
      },
      {
        tag: 'Group',
        uuid: 'grp-orig',
        name: '嵌套组',
        children: [
          makeRectJson('nested-rect', 10, 10, {
            userData: { pageLink: { targetPageId: 'p-other', focusEntityId: 'tr1' } }
          })
        ]
      }
    ]
  }

  const existing = new Set(['img-orig', 'bus-orig', 'wire-orig', 'grp-orig', 'nested-rect'])
  const cloned = pagesMod.clonePageWithFreshUuids(sourcePage, existing, 'p-new', '克隆页面')
  assert.equal(cloned.id, 'p-new')
  assert.equal(cloned.name, '克隆页面')

  const clonedImg = cloned.children[0]
  const clonedBus = cloned.children[1]
  const clonedWire = cloned.children[2]
  const clonedGrp = cloned.children[3]
  const clonedNested = clonedGrp.children[0]

  for (const id of [clonedImg.uuid, clonedBus.uuid, clonedWire.uuid, clonedGrp.uuid, clonedNested.uuid]) {
    assert.equal(existing.has(id), false, `克隆出的 UUID ${id} 必须全新且不与既有集合冲突`)
  }
  // 页内导线两端连接重映射到新克隆的设备与母线 UUID
  assert.equal(clonedWire.userData.connections.start.targetId, clonedImg.uuid)
  assert.equal(clonedWire.userData.connections.end.targetId, clonedBus.uuid)
  // 指向新页自身的自环 pageLink 已清理，指向其他页的 pageLink 原样保留
  assert.equal(pagesMod.readObjectPageLink(clonedImg), null)
  assert.deepEqual(pagesMod.readObjectPageLink(clonedNested), { targetPageId: 'p-other', focusEntityId: 'tr1' })

  // 两页合并进同一个工程可通过 normalizeDocument 严格全局唯一与连线校验
  const multiDoc = docMod.normalizeDocument({
    schemaVersion: 2,
    project: model.emptyProject('克隆验证工程'),
    children: sourcePage.children,
    pages: [sourcePage, cloned],
    activePageId: 'p-src'
  })
  assert.equal(multiDoc.pages.length, 2)

  // 跨页引用索引与跨页搜索
  const project = model.emptyProject('跨页台账工程')
  project.entities.push(
    { id: 'ent-p1', code: 'E01', name: '一页主变', kind: '变压器', voltage: '110 kV', location: '一区' },
    { id: 'ent-p2', code: 'E02', name: '二页馈线', kind: '断路器', voltage: '10 kV', location: '二区' }
  )
  const pt1 = model.createPoint('ent-p1', 'sim', { id: 'pt-1', name: '主变电压', key: 'e1.kv', low: 0, high: 120 })
  const pt2 = model.createPoint('ent-p2', 'sim', { id: 'pt-2', name: '馈线电流', key: 'e2.a', low: 0, high: 200 })
  project.points.push(pt1, pt2)

  const indexedDoc = docMod.normalizeDocument({
    schemaVersion: 2,
    project,
    children: [],
    pages: [
      {
        id: 'p-1',
        name: '一次总图',
        children: [
          {
            tag: 'Text',
            uuid: 'txt-p1',
            name: '总图电压读数',
            text: '110 kV',
            position: [20, 20],
            userData: { entityId: 'ent-p1', widget: 'readout', bindings: [model.createBinding('pt-1', 'value')] }
          }
        ]
      },
      {
        id: 'p-2',
        name: '二区细节图',
        children: [
          // 与第 1 页共享展示同一个测点 pt-1，跨页绝不应误判为 duplicate_binding
          {
            tag: 'Text',
            uuid: 'txt-p2-shared',
            name: '细节页电压镜像',
            text: '110 kV',
            position: [20, 20],
            userData: { entityId: 'ent-p1', widget: 'readout', bindings: [model.createBinding('pt-1', 'value')] }
          },
          {
            tag: 'Text',
            uuid: 'txt-p2-feeder',
            name: '馈线电流读数',
            text: '85 A',
            position: [20, 60],
            userData: { entityId: 'ent-p2', widget: 'readout', bindings: [model.createBinding('pt-2', 'value')] }
          }
        ]
      }
    ],
    activePageId: 'p-1'
  })

  // 直接校验 buildMultiPageReferenceIndex 与 buildReferenceIndex 行为隔离
  const multiRefIdx = refsMod.buildMultiPageReferenceIndex(indexedDoc.project, indexedDoc.pages)
  assert.equal(multiRefIdx.entityObjects.get('ent-p1').length, 2)
  assert.equal(multiRefIdx.entityObjects.get('ent-p2').length, 1)
  assert.equal(multiRefIdx.entityObjects.get('ent-p2')[0].pageId, 'p-2')
  assert.equal(multiRefIdx.entityObjects.get('ent-p2')[0].pageName, '二区细节图')
  const singleRefIdx = refsMod.buildReferenceIndex(indexedDoc.project, indexedDoc.pages[0].children)
  assert.equal('pageId' in singleRefIdx.entityObjects.get('ent-p1')[0], false)

  // 预检按全页并集统计：ent-p2 仅在第 2 页引用，绝不误报「实体尚未关联图形」；used === 2
  const multiInspection = inspectMod.inspectDrawing(indexedDoc)
  assert.deepEqual(multiInspection.findings, [])
  assert.equal(multiInspection.used, 2)
  assert.equal(multiInspection.references.entityObjects.get('ent-p2')[0].pageId, 'p-2')
  assert.equal(multiInspection.references.entityObjects.get('ent-p2')[0].pageName, '二区细节图')

  // 全局检索支持按页名 + 测点组合查询，且跨页共享测点 health 全为 bound
  const tagEntries = tagSearchMod.buildDrawingDeviceTagIndex(indexedDoc)
  assert.equal(tagEntries.length, 3)
  assert.ok(tagEntries.every(e => e.health === 'bound'))
  const hitP2 = tagSearchMod.filterDeviceTagEntries(tagEntries, { query: '二区细节图 馈线电流' })
  assert.equal(hitP2.items.length, 1)
  assert.equal(hitP2.items[0].uuid, 'txt-p2-feeder')
  assert.equal(hitP2.items[0].pageId, 'p-2')
  assert.equal(hitP2.items[0].pageName, '二区细节图')
})

test('T1-4 EditorView 跨页隔离、相机记忆、独立历史栈、全页台账保护、重锚定、跨页粘贴与删页清链', t => {
  const { editor } = createRealEditor(t)

  const project = model.emptyProject('多页编辑工程')
  project.entities.push(
    { id: 'ent-1', code: 'QF01', name: '一号开关', kind: '断路器', voltage: '10 kV', location: 'I段' },
    { id: 'ent-2', code: 'QF02', name: '二号开关', kind: '断路器', voltage: '10 kV', location: 'II段' }
  )
  const pt1 = model.createPoint('ent-1', 'sim', { id: 'pt-1', name: '一号电流', key: 'qf1.a', low: 0, high: 100 })
  const pt2 = model.createPoint('ent-2', 'sim', { id: 'pt-2', name: '二号电流', key: 'qf2.a', low: 0, high: 100 })
  project.points.push(pt1, pt2)

  // 导入含绑定图元的单页工程
  editor.importJson({
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Text',
        uuid: 'p1-bound-readout',
        name: '一页电流框',
        text: '50.0',
        position: [40, 40],
        userData: {
          entityId: 'ent-1',
          widget: 'readout',
          bindings: [model.createBinding('pt-1', 'value')]
        }
      }
    ]
  })
  assert.equal(editor.getActivePageId(), pagesMod.DEFAULT_MAIN_PAGE_ID)

  // 1) 在页 1 新增图形并设置页 1 专属相机
  const rectP1 = new Rect({ uuid: 'rect-p1', name: '页1矩形', position: [120, 90], width: 80, height: 50 })
  editor.tree.add(rectP1)
  editor.dispatchEvent(EditorEvent.ADD, new EditorEvent('add', { target: rectP1 }))
  assert.equal(editor.history.current, 0)

  editor.fitToWindow = false
  editor.camera.zoom = 1.75
  editor.camera.position.set(210, -85)

  // 2) 新建页 2（自动切入页 2，空页相机归零 zoom=1），在页 2 画图并设置页 2 专属相机
  const page2 = editor.addPage('二号子画面')
  assert.equal(editor.getActivePageId(), page2.id)
  assert.equal(editor.getPages().length, 2)
  assert.equal(editor.camera.zoom, 1)
  assert.equal(editor.camera.position.x, 0)
  assert.equal(editor.camera.position.y, 0)
  assert.equal(editor.history.current, -1)

  const rectP2 = new Rect({
    uuid: 'rect-p2',
    name: '页2矩形',
    position: [300, 180],
    width: 90,
    height: 60,
    userData: { entityId: 'ent-2', pageLink: { targetPageId: pagesMod.DEFAULT_MAIN_PAGE_ID } }
  })
  editor.tree.add(rectP2)
  editor.dispatchEvent(EditorEvent.ADD, new EditorEvent('add', { target: rectP2 }))
  assert.equal(editor.history.current, 0)

  editor.fitToWindow = false
  editor.camera.zoom = 0.65
  editor.camera.position.set(-120, 340)

  // 3) 在页 2 尝试通过 updateProject 删除页 1 正在绑定的测点 pt-1 与实体 ent-1 —— 必须被准确拦截并给出所属页名「主画面」！
  assert.throws(
    () => editor.updateProject({ ...editor.project, points: [pt2] }),
    err => /主画面/.test(err.message) && /测点/.test(err.message)
  )
  assert.throws(
    () => editor.updateProject({ ...editor.project, entities: [project.entities[1]], points: [pt2] }),
    err => /主画面/.test(err.message) && /实体/.test(err.message)
  )

  // 4) 切回页 1：相机与页 1 历史栈无损恢复；undo() 只撤销页 1 刚画的 rect-p1，页 2 的 rect-p2 完好无损
  editor.switchPage(pagesMod.DEFAULT_MAIN_PAGE_ID)
  assert.equal(editor.getActivePageId(), pagesMod.DEFAULT_MAIN_PAGE_ID)
  assert.equal(editor.camera.zoom, 1.75)
  assert.equal(editor.camera.position.x, 210)
  assert.equal(editor.camera.position.y, -85)
  assert.equal(editor.history.current, 0)

  editor.history.undo()
  assert.equal(editor.history.current, -1)
  assert.equal(editor.tree.getObjectById('rect-p1'), undefined)
  const docAfterP1Undo = editor.getDocument()
  assert.equal(docAfterP1Undo.pages[0].children.some(c => c.uuid === 'rect-p1'), false)
  assert.equal(docAfterP1Undo.pages[1].children.some(c => c.uuid === 'rect-p2'), true)

  // redo() 恢复页 1 的 rect-p1，并给它加上指向页 2 的下钻 pageLink（用于稍后验证删页自动清链）
  editor.history.redo()
  const restoredRectP1 = editor.tree.getObjectById('rect-p1')
  assert.ok(restoredRectP1)
  restoredRectP1.userData = { ...restoredRectP1.userData, pageLink: { targetPageId: page2.id } }
  editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: restoredRectP1 }))

  // 5) 跨页复制粘贴：在页 1 复制图形，切到页 2 后剪贴板 pasteData 完好保留，在页 2 粘贴生成全新 UUID
  editor.selector.select(restoredRectP1)
  assert.equal(editor.keybord.hotkeys.copy(), true)
  assert.equal(editor.pasteData.children.length, 1)

  editor.switchPage(page2.id)
  assert.equal(editor.camera.zoom, 0.65)
  assert.equal(editor.camera.position.x, -120)
  assert.equal(editor.camera.position.y, 340)
  assert.equal(editor.pasteData.children.length, 1, '切页后剪贴板必须保留以支持跨页粘贴')

  const pasteTool = editor.tool.toolMap.get('pasteGraph') ?? new ToolPasteGraph(editor)
  pasteTool.onTap()
  const p2AfterPaste = editor.getDocument()
  assert.equal(p2AfterPaste.pages[1].children.length, 2)
  const allUuids = new Set([
    ...p2AfterPaste.pages[0].children.map(c => c.uuid),
    ...p2AfterPaste.pages[1].children.map(c => c.uuid)
  ])
  assert.equal(allUuids.size, p2AfterPaste.pages[0].children.length + p2AfterPaste.pages[1].children.length)

  // 6) 在页 2 修改共享台账（updateProject -> projectRevision + 1），切回页 1 后历史栈自动重锚定到最新 project，不跨页盲撤
  const prevRev = editor.projectRevision
  editor.updateProject({ ...editor.project, description: '已更新共享台账备注' })
  assert.equal(editor.projectRevision, prevRev + 1)

  editor.switchPage(pagesMod.DEFAULT_MAIN_PAGE_ID)
  assert.equal(editor.history.current, -1, '共享 project 变更后切回旧页应自动重锚定历史栈')
  editor.history.undo()
  assert.equal(editor.project.description, '已更新共享台账备注', '旧页 undo 绝不能盲撤覆盖最新共享 project')

  // 7) duplicatePage、renamePage、setHomePage、上限 20 页与 deletePage 自动清理 pageLink
  const dup = editor.duplicatePage(page2.id)
  assert.equal(editor.getPages().length, 3)
  assert.match(dup.name, /副本/)
  editor.renamePage(dup.id, '二号子画面备份')
  assert.equal(editor.getPages().find(p => p.id === dup.id)?.name, '二号子画面备份')

  editor.setHomePage(page2.id)
  assert.equal(editor.getPages()[0].id, page2.id)
  editor.setHomePage(pagesMod.DEFAULT_MAIN_PAGE_ID)
  assert.equal(editor.getPages()[0].id, pagesMod.DEFAULT_MAIN_PAGE_ID)

  // 删除 page2：页 1 上原本指向 page2.id 的 pageLink 必须被自动清理干净！
  editor.deletePage(page2.id)
  const afterDelete = editor.getDocument()
  assert.equal(afterDelete.pages.length, 2)
  const rectOnP1AfterDelete = afterDelete.pages[0].children.find(c => c.uuid === 'rect-p1')
  assert.equal(rectOnP1AfterDelete.userData.pageLink, undefined)
  assert.equal('pageLink' in rectOnP1AfterDelete.userData, false)

  // 继续删除 dup 页，工程回到默认唯一页（page-main / 主画面）：禁删最后一页，且 getDocument() 收敛回严格三键
  editor.deletePage(dup.id)
  assert.equal(editor.getPages().length, 1)
  assert.throws(() => editor.deletePage(pagesMod.DEFAULT_MAIN_PAGE_ID), /至少需要保留 1 个页面/)
  assert.deepEqual(Object.keys(editor.getDocument()), ['schemaVersion', 'project', 'children'])

  // 连续新建至 20 页上限，第 21 页（addPage / duplicatePage）均被拦截
  while (editor.getPages().length < model.MAX_PAGES) {
    editor.addPage()
  }
  assert.equal(editor.getPages().length, model.MAX_PAGES)
  assert.throws(() => editor.addPage('超限第21页'), /不能超过 20 页/)
  assert.throws(() => editor.duplicatePage(pagesMod.DEFAULT_MAIN_PAGE_ID), /不能超过 20 页/)
})

test('T1-5 安全切页防丢字与异常零损 + 后台页 16MB 字节预算 O(1) 保护', t => {
  const { editor, errors } = createRealEditor(t)

  const boxJson = {
    tag: 'Box',
    uuid: 'box-1',
    name: '标题框',
    position: [50, 50],
    padding: [6, 4],
    children: [{ tag: 'Text', uuid: 'txt-1', name: '文字', text: '旧文字', position: [0, 0] }]
  }
  editor.importJson({
    schemaVersion: 2,
    project: model.emptyProject('切页韧性测试'),
    children: [],
    pages: [
      { id: 'p-a', name: '页A', children: [boxJson] },
      { id: 'p-b', name: '页B', children: [makeRectJson('r-b')] }
    ],
    activePageId: 'p-a'
  })

  // 1) 模拟内联文本正在编辑（selector.editing = true），切页时必须先 closeInnerEditor(false) 提交文字防丢字
  let committedWithCancel = null
  const boxNode = editor.tree.getObjectById('box-1')
  const txtNode = boxNode.children[0]
  editor.selector.select(boxNode)
  editor.selector.editing = true
  editor.selector.inner = {
    target: boxNode,
    tool: {
      closeInnerEditor(cancel) {
        committedWithCancel = cancel
        if (!cancel) txtNode.setText('切页前已提交新文字')
      }
    }
  }
  editor.switchPage('p-b')
  assert.equal(committedWithCancel, false, '切页时应以 cancel=false 先提交正在编辑的内联文本')
  assert.equal(editor.getDocument().pages[0].children[0].children[0].text, '切页前已提交新文字')

  // 2) 若目标页离屏 prepareChildren 遇到损坏节点失败，switchPage 中止且当前激活页 0 损
  const brokenSlot = editor.pages.find(s => s.id === 'p-a')
  const savedGoodChildren = brokenSlot.children
  brokenSlot.children = [{ tag: 'UnknownBrokenTag', uuid: 'broken' }]
  const beforeFailedSwitch = editor.getDocument().children
  assert.throws(() => editor.switchPage('p-a'))
  assert.equal(editor.getActivePageId(), 'p-b')
  assert.deepEqual(editor.getDocument().children, beforeFailedSwitch)
  brokenSlot.children = savedGoodChildren

  // 3) 后台非激活页已占用约 10MB 时，当前页编辑若使总工程超过 16MB，HistoryManager 利用 inactivePagesBytes 立即拦截并回滚
  const tenMbChunk = '站'.repeat(3_400_000) // ~10.2 MB UTF-8
  editor.importJson({
    schemaVersion: 2,
    project: model.emptyProject('字节预算工程'),
    children: [],
    pages: [
      { id: 'p-heavy', name: '重负载后台页', children: [makeRectJson('r-heavy', 0, 0, { name: tenMbChunk })] },
      { id: 'p-light', name: '当前轻量页', children: [makeRectJson('r-light', 0, 0, { name: '正常名称' })] }
    ],
    activePageId: 'p-light'
  })
  assert.ok(editor.getInactivePagesBytes() > 10_000_000)
  const beforeOversize = editor.getDocument()

  // 当前页单独看只有 ~7MB（未超 16MB），但加上后台页 10.2MB 超过 16MB，必须被拦截并还原！
  const activeRect = editor.tree.getObjectById('r-light')
  activeRect.name = '图'.repeat(2_400_000) // ~7.2 MB UTF-8
  editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: activeRect }))
  assert.ok(errors.some(msg => /16 MB/.test(msg)))
  assert.equal(editor.tree.getObjectById('r-light').name, '正常名称')
  assert.deepEqual(editor.getDocument(), beforeOversize)
})

test('T1-6 独立 2 页下钻示范工程 buildDemoMultiPageDrawing 全项合规且澄江 110kV 单页默认案例 0 改动', t => {
  const demo = pagesMod.buildDemoMultiPageDrawing()
  assert.equal(pagesMod.isMultiPageDrawing(demo), true)
  assert.equal(demo.pages.length, 2)
  assert.equal(demo.pages[0].name, '主接线总图')
  assert.equal(demo.pages[1].name, '1号主变与馈线细节')
  assert.equal(demo.activePageId, demo.pages[0].id)

  // 第 1 页具备下钻至第 2 页并聚焦 tr1 的 pageLink；第 2 页具备返回第 1 页的 pageLink
  const collectLinks = nodes => {
    const found = []
    for (const n of nodes) {
      const link = pagesMod.readObjectPageLink(n)
      if (link) found.push(link)
      if (Array.isArray(n.children)) found.push(...collectLinks(n.children))
    }
    return found
  }
  const p1Links = collectLinks(demo.pages[0].children)
  const p2Links = collectLinks(demo.pages[1].children)
  assert.ok(p1Links.some(l => l.targetPageId === demo.pages[1].id && l.focusEntityId === 'tr1'))
  assert.ok(p2Links.some(l => l.targetPageId === demo.pages[0].id))

  // 1) 100% 通过 normalizeDocument
  const normalized = docMod.normalizeDocument(demo)
  assert.deepEqual(docMod.normalizeDocument(JSON.parse(JSON.stringify(normalized))), normalized)

  // 2) 所有页面内全部 Img 图元 100% 通过 checkImage 安全 SVG 校验
  const checkedSet = new Set()
  let imgCount = 0
  for (const page of normalized.pages) {
    const walk = items => {
      for (const item of items) {
        if (item.tag === 'Img') {
          imgCount++
          assert.doesNotThrow(() => docMod.checkImage(item.src, checkedSet))
        }
        if (Array.isArray(item.children)) walk(item.children)
      }
    }
    walk(page.children)
  }
  assert.ok(imgCount >= 10)

  // 3) inspectDrawing 0 error 且 0 warning（全洁净）
  const inspection = inspectMod.inspectDrawing(normalized)
  assert.deepEqual(inspection.findings, [])
  assert.equal(inspection.used, normalized.project.points.length)
  assert.equal(inspection.refs.size, normalized.project.entities.length)

  // 4) 全局测点设备检索 0 异常绑定
  const searchSummary = tagSearchMod.filterDeviceTagEntries(tagSearchMod.buildDrawingDeviceTagIndex(normalized))
  assert.equal(searchSummary.totalCounts.issue, 0)
  assert.ok(searchSummary.totalCounts.bound > 10)

  // 5) 导入真实 EditorView 后两页自由切换往返无损
  const { editor } = createRealEditor(t)
  editor.importJson(demo)
  const initialExport = editor.getDocument()
  editor.switchPage(demo.pages[1].id)
  assert.equal(editor.getActivePageId(), demo.pages[1].id)
  editor.switchPage(demo.pages[0].id)
  assert.deepEqual(editor.getDocument(), initialExport)
  assert.equal(editor.documentSession.dirty, false)

  // 6) 原澄江 110kV 单页默认案例保持 100% 单页零改动
  const cj = chengjiangStation()
  assert.equal(pagesMod.isMultiPageDrawing(cj), false)
  assert.deepEqual(Object.keys(cj), ['schemaVersion', 'project', 'children'])
  assert.deepEqual(Object.keys(docMod.normalizeDocument(cj)), ['schemaVersion', 'project', 'children'])
})

test('T1-7 多页草稿恢复、后台页损坏位图拦截与跨页历史撤销引用保护', async t => {
  const { editor, errors } = createRealEditor(t)

  // 1) 多页工程编辑后自动保存草稿与下载恢复副本，新编辑器实例恢复后完整保留全部页面与激活页
  const demo = pagesMod.buildDemoMultiPageDrawing()
  editor.importJson(demo)
  editor.switchPage(demo.pages[1].id)
  const added = new Rect({ uuid: 'p2-extra-box', name: '新增监测框', position: [80, 80], width: 50, height: 30 })
  editor.tree.add(added)
  editor.dispatchEvent(EditorEvent.ADD, new EditorEvent('add', { target: added }))

  // 验证 O(1) 拼接序列化与 getDocument() 全量序列化字符串严格一致
  const fastSerialized = editor.serializeWithActiveSnapshot(editor.getActivePageSnapshot())
  assert.equal(fastSerialized, JSON.stringify(editor.getDocument()))

  const expectedDraftDoc = editor.getDocument()
  editor.documentSession.beforeUnload({ preventDefault() {} })

  const { editor: reopened } = createRealEditor(t)
  await reopened.documentSession.restoreDraft(() => true)
  assert.equal(reopened.getPages().length, 2)
  assert.equal(reopened.getActivePageId(), demo.pages[1].id)
  assert.deepEqual(reopened.getDocument(), expectedDraftDoc)

  // 2) openFile 对后台非激活页内嵌图片同样执行位图解码预检：后台页含无法解码图片时必须在替换工程前拦截
  const badSvgSrc =
    'data:image/svg+xml,' +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect id="bad-decode" width="10" height="10"/></svg>')
  const origImage = globalThis.Image
  globalThis.Image = class extends origImage {
    decode() {
      if (String(this.src).includes('bad-decode')) return Promise.reject(new Error('decode failed'))
      return Promise.resolve()
    }
  }
  try {
    const filePayload = JSON.stringify({
      schemaVersion: 2,
      project: model.emptyProject('位图校验'),
      children: [],
      pages: [
        { id: 'p-1', name: '激活页无图', children: [makeRectJson('ok-rect')] },
        {
          id: 'p-2',
          name: '后台页含坏图',
          children: [{ tag: 'Img', uuid: 'bad-bg-img', name: '损坏图元', position: [0, 0], size: [20, 20], src: badSvgSrc }]
        }
      ],
      activePageId: 'p-1'
    })
    const fakeFile = {
      size: Buffer.byteLength(filePayload, 'utf8'),
      arrayBuffer: async () => new TextEncoder().encode(filePayload).buffer
    }
    await assert.rejects(() => reopened.openFile(fakeFile, new AbortController().signal), /无法解码/)
    assert.deepEqual(reopened.getDocument(), expectedDraftDoc)
  } finally {
    globalThis.Image = origImage
  }

  // 3) 页 1 通过 updateProject 新增测点 pt-extra -> 切页 2 绑定 pt-extra -> 切回页 1 尝试 undo 删除 pt-extra 时，必须拦截保护页 2 绑定不悬空
  const p = model.emptyProject('撤销引用保护')
  const ent = { id: 'e-1', code: 'E1', name: '主设备', kind: '断路器', voltage: '10 kV', location: 'I段' }
  p.entities.push(ent)
  editor.importJson({
    schemaVersion: 2,
    project: p,
    children: [],
    pages: [
      { id: 'p-1', name: '一页', children: [] },
      { id: 'p-2', name: '二页', children: [] }
    ],
    activePageId: 'p-1'
  })
  const ptExtra = model.createPoint('e-1', 'sim', { id: 'pt-extra', name: '新增测点', key: 'e1.val', low: 0, high: 100 })
  editor.updateProject({ ...editor.project, points: [ptExtra] })
  assert.equal(editor.history.current, 0)

  editor.switchPage('p-2')
  const boundOnP2 = new Rect({
    uuid: 'p2-bar',
    name: '二页进度条',
    position: [20, 20],
    width: 60,
    height: 10,
    userData: { widget: 'bar', bindings: [model.createBinding('pt-extra', 'bar')] }
  })
  editor.tree.add(boundOnP2)
  editor.dispatchEvent(EditorEvent.ADD, new EditorEvent('add', { target: boundOnP2 }))

  editor.switchPage('p-1')
  assert.equal(editor.history.current, 0)
  errors.length = 0
  editor.history.undo()
  assert.ok(errors.some(msg => /二页/.test(msg) && /测点/.test(msg)), '后台页仍在引用该测点时应阻止 undo 删除测点并提示所属页名')
  assert.equal(editor.project.points.length, 1)
})

test('T1-8 全页点表预检 assertDrawingBindings：在非激活页导入点表破坏后台页测点类型时立即在预检阶段拦截并指明所属页面', async t => {
  const pointTableMod = await server.ssrLoadModule('/src/monitor/pointTable.ts')
  const validationMod = await server.ssrLoadModule('/src/monitor/validation.ts')
  const { editor } = createRealEditor(t)

  const demo = pagesMod.buildDemoMultiPageDrawing()
  editor.importJson(demo)
  // 切换到第 2 页「1号主变与馈线细节」（该页不引用 qf121-current，仅第 1 页「主接线总图」绑定了 qf121-current 的负荷率进度条 bar）
  editor.switchPage('page-tr1-detail')
  assert.equal(editor.getActivePageId(), 'page-tr1-detail')

  const badCsv = [
    '测点ID,设备编码,数据源名称,字段路径,测点名称,类型',
    'qf121-current,QF121,本地模拟,qf121.current,负荷电流,string'
  ].join('\r\n')
  const planned = pointTableMod.planPointTable(editor.project, badCsv)

  // 仅校验当前第 2 页 children 会漏放，而全页 assertDrawingBindings 必须在预检阶段立即拦截并指出「主接线总图」
  assert.doesNotThrow(() => validationMod.assertBindings(editor.getDocument().children, planned.project))
  assert.throws(
    () => pagesMod.assertDrawingBindings(editor.getDocument(), planned.project),
    err => err instanceof Error && /页面「主接线总图」/.test(err.message) && /进度条需要数值测点/.test(err.message)
  )

  // 单页工程报错保持原口径，不额外拼接多页前缀
  const single = stationExample()
  const singlePoint = single.project.points.find(pt => pt.type === 'number')
  assert.ok(singlePoint)
  const badSingleProject = {
    ...single.project,
    points: single.project.points.filter(pt => pt.id !== singlePoint.id)
  }
  assert.throws(
    () => pagesMod.assertDrawingBindings(single, badSingleProject),
    err => err instanceof Error && !err.message.startsWith('页面「')
  )
})


