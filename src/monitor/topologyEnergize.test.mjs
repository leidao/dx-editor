import assert from 'node:assert/strict'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

const VALID_SVG =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect x="4" y="4" width="32" height="32" stroke="#1B68D7" fill="none"/></svg>'
  )

function parseMiniSvg(xml) {
  const root = { tag: '#document', attrs: new Map(), children: [], parentElement: null }
  const stack = [root]
  const tagPattern = /<(\/?)([a-zA-Z0-9:_-]+)([^>]*?)(\/?)>/g
  let match
  while ((match = tagPattern.exec(xml)) !== null) {
    const [, closing, tag, attrText, selfClose] = match
    if (closing) {
      if (stack.length > 1) stack.pop()
      continue
    }
    const attrs = new Map()
    const attrPattern = /([a-zA-Z0-9:_-]+)="([^"]*)"/g
    let attrMatch
    while ((attrMatch = attrPattern.exec(attrText)) !== null) {
      attrs.set(attrMatch[1], attrMatch[2])
    }
    const parent = stack[stack.length - 1]
    const node = {
      tag,
      attrs,
      children: [],
      parentElement: parent === root ? null : parent,
      getAttribute(name) {
        return this.attrs.has(name) ? this.attrs.get(name) : null
      },
      setAttribute(name, value) {
        this.attrs.set(name, String(value))
      }
    }
    parent.children.push(node)
    if (!selfClose) stack.push(node)
  }

  function collect(node, predicate, out) {
    for (const child of node.children) {
      if (predicate(child)) out.push(child)
      collect(child, predicate, out)
    }
  }

  return {
    root,
    querySelectorAll(selector) {
      const results = []
      if (selector === 'svg') {
        collect(root, n => n.tag === 'svg', results)
      } else if (selector.includes('ellipse')) {
        collect(
          root,
          n => n.tag === 'ellipse' && /^#4f4f4f$/i.test(n.getAttribute('fill') || ''),
          results
        )
      }
      return results
    }
  }
}

function serializeMiniSvg(doc) {
  function write(node) {
    const attrs = [...node.attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('')
    if (node.children.length === 0) return `<${node.tag}${attrs}/>`
    return `<${node.tag}${attrs}>${node.children.map(write).join('')}</${node.tag}>`
  }
  return doc.root.children.map(write).join('')
}

let server
let buildTopologyGraph, evaluateEnergization, inferTopologyRole
let normalizeDocument, isImportDiagnosticError, emptyProject
let chengjiangStation, buildDemoMultiPageDrawing, stationExample, renewableStation, heatStationDrawing
let getBuiltinSymbolById, instantiateCustomSymbol

before(async () => {
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        measureText: text => ({ width: String(text ?? '').length * 10 })
      })
    })
  }
  globalThis.Image = class {
    src = ''
    naturalWidth = 40
    naturalHeight = 40
    decode() {
      return Promise.resolve()
    }
    removeAttribute(name) {
      if (name === 'src') this.src = ''
    }
  }
  globalThis.DOMParser = class {
    parseFromString(text) {
      return parseMiniSvg(text)
    }
  }
  globalThis.XMLSerializer = class {
    serializeToString(doc) {
      return serializeMiniSvg(doc)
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
    buildTopologyGraph,
    evaluateEnergization,
    inferTopologyRole
  } = await server.ssrLoadModule('/src/core/topology/topologyEnergize.ts'))
  ;({ normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts'))
  ;({ isImportDiagnosticError } = await server.ssrLoadModule('/src/monitor/importDiagnostics.ts'))
  ;({ emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ buildDemoMultiPageDrawing } = await server.ssrLoadModule('/src/monitor/pages.ts'))
  ;({ stationExample } = await server.ssrLoadModule('/src/monitor/example.ts'))
  ;({ renewableStation } = await server.ssrLoadModule('/src/monitor/renewableStation.ts'))
  ;({ heatStationDrawing } = await server.ssrLoadModule('/src/monitor/heatStation/drawing.ts'))
  ;({ getBuiltinSymbolById } = await server.ssrLoadModule(
    '/src/dxEditor/customSymbol/builtinSymbols.ts'
  ))
  ;({ instantiateCustomSymbol } = await server.ssrLoadModule(
    '/src/dxEditor/customSymbol/schema.ts'
  ))
})

after(async () => {
  await server?.close()
})

function makeImg(uuid, name, portCount = 1, userData = {}, extra = {}) {
  const ellipseData = Array.from({ length: portCount }, (_, idx) => ({
    x: 20,
    y: idx * 20
  }))
  return {
    tag: 'Img',
    uuid,
    name,
    position: [0, 0],
    size: [40, Math.max(20, portCount * 20)],
    src: VALID_SVG,
    userData: {
      ellipseData,
      portSize: [40, Math.max(20, portCount * 20)],
      ...userData
    },
    ...extra
  }
}

function makeWire(uuid, start, end, position = [0, 0], points = [[0, 0], [100, 0]], extra = {}) {
  const connections = {}
  if (start) connections.start = start
  if (end) connections.end = end
  return {
    tag: 'Line',
    uuid,
    name: uuid,
    position,
    points,
    userData: {
      role: 'wire',
      connections
    },
    ...extra
  }
}

function makeBus(uuid, name = '母线', position = [0, 100], length = 200, userData = {}, extra = {}) {
  return {
    tag: 'Line',
    uuid,
    name,
    position,
    points: [
      [0, 0],
      [length, 0]
    ],
    userData: {
      role: 'busbar',
      ...userData
    },
    ...extra
  }
}

