import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let compileDslToDrawing, PRESET_10KV_DUAL_BUS_DSL
let inspectDrawing
let buildDemoMultiPageDrawing, clonePageWithFreshUuids
let buildDefaultPlaybackScript, evaluatePlaybackAt
let MonitorRuntime
let SCHEMA_VERSION, emptyProject

before(async () => {
  globalThis.document = {
    documentElement: { dataset: {}, style: {} },
    createElement: () => ({
      getContext: () => ({
        font: '',
        textAlign: 'start',
        textBaseline: 'alphabetic',
        save() {},
        restore() {},
        measureText(str) {
          const text = String(str ?? '')
          let width = 0
          for (let i = 0; i < text.length; i++) {
            width += text.charCodeAt(i) > 0x7f ? 14 : 8.5
          }
          return {
            width,
            actualBoundingBoxLeft: 0,
            actualBoundingBoxRight: width,
            actualBoundingBoxAscent: 10,
            actualBoundingBoxDescent: 3
          }
        }
      })
    })
  }
  globalThis.Image = class {
    src = ''
    complete = true
    naturalWidth = 64
    naturalHeight = 64
    onload = null
    onerror = null
    decode() {
      return Promise.resolve()
    }
    removeAttribute(name) {
      if (name === 'src') this.src = ''
    }
  }

  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [
      {
        name: 'ignore-scss-in-node-tests',
        enforce: 'pre',
        resolveId(id) {
          if (id.endsWith('.scss')) return '\0test-style:' + id + '.js'
        },
        load(id) {
          if (id.startsWith('\0test-style:')) return 'export default ""'
        }
      }
    ],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({ compileDslToDrawing, PRESET_10KV_DUAL_BUS_DSL } = await server.ssrLoadModule(
    '/src/dxEditor/dsl/index.ts'
  ))
  ;({ inspectDrawing } = await server.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ buildDemoMultiPageDrawing, clonePageWithFreshUuids } = await server.ssrLoadModule(
    '/src/monitor/pages.ts'
  ))
  ;({ buildDefaultPlaybackScript, evaluatePlaybackAt } = await server.ssrLoadModule(
    '/src/monitor/playback.ts'
  ))
  ;({ MonitorRuntime } = await server.ssrLoadModule('/src/monitor/runtime.ts'))
  ;({ SCHEMA_VERSION, emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
})

after(async () => {
  await server?.close()
})

test('Wave 6 跨波预检核验：DSL 10kV 双母线配电室 0 error / 0 warning，13 项均为 info 级静态未绑实体提示', () => {
  const compiled = compileDslToDrawing(PRESET_10KV_DUAL_BUS_DSL)
  assert.equal(compiled.ok, true)

  const inspection = inspectDrawing(compiled.drawing)
  const errors = inspection.findings.filter(f => f.level === 'error')
  const warnings = inspection.findings.filter(f => f.level === 'warning')
  const infos = inspection.findings.filter(f => f.level === 'info')

  assert.equal(errors.length, 0, 'DSL 生成拓扑应 0 error')
  assert.equal(warnings.length, 0, 'DSL 生成拓扑应 0 warning')
  assert.equal(infos.length, 13, '13 个静态电气图元应对应 13 条 info 级提示')
  for (const item of infos) {
    assert.equal(item.reason, '图元未关联实体，可作为静态符号保留')
  }
})

test('Wave 6 跨页回放与快照隔离：多页工程按激活页隔离生成默认剧本，且切页还原快照 0 故障覆盖串染', () => {
  // 1) 自定义双页工程：页 1 为 10kV 双母线，页 2 为独立单支路开关页
  const page1Compiled = compileDslToDrawing(PRESET_10KV_DUAL_BUS_DSL)
  assert.equal(page1Compiled.ok, true)
  const page2Compiled = compileDslToDrawing(
    [
      '页面 "子画面支路"',
      '电源 SUB_S "子电源"',
      '断路器 SUB_QF "QF_SUB 子开关" [合闸]',
      '负荷 SUB_L "子负荷"',
      'SUB_S -> SUB_QF -> SUB_L'
    ].join('\n')
  )
  assert.equal(page2Compiled.ok, true)

  const usedIds = new Set(page1Compiled.children.map(c => c.uuid))
  const freshPage2 = clonePageWithFreshUuids(
    { id: 'page-2', name: '子画面支路', children: page2Compiled.children },
    usedIds,
    'page-2',
    '子画面支路'
  )

  const project = emptyProject('跨页回放隔离验证')
  const multiDoc = {
    schemaVersion: SCHEMA_VERSION,
    project,
    children: page1Compiled.children,
    pages: [
      { id: 'page-1', name: '10kV 双母线分段配电室', children: page1Compiled.children },
      freshPage2
    ],
    activePageId: 'page-1'
  }

  const page1Uuids = new Set(page1Compiled.children.map(c => c.uuid))
  const page2Uuids = new Set(freshPage2.children.map(c => c.uuid))

  const scriptOnPage1 = buildDefaultPlaybackScript({
    ...multiDoc,
    children: page1Compiled.children,
    activePageId: 'page-1'
  })
  const scriptOnPage2 = buildDefaultPlaybackScript({
    ...multiDoc,
    children: freshPage2.children,
    activePageId: 'page-2'
  })

  for (const swId of Object.keys(scriptOnPage1.initialSwitches)) {
    assert.ok(page1Uuids.has(swId), `页 1 默认回放剧本仅应包含页 1 开关: ${swId}`)
    assert.ok(!page2Uuids.has(swId))
  }
  for (const swId of Object.keys(scriptOnPage2.initialSwitches)) {
    assert.ok(page2Uuids.has(swId), `页 2 默认回放剧本仅应包含页 2 开关: ${swId}`)
    assert.ok(!page1Uuids.has(swId))
  }

  // 2) 东港 2 页工程：在页 1 应用 T+3s 故障帧后执行切页快照还原，runtime 覆盖项 100% 清零不串页
  const dgDoc = buildDemoMultiPageDrawing()
  const runtime = new MonitorRuntime(dgDoc.project)
  runtime.start()
  try {
    const prevRuntimeOverrides = {}

    const dgScript = buildDefaultPlaybackScript(dgDoc)
    const frameAt3s = evaluatePlaybackAt(dgScript, 3)
    runtime.setBatchOverrides(frameAt3s.points)
    assert.equal(runtime.getSnapshot().samples['qf101-closed']?.value, false)
    assert.equal(runtime.getSnapshot().samples['qf111-current']?.value, 0)
    assert.ok(Object.keys(runtime.getSnapshot().overrides).length > 0)

    // 模拟切页前 settlePlaybackBeforePageSwitch 还原进入前快照
    runtime.setBatchOverrides(prevRuntimeOverrides)
    assert.deepEqual(runtime.getSnapshot().overrides, {})
    assert.equal(runtime.getSnapshot().samples['qf101-closed']?.value, true)
    assert.ok(Number(runtime.getSnapshot().samples['qf111-current']?.value) > 100)
  } finally {
    runtime.stop()
  }
})
