import assert from 'node:assert/strict'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let FORMULA_TEMPLATES,
  MAX_FORMULA_AST_NODES,
  MAX_FORMULA_DEPTH,
  MAX_FORMULA_LENGTH,
  buildFormulaExecutionPlan,
  evaluateCompiledFormula,
  parseFormula
let createPoint, emptyProject
let copyProject, normalizeDocument
let assertProject, validateProject
let DiagnosticCollector
let exportPointTable, planPointTable
let MonitorRuntime
let buildTopologyGraph, evaluateEnergization, isTopologyTargetEnergized
let evaluateSwitchInterlock
let BUILTIN_SWITCHING_TICKETS,
  TICKET_10KV_OUTAGE_GROUNDING,
  TICKET_10KV_RESTORE_POWER,
  TICKET_CJ_110KV_TRANSFER,
  TICKET_CJ_T1_COLD_STANDBY,
  advanceSwitchingTicket,
  createSwitchingTicketState,
  getApplicableSwitchingTickets,
  getSwitchingTicketById,
  resetSwitchingTicketState
let chengjiangStation
let plant
let inspectDrawing
let analyzeDrawingTopology
let ALL_DSL_PRESETS,
  DSL_PRESETS,
  INTERLOCK_DSL_PRESET,
  PRESET_10KV_DUAL_BUS_DSL,
  PRESET_WATER_HEAT_EXCHANGE_DSL,
  compileDslToDrawing,
  computeObjectAabb,
  getDslPresetById,
  serializeDrawingToDsl
let Group, Img, Line, Text, syncWireConnections