function makeBuiltinJson(symbolId, uuid, nameOverride) {
  const def = getBuiltinSymbolById(symbolId)
  assert.ok(def, `内置图元 ${symbolId} 必须存在`)
  const inst = instantiateCustomSymbol(def, [0, 0]).toJSON()
  inst.uuid = uuid
  if (nameOverride) inst.name = nameOverride
  return inst
}

test('T1-1 十字交叉绝缘铁律、显式连接点导通、隐藏图元剔除与非导电装饰层严格排除', () => {
  const src = makeImg('src-1', '1号电源', 1)
  const loadH = makeImg('load-h', '水平负荷', 1)
  const loadV1 = makeImg('load-v1', '竖直端A', 1)
  const loadV2 = makeImg('load-v2', '竖直端B', 1)

  // 两条导线在世界坐标 (100, 100) 正交十字交叉，加上第三条完全共线重叠的无连接导线，以及装饰背景框/文本
  const wireH = makeWire(
    'wire-h',
    { targetId: 'src-1', portIndex: 0 },
    { targetId: 'load-h', portIndex: 0 },
    [0, 100],
    [
      [0, 0],
      [200, 0]
    ]
  )
  const wireV = makeWire(
    'wire-v',
    { targetId: 'load-v1', portIndex: 0 },
    { targetId: 'load-v2', portIndex: 0 },
    [100, 0],
    [
      [0, 0],
      [0, 200]
    ]
  )
  const wireCollinear = makeWire('wire-collinear', undefined, undefined, [0, 100], [
    [20, 0],
    [180, 0]
  ])
  const wireDanglingTap = makeWire(
    'wire-dangling',
    { targetId: 'src-1', portIndex: 0 },
    undefined,
    [0, 100],
    [
      [0, 0],
      [0, -40]
    ]
  )

  const decorSwitchRoom = {
    tag: 'Rect',
    uuid: 'rect-switch-room',
    name: '10kV 开关室',
    position: [0, 0],
    width: 300,
    height: 300
  }
  const decorPowerTitle = {
    tag: 'Text',
    uuid: 'txt-power-title',
    name: '1号电源',
    text: '1号电源 · 进线间隔',
    position: [10, 10]
  }
  const decorDrawingLine = {
    tag: 'Line',
    uuid: 'line-drawing-border',
    name: '分隔装饰线',
    position: [0, 0],
    points: [
      [0, 0],
      [200, 200]
    ],
    userData: { role: 'drawing', pathKind: 'straight' }
  }
  const decorPortlessBanner = {
    tag: 'Img',
    uuid: 'img-banner',
    name: '主电源背景横幅',
    position: [0, 0],
    size: [200, 40],
    src: VALID_SVG,
    userData: {}
  }

  assert.equal(inferTopologyRole(decorSwitchRoom), null)
  assert.equal(inferTopologyRole(decorPowerTitle), null)
  assert.equal(inferTopologyRole(decorDrawingLine), null)
  assert.equal(inferTopologyRole(decorPortlessBanner), null)
  // 防误判：进线电压互感器、电源变压器绝不误判为电源；电源总开关应识别为开关而非电源
  assert.equal(inferTopologyRole(makeBuiltinJson('电压互感器', 'pt-in', '110kV进线电压互感器'))?.role, 'passthrough')
  assert.equal(inferTopologyRole(makeImg('xfmr-aux', '站用电源变压器', 2))?.role, 'passthrough')
  assert.equal(inferTopologyRole(makeImg('sw-main', '电源总开关', 2))?.role, 'switch')

  const graphCross = buildTopologyGraph([
    src,
    loadH,
    loadV1,
    loadV2,
    wireH,
    wireV,
    wireCollinear,
    wireDanglingTap,
    decorSwitchRoom,
    decorPowerTitle,
    decorDrawingLine,
    decorPortlessBanner
  ])

  for (const decorId of [
    'rect-switch-room',
    'txt-power-title',
    'line-drawing-border',
    'img-banner'
  ]) {
    assert.equal(graphCross.conductiveUuids.has(decorId), false, `${decorId} 严禁混入导电节点`)
    assert.equal(graphCross.switches.has(decorId), false)
    assert.equal(graphCross.sources.has(decorId), false)
  }

  const resCross = evaluateEnergization(graphCross)
  assert.equal(resCross.hasSources, true)
  assert.equal(resCross.sourceCount, 1)
  assert.equal(resCross.energizedUuids.has('src-1'), true)
  assert.equal(resCross.energizedUuids.has('wire-h'), true)
  assert.equal(resCross.energizedUuids.has('load-h'), true)
  assert.equal(resCross.energizedUuids.has('wire-dangling'), true, '一端挂接带电节点的悬空引线应带电')

  // 无 Junction 十字交叉与共线重叠导线必须 100% 物理绝缘
  for (const deadId of ['wire-v', 'load-v1', 'load-v2', 'wire-collinear']) {
    assert.equal(resCross.energizedUuids.has(deadId), false, `${deadId} 严禁因几何相交带电`)
    assert.equal(resCross.deEnergizedUuids.has(deadId), true)
  }

  // 在交点插入显式 Junction 并将 4 段导线挂接到其中心端口 0 -> 四路全部导通带电
  const junction = {
    tag: 'Img',
    uuid: 'junc-cross',
    name: '连接点',
    position: [100, 100],
    offset: [-6, -6],
    size: [12, 12],
    src: VALID_SVG,
    userData: {
      junction: true,
      ellipseData: [{ x: 6, y: 6 }],
      portSize: [12, 12]
    }
  }
  const wWest = makeWire(
    'w-west',
    { targetId: 'src-1', portIndex: 0 },
    { targetId: 'junc-cross', portIndex: 0 }
  )
  const wEast = makeWire(
    'w-east',
    { targetId: 'junc-cross', portIndex: 0 },
    { targetId: 'load-h', portIndex: 0 }
  )
  const wNorth = makeWire(
    'w-north',
    { targetId: 'load-v1', portIndex: 0 },
    { targetId: 'junc-cross', portIndex: 0 }
  )
  const wSouth = makeWire(
    'w-south',
    { targetId: 'junc-cross', portIndex: 0 },
    { targetId: 'load-v2', portIndex: 0 }
  )

  const graphJoined = buildTopologyGraph([
    src,
    loadH,
    loadV1,
    loadV2,
    junction,
    wWest,
    wEast,
    wNorth,
    wSouth
  ])
  const resJoined = evaluateEnergization(graphJoined)
  for (const liveId of [
    'src-1',
    'junc-cross',
    'w-west',
    'w-east',
    'w-north',
    'w-south',
    'load-h',
    'load-v1',
    'load-v2'
  ]) {
    assert.equal(resJoined.energizedUuids.has(liveId), true, `显式连接点接入后 ${liveId} 应带电`)
  }
  assert.equal(resJoined.deEnergizedUuids.size, 0)

  // 隐藏连接点或隐藏导线（visible: false）严格不参与导电
  const hiddenJunction = { ...junction, visible: false }
  const graphHiddenJunc = buildTopologyGraph([
    src,
    loadH,
    loadV1,
    loadV2,
    hiddenJunction,
    wWest,
    wEast,
    wNorth,
    wSouth
  ])
  assert.equal(graphHiddenJunc.conductiveUuids.has('junc-cross'), false)
  const resHiddenJunc = evaluateEnergization(graphHiddenJunc)
  assert.equal(resHiddenJunc.energizedUuids.has('src-1'), true)
  assert.equal(resHiddenJunc.energizedUuids.has('w-west'), true)
  for (const deadId of ['w-east', 'w-north', 'w-south', 'load-h', 'load-v1', 'load-v2']) {
    assert.equal(resHiddenJunc.energizedUuids.has(deadId), false, `隐藏连接点后 ${deadId} 应失电`)
  }
})

