import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'

let vite, canvas, Presentation, createBinding, createPoint, rules, station
before(async () => {
  globalThis.Image = class {}
  globalThis.document = { createElement: () => ({ getContext: () => ({ measureText: text => ({ width: text.length * 8 }) }) }) }
  vite = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  canvas = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  const load = name => vite.ssrLoadModule('/src/monitor/' + name + '.ts')
  ;({ createBinding, createPoint } = await load('model'))
  ;({ Presentation } = await load('preview/presentation'))
  rules = await load('rules')
  station = (await load('example')).stationExample()
})
after(() => vite?.close())

const sample = (value, quality = 'good') => ({ value, quality, ts: 100 })
function present(node, points = station.project.points) {
  node.computeBoundsBox()
  return new Presentation(node, new Map(points.map(point => [point.id, point])))
}

// Record the actual preview draw commands, including paths and active styles.
function paint(view, seconds = 0) {
  const strokes = [], rectangles = [], labels = [], rotations = [], dots = [], outlines = []
  let path
  const ctx = {
    globalAlpha: 1, save() {}, restore() {}, scale() {}, translate() {}, rect() {}, strokeRect() {},
    rotate(angle) { if (angle) rotations.push(angle) },
    beginPath() { path = [] },
    moveTo(x, y) { path.push(['M', x, y]) },
    lineTo(x, y) { path.push(['L', x, y]) },
    ellipse() {}, closePath() {}, arc(x, y) { dots.push([x, y]) },
    fill() {}, setLineDash() {},
    stroke() { strokes.push({ path, color: this.strokeStyle, offset: this.lineDashOffset }) },
    fillRect(...rect) { rectangles.push([this.fillStyle, ...rect]) },
    fillText(text) { labels.push(text) },
    strokeText(text) { outlines.push([this.strokeStyle, text]) }
  }
  view.frame(seconds)
  view.node.transform(ctx)
  view.node.drawShape(ctx)
  return { strokes, rectangles, labels, rotations, dots, outlines, alpha: ctx.globalAlpha }
}

test('only good, correctly typed and finite samples can drive readings and rules', () => {
  for (const [type, value, text, invalid] of [
    ['number', 0, '0.0', [null, undefined, NaN, Infinity, -Infinity, false, '0']],
    ['boolean', false, '分闸', [null, 0, 'false']],
    ['string', '', '', [null, false, 0]]
  ]) {
    const point = createPoint('e', 'sim', { type })
    const rule = createBinding(point.id)
    assert.equal(rules.reading(point, sample(value)), text)
    assert.equal(rules.matches(rule, point, sample(value)), true)
    for (const bad of [undefined, ...invalid.map(v => sample(v)), sample(value, 'offline')]) {
      assert.equal(rules.reading(point, bad), '—')
      assert.equal(rules.matches(rule, point, bad), false)
    }
  }
  assert.equal(rules.exceeds({ high: 100 }, Infinity), false)
})

for (const id of ['qf100', 'qf111']) {
  test(id + ' draws a distinct unknown switch without an open or closed blade, then recovers', () => {
    const raw = station.children.find(node => node.uuid === id)
    const view = present(new canvas.Img(structuredClone(raw)))
    const draw = state => {
      view.update({ samples: { [id + '-closed']: state } })
      return paint(view)
    }
    const open = draw(sample(false))
    const closed = draw(sample(true))
    assert.notDeepEqual(open.strokes[0].path, closed.strokes[0].path)
    for (const bad of [undefined, sample(null), sample(false, 'offline'), sample(true, 'bad'), sample(true, 'stale')]) {
      const unknown = draw(bad)
      assert.deepEqual(unknown.labels, ['?'])
      assert.equal(unknown.strokes[0].path.filter(([op]) => op === 'L').length, 2)
    }
    assert.deepEqual(draw(sample(false)), open)
    assert.deepEqual(draw(sample(true)), closed)
  })
}

