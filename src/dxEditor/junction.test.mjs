import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import path from 'node:path'
import { createServer } from 'vite'

let vite, Vector2, Group, Line, model, inspectDrawing, normalizeDocument, getPortWorldPoint, syncWireConnections, syncWireJumpArcs, Hotkeys, HistoryManager, EditorView
before(async () => {
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
  globalThis.Image = class {
    src = ''
    onload = null
    onerror = null
    removeAttribute(name) { if (name === 'src') this.src = '' }
  }
  vite = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return '\0test-style:' + id + '.js' },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }
  })
  ;({ Vector2, Group, Line } = await vite.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ normalizeDocument } = await vite.ssrLoadModule('/src/monitor/document.ts'))
  ;({ inspectDrawing } = await vite.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ getPortWorldPoint, syncWireConnections } = await vite.ssrLoadModule('/src/dxEditor/wireConnections.ts'))
  ;({ syncWireJumpArcs } = await vite.ssrLoadModule('/src/dxEditor/wireTopology.ts'))
  ;({ default: Hotkeys } = await vite.ssrLoadModule('/src/dxEditor/keybord/hotkeys.ts'))
  ;({ default: HistoryManager } = await vite.ssrLoadModule('/src/dxEditor/history/historyManager.ts'))
  ;({ EditorView } = await vite.ssrLoadModule('/src/dxEditor/index.ts'))
  model = await vite.ssrLoadModule('/src/monitor/model.ts')
})
after(() => vite?.close())
const junction = () => vite.ssrLoadModule('/src/dxEditor/junction.ts')
function setup(attrs = {}) {
  const tree = new Group()
  const parent = new Group({ name: '馈线组合', ...attrs })
  const wire = new Line({ points:[[0,0],[100,0],[100,100]], name:'备用线',
    style:{strokeStyle:'#123456', lineWidth:3}, userData: {role:'wire'} })
  parent.add(wire)
  tree.add(parent)
  const project = model.emptyProject()
  const editor = { tree, project, getDocument:()=>({schemaVersion:2,project,children:tree.toJSON().children}) }
  return {tree, parent, wire, editor}
}