test('T1-2 澄江 110kV 真实工程：分列运行、拉开 QF101 Ⅰ段全线失电（风光储零反灌）、合上 QF100 母联转供复电往返', () => {
  const drawing = chengjiangStation()
  const graph = buildTopologyGraph(drawing.children, drawing.project)

  // 严格只识别两路 110kV 进线电源端，排除全部 16 路 35kV/10kV 风光储及负荷接入点
  assert.equal(graph.sourceTier, 'primary')
  assert.deepEqual([...graph.sources].sort(), ['q101-terminal', 'q102-terminal'])
  assert.equal(graph.switches.size, 26)
  assert.equal(graph.switches.get('q101')?.closedPointId, 'q101-closed')
  assert.equal(graph.switches.get('q100')?.closedPointId, 'q100-closed')
  assert.equal(graph.switches.get('q100')?.defaultClosed, false)
  assert.equal(graph.switches.get('q900')?.defaultClosed, false)
  assert.equal(graph.switches.get('q111')?.closedPointId, 't1-hv')

  // 装饰底板与文本读数框严格不在 conductiveUuids 中
  for (const nonConductive of ['t1-panel', 't2-panel', 'meter-panel', 'net-trend', 't1-bar', 'label-title']) {
    assert.equal(graph.conductiveUuids.has(nonConductive), false)
  }

  // 1) 默认分列态：Ⅰ/Ⅱ 段 110/35/10kV 母线与两台三卷主变均带电
  const splitRes = evaluateEnergization(graph)
  assert.equal(splitRes.hasSources, true)
  for (const id of ['b110-1', 'b110-2', 't1', 't2', 'b35-1', 'b35-2', 'b10-1', 'b10-2']) {
    assert.equal(splitRes.energizedUuids.has(id), true, `默认分列态下 ${id} 应带电`)
  }
  assert.equal(splitRes.switchStates.get('q100'), false)
  assert.equal(splitRes.switchStates.get('q900'), false)
  assert.equal(splitRes.deEnergizedUuids.has('q100'), true)
  assert.equal(splitRes.deEnergizedUuids.has('q900'), true)

  // 2) 拉开 1 号进线 QF101（q101 = false）：Ⅰ段全线失电，风光储接入点绝不反灌；Ⅱ段全线保持带电
  const openQf101Res = evaluateEnergization(graph, sw =>
    sw.uuid === 'q101' ? false : sw.defaultClosed
  )
  assert.equal(openQf101Res.energizedUuids.has('q101-terminal'), true)
  assert.equal(openQf101Res.energizedUuids.has('q101-upper'), true, '断路器上口进线仍带电')
  for (const deadSection1 of [
    'q101',
    'q101-lower',
    'b110-1',
    'q111',
    't1',
    'q301',
    'b35-1',
    'q901',
    'b10-1',
    'q311',
    'q311-terminal', // 临江风场接入点
    'q312',
    'q312-terminal', // 江滩光伏接入点
    'q313-terminal', // 钢厂专线接入点
    'q915',
    'q915-terminal'  // 储能一站接入点
  ]) {
    assert.equal(
      openQf101Res.energizedUuids.has(deadSection1),
      false,
      `QF101 分闸后 ${deadSection1} 必须失电且严禁反灌`
    )
    assert.equal(openQf101Res.deEnergizedUuids.has(deadSection1), true)
  }
  for (const liveSection2 of ['q102', 'b110-2', 't2', 'b35-2', 'b10-2', 'q321-terminal', 'q925-terminal']) {
    assert.equal(openQf101Res.energizedUuids.has(liveSection2), true, `Ⅱ段 ${liveSection2} 应保持带电`)
  }

  // 3) 合上 110kV 母联 QF100（q101 = false, q100 = true）：2 号进线经母联转供，Ⅰ段全线恢复带电
  const transferRes = evaluateEnergization(graph, sw => {
    if (sw.uuid === 'q101') return false
    if (sw.uuid === 'q100') return true
    return sw.defaultClosed
  })
  for (const restored of [
    'q100',
    'b110-1',
    'q111',
    't1',
    'q301',
    'b35-1',
    'q901',
    'b10-1',
    'q311-terminal',
    'q312-terminal',
    'q915-terminal'
  ]) {
    assert.equal(transferRes.energizedUuids.has(restored), true, `QF100 合闸转供后 ${restored} 应复电`)
  }
  assert.equal(transferRes.deEnergizedUuids.has('q101'), true, '处于分位本身的 QF101 仍标记为断开')

  // 4) 再次拉开 QF100：Ⅰ段恢复失电
  const reopenTieRes = evaluateEnergization(graph, sw => {
    if (sw.uuid === 'q101') return false
    if (sw.uuid === 'q100') return false
    return sw.defaultClosed
  })
  for (const deadAgain of ['q100', 'b110-1', 't1', 'b35-1', 'b10-1']) {
    assert.equal(reopenTieRes.energizedUuids.has(deadAgain), false)
    assert.equal(reopenTieRes.deEnergizedUuids.has(deadAgain), true)
  }
  assert.equal(
    reopenTieRes.energizedCount + reopenTieRes.deEnergizedUuids.size,
    reopenTieRes.totalConductiveCount
  )
})