const VALID_TEST_SVG =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect x="4" y="4" width="32" height="32" stroke="#1B68D7" fill="none"/></svg>'
  )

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
        name: 'ignore-scss-in-wave-b-tests',
        enforce: 'pre',
        resolveId(id) {
          if (id.endsWith('.scss')) return `\0test-style:${id}.js`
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

  ;({
    FORMULA_TEMPLATES,
    MAX_FORMULA_AST_NODES,
    MAX_FORMULA_DEPTH,
    MAX_FORMULA_LENGTH,
    buildFormulaExecutionPlan,
    evaluateCompiledFormula,
    parseFormula
  } = await server.ssrLoadModule('/src/core/formula/formulaEngine.ts'))
  ;({ createPoint, emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ copyProject, normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts'))
  ;({ assertProject, validateProject } = await server.ssrLoadModule('/src/monitor/validation.ts'))
  ;({ DiagnosticCollector } = await server.ssrLoadModule('/src/monitor/importDiagnostics.ts'))
  ;({ exportPointTable, planPointTable } = await server.ssrLoadModule(
    '/src/monitor/pointTable.ts'
  ))
  ;({ MonitorRuntime } = await server.ssrLoadModule('/src/monitor/runtime.ts'))
  ;({
    buildTopologyGraph,
    evaluateEnergization,
    isTopologyTargetEnergized
  } = await server.ssrLoadModule('/src/core/topology/topologyEnergize.ts'))
  ;({ evaluateSwitchInterlock } = await server.ssrLoadModule('/src/core/interlock/interlockEngine.ts'))
  ;({
    BUILTIN_SWITCHING_TICKETS,
    TICKET_10KV_OUTAGE_GROUNDING,
    TICKET_10KV_RESTORE_POWER,
    TICKET_CJ_110KV_TRANSFER,
    TICKET_CJ_T1_COLD_STANDBY,
    advanceSwitchingTicket,
    createSwitchingTicketState,
    getApplicableSwitchingTickets,
    getSwitchingTicketById,
    resetSwitchingTicketState
  } = await server.ssrLoadModule('/src/core/interlock/switchingTicket.ts'))
  ;({ chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  plant = await server.ssrLoadModule('/src/monitor/chengjiang/plant.ts')
  ;({ inspectDrawing } = await server.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ analyzeDrawingTopology } = await server.ssrLoadModule('/src/core/topology/topologyCore.ts'))
  ;({
    ALL_DSL_PRESETS,
    DSL_PRESETS,
    INTERLOCK_DSL_PRESET,
    PRESET_10KV_DUAL_BUS_DSL,
    PRESET_WATER_HEAT_EXCHANGE_DSL,
    compileDslToDrawing,
    computeObjectAabb,
    getDslPresetById,
    serializeDrawingToDsl
  } = await server.ssrLoadModule('/src/dxEditor/dsl/index.ts'))
  ;({ Group, Img, Line, Text } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ syncWireConnections } = await server.ssrLoadModule('/src/shared/wireConnections.ts'))
})

after(async () => {
  await server?.close()
})

function makeImgNode(uuid, name, portCount = 2, userData = {}) {
  const h = Math.max(20, (portCount - 1) * 20 || 20)
  const ellipseData = Array.from({ length: portCount }, (_, idx) => ({
    x: 20,
    y: idx * 20
  }))
  return {
    tag: 'Img',
    uuid,
    name,
    position: [0, 0],
    size: [40, h],
    src: VALID_TEST_SVG,
    userData: {
      ellipseData,
      portSize: [40, h],
      ...userData
    }
  }
}

function makeWireNode(uuid, start, end) {
  return {
    tag: 'Line',
    uuid,
    name: uuid,
    position: [0, 0],
    points: [
      [0, 0],
      [20, 0]
    ],
    style: { strokeStyle: '#1B68D7', lineWidth: 3 },
    userData: {
      role: 'wire',
      connections: { start, end }
    }
  }
}

function makeBusNode(uuid, name = '母线') {
  return {
    tag: 'Line',
    uuid,
    name,
    position: [0, 0],
    points: [
      [0, 0],
      [200, 0]
    ],
    style: { strokeStyle: '#1B68D7', lineWidth: 6 },
    userData: { role: 'busbar' }
  }
}

test('WB-T1-1: 手写递归下降公式解析器：四则/比较/逻辑/双引用语法/7内置函数/if短路/除零bad/离线传染与硬上限拦截', () => {
  // 1) 公式模板常量完整合法
  assert.equal(FORMULA_TEMPLATES.length, 3)
  assert.deepEqual(
    FORMULA_TEMPLATES.map(t => t.label),
    ['多路求和', '负载率 %', '两路差值']
  )
  for (const tpl of FORMULA_TEMPLATES) {
    const parsedTpl = parseFormula(tpl.expression)
    assert.equal(parsedTpl.ok, true, `模板 ${tpl.label} 应可解析`)
  }

  // 2) 四则优先级、一元运算、连字符 ${pointId} 与 P("pointId") 引用、7 个内置函数
  const expr =
    'clamp(round(abs(-${q101-power} + P("q102-power") * 2) / min(4, max(1, 2)), 2), 0, 100)'
  const compiled = parseFormula(expr)
  assert.equal(compiled.ok, true)
  assert.deepEqual([...compiled.dependencies].sort(), ['q101-power', 'q102-power'])

  const mockSamples = {
    'q101-power': { value: 10, quality: 'good', ts: 1000 },
    'q102-power': { value: 15.25, quality: 'good', ts: 1000 },
    'offline-pt': { value: null, quality: 'offline', ts: 1000 },
    'stale-pt': { value: null, quality: 'stale', ts: 1000 }
  }
  // |-10 + 30.5| / 2 = 20.5 / 2 = 10.25
  const s1 = evaluateCompiledFormula(compiled, 'number', 1000, {
    getSample: id => mockSamples[id]
  })
  assert.deepEqual(s1, { value: 10.25, quality: 'good', ts: 1000 })

  // 3) 比较与逻辑运算 + if / && / || 惰性短路（未执行分支的除零与离线绝不污染结果）
  const shortIfTrue = parseFormula(
    'if(${q101-power} >= 10 && !(false), ${q102-power} + 1, ${offline-pt} / 0)'
  )
  assert.equal(shortIfTrue.ok, true)
  assert.deepEqual(
    evaluateCompiledFormula(shortIfTrue, 'number', 1000, {
      getSample: id => mockSamples[id]
    }),
    { value: 16.25, quality: 'good', ts: 1000 }
  )

  const shortIfFalse = parseFormula(
    'if(${q101-power} != 10 || (${q101-power} < 5 && (${offline-pt} > 0)), 1 / 0, round(${q102-power}, 1))'
  )
  assert.equal(shortIfFalse.ok, true)
  assert.deepEqual(
    evaluateCompiledFormula(shortIfFalse, 'number', 1000, {
      getSample: id => mockSamples[id]
    }),
    { value: 15.3, quality: 'good', ts: 1000 }
  )

  const shortOr = parseFormula('${q101-power} == 10 || (${offline-pt} / 0 > 1)')
  assert.equal(shortOr.ok, true)
  assert.deepEqual(
    evaluateCompiledFormula(shortOr, 'boolean', 1000, {
      getSample: id => mockSamples[id]
    }),
    { value: true, quality: 'good', ts: 1000 }
  )

  // 4) 实际执行分支遇到除零置 'bad'，遇到 offline / stale 传染对应质量
  const divZero = parseFormula('${q101-power} / (${q101-power} - 10)')
  assert.equal(divZero.ok, true)
  assert.deepEqual(
    evaluateCompiledFormula(divZero, 'number', 1000, {
      getSample: id => mockSamples[id]
    }),
    { value: null, quality: 'bad', ts: 1000 }
  )

  const hitOffline = parseFormula('if(${q101-power} > 20, 1, ${offline-pt} + 5)')
  assert.deepEqual(
    evaluateCompiledFormula(hitOffline, 'number', 1000, {
      getSample: id => mockSamples[id]
    }),
    { value: null, quality: 'offline', ts: 1000 }
  )

  const hitStale = parseFormula('${q101-power} + ${stale-pt}')
  assert.deepEqual(
    evaluateCompiledFormula(hitStale, 'number', 1000, {
      getSample: id => mockSamples[id]
    }),
    { value: null, quality: 'stale', ts: 1000 }
  )

  // 5) energized("uuidOrEntityId") 默认返回 true，注入拓扑查询后动态响应
  const energizedFormula = parseFormula('if(energized("bay-1"), ${q101-power}, 0)')
  assert.equal(energizedFormula.ok, true)
  assert.equal(
    evaluateCompiledFormula(energizedFormula, 'number', 1000, {
      getSample: id => mockSamples[id]
    }).value,
    10
  )
  assert.equal(
    evaluateCompiledFormula(energizedFormula, 'number', 1000, {
      getSample: id => mockSamples[id],
      isEnergized: id => id !== 'bay-1'
    }).value,
    0
  )

  // 6) 硬上限与非法语法拦截（长度 <= 512、AST 节点 <= 128、嵌套深度 <= 16）
  assert.equal(MAX_FORMULA_LENGTH, 512)
  assert.equal(MAX_FORMULA_AST_NODES, 128)
  assert.equal(MAX_FORMULA_DEPTH, 16)

  const exact512 = '1+' + '0+'.repeat(60) + '1' + ' '.repeat(512 - ('1+' + '0+'.repeat(60) + '1').length)
  assert.equal(exact512.length, 512)
  assert.equal(parseFormula(exact512).ok, true)
  const over512 = parseFormula(exact512 + ' ')
  assert.equal(over512.ok, false)
  assert.equal(over512.code, 'FORMULA_TOO_LONG')

  // 65 个数字相加 => 65 个数字节点 + 64 个二元节点 = 129 > 128
  const tooManyNodesExpr = Array.from({ length: 65 }, () => '1').join('+')
  const overNodes = parseFormula(tooManyNodesExpr)
  assert.equal(overNodes.ok, false)
  assert.equal(overNodes.code, 'TOO_MANY_AST_NODES')

  // 15 层括号 + 入口第 1 层 = 16 层合法；16 层括号 = 17 层超限
  const okDepth16 = '('.repeat(15) + '1' + ')'.repeat(15)
  assert.equal(parseFormula(okDepth16).ok, true)
  const overDepth17 = parseFormula('(' + okDepth16 + ')')
  assert.equal(overDepth17.ok, false)
  assert.equal(overDepth17.code, 'MAX_DEPTH_EXCEEDED')

  for (const invalidExpr of [
    '',
    '   ',
    'unknownFn(1)',
    'bareVariable + 1',
    'P(123)',
    'P("__proto__")',
    'energized(123)',
    'energized("")',
    '${}',
    '${unclosed',
    'if(1, 2)',
    'clamp(1, 2)'
  ]) {
    assert.equal(parseFormula(invalidExpr).ok, false, `非法公式应被拒绝: ${invalidExpr}`)
  }
})

test('WB-T1-2: Kahn 环依赖 FORMULA_CYCLE 诊断、zeroWhenDeenergized 联动、手动 override 优先、JSON 零脏键与点表 16/17 列兼容', () => {
  // 1) 无公式工程保持 JSON 0 脏键与点表严格 16 列
  const cleanProj = emptyProject('无公式干净工程')
  cleanProj.entities.push(
    { id: 'e1', code: 'F1', name: '1#馈线', kind: '出线', voltage: '10kV', location: '' },
    { id: 'e2', code: 'F2', name: '2#馈线', kind: '出线', voltage: '10kV', location: '' }
  )
  const ptPlain = createPoint('e1', 'sim', {
    id: 'p1',
    key: 'f1.p',
    name: '1#有功',
    formula: '',
    zeroWhenDeenergized: undefined
  })
  assert.equal(Object.hasOwn(ptPlain, 'formula'), false, '空公式绝不能残留脏键')
  assert.equal(Object.hasOwn(ptPlain, 'zeroWhenDeenergized'), false)
  cleanProj.points.push(
    ptPlain,
    createPoint('e2', 'sim', { id: 'p2', key: 'f2.p', name: '2#有功' })
  )

  const normalizedClean = normalizeDocument({
    schemaVersion: 2,
    project: cleanProj,
    children: []
  })
  for (const pt of normalizedClean.project.points) {
    assert.equal('formula' in pt, false)
    assert.equal('zeroWhenDeenergized' in pt, false)
  }
  const csv16 = exportPointTable(normalizedClean.project)
  const header16 = csv16.split('\r\n')[0].replace(/^\uFEFF/, '')
  assert.equal(header16.split(',').length, 16)
  assert.equal(header16.includes('计算公式'), false)

  // 2) A -> B -> A 循环依赖报 FORMULA_CYCLE 并点名环上测点；缺失引用报 MISSING_FORMULA_POINT
  const cycleProj = structuredClone(cleanProj)
  cycleProj.points.push(
    createPoint('e1', 'sim', {
      id: 'calc-a',
      key: 'f1.ca',
      name: '计算点A',
      formula: '${calc-b} + 1'
    }),
    createPoint('e2', 'sim', {
      id: 'calc-b',
      key: 'f2.cb',
      name: '计算点B',
      formula: '${calc-a} * 2'
    }),
    createPoint('e2', 'sim', {
      id: 'calc-downstream',
      key: 'f2.cd',
      name: '下游派生点',
      formula: '${calc-b} + 10'
    })
  )
  const cyclePlan = buildFormulaExecutionPlan(cycleProj.points)
  assert.deepEqual([...cyclePlan.cyclePointIds].sort(), ['calc-a', 'calc-b'])

  const cycleCollector = new DiagnosticCollector()
  assert.equal(validateProject(cycleProj, cycleCollector), false)
  const cycleDiag = cycleCollector.issues.find(d => d.code === 'FORMULA_CYCLE')
  assert.ok(cycleDiag, '应检出 FORMULA_CYCLE')
  assert.match(cycleDiag.message, /calc-a/)
  assert.match(cycleDiag.message, /calc-b/)
  assert.equal(cycleDiag.message.includes('calc-downstream'), false, '非环上下游节点不应误报入环')

  const selfCycleProj = structuredClone(cleanProj)
  selfCycleProj.points.push(
    createPoint('e1', 'sim', {
      id: 'calc-self',
      key: 'f1.self',
      name: '自引用点',
      formula: '${calc-self} + 1'
    })
  )
  const selfCollector = new DiagnosticCollector()
  assert.equal(validateProject(selfCycleProj, selfCollector), false)
  assert.ok(
    selfCollector.issues.some(
      d => d.code === 'FORMULA_CYCLE' && d.message.includes('calc-self')
    )
  )

  const missingRefProj = structuredClone(cleanProj)
  missingRefProj.points.push(
    createPoint('e1', 'sim', {
      id: 'calc-miss',
      key: 'f1.miss',
      name: '悬空公式点',
      formula: '${not-exist} + 1'
    })
  )
  const missCollector = new DiagnosticCollector()
  assert.equal(validateProject(missingRefProj, missCollector), false)
  assert.ok(missCollector.issues.some(d => d.code === 'MISSING_FORMULA_POINT'))

  // 3) 绕过校验强行将环工程传入 MonitorRuntime：环节点安全标 'bad' 绝不死循环
  const safeRuntime = new MonitorRuntime(cycleProj, { now: () => 2000 })
  safeRuntime.start()
  try {
    const snap = safeRuntime.getSnapshot()
    assert.equal(snap.samples['calc-a'].quality, 'bad')
    assert.equal(snap.samples['calc-b'].quality, 'bad')
    assert.equal(snap.samples['calc-downstream'].quality, 'bad')
  } finally {
    safeRuntime.stop()
  }

  // 4) 点表 17 列导出 / 导入往返 + 清空第 17 列自动 delete formula
  const formulaProj = structuredClone(cleanProj)
  formulaProj.points[0].simulation = { mode: 'constant', value: 12, amplitude: 0, periodSec: 20 }
  formulaProj.points[1].simulation = { mode: 'constant', value: 8, amplitude: 0, periodSec: 20 }
  formulaProj.points.push(
    createPoint('e1', 'sim', {
      id: 'p-total',
      key: 'f1.total',
      name: '总有功',
      unit: 'MW',
      simulation: { mode: 'constant', value: 0, amplitude: 0, periodSec: 20 },
      formula: 'round(${p1} + ${p2}, 1)',
      zeroWhenDeenergized: true
    })
  )
  assertProject(formulaProj)
  assert.ok(copyProject(formulaProj))

  const csv17 = exportPointTable(formulaProj)
  const lines17 = csv17.trimEnd().split('\r\n')
  assert.equal(lines17[0].replace(/^\uFEFF/, '').split(',').length, 17)
  assert.equal(lines17[0].endsWith(',计算公式'), true)
  const roundTrip17 = planPointTable(formulaProj, csv17)
  assert.deepEqual(
    [roundTrip17.added, roundTrip17.updated, roundTrip17.unchanged],
    [0, 0, 3]
  )
  assert.equal(roundTrip17.project.points[2].zeroWhenDeenergized, true)

  // 用 16 列 CSV 更新普通属性时保留原有 formula；用 17 列清空公式单元格时彻底删除 formula 键
  const partial16 = '测点ID,设备编码,数据源名称,字段路径,测点名称,类型\r\np-total,F1,本地模拟,f1.total,总有功改名,number\r\n'
  const afterPartial16 = planPointTable(formulaProj, partial16).project
  assert.equal(afterPartial16.points[2].name, '总有功改名')
  assert.equal(afterPartial16.points[2].formula, 'round(${p1} + ${p2}, 1)')

  const clear17 =
    '测点ID,设备编码,数据源名称,字段路径,测点名称,类型,计算公式\r\np-total,F1,本地模拟,f1.total,总有功,number,\r\n'
  const afterClear17 = planPointTable(formulaProj, clear17).project
  assert.equal('formula' in afterClear17.points[2], false)

  // 5) MonitorRuntime 级联拓扑序求值 + zeroWhenDeenergized + 手动 override 优先保留
  formulaProj.points.push(
    createPoint('e1', 'sim', {
      id: 'p-ratio',
      key: 'f1.ratio',
      name: '负载占比',
      unit: '%',
      simulation: { mode: 'constant', value: 0, amplitude: 0, periodSec: 20 },
      formula: 'round((${p-total} / 40) * 100, 1)'
    })
  )
  const rt = new MonitorRuntime(formulaProj, { now: () => 5000 })
  rt.start()
  try {
    assert.equal(rt.getSnapshot().samples['p-total'].value, 20)
    assert.equal(rt.getSnapshot().samples['p-ratio'].value, 50)

    // 修改上游测点 p1，验证两级下游计算点 p-total -> p-ratio 单帧同步级联重算
    rt.override('p1', 22)
    assert.equal(rt.getSnapshot().samples['p-total'].value, 30)
    assert.equal(rt.getSnapshot().samples['p-ratio'].value, 75)

    // 注入拓扑带电判定使 e1 失电：p-total 开启了 zeroWhenDeenergized，引用 e1 的 p1 自动按 0 代入（0 + 8 = 8）
    rt.setTopologyEvaluator(id => id !== 'e1')
    assert.equal(rt.getSnapshot().samples['p-total'].value, 8)
    assert.equal(rt.getSnapshot().samples['p-ratio'].value, 20)

    // 计算点自身存在手动 override 时优先保留手动 override
    rt.override('p-total', 36)
    assert.equal(rt.getSnapshot().samples['p-total'].value, 36)
    assert.equal(rt.getSnapshot().samples['p-ratio'].value, 90)

    rt.clearOverride('p-total')
    assert.equal(rt.getSnapshot().samples['p-total'].value, 8)
    rt.setTopologyEvaluator(undefined)
    assert.equal(rt.getSnapshot().samples['p-total'].value, 30)
  } finally {
    rt.stop()
  }
})

test('WB-T1-3: 澄江 91 测点 7 工况 × 4 时间戳误差 < 1e-12 + 开启拓扑仿真断开 QF101/QF111 与合 QF100 实时重算', () => {
  const drawing = chengjiangStation()
  const { project, children } = drawing
  assert.equal(project.points.length, 91)
  assert.equal(plant.isChengjiang(project), true)

  const formulaPointIds = ['station-power', 't1-power', 't1-load', 't2-power', 't2-load']
  for (const id of formulaPointIds) {
    const pt = project.points.find(p => p.id === id)
    assert.ok(pt?.formula, `澄江测点 ${id} 应配置恒等计算公式`)
  }

  // 1) 7 工况 × 4 时间戳全量比对 MonitorRuntime 实跑样本与原 plant.frame()，误差严格 < 1e-12
  for (const { id: mode } of plant.modes) {
    for (const ms of [0, 3000, 17000, 73000]) {
      let nowMs = 10000
      const rt = new MonitorRuntime(
        project,
        {
          now: () => nowMs,
          setTimeout: () => 0,
          clearTimeout: () => {}
        },
        (elapsed, overrides) => plant.frame(mode, ms + elapsed, overrides)
      )
      rt.start()
      try {
        const expected = plant.frame(mode, ms)
        const snap = rt.getSnapshot()
        for (const pt of project.points) {
          const expVal = expected[pt.id]
          const sample = snap.samples[pt.id]
          if (expVal === null) {
            assert.equal(sample.value, null, `${mode}@${ms} ${pt.id} 应为 null`)
            assert.equal(sample.quality, 'offline')
          } else if (typeof expVal === 'number') {
            assert.equal(sample.quality, 'good', `${mode}@${ms} ${pt.id} 质量应为 good（含 loss 工况零污染）`)
            assert.ok(
              Math.abs(sample.value - expVal) < 1e-12,
              `${mode}@${ms} ${pt.id} 误差超限: ${sample.value} vs ${expVal}`
            )
          } else {
            assert.equal(sample.value, expVal)
          }
        }
      } finally {
        rt.stop()
      }
    }
  }

  // 2) 开启拓扑仿真联动：手操断开 QF101 / QF111 令 1 号主变失电归零，合 QF100 母联转供实时恢复
  const graph = buildTopologyGraph(children, project)
  const rt = new MonitorRuntime(project, { now: () => 1000 }, plant.sampler('split'))
  rt.start()
  try {
    const syncTopo = switchOverrides => {
      const snapSamples = rt.getSnapshot().samples
      const topoRes = evaluateEnergization(graph, sw => {
        if (Object.hasOwn(switchOverrides, sw.uuid)) return switchOverrides[sw.uuid]
        if (sw.closedPointId && snapSamples[sw.closedPointId]?.quality === 'good') {
          return Boolean(snapSamples[sw.closedPointId].value)
        }
        return sw.defaultClosed
      })
      rt.setTopologyEvaluator(id => isTopologyTargetEnergized(graph, topoRes, id))
    }

    // 默认分列带电态
    syncTopo({})
    assert.ok(Math.abs(rt.getSnapshot().samples['t1-power'].value - 14.5) < 1e-12)
    assert.ok(Math.abs(rt.getSnapshot().samples['t2-power'].value - 14.4) < 1e-12)
    assert.ok(Math.abs(rt.getSnapshot().samples['station-power'].value - 28.9) < 1e-12)

    // 手操分断进线 QF101 (q101) -> 110kV Ⅰ段及 1 号主变 t1 失电
    rt.override('q101-closed', false)
    syncTopo({ q101: false })
    assert.equal(rt.getSnapshot().samples['t1-power'].value, 0)
    assert.equal(rt.getSnapshot().samples['t1-load'].value, 0)
    assert.ok(Math.abs(rt.getSnapshot().samples['station-power'].value - 14.4) < 1e-12)

    // 合上 110kV 母联 QF100 (q100) 转供 -> 1 号主变 t1 复电，功率与全站汇总实时恢复
    rt.override('q100-closed', true)
    syncTopo({ q101: false, q100: true })
    assert.ok(Math.abs(rt.getSnapshot().samples['t1-power'].value - 14.5) < 1e-12)
    assert.ok(Math.abs(rt.getSnapshot().samples['t1-load'].value - (14.5 / 48) * 100) < 1e-12)
    assert.ok(Math.abs(rt.getSnapshot().samples['station-power'].value - 28.9) < 1e-12)

    // 恢复分列后，单独断开 1 号主变高压侧 QF111 (q111 / t1-hv = false) -> 母线仍带电但 t1 本体失电归零
    rt.clearOverride('q101-closed')
    rt.clearOverride('q100-closed')
    rt.override('t1-hv', false)
    syncTopo({ q111: false })
    assert.equal(rt.getSnapshot().samples['t1-power'].value, 0)
    assert.equal(rt.getSnapshot().samples['t1-load'].value, 0)
    assert.ok(Math.abs(rt.getSnapshot().samples['station-power'].value - 14.4) < 1e-12)
  } finally {
    rt.stop()
  }
})

test('WB-T1-4: 电气五防 4 规则全覆盖（带负荷拉刀闸/空载放行/旁路等电位/带电合地刀/带地刀送电/合环确认/QF100归breaker/调节阀豁免/<1ms）', () => {
  // 1) 基于第 4 套预设《10kV 馈线五防标准检修间隔》验证 R1 / R2 / R3
  const bayCompiled = compileDslToDrawing(INTERLOCK_DSL_PRESET.source)
  assert.equal(bayCompiled.ok, true)
  const bayGraph = buildTopologyGraph(bayCompiled.drawing.children, bayCompiled.drawing.project)
  const idMap = bayCompiled.nodeUuidById

  assert.equal(bayGraph.switches.get(idMap.QS1)?.switchKind, 'isolator')
  assert.equal(bayGraph.switches.get(idMap.QF1)?.switchKind, 'breaker')
  assert.equal(bayGraph.switches.get(idMap.QS2)?.switchKind, 'isolator')
  assert.equal(bayGraph.switches.get(idMap.QSG1)?.switchKind, 'grounding')

  // R1：QF1 合位带负荷时，拉 QS1 或拉 QS2 均被红牌拦截并点名 QF1
  const r1OpenQs1 = evaluateSwitchInterlock(bayGraph, idMap.QS1, false)
  assert.equal(r1OpenQs1.verdict, 'block')
  assert.equal(r1OpenQs1.ruleId, 'R1_LOAD_ISOLATOR')
  assert.ok(r1OpenQs1.conflictSwitchNames?.some(n => n.includes('QF1')))

  const r1OpenQs2 = evaluateSwitchInterlock(bayGraph, idMap.QS2, false)
  assert.equal(r1OpenQs2.verdict, 'block')
  assert.equal(r1OpenQs2.ruleId, 'R1_LOAD_ISOLATOR')
  assert.ok(r1OpenQs2.conflictSwitchNames?.some(n => n.includes('QF1')))

  // QF1 分位后，拉 QS2、拉 QS1 以及反向空载合 QS1、合 QS2 均放行
  const stateQfOpen = { [idMap.QF1]: false, [idMap.QS1]: true, [idMap.QS2]: true, [idMap.QSG1]: false }
  assert.equal(
    evaluateSwitchInterlock(bayGraph, idMap.QS2, false, sw => stateQfOpen[sw.uuid]).verdict,
    'allow'
  )
  assert.equal(
    evaluateSwitchInterlock(bayGraph, idMap.QS1, false, sw => stateQfOpen[sw.uuid]).verdict,
    'allow'
  )
  const stateAllOpen = { [idMap.QF1]: false, [idMap.QS1]: false, [idMap.QS2]: false, [idMap.QSG1]: false }
  assert.equal(
    evaluateSwitchInterlock(bayGraph, idMap.QS1, true, sw => stateAllOpen[sw.uuid]).verdict,
    'allow'
  )
  const stateQs1ClosedOnly = { ...stateAllOpen, [idMap.QS1]: true }
  assert.equal(
    evaluateSwitchInterlock(bayGraph, idMap.QS2, true, sw => stateQs1ClosedOnly[sw.uuid]).verdict,
    'allow'
  )

  // R1：带负荷合刀闸（若 QF1 误在合位、QS1 已合、QS2 在分位，试图合 QS2 带负荷接通 L1） -> 拦截并点名 QF1
  const stateLiveBreakerOpenQs2 = { [idMap.QS1]: true, [idMap.QF1]: true, [idMap.QS2]: false, [idMap.QSG1]: false }
  const r1CloseQs2 = evaluateSwitchInterlock(
    bayGraph,
    idMap.QS2,
    true,
    sw => stateLiveBreakerOpenQs2[sw.uuid]
  )
  assert.equal(r1CloseQs2.verdict, 'block')
  assert.equal(r1CloseQs2.ruleId, 'R1_LOAD_ISOLATOR')
  assert.ok(r1CloseQs2.conflictSwitchNames?.some(n => n.includes('QF1')))

  // R2：线路带电时合接地刀闸 QSG1 -> 红牌拦截；停电后合 QSG1 -> 放行
  const r2LiveGnd = evaluateSwitchInterlock(bayGraph, idMap.QSG1, true)
  assert.equal(r2LiveGnd.verdict, 'block')
  assert.equal(r2LiveGnd.ruleId, 'R2_LIVE_GROUNDING')
  assert.ok((r2LiveGnd.conflictSwitchNames?.length ?? 0) > 0)
  assert.equal(
    evaluateSwitchInterlock(bayGraph, idMap.QSG1, true, sw => stateAllOpen[sw.uuid]).verdict,
    'allow'
  )

  // R3：接地刀闸 QSG1 未断开时，合 QS2、无电侧合 QF1（QS2 已合）或合 QS1（QF1+QS2 已合）均红牌拦截并点名 QSG1
  const stateGroundedOpen = { [idMap.QS1]: false, [idMap.QF1]: false, [idMap.QS2]: false, [idMap.QSG1]: true }
  const r3CloseQs2 = evaluateSwitchInterlock(
    bayGraph,
    idMap.QS2,
    true,
    sw => stateGroundedOpen[sw.uuid]
  )
  assert.equal(r3CloseQs2.verdict, 'block')
  assert.equal(r3CloseQs2.ruleId, 'R3_ENERGIZE_GROUNDED')
  assert.ok(r3CloseQs2.conflictSwitchNames?.some(n => n.includes('QSG1')))

  const stateDeadGroundedQs2Closed = { [idMap.QS1]: false, [idMap.QF1]: false, [idMap.QS2]: true, [idMap.QSG1]: true }
  const r3CloseQf1Dead = evaluateSwitchInterlock(
    bayGraph,
    idMap.QF1,
    true,
    sw => stateDeadGroundedQs2Closed[sw.uuid]
  )
  assert.equal(r3CloseQf1Dead.verdict, 'block')
  assert.equal(r3CloseQf1Dead.ruleId, 'R3_ENERGIZE_GROUNDED')
  assert.ok(r3CloseQf1Dead.conflictSwitchNames?.some(n => n.includes('QSG1')))

  const stateGroundedReady = { [idMap.QS1]: false, [idMap.QF1]: true, [idMap.QS2]: true, [idMap.QSG1]: true }
  const r3CloseQs1 = evaluateSwitchInterlock(
    bayGraph,
    idMap.QS1,
    true,
    sw => stateGroundedReady[sw.uuid]
  )
  assert.equal(r3CloseQs1.verdict, 'block')
  assert.equal(r3CloseQs1.ruleId, 'R3_ENERGIZE_GROUNDED')
  assert.ok(r3CloseQs1.conflictSwitchNames?.some(n => n.includes('QSG1')))

  // 2) R1 旁路/双母线并列等电位放行验证（2 口刀闸 QS_A 与旁路刀闸 QS_BYPASS 并联供负荷）
  const bypassChildren = [
    makeImgNode('src-bp', '10kV电源', 1),
    makeBusNode('bus-bp', '10kV母线'),
    makeImgNode('qs-main', 'QS1 主刀闸', 2, { symbolId: '刀闸' }),
    makeImgNode('qs-bypass', 'QS0 旁路刀闸', 2, { symbolId: '刀闸' }),
    makeBusNode('bus-load', '汇流小母线'),
    makeImgNode('qf-load', 'QF1 断路器', 2, { widget: 'breaker' }),
    makeImgNode('ld-bp', '重要负荷', 1, { symbolId: '负荷' }),
    makeWireNode('w1', { targetId: 'src-bp', portIndex: 0 }, { targetId: 'bus-bp', segmentIndex: 0, ratio: 0.1 }),
    makeWireNode('w2', { targetId: 'bus-bp', segmentIndex: 0, ratio: 0.3 }, { targetId: 'qs-main', portIndex: 0 }),
    makeWireNode('w3', { targetId: 'qs-main', portIndex: 1 }, { targetId: 'bus-load', segmentIndex: 0, ratio: 0.3 }),
    makeWireNode('w4', { targetId: 'bus-bp', segmentIndex: 0, ratio: 0.7 }, { targetId: 'qs-bypass', portIndex: 0 }),
    makeWireNode('w5', { targetId: 'qs-bypass', portIndex: 1 }, { targetId: 'bus-load', segmentIndex: 0, ratio: 0.7 }),
    makeWireNode('w6', { targetId: 'bus-load', segmentIndex: 0, ratio: 0.5 }, { targetId: 'qf-load', portIndex: 0 }),
    makeWireNode('w7', { targetId: 'qf-load', portIndex: 1 }, { targetId: 'ld-bp', portIndex: 0 })
  ]
  const bypassGraph = buildTopologyGraph(bypassChildren, emptyProject('旁路测试'))
  // 当旁路刀闸 qs-bypass 已合上等电位并列时，拉开主刀闸 qs-main 允许放行；若旁路断开则拦截
  assert.equal(
    evaluateSwitchInterlock(bypassGraph, 'qs-main', false, () => true).verdict,
    'allow',
    '旁路已并列等电位时应放行拉主刀闸'
  )
  assert.equal(
    evaluateSwitchInterlock(bypassGraph, 'qs-main', false, sw => sw.uuid !== 'qs-bypass').ruleId,
    'R1_LOAD_ISOLATOR'
  )

  // 3) 澄江枢纽站：QF100 / QF900 (widget: 'tie') 必须归为 breaker 不误判为刀闸；双源带电合环返回 confirm；单次校验 < 1ms
  const cj = chengjiangStation()
  const cjGraph = buildTopologyGraph(cj.children, cj.project)
  assert.equal(cjGraph.switches.size, 26)
  for (const sw of cjGraph.switches.values()) {
    assert.equal(sw.switchKind, 'breaker', `澄江开关 ${sw.uuid}(${sw.name}) 应为 breaker`)
  }

  const loopQ100 = evaluateSwitchInterlock(cjGraph, 'q100', true)
  assert.equal(loopQ100.verdict, 'confirm')
  assert.equal(loopQ100.ruleId, 'R4_LOOP_CLOSE')

  // 当 q101 已跳闸失电后再合 q100 属于单源转供，不再弹合环确认
  const transferQ100 = evaluateSwitchInterlock(cjGraph, 'q100', true, sw =>
    sw.uuid === 'q101' ? false : sw.defaultClosed
  )
  assert.equal(transferQ100.verdict, 'allow')

  // 性能压测：澄江 240+ 图元连续 200 次五防校验平均耗时严格 < 1ms
  const t0 = performance.now()
  const iterations = 200
  for (let i = 0; i < iterations; i++) {
    evaluateSwitchInterlock(cjGraph, 'q100', true)
    evaluateSwitchInterlock(bayGraph, idMap.QS1, false)
  }
  const avgMs = (performance.now() - t0) / (iterations * 2)
  assert.ok(avgMs < 1, `单次五防校验平均耗时应 < 1ms，实测 ${avgMs.toFixed(4)}ms`)

  // 4) 水务双泵换热站调节阀必须归类 nonElectrical 完全豁免五防
  const waterCompiled = compileDslToDrawing(PRESET_WATER_HEAT_EXCHANGE_DSL)
  assert.equal(waterCompiled.ok, true)
  const waterGraph = buildTopologyGraph(
    waterCompiled.drawing.children,
    waterCompiled.drawing.project
  )
  const v1Uuid = waterCompiled.nodeUuidById.V1
  const v2Uuid = waterCompiled.nodeUuidById.V2
  assert.equal(waterGraph.switches.get(v1Uuid)?.switchKind, 'nonElectrical')
  assert.equal(waterGraph.switches.get(v2Uuid)?.switchKind, 'nonElectrical')
  assert.equal(evaluateSwitchInterlock(waterGraph, v1Uuid, false).verdict, 'allow')
  assert.equal(evaluateSwitchInterlock(waterGraph, v2Uuid, true).verdict, 'allow')

  // 10kV 双母线配电室合母联 QF0 同样触发 R4_LOOP_CLOSE confirm
  const dualBusCompiled = compileDslToDrawing(PRESET_10KV_DUAL_BUS_DSL)
  const dualBusGraph = buildTopologyGraph(
    dualBusCompiled.drawing.children,
    dualBusCompiled.drawing.project
  )
  assert.equal(
    evaluateSwitchInterlock(dualBusGraph, dualBusCompiled.nodeUuidById.QF0, true).ruleId,
    'R4_LOOP_CLOSE'
  )
})

test('WB-T1-5: ALL_DSL_PRESETS 与第 4 套五防预设全项质量门禁（0 error/0 warning/0 重叠/往返一致）+ 4 套操作票全步通关与违章跳步计数', () => {
  // 1) DSL_PRESETS 保持 3 套兼容既有合约，ALL_DSL_PRESETS 完整包含 4 套
  assert.equal(DSL_PRESETS.length, 3)
  assert.equal(ALL_DSL_PRESETS.length, 4)
  assert.equal(getDslPresetById('interlock-10kv-bay'), INTERLOCK_DSL_PRESET)

  for (const preset of ALL_DSL_PRESETS) {
    const compiled = compileDslToDrawing(preset.source, emptyProject(preset.name))
    assert.equal(compiled.ok, true, `模板 ${preset.id} 应编译通过`)
    const normalized = normalizeDocument(compiled.drawing)
    const report = inspectDrawing(normalized)
    const badFindings = report.findings.filter(
      f => f.level === 'error' || f.level === 'warning'
    )
    assert.deepEqual(
      badFindings,
      [],
      `模板 ${preset.id} inspectDrawing 应 0 error/0 warning: ${JSON.stringify(badFindings)}`
    )

    const topo = analyzeDrawingTopology(normalized.children)
    assert.deepEqual(topo.collinearOverlaps, [], `${preset.id} 应 0 共线重叠`)
    assert.deepEqual(topo.openEnds, [], `${preset.id} 应 0 悬空端点`)
    assert.deepEqual(topo.brokenEnds, [], `${preset.id} 应 0 损坏连接`)

    // AABB 两两 0 重叠
    const boxes = normalized.children
      .filter(
        c =>
          c.tag === 'Img' ||
          c.tag === 'Text' ||
          (c.tag === 'Line' && c.userData?.role === 'busbar')
      )
      .map(c => computeObjectAabb(c))
      .filter(Boolean)
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)
        const oy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY)
        assert.ok(
          ox <= 0 || oy <= 0,
          `${preset.id} 包围盒重叠: ${a.name} 与 ${b.name}`
        )
      }
    }

    // serializeDrawingToDsl 双向往返零报错且字节级确定性一致
    const ser1 = serializeDrawingToDsl(compiled.children, compiled.drawing.project, {
      pageName: compiled.pageName
    })
    const ser2 = serializeDrawingToDsl(compiled.children, compiled.drawing.project, {
      pageName: compiled.pageName
    })
    assert.equal(ser1.dsl, ser2.dsl)
    assert.equal(ser1.skippedDecorativeCount, 0)
    const recompiled = compileDslToDrawing(ser1.dsl, emptyProject(preset.name))
    assert.equal(recompiled.ok, true)

    // 挂载真实 dxCanvas 树执行 syncWireConnections 校验 0 像素端子漂移
    const tree = new Group()
    for (const raw of normalized.children) {
      let node
      if (raw.tag === 'Img') node = Img.one(raw)
      else if (raw.tag === 'Line') node = new Line(raw)
      else if (raw.tag === 'Text') node = Text.one(raw)
      if (node) {
        node.computeBoundsBox(false)
        tree.add(node)
      }
    }
    const beforeWires = tree.children
      .filter(n => n instanceof Line && n.userData?.role === 'wire')
      .map(w => ({ id: w.uuid, pts: w.getPoints() }))
    syncWireConnections(tree)
    const afterWires = tree.children
      .filter(n => n instanceof Line && n.userData?.role === 'wire')
      .map(w => ({ id: w.uuid, pts: w.getPoints() }))
    for (let i = 0; i < beforeWires.length; i++) {
      for (let p = 0; p < beforeWires[i].pts.length; p++) {
        assert.ok(
          Math.hypot(
            beforeWires[i].pts[p][0] - afterWires[i].pts[p][0],
            beforeWires[i].pts[p][1] - afterWires[i].pts[p][1]
          ) < 1e-2,
          `${preset.id} 导线 ${beforeWires[i].id} 顶点 ${p} 与真实图元端口存在漂移`
        )
      }
    }
  }

  // 2) 4 套内置示范操作票注册与自动匹配
  assert.equal(BUILTIN_SWITCHING_TICKETS.length, 4)
  assert.equal(getSwitchingTicketById('cj-110kv-loop-transfer'), TICKET_CJ_110KV_TRANSFER)

  const cj = chengjiangStation()
  const cjGraph = buildTopologyGraph(cj.children, cj.project)
  assert.deepEqual(
    getApplicableSwitchingTickets(cjGraph).map(t => t.id),
    ['cj-110kv-loop-transfer', 'cj-t1-cold-standby']
  )

  const bayCompiled = compileDslToDrawing(INTERLOCK_DSL_PRESET.source)
  const bayGraph = buildTopologyGraph(bayCompiled.drawing.children, bayCompiled.drawing.project)
  assert.deepEqual(
    getApplicableSwitchingTickets(bayGraph).map(t => t.id),
    ['bay10kv-outage-grounding', 'bay10kv-restore-power']
  )

  // 3) 澄江票 1：《110kV 进线故障母联转供票》全步通关（含合环 confirm 二次确认门控）
  let s1 = createSwitchingTicketState(TICKET_CJ_110KV_TRANSFER, cjGraph)
  s1 = advanceSwitchingTicket(s1, { switchId: 'q100', nextClosed: true })
  assert.equal(s1.lastOutcome?.status, 'confirm_required')
  assert.equal(s1.currentStepIndex, 0)
  assert.equal(s1.interlockViolations, 0)
  assert.equal(s1.orderMistakes, 0)

  s1 = advanceSwitchingTicket(s1, { switchId: 'q100', nextClosed: true, confirmed: true })
  assert.equal(s1.lastOutcome?.status, 'step_passed')
  assert.equal(s1.currentStepIndex, 1)

  s1 = advanceSwitchingTicket(s1, { switchId: 'q101', nextClosed: false })
  assert.equal(s1.lastOutcome?.status, 'ticket_completed')
  assert.equal(s1.completed, true)
  assert.equal(s1.history.length, 2)

  // 4) 澄江票 2：《1 号主变停电转冷备用票》全步通关（合 q900 -> 分 q901 -> 分 q301 -> 分 q111）
  let s2 = createSwitchingTicketState(TICKET_CJ_T1_COLD_STANDBY, cjGraph)
  s2 = advanceSwitchingTicket(s2, { switchId: 'q900', nextClosed: true })
  assert.equal(s2.lastOutcome?.status, 'confirm_required')
  s2 = advanceSwitchingTicket(s2, { switchId: 'q900', nextClosed: true, confirmed: true })
  assert.equal(s2.lastOutcome?.status, 'step_passed')
  s2 = advanceSwitchingTicket(s2, { switchId: 'q901', nextClosed: false })
  assert.equal(s2.lastOutcome?.status, 'step_passed')
  s2 = advanceSwitchingTicket(s2, { switchId: 'q301', nextClosed: false })
  assert.equal(s2.lastOutcome?.status, 'step_passed')
  s2 = advanceSwitchingTicket(s2, { switchId: 'q111', nextClosed: false })
  assert.equal(s2.lastOutcome?.status, 'ticket_completed')
  assert.equal(s2.completed, true)
  assert.equal(s2.interlockViolations, 0)
  assert.equal(s2.orderMistakes, 0)

  // 5) 10kV 间隔票 1：《10kV 馈线停电挂地线检修票》故意违章/跳步计数 + 复位 + 全步通关
  let s3 = createSwitchingTicketState(TICKET_10KV_OUTAGE_GROUNDING, bayGraph)
  // 故意未断 QF1 直接拉 QS1 -> 触发五防 R1 红牌拦截，interlockViolations + 1
  s3 = advanceSwitchingTicket(s3, { switchId: 'QS1', nextClosed: false })
  assert.equal(s3.lastOutcome?.status, 'interlock_blocked')
  assert.equal(s3.lastOutcome?.interlock?.ruleId, 'R1_LOAD_ISOLATOR')
  assert.equal(s3.interlockViolations, 1)
  assert.equal(s3.orderMistakes, 0)

  // 正确执行第 1 步分 QF1
  s3 = advanceSwitchingTicket(s3, { switchId: 'QF1', nextClosed: false })
  assert.equal(s3.lastOutcome?.status, 'step_passed')
  // 故意违反停电先拉负荷侧规程，跳步先拉母线侧 QS1（五防空载允许，但违反操作票步序 -> orderMistakes + 1）
  s3 = advanceSwitchingTicket(s3, { switchId: 'QS1', nextClosed: false })
  assert.equal(s3.lastOutcome?.status, 'order_mistake')
  assert.equal(s3.interlockViolations, 1)
  assert.equal(s3.orderMistakes, 1)

  // 复位后按标准顺序 0 违章 0 误序全步通关
  s3 = resetSwitchingTicketState(s3)
  assert.equal(s3.interlockViolations, 0)
  assert.equal(s3.orderMistakes, 0)
  assert.equal(s3.currentStepIndex, 0)

  for (const [id, nextClosed] of [
    ['QF1', false],
    ['QS2', false],
    ['QS1', false],
    ['QSG1', true]
  ]) {
    s3 = advanceSwitchingTicket(s3, { switchId: id, nextClosed })
  }
  assert.equal(s3.completed, true)
  assert.equal(s3.interlockViolations, 0)
  assert.equal(s3.orderMistakes, 0)

  // 6) 10kV 间隔票 2：《10kV 馈线拆地线恢复送电票》故意带地刀送电拦截 + 全步通关复电验证
  let s4 = createSwitchingTicketState(TICKET_10KV_RESTORE_POWER, bayGraph)
  // 故意未拆接地刀闸 QSG1 直接合 QS2 -> 触发五防 R3 红牌拦截，interlockViolations + 1
  s4 = advanceSwitchingTicket(s4, { switchId: 'QS2', nextClosed: true })
  assert.equal(s4.lastOutcome?.status, 'interlock_blocked')
  assert.equal(s4.lastOutcome?.interlock?.ruleId, 'R3_ENERGIZE_GROUNDED')
  assert.equal(s4.interlockViolations, 1)

  s4 = resetSwitchingTicketState(s4)
  for (const [id, nextClosed] of [
    ['QSG1', false],
    ['QS1', true],
    ['QS2', true],
    ['QF1', true]
  ]) {
    s4 = advanceSwitchingTicket(s4, { switchId: id, nextClosed })
  }
  assert.equal(s4.completed, true)
  assert.equal(s4.interlockViolations, 0)
  assert.equal(s4.orderMistakes, 0)

  // 验证票 4 通关后终端负荷 L1 恢复带电
  const finalEnergized = evaluateEnergization(
    bayGraph,
    sw => s4.switchStates[sw.uuid] ?? sw.defaultClosed
  )
  assert.equal(finalEnergized.energizedUuids.has(bayCompiled.nodeUuidById.L1), true)
})