test('a failed motion input leaves the independent switch color and position intact', () => {
  const raw = structuredClone(station.children.find(node => node.uuid === 'qf111'))
  raw.userData.bindings.push(createBinding('qf111-current', 'rotate'))
  const view = present(new canvas.Img(raw))
  const draw = (closed, current) => {
    view.update({ samples: { 'qf111-closed': closed, 'qf111-current': current } })
    return paint(view, 1)
  }
  const healthy = draw(sample(true), sample(50))
  assert.equal(healthy.rotations.length, 1)
  const stopped = draw(sample(true), sample(40, 'stale'))
  assert.deepEqual(stopped.strokes, healthy.strokes)
  assert.equal(stopped.alpha, 1)
  assert.match(view.badge, /电流.*已过期/)
  assert.deepEqual(stopped.rotations, [])
  assert.equal(view.animated, false)
  const moving = draw(sample(null, 'offline'), sample(0))
  assert.deepEqual(moving.labels, ['?'])
  assert.equal(moving.rotations.length, 1)
  assert.equal(view.animated, true)
})

test('an inverted color condition changes the highlight without reversing a boolean switch', () => {
  const raw = structuredClone(station.children.find(node => node.uuid === 'qf111'))
  const rule = raw.userData.bindings[0]
  rule.when = 'off'
  const view = present(new canvas.Img(raw))
  view.update({ samples: { [rule.pointId]: sample(false) } })
  const open = paint(view).strokes[0]
  assert.equal(open.color, rule.activeColor)
  assert.equal(open.path.filter(([op]) => op === 'L').length, 2)
})

test('paused readout still follows quality and current data independently of its blink and color rules', () => {
  const view = present(new canvas.Text({
    text: '设计文字', style: { fillStyle: '#123456' },
    userData: { widget: 'readout', bindings: [
      createBinding('qf111-current', 'value', { prefix: 'Ia ' }),
      createBinding('qf111-closed', 'color'),
      createBinding('qf111-current', 'blink')
    ] }
  }))
  const draw = (amps, closed) => {
    view.update({ samples: { 'qf111-current': amps, 'qf111-closed': closed } })
    return paint(view).labels[0]
  }
  assert.equal(draw(sample(0), sample(null, 'offline')), 'Ia 0.0 A')
  assert.equal(view.node.style.fillStyle, '#008879')
  assert.match(view.badge, /开关位置.*离线/)
  assert.equal(draw(sample(170), sample(false)), 'Ia 170.0 A')
  assert.equal(view.animated, true)
  assert.equal(view.node.style.fillStyle, '#8193A7')
  for (const [state, reason] of [['offline', '离线'], ['bad', '无效'], ['stale', '已过期']]) {
    assert.equal(draw(sample(170, state), sample(true)), 'Ia — ' + reason)
    assert.equal(view.animated, false)
  }
  assert.equal(draw(sample(60), sample(true)), 'Ia 60.0 A')
})

test('an empty text sample has a visible representation distinct from missing data', () => {
  const point = createPoint('e', 'sim', { type: 'string' })
  const view = present(new canvas.Text({
    text: '设计文字', style: { fillStyle: '#123456' }, userData: { bindings: [createBinding(point.id)] }
  }), [point])
  view.update({ samples: { [point.id]: sample('') } })
  assert.equal(paint(view).labels[0], '""')
  view.update({ samples: {} })
  assert.equal(paint(view).labels[0], '— 离线')
})

test('blank, quoted and multiline readings are unambiguous single-line values on the diagram', () => {
  const point = createPoint('e', 'sim', { type: 'string' })
  const view = present(new canvas.Text({
    text: '设计图', style: { fillStyle: '#123456', fontSize: 18 }, userData: { bindings: [createBinding(point.id)] }
  }), [point])
  for (const value of ['  ', ' 前后 ', 'A\nB', '台\t站', '""', '—']) {
    view.update({ samples: { [point.id]: sample(value) } })
    assert.equal(paint(view).labels[0], JSON.stringify(value))
  }
  view.update({ samples: { [point.id]: sample('运行') } })
  assert.equal(paint(view).labels[0], '运行')
})

