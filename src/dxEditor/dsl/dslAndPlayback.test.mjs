import assert from 'node:assert/strict'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let parseDsl, resolveDslSymbolDef, sanitizeDslLabel
let compileDslToDrawing, computeObjectAabb
let DSL_PRESETS, PRESET_10KV_DUAL_BUS_DSL, getDslPresetById
let listBuiltinSymbols
let checkImage, normalizeDocument
let inspectDrawing
let analyzeDrawingTopology
let buildTopologyGraph, evaluateEnergization
let chengjiangStation, sampler
let buildDemoMultiPageDrawing
let createPoint, emptyProject
let MonitorRuntime
let evaluatePlaybackAt,
  resolvePlaybackSwitchClosed,
  buildChengjiangFaultPlaybackScript,
  buildDonggangFaultPlaybackScript,
  buildAutoSwitchDemoScript,
  buildDefaultPlaybackScript,
  createRecordedScript,
  parsePlaybackScriptJson,
  serializePlaybackScriptJson
let Group, Img, Line, Text, syncWireConnections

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

  ;({
    parseDsl,
    resolveDslSymbolDef,
    sanitizeDslLabel,
    compileDslToDrawing,
    computeObjectAabb,
    DSL_PRESETS,
    PRESET_10KV_DUAL_BUS_DSL,
    getDslPresetById
  } = await server.ssrLoadModule('/src/dxEditor/dsl/index.ts'))
  ;({ listBuiltinSymbols } = await server.ssrLoadModule(
    '/src/dxEditor/customSymbol/builtinSymbols.ts'
  ))
  ;({ checkImage, normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts'))
  ;({ inspectDrawing } = await server.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ analyzeDrawingTopology } = await server.ssrLoadModule('/src/core/topology/topologyCore.ts'))
  ;({ buildTopologyGraph, evaluateEnergization } = await server.ssrLoadModule(
    '/src/core/topology/topologyEnergize.ts'
  ))
  ;({ chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ sampler } = await server.ssrLoadModule('/src/monitor/chengjiang/plant.ts'))
  ;({ buildDemoMultiPageDrawing } = await server.ssrLoadModule('/src/monitor/pages.ts'))
  ;({ createPoint, emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ MonitorRuntime } = await server.ssrLoadModule('/src/monitor/runtime.ts'))
  ;({
    evaluatePlaybackAt,
    resolvePlaybackSwitchClosed,
    buildChengjiangFaultPlaybackScript,
    buildDonggangFaultPlaybackScript,
    buildAutoSwitchDemoScript,
    buildDefaultPlaybackScript,
    createRecordedScript,
    parsePlaybackScriptJson,
    serializePlaybackScriptJson
  } = await server.ssrLoadModule('/src/monitor/playback.ts'))
  ;({ Group, Img, Line, Text } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ syncWireConnections } = await server.ssrLoadModule('/src/shared/wireConnections.ts'))
})

after(async () => {
  await server?.close()
})

function assertBoxesDisjoint(boxes, contextLabel) {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      const overlapX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)
      const overlapY = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY)
      assert.ok(
        overlapX <= 0 || overlapY <= 0,
        `${contextLabel}: 包围盒重叠 ${a.tag}[${a.name}] (${a.minX},${a.minY})..(${a.maxX},${a.maxY}) 与 ${b.tag}[${b.name}] (${b.minX},${b.minY})..(${b.maxX},${b.maxY})`
      )
    }
  }
}

function assertAllWiresStrictlyOrthogonal(children, contextLabel) {
  for (const item of children) {
    if (item.tag !== 'Line') continue
    assert.ok(Array.isArray(item.points) && item.points.length >= 2)
    for (let i = 0; i < item.points.length - 1; i++) {
      const [x1, y1] = item.points[i]
      const [x2, y2] = item.points[i + 1]
      const dx = Math.abs(x2 - x1)
      const dy = Math.abs(y2 - y1)
      assert.ok(
        dx < 1e-3 || dy < 1e-3,
        `${contextLabel}: 线条 ${item.name} 第 ${i} 段非正交 (${x1},${y1}) -> (${x2},${y2})`
      )
      assert.ok(
        dx + dy > 1e-3,
        `${contextLabel}: 线条 ${item.name} 存在零长度退化线段`
      )
    }
  }
}