test('a tee on a rotated nested wire uses the same world point at preview, split and follow-up edits', async () => {
  const { branchTarget, insertJunction } = await junction()
  const {tree,parent,wire,editor}=setup({position:[50,20],scale:[1.5,-2],rotate:Math.PI/2})
  const target=branchTarget(tree,new Vector2(53,95),8)
  assert.equal(target.wire,wire)
  assert.ok(target.point.distanceTo(new Vector2(50,95))<1e-8)
  const dot=insertJunction(editor,target)
  assert.equal(dot.parent,parent)
  const other=parent.children.find(item=>item!==wire && item instanceof Line)
  assert.equal(other.userData.connections.start.targetId,dot.uuid)
  assert.deepEqual(other.style,wire.style)
  assert.equal(other.getPoints().length,3)
  assert.equal(wire.pointCount,2)
  assert.ok(getPortWorldPoint(dot,0).distanceTo(target.point)<1e-8)
  dot.position.x+=16
  syncWireConnections(tree)
  for (const [part, index] of [[wire,1],[other,0]]) {
    assert.ok(part.pointAt(index).applyMatrix3(part.worldMatrix).distanceTo(getPortWorldPoint(dot,0))<1e-8)
  }
  const doc=normalizeDocument(editor.getDocument())
  assert.equal(inspectDrawing(doc).findings.some(item=>item.uuid===dot.uuid),false)
})
test('existing vertex is shared once, no repeated zero length segment or loss of outer knots', async () => {
  const { branchTarget, insertJunction }=await junction()
  const {tree,wire,parent,editor}=setup()
  const dot=insertJunction(editor,branchTarget(tree,new Vector2(100,0),8))
  assert.deepEqual(wire.getPoints(),[[0,0],[100,0]])
  assert.deepEqual(parent.children.find(item=>item!==wire && item instanceof Line).getPoints(),[[100,0],[100,100]])
  assert.ok(branchTarget(tree,getPortWorldPoint(dot,0),8).error)
})
test('a standalone junction is checked as an unconnected junction; invalid and multiple ports fail validation', async () => {
  const { branchTarget, insertJunction }=await junction()
  const {tree,editor}=setup()
  const dot=insertJunction(editor,branchTarget(tree,new Vector2(350,350),8))
  const doc=normalizeDocument(editor.getDocument())
  const warning=inspectDrawing(doc).findings.find(item=>item.uuid===dot.uuid)
  assert.equal(warning.level,'warning')
  assert.match(warning.reason,/连接点/)
  const data=doc.children.find(item=>item.uuid===dot.uuid).userData
  data.ellipseData.push({x:2,y:2})
  assert.throws(()=>normalizeDocument(doc),/连接点/)
})
test('hidden, locked, fixed and annotation lines cannot be spliced; a busbar always uses its own segment anchor', async () => {
  const { branchTarget }=await junction()
  const {tree,parent,wire}=setup()
  const at = ()=>branchTarget(tree,new Vector2(50,0),8)
  parent.locked=true
  assert.ok(at().error)
  parent.locked=false
  parent.visible=false
  assert.equal(at().wire,undefined)
  parent.visible=true
  parent.enableCamera=false
  assert.equal(at().wire,undefined)
  parent.enableCamera=true
  wire.userData={role:'drawing',pathKind:'curve'}
  assert.equal(at().wire,undefined)
  wire.userData={role:'busbar'}
  assert.match(at().error,/母线/)
})
test('preflight failure is atomic and preserves the source wire and order', async () => {
  const { branchTarget, insertJunction }=await junction()
  const {tree,wire,parent,editor}=setup()
  const before=wire.toJSON()
  editor.project.name='a'.repeat(500)
  assert.throws(()=>insertJunction(editor,branchTarget(tree,new Vector2(60,0),8)))
  assert.deepEqual(wire.toJSON(),before)
  assert.deepEqual(parent.children,[wire])
})

test('a hidden nested layer or a hidden wire never receives a junction from the visible canvas', async () => {
  const { branchTarget } = await junction()
  const { tree, parent, wire } = setup()
  const nested = new Group({ name: '隐藏的子组', visible: false })
  parent.add(nested)
  nested.add(wire)
  const hit = () => branchTarget(tree, new Vector2(50, 0), 8)
  assert.ok(!hit().wire)
  nested.visible = true
  wire.visible = false
  assert.ok(!hit().wire)
  wire.visible = true
  assert.equal(hit().wire, wire)
})

test('terminating a loose end creates no zero-length stub, and a detached wire is never modified', async () => {
  const { branchTarget, insertJunction } = await junction()
  const { tree, parent, wire, editor } = setup()
  const original = wire.getPoints()
  const dot = insertJunction(editor, branchTarget(tree, new Vector2(-1, 0), 8))
  assert.deepEqual(wire.userData.connections, { start: { targetId: dot.uuid, portIndex: 0 } })
  assert.deepEqual(wire.getPoints(), original)
  assert.equal(parent.children.length, 2)
  const target = branchTarget(tree, new Vector2(100, 100), 8)
  parent.remove(wire)
  assert.throws(() => insertJunction(editor, target), /变化/)
  assert.deepEqual(parent.children, [dot])
})

function setupInteractiveEditor(wires) {
  const tree = new Group()
  tree.render = () => {}
  for (const w of wires) tree.add(w)
  const project = model.emptyProject()
  let selected = []
  const editor = Object.assign(Object.create(EditorView.prototype), {
    _listeners: new Map(),
    tree,
    project,
    tool: { toolMap: new Map(), activeTool: null },
    selector: {
      editing: false,
      get list() { return selected },
      select(...items) { selected = items },
      cancel() { selected = [] }
    },
    render() {},
    reportError(msg) { throw new Error(msg) }
  })
  editor.history = new HistoryManager(editor)
  editor.history.reset()
  const hotkeys = new Hotkeys(editor)
  return { editor, hotkeys, tree }
}