test('bounded readouts do not push other bays off screen and preserve quality with a long prefix', () => {
  const point = createPoint('e', 'sim', { type: 'string' })
  const rule = createBinding(point.id, 'value', { prefix: '一号站配电间'.repeat(8) })
  const node = new canvas.Text({
    text: '图纸', style: { fontSize: 14, fillStyle: '#123456' }, userData: { bindings: [rule] }
  })
  const view = present(node, [point])
  const raw = sample('🚩'.repeat(128))
  view.update({ samples: { [point.id]: raw } })
  const label = paint(view).labels[0]
  assert.match(label, /🚩…$/u)
  assert.equal(raw.value.length, 256)
  assert.ok(node.size.x <= 14 * 10, 'width is bounded in local font units')
  assert.equal(node.size.y, 14)
  view.update({ samples: { [point.id]: sample(null, 'stale') } })
  assert.match(paint(view).labels[0], /— 已过期$/u)
  assert.ok(node.size.x <= 14 * 10)
  view.update({ samples: { [point.id]: sample('恢复') } })
  assert.match(paint(view).labels[0], /恢复$/u)
  assert.equal(rule.prefix, '一号站配电间'.repeat(8))
})

test('a long live number never loses digits when space for the unit runs out', () => {
  const point = createPoint('e', 'sim', { type: 'number', unit: '千瓦时每年', precision: 6 })
  const node = new canvas.Text({
    text: '功率', style: { fontSize: 14, fillStyle: '#123456' }, userData: { bindings: [createBinding(point.id)] }
  })
  const view = present(node, [point])
  for (const n of [-987654321098.125, Number.MAX_VALUE]) {
    view.update({ samples: { [point.id]: sample(n) } })
    const text = paint(view).labels[0]
    // The canvas must preserve every displayed digit after point precision is applied.
    assert.equal(text, rules.formatValue({ ...point, unit: '' }, n) + '…')
    assert.ok(node.size.x <= 14 * 8)
  }
})

test('badge text stays inside the viewport on both edges and is omitted for an offscreen shape', async () => {
  const { drawBadge } = await vite.ssrLoadModule('/src/monitor/preview/readout.ts')
  const ctx = {
    measureText: text => ({ width: text.length * 9 }),
    fillRect(x, y, w, h) {
      assert.ok(w <= 96, 'a badge on a small symbol should not cover the neighboring bay')
      assert.ok(x >= 4 && x + w <= 386 && y >= 4 && y + h <= 276, 'bounds inside canvas')
    },
    fillText(text, x, y) {
      assert.ok(x >= 4 && x + text.length * 9 <= 386 && y >= 4 && y <= 276)
      assert.doesNotMatch(text, /[\r\n]/)
      labels.push(text)
    }
  }
  const labels = []
  for (const x of [1, 389, -100, 500]) drawBadge(ctx, '特长\n中文'.repeat(40),
    { x, bottom: 276, width: 12, height: 24 }, { viewportWidth: 390, viewportHeight: 280 })
  assert.equal(labels.length, 2)
  assert.ok(labels.every(text => text.endsWith('…')))
})

test('flow stops only for its own invalid input and visibility falls back to the design', () => {
  const view = present(new canvas.Line({
    points: [[0, 0], [60, 0]], style: { strokeStyle: '#146890' },
    userData: { bindings: [
      createBinding('qf111-current', 'flow'), createBinding('qf111-closed', 'visible', { when: 'on' })
    ] }
  }))
  const update = (amps, closed) => view.update({ samples: { 'qf111-current': amps, 'qf111-closed': closed } })
  update(sample(80), sample(false))
  assert.equal(view.node.visible, false)
  assert.equal(view.animated, false)
  update(sample(80), sample(null, 'offline'))
  assert.equal(view.node.visible, true)
  assert.equal(view.animated, true)
  assert.equal(paint(view, 1).strokes[0].color, '#146890')
  assert.notEqual(paint(view, 1).strokes[1].offset, paint(view, 2).strokes[1].offset)
  update(sample(80, 'bad'), sample(true))
  assert.equal(paint(view, 2).strokes.length, 1)
  assert.equal(view.animated, false)
})

test('a lamp distinguishes normal off, unavailable and recovered on', () => {
  const binding = createBinding('qf111-closed', 'color')
  const view = present(new canvas.Ellipse({ width: 24, height: 24, userData: { widget: 'lamp', bindings: [binding] } }))
  const color = state => {
    view.update({ samples: { 'qf111-closed': state } })
    return view.node.style.fillStyle
  }
  assert.equal(color(sample(false)), binding.inactiveColor)
  assert.notEqual(color(sample(null, 'bad')), binding.inactiveColor)
  assert.match(view.badge, /无效/)
  assert.equal(color(sample(true)), binding.activeColor)
  assert.equal(view.badge, '')
})