test('T1-3 东港多页示范工程（buildDemoMultiPageDrawing）总图与子画面独立拓扑倒闸推演', () => {
  const multiDoc = buildDemoMultiPageDrawing()

  // 第 1 页：主接线总图
  const p1Graph = buildTopologyGraph(multiDoc.pages[0].children, multiDoc.project)
  assert.equal(p1Graph.sourceTier, 'primary')
  assert.deepEqual([...p1Graph.sources].sort(), ['p1-in-tr1', 'p1-in-tr2'])
  assert.equal(p1Graph.conductiveUuids.has('p1-nav-tr1-detail'), false, '下钻卡片 Box 不计入导电图元')

  const p1Default = evaluateEnergization(p1Graph)
  assert.equal(p1Default.energizedUuids.has('p1-bus-a'), true)
  assert.equal(p1Default.energizedUuids.has('p1-bus-b'), true)
  assert.equal(p1Default.energizedUuids.has('p1-out-qf121'), true)
  assert.equal(p1Default.deEnergizedUuids.has('p1-qf100'), true)

  // 拉开 QF101 -> 10kV Ⅰ段母线失电，Ⅱ段保持带电
  const p1Open101 = evaluateEnergization(p1Graph, sw =>
    sw.closedPointId === 'qf101-closed' ? false : sw.defaultClosed
  )
  assert.equal(p1Open101.energizedUuids.has('p1-in-tr1'), true)
  assert.equal(p1Open101.energizedUuids.has('p1-coil-tr1'), true)
  assert.equal(p1Open101.energizedUuids.has('p1-w-tr1-high'), true)
  assert.equal(p1Open101.energizedUuids.has('p1-qf101'), false)
  assert.equal(p1Open101.energizedUuids.has('p1-w-tr1-low'), false)
  assert.equal(p1Open101.energizedUuids.has('p1-bus-a'), false)
  assert.equal(p1Open101.energizedUuids.has('p1-bus-b'), true)

  // 合上母联 QF100 -> Ⅰ段母线经母联转供复电
  const p1Transfer = evaluateEnergization(p1Graph, sw => {
    if (sw.closedPointId === 'qf101-closed') return false
    if (sw.closedPointId === 'qf100-closed') return true
    return sw.defaultClosed
  })
  assert.equal(p1Transfer.energizedUuids.has('p1-qf100'), true)
  assert.equal(p1Transfer.energizedUuids.has('p1-bus-a'), true)
  assert.equal(p1Transfer.energizedUuids.has('p1-w-tr1-low'), true)

  // 第 2 页：1 号主变与馈线细节（验证「储能变流器专线出线」绝不误判为微网电源反灌）
  const p2Graph = buildTopologyGraph(multiDoc.pages[1].children, multiDoc.project)
  assert.deepEqual([...p2Graph.sources], ['p2-in-tr1'])
  const p2Open101 = evaluateEnergization(p2Graph, sw =>
    sw.uuid === 'p2-qf101' ? false : sw.defaultClosed
  )
  assert.equal(p2Open101.energizedUuids.has('p2-bus-a'), false)
  assert.equal(p2Open101.energizedUuids.has('p2-out-qf111'), false)
  assert.equal(p2Open101.energizedUuids.has('p2-out-qf112'), false)
})