test('W5-T1-1 3 套内置 DSL 模板全项质量门禁：normalizeDocument 0 错、inspectDrawing 0 error/0 warning、0 共线重叠、0 包围盒碰撞与画布 0 端子漂移', () => {
  assert.equal(DSL_PRESETS.length, 3)
  assert.ok(getDslPresetById('dual-bus-10kv'))
  assert.ok(getDslPresetById('pv-ess-station'))
  assert.ok(getDslPresetById('water-dual-pump-hx'))

  for (const preset of DSL_PRESETS) {
    const compiled = compileDslToDrawing(preset.source)
    assert.equal(compiled.ok, true, `模板 ${preset.name} 应编译成功`)
    assert.equal(compiled.pageName, preset.name)
    assert.equal(compiled.direction, preset.direction)

    // 1) normalizeDocument 二次往返零错误
    const normalized = normalizeDocument(compiled.drawing)
    assert.ok(normalized.children.length >= 10)

    // 2) inspectDrawing 0 error & 0 warning + 0 共线重叠 + 0 断线
    const report = inspectDrawing(normalized)
    const errorsAndWarnings = report.findings.filter(
      f => f.level === 'error' || f.level === 'warning'
    )
    assert.deepEqual(
      errorsAndWarnings,
      [],
      `模板 ${preset.name} 存在 error/warning: ${JSON.stringify(errorsAndWarnings)}`
    )

    const topo = analyzeDrawingTopology(normalized.children)
    assert.deepEqual(topo.collinearOverlaps, [], `${preset.name} 必须 0 共线重叠`)
    assert.deepEqual(topo.openEnds, [], `${preset.name} 必须 0 悬空线头`)
    assert.deepEqual(topo.brokenEnds, [], `${preset.name} 必须 0 损坏连接`)

    // 3) 所有线段严格 90° 正交
    assertAllWiresStrictlyOrthogonal(normalized.children, preset.name)

    // 4) 所有设备节点（Img）、母线（busbar Line）与文字标签（Text）包围盒两两 0 重叠
    const boxes = normalized.children
      .filter(
        c =>
          c.tag === 'Img' ||
          c.tag === 'Text' ||
          (c.tag === 'Line' && c.userData?.role === 'busbar')
      )
      .map(c => computeObjectAabb(c))
      .filter(Boolean)
    assert.ok(boxes.length >= 8)
    assertBoxesDisjoint(boxes, preset.name)

    // 5) 挂载真实 dxCanvas 树执行 syncWireConnections 校验端口与母线比例挂点 0 像素漂移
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
          `${preset.name} 导线 ${beforeWires[i].id} 顶点 ${p} 与真实图元端口存在漂移`
        )
      }
    }
  }
})