test('ripple pulses move and breathe modulates opacity without replacing base paint', () => {
  const point = createPoint('e','sim',{type:'boolean'})
  const show = variant => present(new canvas.Ellipse({
    width:30,height:30,style:{fillStyle:'#688199'},
    userData:{bindings:[createBinding(point.id,'blink',{when:'on',variant})]}
  }), [point])
  const pulse = show('ripple')
  pulse.update({samples:{[point.id]:sample(true)}})
  assert.ok(paint(pulse,0.2).dots.length>0)
  pulse.update({samples:{[point.id]:sample(true,'bad')}})
  assert.equal(paint(pulse,0.2).dots.length,0)
  const breathe=show('breathe')
  breathe.update({samples:{[point.id]:sample(true)}})
  assert.ok(paint(breathe,0.5).alpha>=0.65)
  assert.ok(paint(breathe,0.5).alpha<paint(breathe,1).alpha)
})

test('flow paints the current wire path after its bound endpoint moves', () => {
  const view = present(new canvas.Line({
    points: [[0, 0], [50, 80], [110, 80]], style: { strokeStyle: '#146890' },
    userData: { bindings: [createBinding('qf111-current', 'flow')] }
  }))
  view.update({ samples: { 'qf111-current': sample(42) } })
  view.node.setPoints([[30, 12], [50, 80], [110, 80]])
  const { strokes } = paint(view, 0.5)
  assert.equal(strokes.length, 2)
  assert.deepEqual(strokes[0].path, [['M', 30, 12], ['L', 50, 80], ['L', 110, 80]])
  assert.deepEqual(strokes[1].path, strokes[0].path)
})

test('a reading badge uses its configured accent only for valid data and keeps the digits legible', async () => {
  const { drawBadge } = await vite.ssrLoadModule('/src/monitor/preview/readout.ts')
  const rule = createBinding('qf111-current', 'value', { activeColor: '#8E22AD', prefix: 'Ia ' })
  const view = present(new canvas.Rect({ width: 120, height: 20, userData: { bindings: [rule] } }))
  for (const [state, color, label] of [[sample(15), '#8E22AD', 'Ia 15.0 A'], [sample(null, 'bad'), '#617895', 'Ia — 无效']]) {
    const blocks = [], text = []
    const ctx = {
      measureText: value => ({ width: value.length * 6 }),
      fillRect(x, y, w, h) { blocks.push({ color: this.fillStyle, x, y, w, h }) },
      fillText(content) { text.push([this.fillStyle, content]) }
    }
    view.update({ samples: { [rule.pointId]: state } })
    drawBadge(ctx, view.badge, { x: 60, bottom: 20, width: 120, height: 20 },
      { viewportWidth: 240, viewportHeight: 90 }, view.badgeColor)
    assert.deepEqual(text, [['#FFFFFF', label]])
    assert.deepEqual(blocks.map(b => b.color), ['#173653', color])
    assert.equal(blocks[0].y + blocks[0].h, blocks[1].y + blocks[1].h)
    assert.equal(blocks[1].x, blocks[0].x)
    assert.equal(blocks[1].w, blocks[0].w)
  }
})

test('a reverse bar starts at zero for a positive upper limit, clamps and marks unavailable data', () => {
  const point = createPoint('e', 'sim', { high: 40 })
  const bar = createBinding(point.id, 'bar', { reverse: true })
  const view = present(new canvas.Rect({
    width: 100, height: 20, userData: { widget: 'bar', bindings: [bar] }
  }), [point])
  const draw = state => {
    view.update({ samples: { [point.id]: state } })
    return paint(view)
  }
  const zero = draw(sample(0))
  assert.deepEqual(zero.rectangles, [[bar.inactiveColor, 0, 0, 100, 20]])
  assert.deepEqual(draw(sample(-1)), zero)
  assert.deepEqual(draw(sample(20)).rectangles[1], [bar.activeColor, 50, 0, 50, 20])
  assert.deepEqual(draw(sample(50)).rectangles[1], [bar.activeColor, 0, 0, 100, 20])
  const offline = draw(sample(40, 'offline'))
  assert.notDeepEqual(offline, zero)
  assert.ok(!offline.rectangles.some(([color]) => color === bar.activeColor))
  assert.deepEqual(draw(sample(0)), zero)
})

