import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import path from 'node:path'
import { createServer } from 'vite'

let vite, Vector2, Group, Line, model, inspectDrawing, normalizeDocument, getPortWorldPoint, syncWireConnections
before(async () => {
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
  globalThis.Image = class { src = '' }
  vite = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    resolve: { alias: { '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }
  })
  ;({ Vector2, Group, Line } = await vite.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ normalizeDocument } = await vite.ssrLoadModule('/src/monitor/document.ts'))
  ;({ inspectDrawing } = await vite.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ getPortWorldPoint, syncWireConnections } = await vite.ssrLoadModule('/src/dxEditor/wireConnections.ts'))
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
