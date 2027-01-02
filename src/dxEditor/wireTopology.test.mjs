import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import path from 'node:path'
import { createServer } from 'vite'

let server, Group, Img, Line, Vector2
let syncWireJumpArcs, analyzeDrawingTopology
let syncWireConnections, traceCircuit, insertJunction, branchTarget
let ToolDrawWire, Hotkeys, EditorView
let inspectDrawing, normalizeDocument, chengjiangStation, stationExample, emptyProject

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
    syncWireJumpArcs,
    analyzeDrawingTopology
  } = await server.ssrLoadModule('/src/dxEditor/wireTopology.ts'))
  ;({ syncWireConnections } = await server.ssrLoadModule('/src/dxEditor/wireConnections.ts'))
  ;({ traceCircuit } = await server.ssrLoadModule('/src/dxEditor/connectionTrace.ts'))
  ;({ insertJunction, branchTarget } = await server.ssrLoadModule('/src/dxEditor/junction.ts'))
  ;({ default: ToolDrawWire } = await server.ssrLoadModule('/src/dxEditor/tools/drawWire.ts'))
  ;({ default: Hotkeys } = await server.ssrLoadModule('/src/dxEditor/keybord/hotkeys.ts'))
  ;({ EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ inspectDrawing } = await server.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts'))
  ;({ chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ stationExample } = await server.ssrLoadModule('/src/monitor/example.ts'))
  ;({ emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
})

after(() => server?.close())

const SVG_ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#254F82"/></svg>')

function makeDevice(uuid, x, y, ports = [{ x: 20, y: 0 }, { x: 20, y: 40 }]) {
  return new Img({
    uuid,
    name: uuid,
    src: SVG_ICON,
    position: [x, y],
    size: [40, 40],
    userData: { ellipseData: ports, portSize: [40, 40] }
  })
}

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

test('AC1: 两条无电气连接的交叉导线归属不同网络，仅在上层导线生成跳弧且不污染 JSON', () => {
  const root = new Group()
  const w1 = makeWire('w1', [[0, 100], [200, 100]])
  const w2 = makeWire('w2', [[100, 0], [100, 200]])
  root.add(w1, w2)

  const beforeJson = root.toJSON()
  const { topology, crossings } = syncWireJumpArcs(root)

  // 归属不同电气网络
  assert.notEqual(topology.wireNet.get(w1), topology.wireNet.get(w2))
  assert.deepEqual(traceCircuit(root, w1).wires.map(w => w.uuid), ['w1'])
  assert.deepEqual(traceCircuit(root, w2).wires.map(w => w.uuid), ['w2'])

  // 恰好 1 个交叉，位于 (100, 100)，后绘制的 w2 作为上层跳弧方
  assert.equal(crossings.length, 1)
  assert.equal(crossings[0].overWireId, 'w2')
  assert.equal(crossings[0].underLineId, 'w1')
  assert.ok(Math.abs(crossings[0].worldPoint[0] - 100) < 1e-6)
  assert.ok(Math.abs(crossings[0].worldPoint[1] - 100) < 1e-6)

  assert.equal(w1.getJumpArcs().length, 0)
  assert.equal(w2.getJumpArcs().length, 1)

  // 跳弧弧顶离开基准直线，说明确实渲染了跨线跳弧而非直线重合
  const arcPoints = w2.getJumpArcs()[0].points
  const maxOffsetX = Math.max(...arcPoints.map(([x]) => Math.abs(x - 100)))
  assert.ok(maxOffsetX >= 5, `跳弧拱高应清晰可见，当前为 ${maxOffsetX}`)

  // 跳弧为瞬态渲染状态，绝不污染序列化 JSON
  assert.deepEqual(root.toJSON(), beforeJson)
})

test('AC2: 显式 T 接/母线/设备端口连通后的同网导线不误渲染跳弧，设备双端口保持隔离', () => {
  const root = new Group()
  const devA = makeDevice('devA', 0, 80)
  const devB = makeDevice('devB', 200, 80)
  const bus = new Line({ uuid: 'bus', name: '母线', points: [[0, 0], [300, 0]], userData: { role: 'busbar' } })

  // w1 和 w2 均挂在同一母线上，即使几何交叉也属于同一电气网络
  const w1 = makeWire('w1', [[40, 0], [40, 120], [160, 120]], {
    start: { targetId: 'bus', segmentIndex: 0, ratio: 40 / 300 }
  })
  const w2 = makeWire('w2', [[100, 0], [100, 180]], {
    start: { targetId: 'bus', segmentIndex: 0, ratio: 100 / 300 }
  })
  // w3 接 devA 端口 0，w4 接 devA 端口 1，两者不导通，交叉时应渲染跳弧
  const w3 = makeWire('w3', [[20, 80], [20, 40], [180, 40]], {
    start: { targetId: 'devA', portIndex: 0 }
  })
  const w4 = makeWire('w4', [[20, 120], [120, 120], [120, 10]], {
    start: { targetId: 'devA', portIndex: 1 }
  })
  root.add(bus, devA, devB, w1, w2, w3, w4)

  const { topology, crossings } = syncWireJumpArcs(root)
  assert.equal(topology.wireNet.get(w1), topology.wireNet.get(w2), '同挂母线应属同一网络')
  assert.notEqual(topology.wireNet.get(w3), topology.wireNet.get(w4), '设备不同端口应属不同网络')

  // w1 与 w2 同网交叉绝不产生跳弧
  const sameNetHit = crossings.find(
    c => (c.overWireId === 'w1' && c.underLineId === 'w2') || (c.overWireId === 'w2' && c.underLineId === 'w1')
  )
  assert.equal(sameNetHit, undefined, '同一电气网络内导线交叉不应产生跳弧')

  // w3 与 w4 异网交叉必须产生跳弧
  const diffNetHit = crossings.find(
    c => (c.overWireId === 'w4' && c.underLineId === 'w3') || (c.overWireId === 'w3' && c.underLineId === 'w4')
  )
  assert.ok(diffNetHit, '设备不同端口引出的异网导线交叉应产生跳弧')
})

test('AC2: 显式插入连接点拆分导线并 T 接后，同网多支路无误跳弧且连接点具备显式中心端口', () => {
  const tree = new Group()
  const wMain = makeWire('main', [[0, 100], [200, 100]])
  tree.add(wMain)
  const project = emptyProject()
  const editor = {
    tree,
    project,
    getDocument: () => ({ schemaVersion: 2, project, children: tree.toJSON().children })
  }
  const target = branchTarget(tree, new Vector2(100, 100), 8)
  const dot = insertJunction(editor, target)
  assert.equal(dot.userData.junction, true)
  const wBranch = makeWire('branch', [[100, 100], [100, 220]], {
    start: { targetId: dot.uuid, portIndex: 0 }
  })
  tree.add(wBranch)

  const { topology, crossings } = syncWireJumpArcs(tree)
  const wires = tree.children.filter(n => n instanceof Line)
  assert.equal(wires.length, 3)
  const netIds = new Set(wires.map(w => topology.wireNet.get(w)))
  assert.equal(netIds.size, 1, 'T 接三段导线应归属同一网络')
  assert.equal(crossings.length, 0, 'T 接真实连接处绝不渲染跳弧')
})

test('AC3: 移动和缩放已连线设备后，端点/端口绑定 100% 保留且跳弧随新坐标同步更新', () => {
  const root = new Group()
  const dev1 = makeDevice('dev1', 0, 100)
  const dev2 = makeDevice('dev2', 200, 100)
  const wHoriz = makeWire('wH', [[20, 100], [220, 100]], {
    start: { targetId: 'dev1', portIndex: 0 },
    end: { targetId: 'dev2', portIndex: 0 }
  })
  const wVert = makeWire('wV', [[120, 0], [120, 200]])
  root.add(dev1, dev2, wHoriz, wVert)

  syncWireConnections(root)
  let res = syncWireJumpArcs(root)
  assert.equal(res.crossings.length, 1)
  assert.ok(Math.abs(res.crossings[0].worldPoint[1] - 100) < 1e-6)

  // 向下移动两个设备 40px，交点 Y 应同步更新到 140
  dev1.position.y += 40
  dev2.position.y += 40
  dev1.computeBoundsBox()
  dev2.computeBoundsBox()
  syncWireConnections(root)
  res = syncWireJumpArcs(root)
  assert.deepEqual(wHoriz.userData.connections, {
    start: { targetId: 'dev1', portIndex: 0 },
    end: { targetId: 'dev2', portIndex: 0 }
  })
  assert.equal(res.crossings.length, 1)
  assert.ok(Math.abs(res.crossings[0].worldPoint[1] - 140) < 1e-6)

  // 缩放设备尺寸，端口绑定仍保留且端点自动跟随缩放后的端口位置
  dev1.size.set(60, 60)
  dev1.computeBoundsBox()
  syncWireConnections(root)
  assert.deepEqual(wHoriz.userData.connections.start, { targetId: 'dev1', portIndex: 0 })
  assert.ok(Math.abs(wHoriz.pointAt(0).x - 30) < 1e-6)

  // 继续移动设备超出 wVert 范围，跳弧自动清空
  dev1.position.y += 200
  dev2.position.y += 200
  dev1.computeBoundsBox()
  dev2.computeBoundsBox()
  syncWireConnections(root)
  res = syncWireJumpArcs(root)
  assert.equal(res.crossings.length, 0)
  assert.equal(wVert.getJumpArcs().length, 0)
})

test('AC1/AC5: U 型折线与多线密集交叉时，非同网交点均正确跳弧且过近跳弧平滑合并无坐标倒退', () => {
  const root = new Group()
  // 3 条竖直导线，其中前两条间距仅 8px（触发跳弧合并），第三条距它们 80px（独立跳弧）
  const v1 = makeWire('v1', [[60, 0], [60, 260]])
  const v2 = makeWire('v2', [[68, 0], [68, 260]])
  const v3 = makeWire('v3', [[148, 0], [148, 260]])
  // U 型导线两次横向穿越 v1, v2, v3（共 6 个交点）
  const uWire = makeWire('uWire', [[20, 60], [200, 60], [200, 180], [20, 180]])
  root.add(v1, v2, v3, uWire)

  const { crossings } = syncWireJumpArcs(root)
  assert.equal(crossings.length, 6, 'U 型导线穿过 3 条竖线应检测到 6 个交点')

  const arcs = uWire.getJumpArcs()
  const seg0Arcs = arcs.filter(a => a.segmentIndex === 0)
  const seg2Arcs = arcs.filter(a => a.segmentIndex === 2)
  // 每条横边上 v1/v2 间距 8px 小于 2*radius+2 合并为 1 个平滑宽跨弧，v3 独立为 1 个跳弧 => 每边 2 个弧
  assert.equal(seg0Arcs.length, 2)
  assert.equal(seg2Arcs.length, 2)

  // 验证横边 0 上完整路径 X 坐标单调递增（绝不倒退撕裂）
  const seg0Path = []
  uWire.forEachPathPoint((x, y) => {
    if (y <= 60 + 1e-3) seg0Path.push(x)
  })
  for (let i = 1; i < seg0Path.length; i++) {
    assert.ok(seg0Path[i] >= seg0Path[i - 1] - 1e-6, `跳弧点不应倒退: ${seg0Path[i - 1]} -> ${seg0Path[i]}`)
  }
})

test('AC1: 嵌套旋转父组中的导线交叉仍能在世界坐标精确求交并正确映射局部跳弧', () => {
  const root = new Group()
  const sub = new Group({ position: [100, 100], rotate: Math.PI / 2 })
  // 局部水平线 [[-80, 0], [80, 0]] 旋转 90° 后变为世界竖直线 (100, 20) -> (100, 180)
  const wNested = makeWire('nested', [[-80, 0], [80, 0]])
  sub.add(wNested)
  const wCross = makeWire('cross', [[20, 100], [180, 100]])
  root.add(sub, wCross)

  const { crossings } = syncWireJumpArcs(root)
  assert.equal(crossings.length, 1)
  assert.ok(Math.abs(crossings[0].worldPoint[0] - 100) < 1e-5)
  assert.ok(Math.abs(crossings[0].worldPoint[1] - 100) < 1e-5)
  assert.equal(wCross.getJumpArcs().length, 1)
})

test('AC4: 非同网导线共线重叠只告警不私自合并拓扑，同网导线不误报', () => {
  const dev1 = makeDevice('d1', 0, 0)
  const dev2 = makeDevice('d2', 300, 0)
  const w1 = makeWire('w1', [[20, 0], [200, 0]], { start: { targetId: 'd1', portIndex: 0 } })
  const w2 = makeWire('w2', [[100, 0], [320, 0]], { end: { targetId: 'd2', portIndex: 0 } })
  const doc = normalizeDocument({
    schemaVersion: 2,
    project: emptyProject(),
    children: [dev1.toJSON(), dev2.toJSON(), w1.toJSON(), w2.toJSON()]
  })
  const snapshotBefore = structuredClone(doc)

  const report = analyzeDrawingTopology(doc.children)
  assert.notEqual(report.wireNetById.get('w1'), report.wireNetById.get('w2'), '绝不私自合并拓扑')
  assert.equal(report.collinearOverlaps.length, 1)
  assert.ok(Math.abs(report.collinearOverlaps[0].overlapLength - 100) < 1e-5)
  assert.equal(report.openEnds.length, 2)

  // inspectDrawing 产出 warning 告警，且不修改原图
  const inspection = inspectDrawing(doc)
  const overlapWarnings = inspection.findings.filter(f => f.level === 'warning' && f.reason.includes('共线重叠'))
  assert.equal(overlapWarnings.length, 2)
  assert.deepEqual(doc, snapshotBefore)

  // 若两线通过同一端口归属同网，则不再报异网共线重叠
  w2.userData.connections.start = { targetId: 'd1', portIndex: 0 }
  const sameNetDoc = normalizeDocument({
    schemaVersion: 2,
    project: emptyProject(),
    children: [dev1.toJSON(), dev2.toJSON(), w1.toJSON(), w2.toJSON()]
  })
  const sameNetReport = analyzeDrawingTopology(sameNetDoc.children)
  assert.equal(sameNetReport.wireNetById.get('w1'), sameNetReport.wireNetById.get('w2'))
  assert.equal(sameNetReport.collinearOverlaps.length, 0)
})

test('AC5: 内置案例（澄江枢纽站、东港配电室、10kV 馈线）拓扑一致性全部通过且零误报', () => {
  const feeder = JSON.parse(readFileSync(new URL('../../examples/10kV-feeder.json', import.meta.url), 'utf8'))
  const cases = [
    ['澄江枢纽站', chengjiangStation()],
    ['东港配电室', stationExample()],
    ['10kV 馈线', feeder]
  ]
  for (const [name, raw] of cases) {
    const doc = normalizeDocument(raw)
    const report = analyzeDrawingTopology(doc.children)
    assert.equal(report.brokenEnds.length, 0, `${name} 不应有损坏连接引用`)
    assert.equal(report.openEnds.length, 0, `${name} 不应有悬空导线端点`)
    assert.equal(report.collinearOverlaps.length, 0, `${name} 不应有非同网共线重叠`)
    const checked = inspectDrawing(doc)
    assert.equal(checked.findings.filter(f => f.level === 'error').length, 0, `${name} 不应有错误检查项`)
    if (name === '澄江枢纽站') {
      assert.deepEqual(checked.findings, [], '澄江枢纽站保持零待检查项')
      assert.ok(report.wireNetById.size >= 50)
      assert.equal(report.busbarNetById.size, 6)
    }
  }
})

test('AC1/AC3: 交互绘制、删除底层导线与置顶调序即时同步跳弧且不残留幽灵跳弧', () => {
  const tree = new Group()
  tree.render = () => {}
  tree.getWorldByClient = (x, y) => new Vector2(x, y)
  tree.getWorldLenByPage = x => new Vector2(x, x)
  const sky = new Group()
  sky.render = () => {}

  let selected = []
  const editor = Object.create(EditorView.prototype)
  editor.tree = tree
  editor.sky = sky
  editor.tool = { activeTool: null, setActiveTool() {} }
  editor.selector = {
    editing: false,
    get list() { return selected },
    select(...items) { selected = items },
    cancel() { selected = [] }
  }
  editor.dispatchEvent = () => {}

  const drawTool = new ToolDrawWire(editor)
  const drawOrthogonal = (a, b) => {
    drawTool.onTap({ origin: { clientX: a[0], clientY: a[1] } })
    drawTool.onMove({ origin: { clientX: b[0], clientY: b[1] } })
    drawTool.onTap({ origin: { clientX: b[0], clientY: b[1] } })
    drawTool.onKeydown({ origin: { code: 'Enter' } })
  }

  // 1. 交互连续绘制两条交叉导线，完成后无需额外 render() 即刻生成跳弧
  drawOrthogonal([120, 240], [420, 240])
  drawOrthogonal([260, 120], [260, 360])
  const [wHoriz, wVert] = tree.children.filter(n => n instanceof Line)
  assert.equal(wHoriz.getJumpArcs().length, 0)
  assert.equal(wVert.getJumpArcs().length, 1, '绘制完成交叉导线后上层导线应立即拥有跳弧')

  // 2. 将底层导线置顶后，跳弧应立即切换至新的上层导线
  editor.selector.select(wHoriz)
  editor.moveSelectionToEdge('top')
  assert.equal(wHoriz.getJumpArcs().length, 1, '置顶后原底层导线应接管跳弧')
  assert.equal(wVert.getJumpArcs().length, 0, '原上层导线退居底层后应清除跳弧')

  // 3. 删除底层导线后，幸存导线不应残留幽灵跳弧
  const hotkeys = new Hotkeys(editor)
  editor.selector.select(wVert)
  hotkeys.deleteSelected()
  assert.equal(wHoriz.getJumpArcs().length, 0, '删除被跨越导线后应立即清除幽灵跳弧')
})

test('Minor #4: Line.moveEndpoint 仅清除受影响线段的陈旧 jumpArcs，保留其余段跳弧', () => {
  const root = new Group()
  // 2 段折线 (0,50)->(100,50)->(100,150)，分别与两根异网线交叉于段 0 和段 1
  const bent = makeWire('bent', [[0, 50], [100, 50], [100, 150]])
  const cross0 = makeWire('c0', [[50, 0], [50, 100]])
  const cross1 = makeWire('c1', [[50, 100], [150, 100]])
  root.add(cross0, cross1, bent)

  syncWireJumpArcs(root)
  assert.equal(bent.getJumpArcs().length, 2, '两段应各有 1 个跳弧')

  // 移动起点（仅影响段 0）：段 0 陈旧跳弧被清除，段 1 跳弧保留
  assert.equal(bent.moveEndpoint('start', new Vector2(10, 60)), true)
  const afterStart = bent.getJumpArcs()
  assert.equal(afterStart.length, 1)
  assert.equal(afterStart[0].segmentIndex, 1)

  // 移动终点（影响段 1）：段 1 陈旧跳弧也被清除
  assert.equal(bent.moveEndpoint('end', new Vector2(110, 160)), true)
  assert.equal(bent.getJumpArcs().length, 0)
})

test('Minor #7: 粗线宽导线（lineWidth >= 6）平行共线重叠不被 Sweep-and-Prune 提前剪枝', () => {
  const w1 = makeWire('thick-1', [[0, 0], [0, 120]], {}, { style: { lineWidth: 8 } })
  const w2 = makeWire('thick-2', [[3, 20], [3, 140]], {}, { style: { lineWidth: 8 } })
  const doc = normalizeDocument({
    schemaVersion: 2,
    project: emptyProject(),
    children: [w1.toJSON(), w2.toJSON()]
  })
  // 垂直线 X 间距 3px，大于旧固定 pad=2 但小于 distTol=(8+8)*0.4=6.4，应检出共线重叠告警
  const report = analyzeDrawingTopology(doc.children)
  assert.equal(report.collinearOverlaps.length, 1, '粗线共线重叠不应被固定 pad 漏检')
  assert.ok(Math.abs(report.collinearOverlaps[0].overlapLength - 100) < 1e-5)
})