test('a trend keeps its light background and last real samples, leaving holes and isolated dots', () => {
  const id = 'qf111-current'
  const view = present(new canvas.Rect({
    width: 92, height: 32, style: { fillStyle: '#FFFFFF' },
    userData: { widget: 'trend', bindings: [createBinding(id)] }
  }))
  const samples = [sample(0), sample(10), sample(5, 'bad'), sample(NaN), sample(5),
    sample('0'), sample(Infinity), sample(false), sample(10, 'offline')]
  assert.deepEqual(rules.seriesSegments(samples, 80, 20), [[[0, 20], [10, 0]], [[40, 10]]])
  view.update({ samples: { [id]: samples.at(-1) }, history: { [id]: samples } })
  const graph = paint(view)
  assert.equal(graph.rectangles[0][0], '#FFFFFF')
  assert.deepEqual(graph.strokes.map(s => s.path), [[['M', 0, 20], ['L', 10, 0]]])
  assert.deepEqual(graph.dots, [[40, 10]])
  assert.match(view.badge, /离线/)
})

test('a separate color rule tints the trace and preserves its light background', () => {
  const id = 'qf111-current'
  const color = createBinding('qf111-closed', 'color')
  const view = present(new canvas.Rect({
    width: 92, height: 32, style: { fillStyle: '#FFFFFF' },
    userData: { widget: 'trend', bindings: [createBinding(id), color] }
  }))
  view.update({ samples: { [id]: sample(1), 'qf111-closed': sample(true) }, history: { [id]: [sample(0), sample(1)] } })
  const graph = paint(view)
  assert.equal(graph.rectangles[0][0], '#FFFFFF')
  assert.equal(graph.strokes[0].color, color.activeColor)
})

test('a group passes status to its contents, respecting independent colors, meters and label contrast', () => {
  const points = new Map(station.project.points.map(point => [point.id, point]))
  const own = createBinding('qf100-closed', 'color', { activeColor: '#720099', inactiveColor: '#553366' })
  const parent = createBinding('qf111-closed', 'color')
  const group = new canvas.Group({ userData: { bindings: [parent] } })
  const inner = new canvas.Group()
  const nested = new canvas.Group({ userData: { bindings: [own] } })
  const box = new canvas.Box({ style: { fillStyle: '#F0FFFF' } })
  const text = new canvas.Text({ text: '标签', style: { fillStyle: '#111111' } })
  const rect = (bindings = []) => new canvas.Rect({
    width: 24, height: 12, style: { fillStyle: '#0000BB', strokeStyle: '#444444' }, userData: { bindings }
  })
  const plain = rect()
  const independent = rect([own])
  const nestedRect = rect()
  const line = new canvas.Line({ points: [[0, 0], [40, 30]], style: { strokeStyle: '#880000' } })
  const value = createBinding('qf111-current', 'value', { activeColor: '#0088EE' })
  const reading = new canvas.Text({ text: 'Ia', style: { fillStyle: '#111111' }, userData: { bindings: [value] } })
  const bar = rect([createBinding('qf111-current', 'bar')])
  box.add(text)
  nested.add(nestedRect)
  inner.add(plain, independent, nested, box, line, reading, bar)
  group.add(inner)
  const root = new canvas.Group().add(group)
  const original = structuredClone(group.userData)
  const views = Presentation.install(root, points)
  const refresh = (state, tint) => {
    const samples = { 'qf111-closed': state, 'qf100-closed': sample(false), 'qf111-current': sample(40) }
    for (const effect of views) effect.update({ samples })
    assert.equal(plain.style.fillStyle, tint)
    assert.equal(plain.style.strokeStyle, '#444444')
    assert.equal(independent.style.fillStyle, own.inactiveColor)
    assert.equal(nestedRect.style.fillStyle, own.inactiveColor)
    assert.equal(line.style.strokeStyle, tint)
    assert.equal(box.style.fillStyle, tint)
    assert.equal(text.style.fillStyle, '#111111')
    assert.equal(reading.style.fillStyle, value.activeColor)
    assert.equal(bar.style.fillStyle, '#0000BB')
    assert.equal(views.filter(effect => effect.badge).length, state.quality === 'good' ? 0 : 1)
  }
  refresh(sample(true), parent.activeColor)
  refresh(sample(false), parent.inactiveColor)
  refresh(sample(null, 'offline'), '#617895')
  refresh(sample(true), parent.activeColor)
  assert.equal(plain.userData.bindings.length, 0)
  assert.deepEqual(group.userData, original)
})