test('T1-4 零测点纯内置图元网（含单口刀闸/接地刀闸/避雷器/接地）+ 双源环网防死循环 + 微网回退 + 无电源图', () => {
  // 1) 纯内置图元 0 测点 0 绑定：电源 -> 断路器1 -> 母线 -> 两卷变 -> 刀闸(单口) -> 负荷，附母线挂载接地刀闸与避雷器
  const powerSrc = makeBuiltinJson('电源', 'bi-src')
  const cb1 = makeBuiltinJson('断路器1', 'bi-cb1')
  const mainBus = makeBus('bi-bus', '母线')
  const xfmr = makeBuiltinJson('两卷变', 'bi-xfmr')
  const disconnector = makeBuiltinJson('刀闸', 'bi-qs') // 内置刀闸为 1 端口旧版图元
  const load = makeBuiltinJson('负荷', 'bi-load')
  const earthingSw = makeBuiltinJson('接地刀闸', 'bi-es')
  const arrester = makeBuiltinJson('避雷器', 'bi-moa')
  const ground = makeBuiltinJson('接地', 'bi-gnd')
  const isolatedLoad = makeBuiltinJson('负荷', 'bi-isolated-load')

  assert.equal(disconnector.userData.ellipseData.length, 1, '验证实仓内置刀闸确为单端口图元')
  assert.equal(earthingSw.userData.ellipseData.length, 1)

  const children = [
    powerSrc,
    cb1,
    mainBus,
    xfmr,
    disconnector,
    load,
    earthingSw,
    arrester,
    ground,
    isolatedLoad,
    makeWire('w-src-cb', { targetId: 'bi-src', portIndex: 1 }, { targetId: 'bi-cb1', portIndex: 1 }),
    makeWire(
      'w-cb-bus',
      { targetId: 'bi-cb1', portIndex: 0 },
      { targetId: 'bi-bus', segmentIndex: 0, ratio: 0.2 }
    ),
    makeWire(
      'w-bus-xfmr',
      { targetId: 'bi-bus', segmentIndex: 0, ratio: 0.5 },
      { targetId: 'bi-xfmr', portIndex: 0 }
    ),
    // 单口刀闸串联在两卷变低压口与负荷之间（两根导线同时挂在 portIndex = 0）
    makeWire('w-xfmr-qs', { targetId: 'bi-xfmr', portIndex: 1 }, { targetId: 'bi-qs', portIndex: 0 }),
    makeWire('w-qs-load', { targetId: 'bi-qs', portIndex: 0 }, { targetId: 'bi-load', portIndex: 0 }),
    // 母线挂载接地刀闸与避雷器
    makeWire(
      'w-bus-es',
      { targetId: 'bi-bus', segmentIndex: 0, ratio: 0.8 },
      { targetId: 'bi-es', portIndex: 0 }
    ),
    makeWire(
      'w-bus-moa',
      { targetId: 'bi-bus', segmentIndex: 0, ratio: 0.9 },
      { targetId: 'bi-moa', portIndex: 0 }
    ),
    // 同一个「接地」图元端口同时挂了带电母线引线与另一独立死负荷引线 —— 严禁经地网反向串电！
    makeWire(
      'w-bus-gnd',
      { targetId: 'bi-bus', segmentIndex: 0, ratio: 0.95 },
      { targetId: 'bi-gnd', portIndex: 0 }
    ),
    makeWire(
      'w-gnd-other',
      { targetId: 'bi-gnd', portIndex: 0 },
      { targetId: 'bi-isolated-load', portIndex: 0 }
    )
  ]

  const zeroPtGraph = buildTopologyGraph(children)
  assert.equal(zeroPtGraph.sourceTier, 'primary')
  assert.deepEqual([...zeroPtGraph.sources], ['bi-src'])
  assert.equal(zeroPtGraph.switches.get('bi-cb1')?.defaultClosed, true)
  assert.equal(zeroPtGraph.switches.get('bi-qs')?.defaultClosed, true)
  assert.equal(zeroPtGraph.switches.get('bi-es')?.defaultClosed, false, '接地刀闸默认必须分闸')
  assert.equal(zeroPtGraph.switches.get('bi-es')?.isGroundingSwitch, true)

  // 默认态：断路器1与刀闸默认合位 -> 全链路导通至负荷；接地刀闸默认分位；同接地端子绝不串电给 isolatedLoad
  const resDefault = evaluateEnergization(zeroPtGraph)
  for (const liveId of ['bi-src', 'bi-cb1', 'bi-bus', 'bi-xfmr', 'bi-qs', 'bi-load', 'bi-moa']) {
    assert.equal(resDefault.energizedUuids.has(liveId), true, `默认合位下 ${liveId} 应带电`)
  }
  assert.equal(resDefault.deEnergizedUuids.has('bi-es'), true)
  assert.equal(resDefault.energizedUuids.has('w-gnd-other'), false, '接地端子严禁向另一导线反向串电')
  assert.equal(resDefault.energizedUuids.has('bi-isolated-load'), false)

  // 拉开单口刀闸 bi-qs：上游两卷变与进线保持带电，刀闸本体、下游出线与负荷严格失电
  const resOpenQs = evaluateEnergization(zeroPtGraph, sw =>
    sw.uuid === 'bi-qs' ? false : sw.defaultClosed
  )
  assert.equal(resOpenQs.energizedUuids.has('bi-xfmr'), true)
  assert.equal(resOpenQs.energizedUuids.has('w-xfmr-qs'), true)
  assert.equal(resOpenQs.energizedUuids.has('bi-qs'), false, '单口刀闸分闸应标记自身断开')
  assert.equal(resOpenQs.energizedUuids.has('w-qs-load'), false, '单口刀闸分闸必须彻底阻断下游传导')
  assert.equal(resOpenQs.energizedUuids.has('bi-load'), false)

  // 拉开断路器1使母线失电，再合上接地刀闸 bi-es（停电挂地线检修）—— 接地刀闸绝不能误当电源点亮母线！
  const resEarthingClosed = evaluateEnergization(zeroPtGraph, sw => {
    if (sw.uuid === 'bi-cb1') return false
    if (sw.uuid === 'bi-es') return true
    return sw.defaultClosed
  })
  assert.equal(resEarthingClosed.energizedUuids.has('bi-src'), true)
  assert.equal(resEarthingClosed.energizedUuids.has('w-src-cb'), true)
  for (const deadId of ['bi-cb1', 'bi-bus', 'bi-es', 'bi-xfmr', 'bi-qs', 'bi-load', 'bi-moa']) {
    assert.equal(
      resEarthingClosed.energizedUuids.has(deadId),
      false,
      `停电母线合上接地刀闸后 ${deadId} 严禁反送带电`
    )
  }

  // 2) 双电源 + 四段环形母线回路：BFS 防死循环、单源退出仍带电、双源退出全失电
  const ringChildren = [
    makeImg('s1', '电源1', 1),
    makeImg('s2', '电源2', 1),
    makeImg('sw-s1', '进线断路器1', 2, { widget: 'breaker' }),
    makeImg('sw-s2', '进线断路器2', 2, { widget: 'breaker' }),
    makeBus('rb-1', '环母1'),
    makeBus('rb-2', '环母2'),
    makeBus('rb-3', '环母3'),
    makeBus('rb-4', '环母4'),
    makeWire('rw-s1-a', { targetId: 's1', portIndex: 0 }, { targetId: 'sw-s1', portIndex: 0 }),
    makeWire(
      'rw-s1-b',
      { targetId: 'sw-s1', portIndex: 1 },
      { targetId: 'rb-1', segmentIndex: 0, ratio: 0.5 }
    ),
    makeWire('rw-s2-a', { targetId: 's2', portIndex: 0 }, { targetId: 'sw-s2', portIndex: 0 }),
    makeWire(
      'rw-s2-b',
      { targetId: 'sw-s2', portIndex: 1 },
      { targetId: 'rb-3', segmentIndex: 0, ratio: 0.5 }
    ),
    makeWire(
      'rw-12',
      { targetId: 'rb-1', segmentIndex: 0, ratio: 0.9 },
      { targetId: 'rb-2', segmentIndex: 0, ratio: 0.1 }
    ),
    makeWire(
      'rw-23',
      { targetId: 'rb-2', segmentIndex: 0, ratio: 0.9 },
      { targetId: 'rb-3', segmentIndex: 0, ratio: 0.1 }
    ),
    makeWire(
      'rw-34',
      { targetId: 'rb-3', segmentIndex: 0, ratio: 0.9 },
      { targetId: 'rb-4', segmentIndex: 0, ratio: 0.1 }
    ),
    makeWire(
      'rw-41',
      { targetId: 'rb-4', segmentIndex: 0, ratio: 0.9 },
      { targetId: 'rb-1', segmentIndex: 0, ratio: 0.1 }
    )
  ]
  const ringGraph = buildTopologyGraph(ringChildren)
  const ringBoth = evaluateEnergization(ringGraph)
  for (const b of ['rb-1', 'rb-2', 'rb-3', 'rb-4']) {
    assert.equal(ringBoth.energizedUuids.has(b), true)
  }
  const ringOneSource = evaluateEnergization(ringGraph, sw => sw.uuid !== 'sw-s1')
  for (const b of ['rb-1', 'rb-2', 'rb-3', 'rb-4']) {
    assert.equal(ringOneSource.energizedUuids.has(b), true, '环网断单路电源后仍应全环带电')
  }
  const ringNoSource = evaluateEnergization(ringGraph, () => false)
  for (const b of ['rb-1', 'rb-2', 'rb-3', 'rb-4']) {
    assert.equal(ringNoSource.energizedUuids.has(b), false, '环网断双路电源后必须全环失电')
  }

  // 3) 二级微网回退源：真实 renewableStation 光储充站开箱可玩，切光风储三路开关后母线与充电桩失电
  const microDoc = renewableStation()
  const microGraph = buildTopologyGraph(microDoc.children, microDoc.project)
  assert.equal(microGraph.sourceTier, 'microgrid')
  assert.ok(microGraph.sources.has('pv-source'))
  assert.ok(microGraph.sources.has('wt-unit'))
  assert.ok(microGraph.sources.has('ess-source'))
  const microLive = evaluateEnergization(microGraph)
  assert.equal(microLive.energizedUuids.has('lv-bus'), true)
  assert.equal(microLive.energizedUuids.has('ev-unit'), true)
  const microIslandDead = evaluateEnergization(
    microGraph,
    sw => !['qf11', 'qf12', 'qf13'].includes(sw.uuid)
  )
  assert.equal(microIslandDead.energizedUuids.has('lv-bus'), false)
  assert.equal(microIslandDead.energizedUuids.has('ev-unit'), false)

  // 4) 无电源空白图纸与换热站水务工艺图：严格返回 sourceTier === 'none', hasSources === false
  const emptyGraph = buildTopologyGraph([])
  const emptyRes = evaluateEnergization(emptyGraph)
  assert.equal(emptyGraph.sourceTier, 'none')
  assert.equal(emptyRes.hasSources, false)
  assert.equal(emptyRes.sourceCount, 0)

  const heatDoc = heatStationDrawing()
  const heatGraph = buildTopologyGraph(heatDoc.children, heatDoc.project)
  const heatRes = evaluateEnergization(heatGraph)
  assert.equal(heatGraph.sourceTier, 'none')
  assert.equal(heatRes.hasSources, false)
  assert.equal(heatRes.energizedCount, 0)

  // 5) 多折段母线（segmentIndex=0 与 segmentIndex=1 等电位）及嵌套 Group 组内设备导通
  const lBus = {
    tag: 'Line',
    uuid: 'l-bus',
    name: 'L型多段母线',
    position: [0, 0],
    points: [
      [0, 0],
      [200, 0],
      [200, 150]
    ],
    userData: { role: 'busbar' }
  }
  const nestedBayGroup = {
    tag: 'Group',
    uuid: 'grp-bay',
    name: '馈线间隔组合',
    position: [0, 0],
    children: [
      makeImg('grp-sw', '组合内断路器', 2, { widget: 'breaker' }),
      makeImg('grp-load', '组合内负荷', 1),
      makeWire(
        'grp-w1',
        { targetId: 'l-bus', segmentIndex: 1, ratio: 0.8 },
        { targetId: 'grp-sw', portIndex: 0 }
      ),
      makeWire('grp-w2', { targetId: 'grp-sw', portIndex: 1 }, { targetId: 'grp-load', portIndex: 0 })
    ]
  }
  const multiSegGraph = buildTopologyGraph([
    makeImg('l-src', '进线电源', 1),
    lBus,
    makeWire(
      'l-w-in',
      { targetId: 'l-src', portIndex: 0 },
      { targetId: 'l-bus', segmentIndex: 0, ratio: 0.2 }
    ),
    nestedBayGroup
  ])
  const multiSegLive = evaluateEnergization(multiSegGraph)
  assert.equal(multiSegLive.energizedUuids.has('l-bus'), true)
  assert.equal(multiSegLive.energizedUuids.has('grp-sw'), true)
  assert.equal(multiSegLive.energizedUuids.has('grp-load'), true)
})