test('DX-20261224-02 (A2+B2): Shift+点击十字交点一步连通4段成同网，删点自动愈合回2根直通线并恢复跳弧，Undo/Redo 原子往返', async () => {
  const { branchTarget, insertJunction } = await junction()
  const wH = new Line({
    uuid: 'w-h', name: '水平导线', points: [[0, 100], [200, 100]],
    style: { strokeStyle: '#254F82', lineWidth: 2 }, userData: { role: 'wire' }
  })
  const wV = new Line({
    uuid: 'w-v', name: '竖直导线', points: [[100, 0], [100, 200]],
    style: { strokeStyle: '#254F82', lineWidth: 2 }, userData: { role: 'wire' }
  })
  const { editor, hotkeys } = setupInteractiveEditor([wH, wV])

  // 默认未按 Shift 点击交点仍保持防误短接保护提示
  const blocked = branchTarget(editor.tree, new Vector2(100, 100), 8)
  assert.match(blocked.error, /先选择/)

  // 按住 Shift（connectCrossing: true）在交点处一步切分两条导线并共用同一连接点
  const crossingTarget = branchTarget(editor.tree, new Vector2(101, 99), 8, undefined, { connectCrossing: true })
  assert.ok(Array.isArray(crossingTarget.splices) && crossingTarget.splices.length === 2)
  assert.ok(crossingTarget.point.distanceTo(new Vector2(100, 100)) < 1e-6)

  insertJunction(editor, crossingTarget)

  let wires = editor.tree.children.filter(n => n instanceof Line)
  assert.equal(wires.length, 4, '十字交叉双线切分后应产生 4 段导线')
  let topo = syncWireJumpArcs(editor.tree)
  assert.equal(new Set(wires.map(w => topo.topology.wireNet.get(w))).size, 1, '4 段导线应连通为同一电气网')
  assert.equal(topo.crossings.length, 0, '显式连通后交叉处不应再有跨线跳弧')

  // 单步 Undo 完整还原为原 2 根交叉线并恢复跳弧
  editor.history.undo()
  wires = editor.tree.children.filter(n => n instanceof Line)
  assert.equal(wires.length, 2)
  assert.equal(editor.tree.children.some(n => n.userData?.junction), false)
  topo = syncWireJumpArcs(editor.tree)
  assert.equal(topo.crossings.length, 1, '撤销后应恢复 1 处跨线跳弧')

  // 单步 Redo 恢复连接点与 4 段同网
  editor.history.redo()
  wires = editor.tree.children.filter(n => n instanceof Line)
  assert.equal(wires.length, 4)
  const restoredDot = editor.tree.children.find(n => n.userData?.junction)
  assert.ok(restoredDot)

  // 删除该 4 度十字连接点 -> 自动成对愈合回 2 根完整直通导线并恢复跨线跳弧
  editor.selector.select(restoredDot)
  hotkeys.deleteSelected()
  wires = editor.tree.children.filter(n => n instanceof Line)
  assert.equal(wires.length, 2, '删除 4 度十字连接点应自动愈合回 2 根直通导线')
  assert.equal(editor.tree.children.some(n => n.userData?.junction), false)
  // 接合处冗余中间折点应被消去，恢复为 2 端点直线
  for (const w of wires) assert.equal(w.pointCount, 2)
  topo = syncWireJumpArcs(editor.tree)
  assert.equal(topo.crossings.length, 1, '愈合回 2 根异网交叉线后应自动恢复跳弧')

  // 删除+愈合属于单步原子事务，按一次 Undo 完整恢复连接点与 4 段导线
  editor.history.undo()
  assert.equal(editor.tree.children.filter(n => n instanceof Line).length, 4)
  assert.equal(editor.tree.children.some(n => n.userData?.junction), true)
  editor.history.destroy()
})