test('W5-T1-2 模板 1（10kV 双母线分段配电室）结构对齐验证 + Wave 4 拓扑带电推演：双段带电 -> 拉 QF1 失电 -> 合母联 QF0 转供复电', () => {
  const compiled = compileDslToDrawing(PRESET_10KV_DUAL_BUS_DSL)
  assert.equal(compiled.ok, true)

  const { drawing, nodeUuidById } = compiled
  const objById = new Map(drawing.children.map(c => [c.uuid, c]))

  // 验证同层双母线严格同 tierY 且母联走廊 >= 160px
  const bus1 = objById.get(nodeUuidById.B1)
  const bus2 = objById.get(nodeUuidById.B2)
  const qf0 = objById.get(nodeUuidById.QF0)
  assert.equal(bus1.position[1], bus2.position[1], 'B1 与 B2 必须锁定在同一 tierY')
  const bus1Right = bus1.position[0] + bus1.points[1][0]
  const bus2Left = bus2.position[0]
  assert.ok(bus2Left - bus1Right >= 160, `母联走廊宽度应 >= 160px，实际 ${bus2Left - bus1Right}`)
  assert.ok(Math.abs(qf0.rotate - Math.PI / 2) < 1e-6, '横向母联 QF0 应自动顺时针旋转 90°')

  // 验证串联支路 S1 -> QF1 与 QF11 -> L1 中心 X 严格同列且生成 2 顶点笔直正交导线
  const s1Box = computeObjectAabb(objById.get(nodeUuidById.S1))
  const qf1Box = computeObjectAabb(objById.get(nodeUuidById.QF1))
  assert.equal((s1Box.minX + s1Box.maxX) / 2, (qf1Box.minX + qf1Box.maxX) / 2)

  const qf11Box = computeObjectAabb(objById.get(nodeUuidById.QF11))
  const l1Box = computeObjectAabb(objById.get(nodeUuidById.L1))
  assert.equal((qf11Box.minX + qf11Box.maxX) / 2, (l1Box.minX + l1Box.maxX) / 2)

  const wireS1ToQf1 = drawing.children.find(
    c =>
      c.tag === 'Line' &&
      c.userData?.connections?.start?.targetId === nodeUuidById.S1 &&
      c.userData?.connections?.end?.targetId === nodeUuidById.QF1
  )
  assert.ok(wireS1ToQf1, '应生成 S1 -> QF1 导线')
  assert.equal(wireS1ToQf1.points.length, 2, '同列串联支路导线应为 2 顶点直线')
  assert.equal(wireS1ToQf1.points[1][0], 0, '同列纵向导线 dx 应严格为 0')

  // 直接喂给 Wave 4 buildTopologyGraph + evaluateEnergization
  const graph = buildTopologyGraph(drawing.children, drawing.project)
  assert.equal(graph.sources.size, 2)
  assert.equal(graph.switches.get(nodeUuidById.QF0)?.defaultClosed, false)
  assert.equal(graph.switches.get(nodeUuidById.QF1)?.defaultClosed, true)

  // 1) 初始分列态：Ⅰ/Ⅱ段母线及 4 路负荷全带电，分闸母联 QF0 本身处于断开态
  const initRes = evaluateEnergization(graph)
  for (const key of ['B1', 'B2', 'L1', 'L2', 'L3', 'L4']) {
    assert.equal(initRes.energizedUuids.has(nodeUuidById[key]), true, `初始态 ${key} 应带电`)
  }
  assert.equal(initRes.deEnergizedUuids.has(nodeUuidById.QF0), true)

  // 2) 拉开 QF1：Ⅰ段母线 B1 及下挂 QF11/QF12/L1/L2 全线失电；Ⅱ段保持带电
  const tripRes = evaluateEnergization(graph, sw =>
    sw.uuid === nodeUuidById.QF1 ? false : sw.defaultClosed
  )
  for (const deadKey of ['QF1', 'B1', 'QF11', 'QF12', 'L1', 'L2']) {
    assert.equal(tripRes.energizedUuids.has(nodeUuidById[deadKey]), false, `拉 QF1 后 ${deadKey} 应失电`)
    assert.equal(tripRes.deEnergizedUuids.has(nodeUuidById[deadKey]), true)
  }
  for (const liveKey of ['S1', 'S2', 'QF2', 'B2', 'L3', 'L4']) {
    assert.equal(tripRes.energizedUuids.has(nodeUuidById[liveKey]), true, `拉 QF1 后 ${liveKey} 应仍带电`)
  }

  // 3) 合上母联 QF0：2#进线经 B2 -> QF0 转供使 B1 及 L1/L2 全线复电！
  const transferRes = evaluateEnergization(graph, sw => {
    if (sw.uuid === nodeUuidById.QF1) return false
    if (sw.uuid === nodeUuidById.QF0) return true
    return sw.defaultClosed
  })
  for (const restoredKey of ['QF0', 'B1', 'QF11', 'QF12', 'L1', 'L2', 'B2', 'L3', 'L4']) {
    assert.equal(
      transferRes.energizedUuids.has(nodeUuidById[restoredKey]),
      true,
      `合母联 QF0 后 ${restoredKey} 应转供复电`
    )
  }
})

test('W5-T1-3 DSL 全量 62 图元映射、双语法兼容（显式 node / 省略关键字 / 端口与方位指定 / 跨层长连线 / 有环防死循环）', () => {
  // 全部 62 个内置矢量图元名称必须 100% 直连命中
  const builtins = listBuiltinSymbols()
  assert.equal(builtins.length, 62)
  for (const sym of builtins) {
    const resolved = resolveDslSymbolDef(sym.id)
    assert.equal(resolved?.id, sym.id, `内置图元 ${sym.id} 必须可被 DSL 直接识别`)
  }

  const mixedDsl = `
    page "混合双语语法与端口定位测试"
    dir tb
    // 显式关键字 + 省略关键字 + 双词 PLC 控制器 + 三卷变指定端口与方位
    node S1 source "110kV 进线"
    设备 QF1 breaker "高压开关" [closed]
    三卷变 T1 "1#三绕组主变"
    bus B35 "35kV 母线" 电压=35kV
    母线 B10 "10kV 母线" [电压=10kV]
    PLC 控制器 PLC1 "站控 PLC"
    电表 M1 "关口电表"
    load L35 "35kV 负荷"
    负荷 L10 "10kV 负荷"

    S1 -> QF1 -> T1:1
    T1:2 -> B35 -> L35
    T1.下 -> M1 -> B10 -> L10
    B10 -> PLC1
    // 构造一条跨层回边以验证有环输入不会死循环且仍正常生成正交连线
    PLC1 -> M1
  `
  const compiled = compileDslToDrawing(mixedDsl)
  assert.equal(compiled.ok, true, JSON.stringify(compiled.issues))
  assert.equal(compiled.pageName, '混合双语语法与端口定位测试')
  const report = inspectDrawing(compiled.drawing)
  assert.deepEqual(
    report.findings.filter(f => f.level === 'error' || f.level === 'warning'),
    []
  )
})