test('T1-5 userData.topologyRole 显式覆盖、normalizeDocument 非法角色诊断拦截与旧工程导出零脏字段', () => {
  const baseProject = emptyProject('拓扑角色校验工程')

  // 1) 显式 topologyRole 覆盖默认推断：将普通单口符号设为 source，将两口设备设为 switch(defaultClosed: false)，将三口设备设为 isolate
  const validDoc = normalizeDocument({
    schemaVersion: 2,
    project: baseProject,
    children: [
      makeImg('custom-src', '自定义馈入点', 1, {
        topologyRole: { role: 'source' }
      }),
      makeImg('custom-sw', '自定义阀门', 2, {
        topologyRole: { role: 'switch', defaultClosed: false }
      }),
      makeImg('custom-iso', '自定义光耦隔离器', 2, {
        topologyRole: { role: 'isolate' }
      }),
      makeImg('custom-load', '末端设备', 1, {
        topologyRole: { role: 'passthrough' }
      }),
      makeWire('cw-1', { targetId: 'custom-src', portIndex: 0 }, { targetId: 'custom-sw', portIndex: 0 }),
      makeWire('cw-2', { targetId: 'custom-sw', portIndex: 1 }, { targetId: 'custom-iso', portIndex: 0 }),
      makeWire('cw-3', { targetId: 'custom-iso', portIndex: 1 }, { targetId: 'custom-load', portIndex: 0 })
    ]
  })

  const customGraph = buildTopologyGraph(validDoc.children, validDoc.project)
  assert.equal(customGraph.sourceTier, 'explicit')
  assert.deepEqual([...customGraph.sources], ['custom-src'])
  assert.equal(customGraph.switches.get('custom-sw')?.autoDetected, false)
  assert.equal(customGraph.switches.get('custom-sw')?.defaultClosed, false)

  // 默认 custom-sw 为 false -> cw-2 失电；合上 custom-sw 后导通至 custom-iso 端口 0，但被 isolate 阻断不传给 cw-3/custom-load
  const resClosedFalse = evaluateEnergization(customGraph)
  assert.equal(resClosedFalse.energizedUuids.has('cw-1'), true)
  assert.equal(resClosedFalse.energizedUuids.has('cw-2'), false)

  const resClosedTrue = evaluateEnergization(customGraph, () => true)
  assert.equal(resClosedTrue.energizedUuids.has('custom-sw'), true)
  assert.equal(resClosedTrue.energizedUuids.has('cw-2'), true)
  assert.equal(resClosedTrue.energizedUuids.has('custom-iso'), true)
  assert.equal(resClosedTrue.energizedUuids.has('cw-3'), false, '显式 isolate 严禁跨端口传电')
  assert.equal(resClosedTrue.energizedUuids.has('custom-load'), false)

  // 2) 非法 topologyRole 在 normalizeDocument 中精准抛 ImportDiagnosticError
  const invalidPayloads = [
    { payload: 'source', expectedCode: 'EXPECTED_OBJECT' },
    { payload: null, expectedCode: 'EXPECTED_OBJECT' },
    { payload: ['source'], expectedCode: 'EXPECTED_OBJECT' },
    { payload: {}, expectedCode: 'INVALID_TOPOLOGY_ROLE' },
    { payload: { role: 'generator' }, expectedCode: 'INVALID_TOPOLOGY_ROLE' },
    { payload: { role: 123 }, expectedCode: 'INVALID_TOPOLOGY_ROLE' },
    { payload: { role: 'switch', defaultClosed: 'yes' }, expectedCode: 'INVALID_TOPOLOGY_DEFAULT_CLOSED' },
    { payload: { role: 'switch', defaultClosed: 1 }, expectedCode: 'INVALID_TOPOLOGY_DEFAULT_CLOSED' },
    { payload: { role: 'source', extraField: true }, expectedCode: 'UNKNOWN_FIELD' }
  ]

  for (const { payload, expectedCode } of invalidPayloads) {
    assert.throws(
      () =>
        normalizeDocument({
          schemaVersion: 2,
          project: baseProject,
          children: [makeImg('bad-role-img', '坏角色图元', 1, { topologyRole: payload })]
        }),
      err =>
        isImportDiagnosticError(err) &&
        err.issues.some(
          issue =>
            issue.code === expectedCode &&
            issue.path.startsWith('children[0].userData.topologyRole')
        ),
      `非法 topologyRole ${JSON.stringify(payload)} 应报 ${expectedCode}`
    )
  }

  // 3) 旧工程（澄江 110kV、东港单页、东港多页）归一化与 JSON 序列化后 100% 零 topologyRole 脏字段
  for (const legacyDrawing of [chengjiangStation(), stationExample(), buildDemoMultiPageDrawing()]) {
    const normalized = normalizeDocument(legacyDrawing)
    const serialized = JSON.stringify(normalized)
    assert.equal(
      serialized.includes('topologyRole'),
      false,
      `未显式配置 topologyRole 的工程「${legacyDrawing.project.name}」严禁写入脏字段`
    )
  }
})

