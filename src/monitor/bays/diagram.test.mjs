import path from 'node:path'
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, emptyProject, stationExample, inspectDrawing, normalizeDocument, planBay, suggestBay, bayDiagram
before(async () => {
  server = await createServer({
    configFile: false, resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true }
  })
  const load = name => server.ssrLoadModule('/src/monitor/' + name + '.ts')
  ;[{ emptyProject }, { stationExample }, { inspectDrawing }, { normalizeDocument },
    { planBay, suggestBay }, { bayDiagram }] = await Promise.all([
    'model', 'example', 'inspection', 'document', 'bays/model', 'bays/diagram'
  ].map(load))
})
after(() => server?.close())

const add = (project, plan) => ({ ...project, entities: [...project.entities, plan.entity], points: [...project.points, ...plan.points] })

for (const kind of ['feeder', 'transformer', 'tie']) {
  test(kind + ' is an editable group with complete wiring, bindings, and independent IDs', () => {
    const project = emptyProject()
    const input = { ...suggestBay(project, kind), name: '南区 <测试> &  1 号台' }
    const plan = planBay(project, input)
    const original = structuredClone(plan)
    const group = bayDiagram(kind, plan, [35, -120])
    const drawing = normalizeDocument({ schemaVersion: 2, project: add(project, plan), children: [group] })
    const inspection = inspectDrawing(drawing)
    assert.deepEqual(inspection.findings, [])
    assert.equal(inspection.used, plan.points.length)
    assert.equal(group.tag, 'Group')
    assert.notEqual(group.hitChildren, false)
    assert.equal(group.userData.entityId, plan.entity.id)
    assert.deepEqual(group.position, [35, -120])
    const shapes = group.children
    const images = shapes.filter(shape => shape.tag === 'Img')
    assert.ok(images.length)
    assert.ok(images.every(shape => !decodeURIComponent(shape.src).includes('测试')))
    assert.ok(shapes.some(shape => shape.text === input.name))
    assert.equal(shapes.filter(shape => shape.userData?.role === 'busbar').length, kind === 'tie' ? 2 : 1)
    const lines = shapes.filter(shape => shape.userData?.role === 'wire')
    assert.equal(lines.length, 2)
    const effects = shapes.flatMap(shape => shape.userData?.bindings ?? [])
    assert.equal(effects.filter(rule => rule.effect === 'value').length, plan.points.length)
    if (kind !== 'transformer') assert.ok(images.some(shape => shape.userData.widget === (kind === 'tie' ? 'tie' : 'breaker')))
    if (kind === 'feeder') assert.ok(effects.some(rule => rule.effect === 'bar' && rule.pointId === plan.points[1].id))
    if (kind !== 'tie') assert.ok(effects.some(rule => rule.effect === 'blink' && rule.when === 'alarm' && rule.pointId === plan.points[1].id))
    for (const line of lines) {
      assert.ok(line.userData.bindings.some(rule => rule.effect === 'flow' && rule.pointId === plan.points[0].id))
      for (const [i, end] of ['start', 'end'].entries()) {
        const ref = line.userData.connections[end]
        const target = shapes.find(node => node.uuid === ref.targetId)
        const port = target.userData.ellipseData?.[ref.portIndex]
        const pos = port ? [port.x, port.y] : target.points[1].map(n => n * ref.ratio)
        assert.deepEqual(line.position.map((n, axis) => n + line.points[i][axis]),
          target.position.map((n, axis) => n + pos[axis]))
      }
    }
    const next = planBay(drawing.project, suggestBay(drawing.project, kind))
    const other = bayDiagram(kind, next, [300, 0])
    const both = normalizeDocument({ ...drawing, project: add(drawing.project, next), children: [group, other] })
    assert.equal(inspectDrawing(both).used, plan.points.length * 2)
    assert.deepEqual(plan, original)
  })
}

for (const kind of ['feeder', 'transformer']) {
  test(kind + ' uses the external bus as its local origin and preserves the segment ratio', () => {
    const drawing = stationExample()
    const plan = planBay(drawing.project, suggestBay(drawing.project, kind))
    const ref = { targetId: 'bus-a', segmentIndex: 0, ratio: 0.25 }
    const group = bayDiagram(kind, plan, [116.75, 258], ref)
    assert.ok(!group.children.some(shape => shape.userData?.role === 'busbar'))
    const wires = group.children.filter(shape => shape.userData?.role === 'wire')
    const ends = wires.flatMap(wire => ['start', 'end'].map((end, i) => ({
      ref: wire.userData.connections[end],
      at: wire.position.map((n, axis) => n + wire.points[i][axis])
    })))
    assert.deepEqual(ends.filter(end => end.ref.targetId === 'bus-a'), [{ ref, at: [0, 0] }])
    const merged = normalizeDocument({ ...drawing, project: add(drawing.project, plan), children: [...drawing.children, group] })
    assert.deepEqual(inspectDrawing(merged).findings, [])
    assert.equal(drawing.children.length, 67)
    assert.throws(() => normalizeDocument({ ...merged, children: [group] }), /连接目标无效/)
  })
}