test('W5-T1-4 DSL 安全攻防与精准行号诊断：50KB 超长、400 行超限、超 120 节点/200 边、未知图元、重复 ID、未声明引用、自环、越界端口与恶意标签清洗（< 15ms）', () => {
  // 1) 50 KB 超长输入快速拦截
  const t0 = performance.now()
  const huge50kb = '电源 S1 "' + 'A'.repeat(50 * 1024) + '"'
  const resHuge = compileDslToDrawing(huge50kb)
  const hugeElapsed = performance.now() - t0
  assert.equal(resHuge.ok, false)
  assert.equal(resHuge.issues[0].code, 'INPUT_TOO_LARGE')
  assert.equal(resHuge.issues[0].line, 1)
  assert.ok(hugeElapsed < 15, `50KB 拦截耗时应 < 15ms，实际 ${hugeElapsed.toFixed(2)}ms`)

  // 2) 400 行超限精准报错第 301 行
  const lines400 = Array.from({ length: 400 }, (_, i) => `# 第 ${i + 1} 行注释`).join('\n')
  const resLines = parseDsl(lines400)
  assert.equal(resLines.ok, false)
  assert.equal(resLines.issues[0].code, 'TOO_MANY_LINES')
  assert.equal(resLines.issues[0].line, 301)

  // 3) 超过 120 节点上限
  const nodes125 = Array.from({ length: 125 }, (_, i) => `负荷 L${i + 1}`).join('\n')
  const resNodes = parseDsl(nodes125)
  assert.equal(resNodes.ok, false)
  assert.equal(resNodes.issues[0].code, 'TOO_MANY_NODES')
  assert.equal(resNodes.issues[0].line, 121)

  // 4) 超过 200 连线边上限
  const edgeDecls = Array.from({ length: 30 }, (_, i) => `负荷 N${i + 1}`).join('\n')
  const edgeLines = []
  for (let i = 1; i <= 30 && edgeLines.length < 205; i++) {
    for (let j = i + 1; j <= 30 && edgeLines.length < 205; j++) {
      edgeLines.push(`N${i} -> N${j}`)
    }
  }
  const resEdges = parseDsl(edgeDecls + '\n' + edgeLines.join('\n'))
  assert.equal(resEdges.ok, false)
  assert.ok(resEdges.issues.some(iss => iss.code === 'TOO_MANY_EDGES'))

  // 5) 组合行号定位诊断：未知图元、重复 ID、未声明引用、自环、越界端口
  const badDsl = [
    '页面 "错误行号定位测试"', // line 1
    '电源 S1 "进线"',          // line 2
    '两卷变 T1 "主变"',        // line 3
    '母线 B1 "母线"',          // line 4
    '量子反应堆 X1 "非法"',    // line 5: UNKNOWN_SYMBOL
    '电源 S1 "重复ID"',        // line 6: DUPLICATE_ID
    'S1 -> GHOST_99',          // line 7: UNKNOWN_NODE_REF
    'S1 -> S1',                // line 8: SELF_LOOP
    'T1:9 -> B1'               // line 9: PORT_OUT_OF_RANGE
  ].join('\n')

  const badRes = parseDsl(badDsl)
  assert.equal(badRes.ok, false)
  const byLine = new Map(badRes.issues.map(iss => [iss.line, iss.code]))
  assert.equal(byLine.get(5), 'UNKNOWN_SYMBOL')
  assert.equal(byLine.get(6), 'DUPLICATE_ID')
  assert.equal(byLine.get(7), 'UNKNOWN_NODE_REF')
  assert.equal(byLine.get(8), 'SELF_LOOP')
  assert.equal(byLine.get(9), 'PORT_OUT_OF_RANGE')

  // 6) 含 `& < > " /* url( data: onload=<script>` 等恶意标签清洗并 100% 通过 checkImage / normalizeDocument（< 15ms）
  const evilDsl = [
    'page "恶<script>意/*url(evil)*/页data:text/html\x00名"',
    '电源 S1 "1#电源 & <svg onload=alert(1)> /* url(http://evil) */ data:image/svg+xml"',
    '断路器 QF1 "QF1\\" onclick=steal() <img src=x> */" [合闸]',
    '负荷 L1 "终端\u0007\u001b负荷 javascript:evil()"',
    'S1 -> QF1 -> L1'
  ].join('\n')

  const tEvil0 = performance.now()
  const evilCompiled = compileDslToDrawing(evilDsl)
  const evilElapsed = performance.now() - tEvil0

  assert.equal(evilCompiled.ok, true, JSON.stringify(evilCompiled.issues))
  assert.ok(evilElapsed < 15, `恶意标签清洗与编译耗时应 < 15ms，实际 ${evilElapsed.toFixed(2)}ms`)

  // 校验产出的所有 Img 均严格过 checkImage()，所有文本均不含 <script> / onload= / url( / data: / 控制字符
  const checked = new Set()
  for (const child of evilCompiled.drawing.children) {
    if (child.tag === 'Img') {
      checkImage(child.src, checked)
    }
    if (typeof child.name === 'string') {
      assert.equal(/[<>\0\\]|onload\s*=|url\s*\(|data:|javascript:|\/[*]/i.test(child.name), false)
    }
    if (child.tag === 'Text') {
      assert.equal(/[<>\0\\]|onload\s*=|url\s*\(|data:|javascript:|\/[*]/i.test(child.text), false)
    }
  }
  assert.equal(sanitizeDslLabel('& < > " /* url( data: onload=<script>').includes('<script>'), false)
})

test('W5-T1-5 澄江 110kV 故障备自投剧本乱序反复 seek 100% 幂等零漂移 + 真实拓扑带电四阶段对账', () => {
  const drawing = chengjiangStation()
  const graph = buildTopologyGraph(drawing.children, drawing.project)
  const script = buildChengjiangFaultPlaybackScript(drawing)

  assert.equal(script.events.length, 4)

  // 乱序反复 seek(9.5) -> seek(4.0) -> seek(15.0) -> seek(0) -> seek(9.5)
  const seekAt95First = evaluatePlaybackAt(script, 9.5)
  const energizedAt95First = evaluateEnergization(graph, sw =>
    resolvePlaybackSwitchClosed(sw, seekAt95First)
  )

  const stateAt4 = evaluatePlaybackAt(script, 4.0)
  const stateAt15 = evaluatePlaybackAt(script, 15.0)
  const stateAt0 = evaluatePlaybackAt(script, 0)
  const seekAt95Second = evaluatePlaybackAt(script, 9.5)
  const energizedAt95Second = evaluateEnergization(graph, sw =>
    resolvePlaybackSwitchClosed(sw, seekAt95Second)
  )

  // 两次 t=9.5s 的开关态、测点覆盖、事件进度与导电集合必须 100% deepEqual
  assert.deepEqual(seekAt95Second.switches, seekAt95First.switches)
  assert.deepEqual(seekAt95Second.points, seekAt95First.points)
  assert.equal(seekAt95Second.activeEventIndex, seekAt95First.activeEventIndex)
  assert.deepEqual(
    seekAt95Second.triggeredEvents.map(e => e.id),
    seekAt95First.triggeredEvents.map(e => e.id)
  )
  assert.deepEqual(energizedAt95Second.energizedUuids, energizedAt95First.energizedUuids)
  assert.deepEqual(energizedAt95Second.deEnergizedUuids, energizedAt95First.deEnergizedUuids)

  // 四阶段真实物理与拓扑验证：
  // 1) t = 0s：双电源正常分列，Ⅰ/Ⅱ段全线带电，QF100 分位
  const e0 = evaluateEnergization(graph, sw => resolvePlaybackSwitchClosed(sw, stateAt0))
  assert.equal(e0.energizedUuids.has('b110-1'), true)
  assert.equal(e0.energizedUuids.has('b110-2'), true)
  assert.equal(e0.energizedUuids.has('b10-1'), true)
  assert.equal(e0.deEnergizedUuids.has('q100'), true)
  assert.equal(stateAt0.points['q101-closed'].value, true)
  assert.equal(stateAt0.points['q100-closed'].value, false)

  // 2) t = 4s：QF101 跳闸，Ⅰ段（110/35/10kV 母线及 1 号主变）全线失电且电压/功率归零，Ⅱ段保持带电
  const e4 = evaluateEnergization(graph, sw => resolvePlaybackSwitchClosed(sw, stateAt4))
  for (const deadId of ['q101', 'b110-1', 't1', 'b35-1', 'b10-1', 'q311-terminal', 'q915-terminal']) {
    assert.equal(e4.energizedUuids.has(deadId), false, `t=4s ${deadId} 应失电`)
    assert.equal(e4.deEnergizedUuids.has(deadId), true)
  }
  assert.equal(e4.energizedUuids.has('b110-2'), true)
  assert.equal(stateAt4.points['b110-1-voltage'].value, 0)
  assert.equal(stateAt4.points['q101-power'].value, 0)

  // 3) t = 9s（同 9.5s 区间）：备自投合上 QF100，Ⅰ段全线转供复电
  const stateAt9 = evaluatePlaybackAt(script, 9.0)
  const e9 = evaluateEnergization(graph, sw => resolvePlaybackSwitchClosed(sw, stateAt9))
  for (const liveId of ['q100', 'b110-1', 't1', 'b35-1', 'b10-1', 'q311-terminal', 'q915-terminal']) {
    assert.equal(e9.energizedUuids.has(liveId), true, `t=9s 备自投合闸后 ${liveId} 应复电`)
  }
  assert.equal(e9.deEnergizedUuids.has('q101'), true)
  assert.equal(stateAt9.points['q100-closed'].value, true)
  assert.ok(Number(stateAt9.points['b110-1-voltage'].value) > 100)

  // 4) t = 15s：合回 QF101 并拉开 QF100，恢复正常双电源分列
  const e15 = evaluateEnergization(graph, sw => resolvePlaybackSwitchClosed(sw, stateAt15))
  assert.equal(e15.energizedUuids.has('q101'), true)
  assert.equal(e15.energizedUuids.has('b110-1'), true)
  assert.equal(e15.energizedUuids.has('b110-2'), true)
  assert.equal(e15.deEnergizedUuids.has('q100'), true)
  assert.equal(stateAt15.points['q101-closed'].value, true)
  assert.equal(stateAt15.points['q100-closed'].value, false)
})

test('W5-T1-6 MonitorRuntime.setBatchOverrides 单次合并发布仅触发 1 次监听回调，并支持全量替换与增量合并', () => {
  let now = 1797400000000
  const timers = new Map()
  let timerSeq = 0
  const project = emptyProject('批量覆盖测试')
  project.points = [
    createPoint('bay', 'sim', { id: 'p-volt', key: 'bay.volt', high: 115, low: 95 }),
    createPoint('bay', 'sim', { id: 'p-amps', key: 'bay.amps', high: 200, low: 0 }),
    createPoint('bay', 'sim', { id: 'p-qf1', key: 'bay.qf1', type: 'boolean' }),
    createPoint('bay', 'sim', { id: 'p-qf0', key: 'bay.qf0', type: 'boolean' }),
    createPoint('bay', 'sim', { id: 'p-msg', key: 'bay.msg', type: 'string' })
  ]

  const runtime = new MonitorRuntime(project, {
    now: () => now,
    setTimeout(fn, ms) {
      const id = ++timerSeq
      timers.set(id, { fn, at: now + ms })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    }
  })

  let notifyCount = 0
  runtime.subscribe(() => {
    notifyCount++
  })

  runtime.start()
  assert.equal(notifyCount, 1, 'start() 首次采样发布 1 次')

  // 一次性批量写入 5 个测点覆盖（含告警越限与布尔变位） -> 监听回调必须严格只触发 1 次！
  now += 100
  runtime.setBatchOverrides({
    'p-volt': { value: 0, quality: 'good' },
    'p-amps': { value: 245, quality: 'good' },
    'p-qf1': { value: false },
    'p-qf0': { value: true },
    'p-msg': { value: '备自投动作' }
  })
  assert.equal(notifyCount, 2, '5 个测点 setBatchOverrides 只能触发 1 次回调')

  const snap1 = runtime.getSnapshot()
  assert.equal(snap1.samples['p-volt'].value, 0)
  assert.equal(snap1.samples['p-amps'].value, 245)
  assert.equal(snap1.samples['p-qf1'].value, false)
  assert.equal(snap1.samples['p-qf0'].value, true)
  assert.equal(snap1.samples['p-msg'].value, '备自投动作')
  assert.equal(Object.keys(snap1.overrides).length, 5)
  assert.equal(snap1.alarms.length, 2, '电压低限与电流高限同时进入活动告警')

  // 回放倒退 seek（默认 replace 模式）：只保留 1 个覆盖，其余 4 个自动恢复模拟默认值且只触发 1 次回调
  now += 100
  runtime.setBatchOverrides({
    'p-volt': { value: 105 }
  })
  assert.equal(notifyCount, 3, '回退全量替换也只触发 1 次回调')
  const snap2 = runtime.getSnapshot()
  assert.deepEqual(Object.keys(snap2.overrides), ['p-volt'])
  assert.equal(snap2.samples['p-volt'].value, 105)
  assert.equal(snap2.samples['p-qf1'].value, true, '已清除覆盖的布尔测点恢复默认模拟值')

  // 增量 merge 模式 + 传空对象清空全部覆盖
  now += 100
  runtime.setBatchOverrides({ 'p-qf0': { value: false } }, { merge: true })
  assert.equal(notifyCount, 4)
  assert.deepEqual(Object.keys(runtime.getSnapshot().overrides).sort(), ['p-qf0', 'p-volt'])

  now += 100
  runtime.setBatchOverrides({})
  assert.equal(notifyCount, 5)
  assert.deepEqual(runtime.getSnapshot().overrides, {})

  // 配合澄江自定义 LocalSampler 验证单次发布完整重算平衡潮流
  const cjDrawing = chengjiangStation()
  const cjRuntime = new MonitorRuntime(
    cjDrawing.project,
    {
      now: () => now,
      setTimeout: () => 1,
      clearTimeout: () => {}
    },
    sampler('split')
  )
  let cjCalls = 0
  cjRuntime.subscribe(() => cjCalls++)
  cjRuntime.start()
  assert.equal(cjCalls, 1)

  const cjScript = buildChengjiangFaultPlaybackScript(cjDrawing)
  const at4s = evaluatePlaybackAt(cjScript, 4.0)
  cjRuntime.setBatchOverrides(at4s.points)
  assert.equal(cjCalls, 2, '澄江整站 80+ 测点回放帧注入严格只触发 1 次发布')
  assert.equal(cjRuntime.getSnapshot().samples['b110-1-voltage'].value, 0)
  assert.equal(cjRuntime.getSnapshot().samples['q101-closed'].value, false)

  cjRuntime.stop()
  runtime.stop()
})

test('W5-T1-7 东港多页回放、DSL 图通用自动回放回退、手操录制器与剧本 JSON 256KB 安全白名单沙箱校验', () => {
  // 1) 东港多页示范工程自动匹配、直接调用 buildDonggangFaultPlaybackScript 对齐与跨页开关同步回放
  const donggang = buildDemoMultiPageDrawing()
  const dgScript = buildDefaultPlaybackScript(donggang)
  const dgDirectScript = buildDonggangFaultPlaybackScript(donggang)
  assert.equal(dgScript.id, 'donggang-10kv-bzt-playback')
  assert.deepEqual(dgDirectScript, dgScript)
  const p1Graph = buildTopologyGraph(donggang.pages[0].children, donggang.project)
  const p2Graph = buildTopologyGraph(donggang.pages[1].children, donggang.project)

  const dgTrip = evaluatePlaybackAt(dgScript, 4.5)
  const p1TripRes = evaluateEnergization(p1Graph, sw => resolvePlaybackSwitchClosed(sw, dgTrip))
  const p2TripRes = evaluateEnergization(p2Graph, sw => resolvePlaybackSwitchClosed(sw, dgTrip))
  assert.equal(p1TripRes.energizedUuids.has('p1-bus-a'), false)
  assert.equal(p2TripRes.energizedUuids.has('p2-bus-a'), false)

  const dgBzt = evaluatePlaybackAt(dgScript, 10.0)
  const p1BztRes = evaluateEnergization(p1Graph, sw => resolvePlaybackSwitchClosed(sw, dgBzt))
  assert.equal(p1BztRes.energizedUuids.has('p1-bus-a'), true)

  // 2) DSL 模板通用自动回放（buildAutoSwitchDemoScript）
  const dslCompiled = compileDslToDrawing(PRESET_10KV_DUAL_BUS_DSL)
  const dslGraph = buildTopologyGraph(dslCompiled.drawing.children, dslCompiled.drawing.project)
  const autoScript = buildAutoSwitchDemoScript(dslGraph, dslCompiled.pageName)
  assert.equal(autoScript.events.length, 4)
  assert.equal(evaluatePlaybackAt(autoScript, 4).activeEventIndex, 1)
  assert.equal(evaluatePlaybackAt(autoScript, 10).activeEventIndex, 2)

  // 3) 手操录制器：0 有效步骤不覆写 + 乱序步骤自动升序 + 超 200 步安全截断
  const emptyRec = createRecordedScript('空录制', { sw1: true }, [])
  assert.equal(emptyRec.ok, false)
  assert.equal(emptyRec.script, null)

  const over200Steps = Array.from({ length: 215 }, (_, idx) => ({
    tSec: 215 - idx,
    switchId: 'sw-1',
    closed: idx % 2 === 0,
    switchName: 'QF101'
  }))
  const recRes = createRecordedScript('压力录制测试', { 'sw-1': true }, over200Steps)
  assert.equal(recRes.ok, true)
  assert.equal(recRes.truncated, true)
  assert.equal(recRes.script.events.length, 200)
  assert.ok(recRes.script.events[0].tSec <= recRes.script.events[199].tSec)

  // 4) JSON 序列化往返 + 白名单攻防校验
  const serialized = serializePlaybackScriptJson(dgScript)
  const parsedOk = parsePlaybackScriptJson(serialized)
  assert.equal(parsedOk.ok, true)
  assert.deepEqual(
    evaluatePlaybackAt(parsedOk.script, 9.0).switches,
    evaluatePlaybackAt(dgScript, 9.0).switches
  )

  // 超 256 KB 拦截
  const over256kb = '{"name":"' + 'X'.repeat(260 * 1024) + '"}'
  const tooLarge = parsePlaybackScriptJson(over256kb)
  assert.equal(tooLarge.ok, false)
  assert.equal(tooLarge.code, 'SCRIPT_TOO_LARGE')

  // 超 200 事件拦截
  const tooManyEventsJson = JSON.stringify({
    name: '超限事件',
    durationSec: 300,
    initialSwitches: {},
    initialPoints: {},
    events: Array.from({ length: 201 }, (_, i) => ({
      id: `e-${i}`,
      tSec: i,
      title: `事件 ${i}`,
      category: 'manual',
      actions: []
    }))
  })
  assert.equal(parsePlaybackScriptJson(tooManyEventsJson).code, 'TOO_MANY_EVENTS')

  // 逆序时间戳拦截
  const unsortedJson = JSON.stringify({
    name: '逆序事件',
    durationSec: 20,
    initialSwitches: {},
    initialPoints: {},
    events: [
      { id: 'e1', tSec: 8, title: '后事件', category: 'trip', actions: [] },
      { id: 'e2', tSec: 3, title: '前事件', category: 'normal', actions: [] }
    ]
  })
  assert.equal(parsePlaybackScriptJson(unsortedJson).code, 'UNSORTED_TIMESTAMP')

  // 越界时间戳 (> 3600s) 拦截
  const outOfRangeTimeJson = JSON.stringify({
    name: '超时事件',
    durationSec: 20,
    initialSwitches: {},
    initialPoints: {},
    events: [{ id: 'e1', tSec: 3601, title: '越界', category: 'normal', actions: [] }]
  })
  assert.equal(parsePlaybackScriptJson(outOfRangeTimeJson).code, 'INVALID_TIMESTAMP')

  // 严禁非确定性 toggle 动作类型
  const toggleActionJson = JSON.stringify({
    name: '非法toggle',
    durationSec: 10,
    initialSwitches: {},
    initialPoints: {},
    events: [
      {
        id: 'e1',
        tSec: 1,
        title: '非法翻转',
        category: 'manual',
        actions: [{ kind: 'toggle', switchId: 'q101' }]
      }
    ]
  })
  const toggleRes = parsePlaybackScriptJson(toggleActionJson)
  assert.equal(toggleRes.ok, false)
  assert.equal(toggleRes.code, 'UNKNOWN_ACTION_KIND')

  // 原型污染键拦截
  const protoJson =
    '{"name":"污染测试","durationSec":10,"__proto__":{"polluted":true},"events":[{"id":"e1","tSec":0,"title":"init","category":"normal","actions":[]}]}'
  const protoRes = parsePlaybackScriptJson(protoJson)
  assert.equal(protoRes.ok, false)
  assert.equal(protoRes.code, 'UNSAFE_KEY')
  assert.equal(Object.prototype.polluted, undefined)
})