test('T1-6 性能压测：1,200 图元网状电网单次 evaluateEnergization 耗时严格 < 2ms', () => {
  // 构造 1,200 个导电图元的多环网状电网：
  // 80 条分段母线 + 4 个主电源 + 156 个分段/联络断路器 + 160 个变压器与负荷 + 800 条导线 = 1,200 个导电图元
  const children = []
  const BUS_COUNT = 80
  for (let b = 0; b < BUS_COUNT; b++) {
    children.push(makeBus(`perf-bus-${b}`, `母线-${b}`, [(b % 10) * 240, Math.floor(b / 10) * 180], 180))
  }

  // 4 路主电源接入四角母线
  const cornerBuses = [0, 9, 70, 79]
  for (let s = 0; s < 4; s++) {
    children.push(makeImg(`perf-src-${s}`, `${s + 1}号系统电源`, 1))
  }

  // 156 台网格联络/分段断路器（含纵横环网联络）
  const SW_COUNT = 156
  for (let k = 0; k < SW_COUNT; k++) {
    children.push(
      makeImg(`perf-sw-${k}`, `网格断路器-${k}`, 2, {
        widget: 'breaker'
      })
    )
  }

  // 160 台变压器/负荷节点
  const DEV_COUNT = 160
  for (let d = 0; d < DEV_COUNT; d++) {
    children.push(makeImg(`perf-dev-${d}`, d % 2 === 0 ? `配变-${d}` : `馈线负荷-${d}`, 2))
  }

  let wireIdx = 0
  // 4 根电源进线
  for (let s = 0; s < 4; s++) {
    children.push(
      makeWire(
        `perf-wire-${wireIdx++}`,
        { targetId: `perf-src-${s}`, portIndex: 0 },
        { targetId: `perf-bus-${cornerBuses[s]}`, segmentIndex: 0, ratio: 0.1 }
      )
    )
  }

  // 156 * 2 = 312 根开关两侧连接导线，将 80 条母线编织为高连通环网
  for (let k = 0; k < SW_COUNT; k++) {
    const busA = k % BUS_COUNT
    const busB = (k < 80 ? (k + 1) % BUS_COUNT : (k * 7 + 10) % BUS_COUNT)
    children.push(
      makeWire(
        `perf-wire-${wireIdx++}`,
        { targetId: `perf-bus-${busA}`, segmentIndex: 0, ratio: 0.3 },
        { targetId: `perf-sw-${k}`, portIndex: 0 }
      )
    )
    children.push(
      makeWire(
        `perf-wire-${wireIdx++}`,
        { targetId: `perf-sw-${k}`, portIndex: 1 },
        { targetId: `perf-bus-${busB}`, segmentIndex: 0, ratio: 0.7 }
      )
    )
  }

  // 160 * 2 = 320 根配变/负荷支路导线
  for (let d = 0; d < DEV_COUNT; d++) {
    const busA = d % BUS_COUNT
    const busB = (d + 3) % BUS_COUNT
    children.push(
      makeWire(
        `perf-wire-${wireIdx++}`,
        { targetId: `perf-bus-${busA}`, segmentIndex: 0, ratio: 0.5 },
        { targetId: `perf-dev-${d}`, portIndex: 0 }
      )
    )
    children.push(
      makeWire(
        `perf-wire-${wireIdx++}`,
        { targetId: `perf-dev-${d}`, portIndex: 1 },
        { targetId: `perf-bus-${busB}`, segmentIndex: 0, ratio: 0.5 }
      )
    )
  }

  // 补齐至恰好 800 根导线（总导电图元 = 80 + 4 + 156 + 160 + 800 = 1,200）
  while (wireIdx < 800) {
    const busId = wireIdx % BUS_COUNT
    children.push(
      makeWire(
        `perf-wire-${wireIdx++}`,
        { targetId: `perf-bus-${busId}`, segmentIndex: 0, ratio: (wireIdx % 9) / 10 },
        undefined
      )
    )
  }

  assert.equal(children.length, 1200)
  const graph = buildTopologyGraph(children)
  assert.equal(graph.conductiveUuids.size, 1200)
  assert.equal(graph.sources.size, 4)
  assert.equal(graph.switches.size, 156)

  // JIT 预热 5 次后实测 50 轮不同倒闸组合下的单次推演耗时
  for (let w = 0; w < 5; w++) {
    evaluateEnergization(graph, sw => !sw.uuid.endsWith(String(w)))
  }

  const ROUNDS = 50
  let totalMs = 0
  let maxSingleMs = 0
  let lastResult = null
  for (let r = 0; r < ROUNDS; r++) {
    const mod = (r % 7) + 2
    const t0 = performance.now()
    lastResult = evaluateEnergization(graph, sw => {
      const n = Number(sw.uuid.slice(8))
      return n % mod !== 0
    })
    const dt = performance.now() - t0
    totalMs += dt
    if (dt > maxSingleMs) maxSingleMs = dt
  }
  const avgMs = totalMs / ROUNDS

  assert.ok(lastResult.energizedCount > 0)
  assert.equal(lastResult.totalConductiveCount, 1200)
  assert.ok(
    avgMs < 2 && maxSingleMs < 2,
    `1,200 图元单次 evaluateEnergization 耗时需 < 2ms，实测 avg=${avgMs.toFixed(3)}ms, max=${maxSingleMs.toFixed(3)}ms`
  )
})
