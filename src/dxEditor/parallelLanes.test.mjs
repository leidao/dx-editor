import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let Group, Img, Line, Vector2
let separateParallelWireLanes, resolveRoutingConfig, DEFAULT_ROUTING_CONFIG
let syncWireJumpArcs, syncWireConnections
let LocateHighlightLayer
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
    resolve: { alias: { '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  ;({ Group, Img, Line, Vector2 } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({
    separateParallelWireLanes,
    resolveRoutingConfig,
    DEFAULT_ROUTING_CONFIG
  } = await server.ssrLoadModule('/src/dxEditor/parallelLanes.ts'))
  ;({ syncWireJumpArcs } = await server.ssrLoadModule('/src/dxEditor/wireTopology.ts'))
  ;({ syncWireConnections } = await server.ssrLoadModule('/src/dxEditor/wireConnections.ts'))
  ;({ LocateHighlightLayer } = await server.ssrLoadModule('/src/dxEditor/selector/locateHighlightLayer.ts'))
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
