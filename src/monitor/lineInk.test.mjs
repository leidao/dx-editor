import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'

let vite, Line, Group, lineInk
before(async () => {
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
  vite = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  ;({ Line, Group } = await vite.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ lineInk } = await vite.ssrLoadModule('/src/monitor/lineInk.ts'))
})
after(() => vite?.close())

function check(line, width, expected) {
  const bounds = lineInk(line, width)
  const actual = [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY]
  assert.ok(actual.every((n, i) => Math.abs(n - expected[i]) < 1e-8), `[${actual}] != [${expected}]`)
}

test('zero stroke width retains the transformed fill path without the picking buffer', () => {
  const line = new Line({ points: [[0, 0], [3, 4], [10, 0]], position: [10, 20],
    rotate: Math.PI / 2, scale: [-2, 3], style: { lineWidth: 100, lineCap: 'square' } })
  check(line, 0, [-2, 0, 10, 20])
})

test('the 3800 × 120 busbar occupies 3820 × 140 before margins and scaling', () => {
  const line = new Line({ position: [-1900, -60], points: [[0, 0], [3800, 0], [3800, 120]],
    style: { strokeStyle: '#d52324', lineWidth: 40 } })
  check(line, 40, [-1900, -80, 1920, 60])
})

test('diagonal caps follow the first and last nonzero segments', () => {
  const points = [[2, -5], [2, -5], [32, 35], [32, 35]]
  check(new Line({ points, style: { lineCap: 'butt' } }), 10, [-2, -8, 36, 38])
  check(new Line({ points, style: { lineCap: 'square' } }), 10, [-5, -12, 39, 42])
  check(new Line({ points, style: { lineCap: 'round' } }), 10, [-3, -10, 37, 40])
})

test('a repeated apex has one outer miter up to the limit, then a bevel', () => {
  const points = [[-30, 40], [0, 0], [0, 0], [30, 40]]
  const apex = (style, y) => check(new Line({ points, style }), 6, [-32.4, y, 32.4, 41.8])
  apex({ miterLimit: 5 / 3 }, -5)
  apex({ miterLimit: 0 }, -5)
  apex({ miterLimit: 1.6 }, -1.8)
  apex({ lineJoin: 'bevel' }, -1.8)
  apex({ lineJoin: 'round' }, -3)
})

test('a very sharp turn bevels at the default limit, including when Canvas ignores a zero limit', () => {
  const points = [[-1, 20], [0, 0], [1, 20]]
  for (const style of [{}, { miterLimit: 0 }]) {
    check(new Line({ points, style }), 2 * Math.sqrt(401), [-21, -1, 21, 21])
  }
})

test('caps and joins cover only their own arcs on a short open path that doubles back', () => {
  const points = [[0, 0], [1, 0], [0, 0]]
  check(new Line({ points, style: { lineJoin: 'round' } }), 10, [0, -5, 6, 5])
  check(new Line({ points, style: { lineCap: 'round' } }), 10, [-5, -5, 1, 5])
})

test('coincident points have no direction, a round dot or an axis-aligned local square', () => {
  const points = [[3, 4], [3, 4]]
  check(new Line({ points }), 4, [3, 4, 3, 4])
  check(new Line({ points, style: { lineCap: 'round' } }), 4, [1, 2, 5, 6])
  const rotated = new Line({ points: [[0, 0], [0, 0]], rotate: Math.PI / 4, style: { lineCap: 'square' } })
  const r = 2 * Math.SQRT2
  check(rotated, 4, [-r, -r, r, r])
  check(new Line({ points: [[3, 4]], style: { lineCap: 'round' } }), 4, [3, 4, 3, 4])
  assert.equal(lineInk(new Line(), 4).minX, Infinity)
})

test('joins use local angles and world extrema under nested rotations, reflection and unequal scales', () => {
  const parent = new Group({ position: [10, 20], rotate: Math.PI / 2, scale: [-2, 3] })
  const line = new Line({ points: [[0, 0], [10, 0], [10, 10]], rotate: Math.PI / 4, scale: [2, 1] })
  parent.add(line)
  // World X = 10 - 3(2x + y)/√2, Y = 20 - 2(2x - y)/√2. The miter tip is (12, -2).
  const s = Math.SQRT2
  const expected = minY => [10 - 51 * s, minY, 10 + 3 * s, 20 + 2 * s]
  check(line, 4, expected(20 - 26 * s))
  line.style = { miterLimit: 1.3 }
  check(line, 4, expected(20 - 24 * s))
  line.style = { lineJoin: 'round' }
  check(line, 4, expected(20 - 20 * s - 2 * Math.sqrt(10)))
})

test('dashes can add caps inside a path without losing a join that spans a dash', () => {
  const points = [[0, 0], [40, 30], [0, 60]]
  const style = { lineCap: 'square', lineJoin: 'bevel' }
  check(new Line({ points, style }), 10, [-7, -7, 43, 67])
  check(new Line({ points, style: { ...style, lineDash: [50, 5] } }), 10, [-7, -7, 47, 67])
  check(new Line({ points, style: { ...style, lineCap: 'round', lineDash: [50, 5] } }), 10, [-5, -5, 45, 65])
  check(new Line({ points, style: { lineDash: [70, 5] } }), 10, [-3, -4, 40 + 25 / 3, 64])
})
