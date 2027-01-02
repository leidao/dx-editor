import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let Group, Img, Line, Vector2
let separateParallelWireLanes, resolveRoutingConfig, DEFAULT_ROUTING_CONFIG
let syncWireJumpArcs, syncWireConnections
let LocateHighlightLayer, EditorView, ToolDrawWire
let normalizeDocument, emptyProject, chengjiangStation

before(async () => {
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        measureText: () => ({ width: 20 }),
        save() {},
        restore() {}
      })
    })
  }
  globalThis.Image = class {
    src = ''
    onload = null
    onerror = null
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
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  ;({ Group, Img, Line, Vector2 } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({
    separateParallelWireLanes,
    resolveRoutingConfig,
    DEFAULT_ROUTING_CONFIG
  } = await server.ssrLoadModule('/src/core/topology/parallelLanes.ts'))
  ;({ syncWireJumpArcs } = await server.ssrLoadModule('/src/shared/wireRouting.ts'))
  ;({ syncWireConnections } = await server.ssrLoadModule('/src/shared/wireConnections.ts'))
  ;({ LocateHighlightLayer } = await server.ssrLoadModule('/src/dxEditor/selector/locateHighlightLayer.ts'))
  ;({ EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ default: ToolDrawWire } = await server.ssrLoadModule('/src/dxEditor/tools/drawWire.ts'))
  ;({ normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts'))
  ;({ emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
})

after(() => server?.close())

const SVG_ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#254F82"/></svg>')

function makeWire(uuid, points, connections = {}, extra = {}) {
  return new Line({
    uuid,
    name: extra.name ?? uuid,
    points,
    position: extra.position ?? [0, 0],
    style: { lineWidth: 2, strokeStyle: '#254F82', ...(extra.style ?? {}) },
    userData: { role: 'wire', connections, ...(extra.userData ?? {}) }
  })
}

function exitDir(a, b) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)
  assert.ok(len > 1e-4, '引出段长度应大于 0')
  return [Math.round(dx / len), Math.round(dy / len)]
}

test('DX-20261222-01: 水平/垂直共线重叠（含 <=2px 容差）按确定性中心对称分离并保持首尾锚点与引出方向不变', () => {
  // 两条 Z 型正交连线，中间水平段分别位于 y=100 与 y=101.5（在 <=2px 容差内）
  const inputs = [
    { id: 'w-b', netId: 2, order: 1, points: [[20, 0], [20, 101.5], [180, 101.5], [180, 200]] },
    { id: 'w-a', netId: 1, order: 0, points: [[0, 0], [0, 100], [200, 100], [200, 200]] }
  ]
  const res1 = separateParallelWireLanes(inputs, { separateParallelConnectors: true, parallelLaneSpacing: 10 })
  // 输入顺序颠倒后，结果必须 100% 确定一致（防拖拽抖动与顺序翻转）
  const res2 = separateParallelWireLanes([inputs[1], inputs[0]], { separateParallelConnectors: true, parallelLaneSpacing: 10 })

  assert.equal(res1.degraded, false)
  assert.equal(res1.groupCount, 1)
  assert.equal(res1.shiftedWireCount, 2)

  const pA = res1.routedPointsById.get('w-a')
  const pB = res1.routedPointsById.get('w-b')
  assert.deepEqual(pA, res2.routedPointsById.get('w-a'))
  assert.deepEqual(pB, res2.routedPointsById.get('w-b'))

  // 基准中心 y = (100 + 101.5) / 2 = 100.75，中心对称偏移 -5 / +5 => 95.75 与 105.75，恰好相距 10px
  assert.ok(Math.abs(pA[1][1] - 95.75) < 1e-5)
  assert.ok(Math.abs(pB[1][1] - 105.75) < 1e-5)
  assert.ok(Math.abs((pB[1][1] - pA[1][1]) - 10) < 1e-5)

  // 严格保持首尾锚点坐标与引出/进入方向不变
  assert.deepEqual(pA[0], [0, 0])
  assert.deepEqual(pA.at(-1), [200, 200])
  assert.deepEqual(exitDir(pA[0], pA[1]), [0, 1])
  assert.deepEqual(exitDir(pA.at(-2), pA.at(-1)), [0, 1])

  assert.deepEqual(pB[0], [20, 0])
  assert.deepEqual(pB.at(-1), [180, 200])
  assert.deepEqual(exitDir(pB[0], pB[1]), [0, 1])
  assert.deepEqual(exitDir(pB.at(-2), pB.at(-1)), [0, 1])

  // 2 点纯直线重叠：通过短桩让道分离，且首尾锚点与引出方向完全不变
  const straight = separateParallelWireLanes([
    { id: 's1', netId: 1, order: 0, points: [[100, 200], [400, 200]] },
    { id: 's2', netId: 2, order: 1, points: [[120, 200], [380, 200]] }
  ], { parallelLaneSpacing: 12 })
  const s1 = straight.routedPointsById.get('s1')
  const s2 = straight.routedPointsById.get('s2')
  assert.ok(s1 && s2)
  assert.deepEqual(s1[0], [100, 200])
  assert.deepEqual(s1.at(-1), [400, 200])
  assert.deepEqual(exitDir(s1[0], s1[1]), [1, 0])
  assert.deepEqual(exitDir(s1.at(-2), s1.at(-1)), [1, 0])
  assert.ok(Math.abs(s1[2][1] - 194) < 1e-5)
  assert.ok(Math.abs(s2[2][1] - 206) < 1e-5)
})

test('DX-20261222-01: 共享真实电气连接点或显式合并分支不分离；同母线不同挂点并联出线允许分离', () => {
  // 共享同一设备端口/连接点 -> 不分离
  const sharedPin = separateParallelWireLanes([
    { id: 'a', netId: 1, order: 0, points: [[0, 100], [200, 100]], startAnchorKey: 'img:j1:0' },
    { id: 'b', netId: 1, order: 1, points: [[0, 100], [160, 100]], startAnchorKey: 'img:j1:0' }
  ])
  assert.equal(sharedPin.groupCount, 0)
  assert.equal(sharedPin.routedPointsById.size, 0)

  // 同网且无母线不同挂点标记 -> 不分离
  const sameNet = separateParallelWireLanes([
    { id: 'a', netId: 7, order: 0, points: [[0, 100], [200, 100]] },
    { id: 'b', netId: 7, order: 1, points: [[20, 100], [180, 100]] }
  ])
  assert.equal(sameNet.groupCount, 0)

  // 挂在同一母线不同位置（不同 ratio）的两条并联出线 -> 允许分离
  const busFeeders = separateParallelWireLanes([
    { id: 'f1', netId: 3, order: 0, points: [[40, 0], [40, 120], [240, 120], [240, 220]], startAnchorKey: 'bus:b1:0:1000' },
    { id: 'f2', netId: 3, order: 1, points: [[80, 0], [80, 120], [200, 120], [200, 220]], startAnchorKey: 'bus:b1:0:3000' }
  ], { parallelLaneSpacing: 10 })
  assert.equal(busFeeders.groupCount, 1)
  assert.equal(busFeeders.shiftedWireCount, 2)
})

test('DX-20261222-01: 超过 maxLaneEdges 上限时走廊宽度按上限封顶，绝不无限发散', () => {
  const inputs = Array.from({ length: 14 }, (_, i) => ({
    id: `w-${String(i).padStart(2, '0')}`,
    netId: i + 1,
    order: i,
    points: [[0, 200], [300, 200]]
  }))
  const res = separateParallelWireLanes(inputs, {
    separateParallelConnectors: true,
    parallelLaneSpacing: 10,
    maxLaneEdges: 6
  })
  assert.equal(res.degraded, false)
  assert.equal(res.groupCount, 1)
  const maxHalfCorridor = ((6 - 1) / 2) * 10 // 25px
  const mids = inputs.map(item => {
    const routed = res.routedPointsById.get(item.id)
    return routed ? routed[2][1] : 200
  })
  for (const y of mids) {
    assert.ok(Math.abs(y - 200) <= maxHalfCorridor + 1e-5, `偏移 ${y - 200} 不应超过上限 ${maxHalfCorridor}`)
  }
  assert.ok(Math.abs(Math.max(...mids) - Math.min(...mids) - 50) < 1e-4, '总走廊宽度应严格封顶在 (maxLaneEdges-1)*spacing')
})

test('DX-20261222-01: 与跳弧（DX-20261221-01）像素级协同，且关闭开关可立即还原且不污染 JSON', () => {
  const root = new Group()
  const h1 = makeWire('h1', [[80, 200], [420, 200]])
  const h2 = makeWire('h2', [[100, 200], [400, 200]])
  const vCross = makeWire('vCross', [[250, 100], [250, 300]])
  root.add(h1, h2, vCross)

  const jsonBefore = root.toJSON()

  // 开启通道分离（spacing = 12 => h1 在 y=194, h2 在 y=206）
  const separated = syncWireJumpArcs(root, { separateParallelConnectors: true, parallelLaneSpacing: 12 })
  assert.equal(separated.parallelLanes.groupCount, 1)
  assert.equal(separated.crossings.length, 2, '垂直交叉线应与分离后的两条平行线各形成 1 个交点')

  const crossingYs = separated.crossings.map(c => c.worldPoint[1]).sort((a, b) => a - b)
  assert.ok(Math.abs(crossingYs[0] - 194) < 1e-4, `第一条交点应位于分离后 y=194，实测 ${crossingYs[0]}`)
  assert.ok(Math.abs(crossingYs[1] - 206) < 1e-4, `第二条交点应位于分离后 y=206，实测 ${crossingYs[1]}`)
  assert.ok(vCross.getJumpArcs().length >= 1, '垂直线应基于分离后交点生成跳弧')
  assert.ok(h1.getRoutedPoints() && h2.getRoutedPoints())

  // JSON 序列化绝不被瞬态路由折线或跳弧污染
  assert.deepEqual(root.toJSON(), jsonBefore)

  // 关闭开关立即恢复原始共线状态
  const disabled = syncWireJumpArcs(root, { separateParallelConnectors: false })
  assert.equal(disabled.parallelLanes.degradeReason, 'disabled')
  assert.equal(h1.getRoutedPoints(), undefined)
  assert.equal(h2.getRoutedPoints(), undefined)
  for (const c of disabled.crossings) {
    assert.ok(Math.abs(c.worldPoint[1] - 200) < 1e-4, '关闭开关后交点应还原回 y=200')
  }
})

test('DX-20261222-01: 交互态 16ms 帧预算与规模阈值降级保护，结束后自动恢复完整车道分离', () => {
  const inputs = [
    { id: 'w1', netId: 1, order: 0, points: [[0, 100], [300, 100]] },
    { id: 'w2', netId: 2, order: 1, points: [[20, 100], [280, 100]] }
  ]

  // 1. 模拟超 16ms 帧预算
  let tick = 0
  const slowClock = () => {
    const val = tick
    tick += 20
    return val
  }
  const budgetDegraded = separateParallelWireLanes(inputs, {
    interactive: true,
    frameBudgetMs: 16,
    now: slowClock
  })
  assert.equal(budgetDegraded.degraded, true)
  assert.equal(budgetDegraded.degradeReason, 'frame_budget')
  assert.equal(budgetDegraded.routedPointsById.size, 0)

  // 2. 模拟活跃正交连线超过交互降级阈值
  const manyWires = Array.from({ length: 12 }, (_, i) => ({
    id: `m-${i}`,
    netId: i + 1,
    order: i,
    points: [[0, 100 + (i % 2) * 50], [200, 100 + (i % 2) * 50]]
  }))
  const thresholdDegraded = separateParallelWireLanes(manyWires, {
    interactive: true,
    degradeWireThreshold: 8
  })
  assert.equal(thresholdDegraded.degraded, true)
  assert.equal(thresholdDegraded.degradeReason, 'wire_threshold')
  assert.equal(thresholdDegraded.routedPointsById.size, 0)

  // 3. 拖拽/缩放结束后（interactive: false）自动补齐终态平行车道分离
  const recovered = separateParallelWireLanes(manyWires, {
    interactive: false,
    degradeWireThreshold: 8,
    parallelLaneSpacing: 10
  })
  assert.equal(recovered.degraded, false)
  assert.equal(recovered.groupCount, 2)
  assert.equal(recovered.shiftedWireCount, 12)
})

test('DX-20261222-01: 旧格式工程无 routing 字段无缝兼容，非法 routing 配置被沙箱拦截，澄江案例零扰动', () => {
  // 旧工程无 routing 字段 -> 回退默认配置
  const legacyDoc = normalizeDocument({
    schemaVersion: 2,
    project: emptyProject('旧工程'),
    children: []
  })
  assert.equal(legacyDoc.project.routing, undefined)
  assert.deepEqual(resolveRoutingConfig(legacyDoc.project.routing), DEFAULT_ROUTING_CONFIG)

  // 携带合法 routing 字段的工程完整保留
  const withRouting = normalizeDocument({
    schemaVersion: 2,
    project: {
      ...emptyProject('自定义路由工程'),
      routing: { separateParallelConnectors: false, parallelLaneSpacing: 14, maxLaneEdges: 6 }
    },
    children: []
  })
  assert.deepEqual(withRouting.project.routing, {
    separateParallelConnectors: false,
    parallelLaneSpacing: 14,
    maxLaneEdges: 6
  })

  // 非法 routing 参数被拒绝
  assert.throws(() => normalizeDocument({
    schemaVersion: 2,
    project: { ...emptyProject(), routing: { parallelLaneSpacing: -5 } },
    children: []
  }), /车道间距/)
  assert.throws(() => normalizeDocument({
    schemaVersion: 2,
    project: { ...emptyProject(), routing: { maxLaneEdges: 99 } },
    children: []
  }), /上限/)
  assert.throws(() => normalizeDocument({
    schemaVersion: 2,
    project: { ...emptyProject(), routing: { evil: 1 } },
    children: []
  }), /不支持的字段/)

  // 澄江枢纽站默认案例在开启通道分离后零非预期扰动
  const cj = chengjiangStation()
  const root = new Group()
  for (const child of cj.children) {
    if (child.tag === 'Line') {
      root.add(new Line(child))
    } else if (child.tag === 'Img') {
      root.add(new Img({ ...child, src: SVG_ICON }))
    }
  }
  syncWireConnections(root)
  const cjRes = syncWireJumpArcs(root, { separateParallelConnectors: true })
  assert.equal(cjRes.parallelLanes.groupCount, 0, '澄江枢纽站既有布线本身无共线重叠，开启通道分离不应破坏原布局')
})

test('LocateHighlightLayer 自动清理临时高亮并在 destroy 时释放定时器', async () => {
  let skyRenders = 0
  const editor = {
    sky: {
      render() { skyRenders++ },
      getPageByWorld(x, y) { return new Vector2(x, y) }
    }
  }
  const layer = new LocateHighlightLayer(editor)
  const target = makeWire('t1', [[0, 0], [50, 0]])
  layer.highlight(target, 200)
  assert.equal(layer.activeTarget, target)
  assert.ok(skyRenders >= 1)

  layer.destroy()
  assert.equal(layer.activeTarget, undefined)
})

function assertStrictlyOrthogonal(points, label) {
  assert.ok(points.length >= 2, `${label} 至少应有 2 个点`)
  for (let i = 0; i < points.length - 1; i++) {
    const dx = Math.abs(points[i + 1][0] - points[i][0])
    const dy = Math.abs(points[i + 1][1] - points[i][1])
    assert.ok(
      dx <= 1e-4 || dy <= 1e-4,
      `${label} 第 ${i} 段应严格正交，实测 (${points[i]}) -> (${points[i + 1]})`
    )
  }
}

test('Major #1 回归: 三线 DSU 传递性合并下，共享显式连接点的分支 A/B 保持重合且共同与独立导线 C 分离', () => {
  const inputs = [
    { id: 'A', netId: 1, order: 0, startAnchorKey: 'img:j1:0', points: [[0, 100], [200, 100]] },
    { id: 'B', netId: 1, order: 1, startAnchorKey: 'img:j1:0', points: [[0, 100], [160, 100]] },
    { id: 'C', netId: 2, order: 2, points: [[20, 100], [180, 100]] }
  ]
  const res = separateParallelWireLanes(inputs, { separateParallelConnectors: true, parallelLaneSpacing: 10 })
  assert.equal(res.groupCount, 1)
  const pA = res.routedPointsById.get('A')
  const pB = res.routedPointsById.get('B')
  const pC = res.routedPointsById.get('C')
  assert.ok(pA && pB && pC)
  assertStrictlyOrthogonal(pA, 'A')
  assertStrictlyOrthogonal(pB, 'B')
  assertStrictlyOrthogonal(pC, 'C')

  // A 和 B 同属一个合并分支单元，共享相同车道 Y 坐标（95），且整体与独立线 C（105）相距 10px
  const midYA = pA[2][1]
  const midYB = pB[2][1]
  const midYC = pC[2][1]
  assert.ok(Math.abs(midYA - midYB) < 1e-5, `共享锚点分支 A/B 不应被拆开: A=${midYA}, B=${midYB}`)
  assert.ok(Math.abs(Math.abs(midYC - midYA) - 10) < 1e-5, `分支 A/B 与独立线 C 应分离 10px: ${midYA} vs ${midYC}`)
})

test('Major #2 回归: (a) 极短 L 段回退绝不产生斜线；(b) 相邻平行段共享短腿绝不反向折返', () => {
  // (a) L1=[[0,100],[6,100],[6,200]] 与 L2=[[0,100],[200,100]] (spacing=10)
  const shortL = separateParallelWireLanes([
    { id: 'L1', netId: 1, order: 0, points: [[0, 100], [6, 100], [6, 200]] },
    { id: 'L2', netId: 2, order: 1, points: [[0, 100], [200, 100]] }
  ], { parallelLaneSpacing: 10 })
  // L1 短段无法容纳短桩应整段优雅跳过（不得预改拐角形成斜线）
  assert.equal(shortL.routedPointsById.get('L1'), undefined)
  const pL2 = shortL.routedPointsById.get('L2')
  assert.ok(pL2)
  assertStrictlyOrthogonal(pL2, 'L2')
  assert.deepEqual(exitDir(pL2[0], pL2[1]), [1, 0])

  // (b) W1=[[0,100],[100,100],[100,112],[200,112]] 两水平段分别与 U/D 重叠，spacing=14 -> 向内 +7 / -7
  // 注意通过线 ID 命名控制顺序，使 W1 上段下移 +7 (100->107)、下段上移 -7 (112->105)
  const sharedLeg = separateParallelWireLanes([
    { id: '0-U', netId: 1, order: 0, points: [[0, 100], [100, 100]] },
    { id: '1-W1', netId: 2, order: 1, points: [[0, 100], [100, 100], [100, 112], [200, 112]] },
    { id: '2-D', netId: 3, order: 2, points: [[100, 112], [200, 112]] }
  ], { parallelLaneSpacing: 14 })
  const pW1 = sharedLeg.routedPointsById.get('1-W1')
  assert.ok(pW1)
  assertStrictlyOrthogonal(pW1, 'W1')
  assert.deepEqual(pW1[0], [0, 100])
  assert.deepEqual(pW1.at(-1), [200, 112])
  assert.deepEqual(exitDir(pW1[0], pW1[1]), [1, 0])
  assert.deepEqual(exitDir(pW1.at(-2), pW1.at(-1)), [1, 0])
  // 验证 x=100 处的共享竖腿严格向下（y 递增且长度 >= 4，无反向折返）
  const verticalAt100 = []
  for (let i = 0; i < pW1.length - 1; i++) {
    if (Math.abs(pW1[i][0] - 100) < 1e-4 && Math.abs(pW1[i + 1][0] - 100) < 1e-4) {
      verticalAt100.push([pW1[i][1], pW1[i + 1][1]])
    }
  }
  assert.equal(verticalAt100.length, 1, 'x=100 应保持单条不折返竖腿')
  assert.ok(verticalAt100[0][1] - verticalAt100[0][0] >= 4 - 1e-5, `共享竖腿不应反向或短于 4px: ${verticalAt100[0]}`)
})

test('Major #3 回归: 拖拽/顶点编辑被中断取消时先复位交互标志，大图非交互终态完整恢复平行车道', () => {
  const tree = new Group()
  const wires = Array.from({ length: 210 }, (_, i) =>
    makeWire(`w-${i}`, [[0, 100 + Math.floor(i / 2) * 30], [200, 100 + Math.floor(i / 2) * 30]])
  )
  tree.add(...wires)
  const observedInteractive = []
  const editor = new EditorView({ container: undefined, requestDiscard: async () => true })
  editor.tree = tree
  editor.tree.render = () => {}
  editor.sky = { render() {} }
  editor.ground = { render() {} }
  editor.cursor = { setCursor() {} }
  editor.renderTreeRaw = () => {}
  editor.orbitControler = { pointerup() {} }
  editor.tool = { toolMap: new Map(), activeTool: null, getActiveToolName: () => 'operationGraph' }
  editor.vertexEditor = { capturing: false, cancel() {} }
  editor.selector.dragging = true
  editor.selector.dragStart = [{ node: wires[0], x: 0, y: 0 }]
  editor.selector.selectArea = { clear() {} }
  editor.render = () => {
    const interactive = editor.isInteractiveTransform()
    observedInteractive.push(interactive)
    editor.renderTree(interactive)
  }
  editor.renderContent = (interactive = editor.isInteractiveTransform()) => {
    observedInteractive.push(interactive)
    editor.renderTree(interactive)
  }

  // 1. 模拟交互态期间 210 条线触发规模降级
  editor.downing = true
  editor.dragging = true
  editor.render()
  assert.equal(editor.lastParallelLanes.degraded, true)
  assert.equal(editor.lastParallelLanes.degradeReason, 'wire_threshold')
  assert.equal(wires[0].getRoutedPoints(), undefined)

  // 2. 触发真实 EditorView.cancelPointer() -> Selector.cancelDrag() 中断拖拽 -> 必须在 interactive=false 下恢复全部平行通道
  observedInteractive.length = 0
  editor.cancelPointer()
  assert.equal(editor.dragging, false)
  assert.equal(editor.selector.dragging, false)
  assert.ok(observedInteractive.length >= 1)
  assert.equal(observedInteractive.at(-1), false, '取消后最终渲染必须处于非交互态')
  assert.equal(editor.lastParallelLanes.degraded, false)
  assert.ok(wires[0].getRoutedPoints(), '取消后应恢复平行车道分离折线')
})

test('Major #4 回归 / DX-20261223-01: ToolDrawWire.onMove 仅渲染 sky 预览层（0 次全图同步），落点结束后单次终态同步', () => {
  const tree = new Group()
  tree.getWorldByClient = (x, y) => new Vector2(x, y)
  tree.getWorldLenByPage = x => new Vector2(x, x)
  const existingWires = Array.from({ length: 205 }, (_, i) =>
    makeWire(`bg-${i}`, [[0, 100 + Math.floor(i / 2) * 30], [200, 100 + Math.floor(i / 2) * 30]])
  )
  tree.add(...existingWires)

  const syncCalls = []
  let skyRenders = 0
  const sky = new Group()
  sky.render = () => { skyRenders++ }
  const editor = Object.create(EditorView.prototype)
  editor.tree = tree
  editor.sky = sky
  editor.guideline = { visible: false }
  editor.selector = { hittable: true, dragging: false }
  editor.vertexEditor = { capturing: false }
  editor.dispatchEvent = () => {}
  editor.renderTreeRaw = () => {}
  // 包装 tree.render 与真实 EditorView 构造函数行为一致，验证不会被双算击穿
  tree.render = () => editor.renderTree()
  const origSync = EditorView.prototype.syncWireVisuals
  editor.syncWireVisuals = function (interactive = this.isInteractiveTransform()) {
    const res = origSync.call(this, interactive)
    syncCalls.push({ interactive, degraded: res.parallelLanes.degraded })
    return res
  }

  const drawTool = new ToolDrawWire(editor)
  editor.tool = { activeTool: drawTool, setActiveTool() {} }
  drawTool.onTap({ origin: { clientX: 50, clientY: 50 } })
  syncCalls.length = 0
  const skyBefore = skyRenders

  // 预览移动一帧：草稿在 sky 层渲染，静态 tree 与全图拓扑同步必须为 0 次
  drawTool.onMove({ origin: { clientX: 180, clientY: 50 } })
  assert.equal(syncCalls.length, 0, 'onMove 预览阶段应 0 次触发全图同步')
  assert.ok(skyRenders > skyBefore, 'onMove 预览阶段应正常刷新 sky 层')
  assert.ok(sky.children.includes(drawTool.wire), '未提交导线草稿应位于 sky 层')
  assert.equal(tree.children.includes(drawTool.wire), false, '未提交导线草稿不得进入 tree 层')

  // 落点并 Enter 完成：草稿迁入 tree，应仅同步 1 次且 interactive=false 恢复完整车道分离
  drawTool.onTap({ origin: { clientX: 180, clientY: 50 } })
  syncCalls.length = 0
  drawTool.onKeydown({ origin: { code: 'Enter' } })
  assert.equal(syncCalls.length, 1, '完成绘制只允许执行 1 次终态全图同步')
  assert.equal(syncCalls[0].interactive, false)
  assert.equal(syncCalls[0].degraded, false)
  assert.equal(sky.children.length, 0, '提交完成后 sky 层不得残留草稿')
  assert.ok(existingWires[0].getRoutedPoints())
})

test('Minor #2 & #4 回归: Line.moveEndpoint 清理 routedPoints 时同步清空 jumpArcs；replaceChildren 清理定位高亮', () => {
  const root = new Group()
  const h1 = makeWire('h1', [[80, 200], [420, 200]])
  const h2 = makeWire('h2', [[100, 200], [400, 200]])
  const v = makeWire('v', [[250, 100], [250, 300]])
  root.add(v, h1, h2)
  // 让 h1/h2 位于 v 之上从而在分离后的 routedPoints 上生成 jumpArcs
  syncWireJumpArcs(root, { separateParallelConnectors: true, parallelLaneSpacing: 12 })
  assert.ok(h1.getRoutedPoints()?.length > 2)
  assert.ok(h1.getJumpArcs().length > 0)

  // 移动端点时由于 routedPoints 被清除，所有基于 routedPoints 索引的 jumpArcs 必须一并清空
  assert.equal(h1.moveEndpoint('start', new Vector2(90, 200)), true)
  assert.equal(h1.getRoutedPoints(), undefined)
  assert.equal(h1.getJumpArcs().length, 0)

  // replaceChildren 在销毁旧节点前必须清理 locateHighlight
  let cleared = 0
  const editor = Object.create(EditorView.prototype)
  editor.tree = new Group()
  editor.renderTreeRaw = () => {}
  editor.locateHighlight = { clear() { cleared++ } }
  const oldNode = makeWire('old', [[0, 0], [50, 0]])
  editor.tree.add(oldNode)
  editor.exportJson([])
  assert.equal(cleared, 1)
})

test('第 2 轮复审 Minor #1 回归: 框选拖拽经 cancelPointer 中断时无条件清除蓝色选框并恢复原选区', () => {
  const editor = new EditorView({ container: undefined, requestDiscard: async () => true })
  const tree = new Group()
  const w1 = makeWire('keep-selected', [[0, 0], [80, 0]])
  tree.add(w1)
  editor.tree = tree
  editor.tree.render = () => {}
  editor.sky = { render() {} }
  editor.ground = { render() {} }
  editor.cursor = { setCursor() {} }
  editor.renderTreeRaw = () => {}
  editor.orbitControler = { pointerup() {} }
  editor.tool = { toolMap: new Map(), activeTool: null, getActiveToolName: () => 'operationGraph' }
  editor.vertexEditor = { capturing: false, cancel() {} }

  // 先选中 w1，再模拟空白处框选开始：beforeMarquee 保存了原选区 [w1]，且当前处于 dragging=true
  editor.selector.select(w1)
  const beforeList = editor.selector.leafList.clone()
  editor.selector.cancel()
  editor.selector.beforeMarquee = beforeList
  editor.selector.dragging = false
  let marqueeCleared = 0
  editor.selector.selectArea = {
    clear() { marqueeCleared++ }
  }
  editor.downing = true
  editor.dragging = true

  // cancelPointer 会先置 editor.dragging = false，随后调用 selector.cancelDrag()
  editor.cancelPointer()
  assert.equal(editor.dragging, false)
  assert.equal(marqueeCleared, 1, '框选取消即使在 editor.dragging 已清零后也必须无条件清除选框')
  assert.deepEqual(editor.selector.list.map(item => item.uuid), ['keep-selected'])
})

test('DX-20261223-02: 粗线宽自动抬升有效平行车道步长防粘连，默认细线坐标严格不变', () => {
  // 1. 粗导线（lineWidth = 14）在默认 10px 间距下应按 lineWidth + 2 = 16px 分离，避免视觉贴合
  const thick = separateParallelWireLanes([
    { id: 't1', netId: 1, order: 0, lineWidth: 14, points: [[0, 100], [200, 100]] },
    { id: 't2', netId: 2, order: 1, lineWidth: 14, points: [[20, 100], [180, 100]] }
  ], { separateParallelConnectors: true, parallelLaneSpacing: 10 })
  const p1 = thick.routedPointsById.get('t1')
  const p2 = thick.routedPointsById.get('t2')
  assert.ok(p1 && p2)
  assert.ok(Math.abs(Math.abs(p2[2][1] - p1[2][1]) - 16) < 1e-4, `粗线实际间距应抬升至 16px，实测 ${Math.abs(p2[2][1] - p1[2][1])}`)

  // 2. 极粗导线（lineWidth = 60）受 maxSpacing=40px 封顶，不发散
  const superThick = separateParallelWireLanes([
    { id: 's1', netId: 1, order: 0, lineWidth: 60, points: [[0, 100], [200, 100]] },
    { id: 's2', netId: 2, order: 1, lineWidth: 60, points: [[20, 100], [180, 100]] }
  ], { separateParallelConnectors: true, parallelLaneSpacing: 10 })
  const sp1 = superThick.routedPointsById.get('s1')
  const sp2 = superThick.routedPointsById.get('s2')
  assert.ok(Math.abs(Math.abs(sp2[2][1] - sp1[2][1]) - 40) < 1e-4)

  // 3. 常规 2px 细线在 10px 设定下保持精确 10px（与既有断言完全一致）
  const thin = separateParallelWireLanes([
    { id: 'n1', netId: 1, order: 0, lineWidth: 2, points: [[0, 100], [200, 100]] },
    { id: 'n2', netId: 2, order: 1, lineWidth: 2, points: [[20, 100], [180, 100]] }
  ], { separateParallelConnectors: true, parallelLaneSpacing: 10 })
  assert.ok(Math.abs(Math.abs(thin.routedPointsById.get('n2')[2][1] - thin.routedPointsById.get('n1')[2][1]) - 10) < 1e-4)
})