test('status recolors only the painted stroke on hollow shapes, keeping transparent fills empty', () => {
  const color = createBinding('qf111-closed', 'color')
  for (const Shape of [canvas.Rect, canvas.Ellipse, canvas.Box, canvas.Text]) {
    for (const fillStyle of [undefined, 'transparent', '#FFFFFF00', 'rgba(24, 40, 92, 0)']) {
      const view = present(new Shape({
        width: 40, height: 30, style: { strokeStyle: '#112233', fillStyle, lineWidth: 3 },
        userData: { bindings: [color] }
      }))
      for (const [signal, expected] of [[true, color.activeColor], [false, color.inactiveColor], [null, '#617895']]) {
        view.update({ samples: { 'qf111-closed': sample(signal) } })
        assert.equal(view.node.style.strokeStyle, expected, Shape.name)
        assert.equal(view.node.style.fillStyle, fillStyle)
        assert.equal(view.node._style.lineWidth, 3)
      }
    }
  }
})

test('a conditional outline readout restores both the original ink and the design label', () => {
  const value = createBinding('qf111-current', 'value', { when: 'above', threshold: 60 })
  const view = present(new canvas.Text({
    text: '限流', style: { strokeStyle: '#223355' }, userData: { bindings: [value] }
  }))
  for (const [state, color, label] of [
    [sample(null, 'offline'), '#617895', '— 离线'], [sample(70), value.activeColor, '70.0 A'],
    [sample(60), '#223355', '限流'], [sample(20), '#223355', '限流']
  ]) {
    view.update({ samples: { 'qf111-current': state } })
    const { labels, outlines } = paint(view)
    assert.deepEqual(labels, [])
    assert.deepEqual(outlines, [[color, label]])
  }
  const bare = present(new canvas.Text({ text: '无底色', userData: { bindings: [value] } }))
  for (const n of [75, 40]) {
    bare.update({ samples: { 'qf111-current': sample(n) } })
    assert.deepEqual(paint(bare).labels, n > 60 ? ['75.0 A'] : [])
  }
})

test('an invalid readout overrides the live highlight of another signal until recovery', () => {
  const color = createBinding('qf111-closed', 'color', { activeColor: '#FF00AA' })
  const view = present(new canvas.Text({
    text: '电流', style: { fillStyle: '#223355' },
    userData: { bindings: [createBinding('qf111-current'), color] }
  }))
  for (const quality of ['good', 'bad', 'offline', 'stale', 'good']) {
    view.update({ samples: { 'qf111-current': sample(5, quality), 'qf111-closed': sample(true) } })
    assert.equal(view.node.style.fillStyle, quality === 'good' ? color.activeColor : '#617895')
    assert.equal(paint(view).labels[0].includes('—'), quality !== 'good')
  }
})

test('a trend condition hides the trace without losing its history and still marks bad quality', () => {
  const id = 'qf111-current'
  const value = createBinding(id, 'value', { when: 'above', threshold: 60 })
  const view = present(new canvas.Rect({
    width: 120, height: 48, style: { fillStyle: '#FFFFFF' }, userData: { widget: 'trend', bindings: [value] }
  }))
  const history = { [id]: [sample(30)] }
  const draw = state => {
    history[id].push(state)
    view.update({ samples: { [id]: state }, history })
    const result = paint(view)
    assert.equal(result.rectangles[0][0], '#FFFFFF')
    return result.strokes
  }
  assert.equal(draw(sample(60)).length, 0)
  assert.equal(draw(sample(61))[0].path.length, 3)
  assert.equal(draw(sample(12)).length, 0)
  assert.equal(draw(sample(12, 'bad'))[0].color, '#617895')
  assert.match(view.badge, /无效/)
  assert.equal(draw(sample(30)).length, 0)
  assert.equal(draw(sample(85)).length, 2)
  assert.equal(view.badge, '')
})