test('DX-20261224-02 (A2): Shift+点击穿过已有单线连接点的交叉线可补接接入，平行无交点仍提示先选线', async () => {
  const { branchTarget, insertJunction } = await junction()
  const w1 = new Line({ uuid: 'w1', points: [[0, 100], [200, 100]], userData: { role: 'wire' } })
  const w2 = new Line({ uuid: 'w2', points: [[100, 0], [100, 200]], userData: { role: 'wire' } })
  const { editor } = setupInteractiveEditor([w1, w2])

  // 先选中 w1 仅切分 w1 插入连接点
  const singleTarget = branchTarget(editor.tree, new Vector2(100, 100), 8, w1)
  const dot = insertJunction(editor, singleTarget)
  assert.equal(editor.tree.children.filter(n => n instanceof Line).length, 3)

  // 按住 Shift 点击已有连接点 -> 自动把穿过该点的未接导线 w2 切分补接入同一个连接点
  const patchTarget = branchTarget(editor.tree, new Vector2(100, 100), 8, undefined, { connectCrossing: true })
  assert.equal(patchTarget.existingJunction, dot)
  assert.equal(patchTarget.splices.length, 1)
  assert.equal(patchTarget.splices[0].wire, w2)
  insertJunction(editor, patchTarget)
  assert.equal(editor.tree.children.filter(n => n instanceof Line).length, 4)
  assert.equal(syncWireJumpArcs(editor.tree).crossings.length, 0)

  // 两条平行不交的紧邻线之间按住 Shift 点击仍提示先选择
  const p1 = new Line({ uuid: 'p1', points: [[0, 300], [200, 300]], userData: { role: 'wire' } })
  const p2 = new Line({ uuid: 'p2', points: [[0, 306], [200, 306]], userData: { role: 'wire' } })
  editor.tree.add(p1, p2)
  const parallelErr = branchTarget(editor.tree, new Vector2(100, 303), 8, undefined, { connectCrossing: true })
  assert.match(parallelErr.error, /无交点.*先选择/)
  editor.history.destroy()
})

test('DX-20261224-02 (B2): 2度直通删点自动愈合、异色线不误合并、3度T型删点保持3段解绑', async () => {
  const { branchTarget, insertJunction } = await junction()
  const wMain = new Line({
    uuid: 'main', points: [[0, 100], [200, 100]],
    style: { strokeStyle: '#254F82', lineWidth: 2 }, userData: { role: 'wire' }
  })
  const { editor, hotkeys } = setupInteractiveEditor([wMain])

  // 1. 2 度直通删除 -> 自动愈合回 1 根完整直线
  const dot = insertJunction(editor, branchTarget(editor.tree, new Vector2(100, 100), 8))
  assert.equal(editor.tree.children.filter(n => n instanceof Line).length, 2)
  editor.selector.select(dot)
  hotkeys.deleteSelected()
  let wires = editor.tree.children.filter(n => n instanceof Line)
  assert.equal(wires.length, 1)
  assert.deepEqual(wires[0].getPoints(), [[0, 100], [200, 100]])

  // 2. 异色导线（红线 vs 蓝线）删点绝不误合并
  const dot2 = insertJunction(editor, branchTarget(editor.tree, new Vector2(100, 100), 8))
  wires = editor.tree.children.filter(n => n instanceof Line)
  editor.transact('修改外观', tx => tx.update(wires[1].uuid, { style: { ...wires[1].style, strokeStyle: '#d52324' } }))
  editor.selector.select(dot2)
  hotkeys.deleteSelected()
  assert.equal(editor.tree.children.filter(n => n instanceof Line).length, 2, '异色导线不应被自动合并')

  // 3. 3 度 T 型连接点单独删除 -> 保持既有 3 段解绑不变
  const wA = new Line({ uuid: 'ta', points: [[0, 300], [100, 300]], style: { strokeStyle: '#254F82', lineWidth: 2 }, userData: { role: 'wire' } })
  const { editor: teeEd, hotkeys: teeHk } = setupInteractiveEditor([wA])
  const teeDot = insertJunction(teeEd, branchTarget(teeEd.tree, new Vector2(50, 300), 8))
  const wBranch = new Line({
    uuid: 'tb', points: [[50, 300], [50, 380]], style: { strokeStyle: '#254F82', lineWidth: 2 },
    userData: { role: 'wire', connections: { start: { targetId: teeDot.uuid, portIndex: 0 } } }
  })
  teeEd.stagePreparedNode(wBranch)
  teeEd.transact('添加', tx => tx.insert(wBranch.toJSON()))
  teeEd.selector.select(teeDot)
  teeHk.deleteSelected()
  assert.equal(teeEd.tree.children.filter(n => n instanceof Line).length, 3, '单独删除 3 度 T 型连接点应保持 3 段解绑')

  editor.history.destroy()
  teeEd.history.destroy()
})

