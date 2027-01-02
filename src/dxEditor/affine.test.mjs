import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

globalThis.document = {
  createElement: () => ({ getContext: () => ({ measureText: text => ({ width: text.length * 10 }) }) })
}
globalThis.Image = class { src = '' }

let server
let Group, Img, Matrix3, Rect, Text, Vector2
let poseFromMatrix, worldPose, transformedPose

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom'
  })
  ;({ Group, Img, Matrix3, Rect, Text, Vector2 } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ poseFromMatrix, worldPose, transformedPose } = await server.ssrLoadModule('/src/dxEditor/affine.ts'))
})

after(async () => { await server?.close() })

const shear = /无法无损变换，请选择上级组合操作/

test('非等比父组下旋转的子图形不能丢弃错切后换父', () => {
  const parent = new Group({ scale: [3, 1] })
  const node = new Rect({ rotate: Math.PI / 4, width: 20, height: 10 })
  parent.add(node)
  const matrix = parent.matrix.multiply(node.matrix)
  const original = parent.toJSON()
  assert.throws(() => poseFromMatrix(matrix), shear)
  assert.throws(() => worldPose(node), shear)
  assert.throws(() => transformedPose(node, { rotate: Math.PI / 4 }), shear)
  assert.deepEqual(parent.toJSON(), original)
})

test('按各自轴长校验误差，极小轴上的错切也不可忽略', () => {
  for (const [x, y] of [[1e-12, 8e8], [8e8, 1e-12], [1e-12, 1e-12]]) {
    const matrix = new Matrix3().scale(-x, y).rotate(-0.73).translate(1e9, -1e9)
    const original = matrix.elements.slice()
    const pose = poseFromMatrix(matrix)
    const result = new Rect(pose).matrix.elements
    assert.deepEqual(matrix.elements, original)
    assert.deepEqual(pose.position, [1e9, -1e9])
    assert.ok(pose.scale[0] * pose.scale[1] < 0)
    for (const [index, length] of [[0, x], [1, x], [3, y], [4, y]]) {
      assert.ok(Math.abs(result[index] - original[index]) <= length * 1e-12)
    }
    matrix.elements[x < y ? 1 : 3] += Math.min(x, y) * 1e-5
    assert.throws(() => poseFromMatrix(matrix), shear)
  }
})

test('拒绝非有限、投影、奇异矩阵和超出工程范围的分解结果', () => {
  for (const matrix of [
    new Matrix3().makeTranslation(Infinity, 0),
    new Matrix3().makeRotation(NaN),
    new Matrix3().set(1, 0, 0, 0, 1, 0, 1e-12, 0, 1),
    new Matrix3().set(1, 0, 0, 0, 1, 0, 0, 0, 0),
    new Matrix3().set(1, 2, 0, 2, 4, 0, 0, 0, 1),
    new Matrix3().makeScale(1, 0),
    new Matrix3().makeTranslation(0, -1e9 - 1),
    new Matrix3().scale(1, 1.1e9).rotate(Math.PI / 4)
  ]) assert.throws(() => poseFromMatrix(matrix), /[\u4e00-\u9fff]/)
  assert.deepEqual(poseFromMatrix(new Matrix3().makeScale(-1e9, 1)), {
    position: [0, 0], rotate: 0, scale: [-1e9, 1]
  })
})

test('工程允许的缩放上限在旋转后仍可分解，结果不越界', () => {
  const matrix = new Matrix3().scale(1e9, 1).rotate(1.4)
  const pose = poseFromMatrix(matrix)
  assert.ok(Math.abs(pose.scale[0] - 1e9) < 1e-6 && pose.scale[0] <= 1e9)
})

function drawingPoints(node) {
  const matrix = node.moMatrix ?? node.worldMatrix
  return [[0, 0], [20, 0], [0, 10]].map(([x, y]) => new Vector2(x, y).applyMatrix3(matrix))
}

function checkPoints(node, expected) {
  drawingPoints(node).forEach((point, i) => {
    assert.ok(point.distanceTo(expected[i]) < 1e-8, `点 ${i} 偏移 ${point.distanceTo(expected[i])}`)
  })
}

