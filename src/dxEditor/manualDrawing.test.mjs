import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import path from 'node:path'
import { createServer } from 'vite'

let vite, Line, normalizeDocument, inspectDrawing, getLineRole, lineInk, kindOf
before(async () => {
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
  vite = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  ;({ Line } = await vite.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ normalizeDocument } = await vite.ssrLoadModule('/src/monitor/document.ts'))
  ;({ inspectDrawing } = await vite.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ getLineRole } = await vite.ssrLoadModule('/src/dxEditor/wireConnections.ts'))
  ;({ kindOf } = await vite.ssrLoadModule('/src/monitor/references.ts'))
  ;({ lineInk } = await vite.ssrLoadModule('/src/monitor/lineInk.ts'))
})
after(() => vite?.close())

const mark = (pathKind, points) => ({
  tag: 'Line', name: '母线', uuid: pathKind, points, userData: { role: 'drawing', pathKind },
  style: { strokeStyle: '#224466', lineWidth: 2, lineCap: 'round', lineJoin: 'round' }
})
const straight = () => mark('straight', [[0, 0], [100, 30]])
const table = () => ({
  tag: 'Rect', name: '馈线参数', width: 320, height: 100, uuid: 't',
  userData: { table: { cells: [['编号', '电压'], ['F01', '10 kV']], header: true, fontSize: 14, color: '#213654' } }
})
const pointsOf = line => {
  const points = []
  line.forEachPathPoint((x, y) => points.push([x, y]))
  return points
}
test('drawing lines stay independent of wire endpoints and busbars even after renaming', () => {
  const shapes = [straight(), mark('arc', [[1,2],[5,3],[7,8]]), mark('curve', [[0,1],[2,3],[4,-1],[15,5]])]
  const doc = normalizeDocument({ children: shapes })
  assert.deepEqual(doc.children.map(kindOf), ['直线', '圆弧', '曲线'])
  for (const node of doc.children) assert.equal(getLineRole(new Line(node)), 'drawing')
  assert.deepEqual(inspectDrawing(doc).findings, [])
  assert.deepEqual(normalizeDocument(doc), doc)
  assert.equal(normalizeDocument({ children: [{ ...straight(), userData: {} }] }).children[0].userData.role, 'busbar')
})
test('drawing metadata cannot conceal invalid physical connections or change point counts', () => {
  const shape = straight()
  const read = node => normalizeDocument({ children: [node] })
  assert.throws(() => read({ ...shape, points: [...shape.points,[5,2]] }), /直线/)
  assert.throws(() => read({ ...shape, userData: { role: 'drawing', pathKind: 'arc' } }), /圆弧/)
  for (const data of [{ role: 'busbar', pathKind: 'arc' }, { role: 'wire', pathKind: 'straight' },
    { role: 'drawing', pathKind: 'unknown' }, { ...shape.userData, connections: {} }]) {
    assert.throws(() => read({ ...shape, userData: data }))
  }
})
test('three point arc passes through the middle point and bounds the major arc in PNG and selection', () => {
  const raw = [[50,0],[-50,0],[0,50]]
  const line = new Line(mark('arc',raw))
  line.computeBoundsBox()
  const path = pointsOf(line)
  assert.ok(path.length > 25)
  assert.ok(path.every(([x,y]) => Math.abs(Math.hypot(x,y)-50) < 0.001))
  for (const vertex of raw) assert.ok(path.some(([x,y]) => vertex[0] === x && vertex[1] === y))
  assert.ok(line.bounds.minY <= -50)
  assert.ok(lineInk(line, 2).minY < -50.8)
  assert.deepEqual(line.toJSON().points, raw)
  line.replacePoints(1,1,[25,25])
  assert.ok(pointsOf(line).every(([x,y]) => Number.isFinite(x+y) && x+y === 50))
})
test('smooth curves use editable knots in the file and a smooth outline for hit testing and export', () => {
  const raw = [[0,0],[40,40],[80,-40],[120,0]]
  const line = new Line(mark('curve',raw))
  const path = pointsOf(line)
  assert.ok(path.length > 15)
  assert.ok(path.some(([x,y]) => x>0 && x<40 && y>x+3))
  assert.equal(line.pointCount, 4)
  assert.deepEqual(line.getPoints(), raw)
  line.replacePoints(1,1,[40,80])
  assert.ok(pointsOf(line).some(([,y])=>y>=80))
  assert.ok(lineInk(line,2).maxY>=81)
  assert.deepEqual(pointsOf(new Line({points:raw})),raw)
})
test('table cells round trip as one object and validate before render', () => {
  const check = item => normalizeDocument({ children: [item] })
  const doc = check(table())
  assert.equal(kindOf(doc.children[0]),'表格')
  assert.deepEqual(doc.children[0].userData.table,table().userData.table)
  assert.deepEqual(normalizeDocument(doc),doc)
  for (const invalid of [{cells:[]},{cells:[['x'],[]]},{cells:[[null]]},{cells:[['a'.repeat(257)]]},
    {cells:[Array(13).fill('')]},{cells:Array(51).fill([''])},{fontSize:-1},{header:1},{color:'url(x)'},{html:'unsafe'}]) {
    const item = table()
    Object.assign(item.userData.table,invalid)
    assert.throws(()=>check(item),/表格/)
  }
  const widget = table()
  widget.userData.widget = 'trend'
  assert.throws(()=>check(widget),/表格/)
})

test('pasting a spreadsheet grows the table atomically, and out-of-range data does not truncate existing cells', async () => {
  const { pasteCells } = await vite.ssrLoadModule('/src/dxEditor/tableCells.ts')
  const cells = [['0','线名'],['F01','甲']]
  const next = pasteCells(cells,1,1,'乙\t10 kV\r\n丙\t35 kV\r\n')
  assert.deepEqual(next, [['0','线名',''],['F01','乙','10 kV'],['','丙','35 kV']])
  assert.throws(()=>pasteCells(cells,0,1,'a\t'.repeat(11)),/列/)
  assert.throws(()=>pasteCells(cells,1,0,'a\n'.repeat(50)),/行/)
  assert.throws(()=>pasteCells(cells,0,0,'a'.repeat(257)),/字/)
  assert.deepEqual(cells,[['0','线名'],['F01','甲']])
})