test('DX-20261224-02: 预检准确区分 0 度悬空连接点与 1 度单端连接点', async () => {
  const { branchTarget, insertJunction } = await junction()
  const { tree, editor } = setup()
  // 1 度连接点（挂在导线起点端头）
  const oneDeg = insertJunction(editor, branchTarget(tree, new Vector2(0, 0), 8))
  // 0 度悬空连接点
  const zeroDeg = insertJunction(editor, branchTarget(tree, new Vector2(300, 300), 8))
  const doc = normalizeDocument(editor.getDocument())
  const findings = inspectDrawing(doc).findings
  const warn0 = findings.find(item => item.uuid === zeroDeg.uuid)
  const warn1 = findings.find(item => item.uuid === oneDeg.uuid)
  assert.equal(warn0?.level, 'warning')
  assert.equal(warn0?.reason, '连接点未接入导线')
  assert.equal(warn1?.level, 'warning')
  assert.match(warn1?.reason, /单端导线/)
})

test('DX-20261224-02 (Major #2 回归): 低缩放倍率（50%/25%）下 Shift+点击交点或已有连接点绝不误切分 10~12px 外相邻平行导线', async () => {
  const { branchTarget, insertJunction } = await junction()
  for (const [gap, tol] of [[10, 16], [12, 32], [10, 32]]) {
    // 两条间距 10px/12px 的平行横线被同一条竖线穿过
    const wTop = new Line({ uuid: 'w-top', points: [[0, 100], [200, 100]], userData: { role: 'wire' } })
    const wNeighbor = new Line({ uuid: 'w-neighbor', points: [[0, 100 + gap], [200, 100 + gap]], userData: { role: 'wire' } })
    const wVert = new Line({ uuid: 'w-vert', points: [[100, 0], [100, 220]], userData: { role: 'wire' } })
    const { editor } = setupInteractiveEditor([wTop, wNeighbor, wVert])

    // 1. Shift+点击 (100, 100) 交点（低缩放大屏幕拾取半径 tol=16/32）：只应切分 wTop 与 wVert，绝不拉入 wNeighbor
    const target = branchTarget(editor.tree, new Vector2(101, 99), tol, undefined, { connectCrossing: true })
    assert.ok(Array.isArray(target.splices))
    assert.deepEqual(
      target.splices.map(s => s.wire.uuid).sort(),
      ['w-top', 'w-vert'],
      `gap=${gap}, tol=${tol} 时不应误拉入相邻平行线 w-neighbor`
    )
    const dot = insertJunction(editor, target)
    // wNeighbor 保持原 2 端点且无任何连接
    assert.deepEqual(wNeighbor.getPoints(), [[0, 100 + gap], [200, 100 + gap]])
    assert.equal(wNeighbor.userData.connections, undefined)

    // 2. 再次在已有连接点 (100, 100) 上按住 Shift 点击（tol=16/32）：wTop 与 wVert 已接入，10~12px 外的 wNeighbor 不应被补接误短接
    const again = branchTarget(editor.tree, new Vector2(100, 100), tol, undefined, { connectCrossing: true })
    assert.ok('error' in again, `gap=${gap}, tol=${tol} 已有连接点不应拉入 10~12px 外平行线`)
    assert.ok(dot.userData.junction)
    editor.history.destroy()
  }
})