test('镜像父组内文字和图片换到根层或绕世界边界中心旋转翻转时只应用一次 offset', () => {
  for (const [Shape, attrs] of [[Text, { text: 'AB' }], [Img, { size: [20, 10] }]]) {
    const parent = new Group({ rotate: -0.37, scale: [-2, 2], position: [10, -50] })
    const root = new Group({ rotate: 0.8, position: [100, 70] }).add(parent)
    const options = { ...attrs, position: [9, 4], scale: [2, 0.75], rotate: 0.21, offset: [7, -8] }
    const node = new Shape(options)
    parent.add(node)
    const original = root.toJSON()
    const { x, y } = node.bounds
    const points = drawingPoints(node)
    checkPoints(new Shape({ ...options, ...worldPose(node) }), points)
    for (const change of [{ rotate: Math.PI / 2 }, { flip: 'x' }, { flip: 'y' }]) {
      const pose = transformedPose(node, change)
      const transformed = new Shape({ ...options, parent, ...pose })
      checkPoints(transformed, points.map(p => {
        if (change.flip === 'x') return new Vector2(2 * x - p.x, p.y)
        if (change.flip === 'y') return new Vector2(p.x, 2 * y - p.y)
        return new Vector2(x - (p.y - y), y + (p.x - x))
      }))
    }
    assert.deepEqual(root.toJSON(), original)
    assert.equal(node.parent, parent)
    assert.deepEqual([node.bounds.x, node.bounds.y], [x, y])
  }
})

test('非等比父组下只要求最终局部矩阵可表示', () => {
  const parent = new Group({ scale: [3, 1] })
  const node = new Rect({ width: 20, height: 10, rotate: Math.PI / 4 })
  parent.add(node)
  const points = drawingPoints(node)
  const pose = transformedPose(node, { flip: 'x' })
  checkPoints(new Rect({ parent, ...pose }), points.map(p => new Vector2(2 * node.bounds.x - p.x, p.y)))
})

test('父组求逆后齐次分量的舍入不应阻止旋转', () => {
  const parent = new Group({ scale: [1.2, -1.2], rotate: 0.37 })
  const node = new Rect({ width: 20, height: 10 })
  parent.add(node)
  const { x, y } = node.bounds
  const pose = transformedPose(node, { rotate: Math.PI / 2 })
  checkPoints(new Rect({ parent, ...pose }), drawingPoints(node).map(p => new Vector2(x + y - p.y, y + p.x - x)))
})

test('极端比例的父组下翻转保持小轴，局部重组误差放大到世界坐标后应拒绝', () => {
  const parent = new Group({ scale: [1e8, 1e-8] })
  const node = new Rect({ width: 1, height: 1 })
  parent.add(node)
  const flipped = new Rect({ parent, ...transformedPose(node, { flip: 'y' }) })
  const [, , , c, d] = flipped.worldMatrix.elements
  assert.ok(Math.hypot(c, d + 1e-8) < 1e-18)

  parent.scale.y = 1
  node.computeBoundsBox()
  assert.throws(() => transformedPose(node, { rotate: Math.PI / 2 }), shear)
})

test('拒绝空组、无序和非有限边界', () => {
  const invalid = new Rect({ width: 20, height: 10 })
  invalid.computeBoundsBox()
  invalid.bounds.min.x = 30
  const nan = new Rect({ width: 20, height: 10 })
  nan.computeBoundsBox()
  nan.bounds.max.y = NaN
  for (const node of [new Group(), invalid, nan]) {
    assert.throws(() => worldPose(node), /边界/)
    assert.throws(() => transformedPose(node, { flip: 'y' }), /边界/)
  }
})

test('父组不可逆、角度非法或变换后越界均拒绝', () => {
  const node = new Rect({ position: [1e9 - 1, 0], width: 20, height: 10 })
  node.computeBoundsBox()
  assert.throws(() => transformedPose(node, { flip: 'x' }), /范围/)
  assert.throws(() => transformedPose(node, { rotate: NaN }), /[\u4e00-\u9fff]/)
  new Group({ scale: [0, 2] }).add(node)
  assert.throws(() => transformedPose(node, { rotate: 1 }), /不可逆/)
  assert.throws(() => worldPose(node), /不可逆/)
})

test('连续旋转及成对翻转恢复原始位置和朝向', () => {
  const parent = new Group({ position: [40, -19], rotate: 0.83, scale: [1.7, -1.7] })
  const node = new Rect({ width: 20, height: 10, position: [17, 9], rotate: 0.24, scale: [-0.8, 1.5] })
  parent.add(node)
  const original = drawingPoints(node)
  for (let i = 0; i < 100; i++) {
    for (const change of [{ rotate: Math.PI / 2 }, { flip: 'x' }, { flip: 'x' }]) {
      node.setOption(transformedPose(node, change))
      node.computeBoundsBox()
    }
  }
  checkPoints(node, original)
})
