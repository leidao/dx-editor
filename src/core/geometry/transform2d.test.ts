import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildDocIndex } from '#core/doc/indexBuilder'
import {
  applyAffineToPoint,
  composeAffine,
  computeBusbarWorldPoint,
  computePortWorldAngle,
  computePortWorldDirection,
  computePortWorldPoint,
  determinantAffine,
  getAnchorWorldMatrix,
  getBusbarWorldPointById,
  getContentWorldMatrix,
  getPortWorldPointById,
  IDENTITY_AFFINE,
  invertAffine,
  multiplyAffine
} from '#core/geometry/transform2d'
import type { Drawing } from '#core/types'

function assertPointNear(actual: readonly [number, number] | null, expected: readonly [number, number], eps = 1e-9) {
  assert.ok(actual, '期望计算出有效二维坐标点')
  const err = Math.hypot(actual[0] - expected[0], actual[1] - expected[1])
  assert.ok(err <= eps, `坐标误差 ${err} 超出阈值 ${eps}：actual=${JSON.stringify(actual)}, expected=${JSON.stringify(expected)}`)
}

test('2D 仿射矩阵合成、乘序、求逆与奇异矩阵保护', () => {
  const m1 = composeAffine(120, -45, (37 * Math.PI) / 180, -1.5, 2.25)
  const m2 = composeAffine(-30, 80, -1.1, 0.8, -1.2)
  const combined = multiplyAffine(m1, m2)
  assert.ok(Math.abs(determinantAffine(m1) - -1.5 * 2.25) < 1e-12)

  const inv = invertAffine(combined)
  assert.ok(inv)
  const p: [number, number] = [42.5, -19.25]
  const world = applyAffineToPoint(combined, p[0], p[1])
  const back = applyAffineToPoint(inv, world[0], world[1])
  assertPointNear(back, p, 1e-11)

  // 缩放为 0 的奇异矩阵必须安全返回 null
  assert.equal(invertAffine(composeAffine(10, 20, 0.5, 0, 1)), null)
})

test('严格区分 anchorWorldMatrix 与 contentWorldMatrix（仅 Img/Text 应用 offset，Ellipse 忽略 offset）', () => {
  const doc: Drawing = {
    schemaVersion: 2,
    project: { name: 'p', description: '', background: '#fff', sources: [], entities: [], points: [] },
    children: [
      {
        tag: 'Group',
        uuid: 'g1',
        position: [100, 200],
        rotate: Math.PI / 2,
        scale: [2, 2],
        children: [
          {
            tag: 'Img',
            uuid: 'img1',
            position: [10, 0],
            offset: [-20, -10],
            size: [40, 20],
            userData: { ellipseData: [{ x: 40, y: 10, dir: 'right' }], portSize: [40, 20] }
          },
          {
            tag: 'Ellipse',
            uuid: 'el1',
            position: [10, 0],
            offset: [999, 999],
            width: 30,
            height: 20
          }
        ]
      }
    ]
  }
  const index = buildDocIndex(doc)
  const imgAnchor = getAnchorWorldMatrix(index, 'img1')!
  const imgContent = getContentWorldMatrix(index, 'img1')!
  assert.notDeepEqual(imgAnchor, imgContent)
  // g1 旋转 90° 且放大 2 倍：img1 锚点局部 (10,0) -> 世界 (100, 220)
  assertPointNear([imgAnchor[4], imgAnchor[5]], [100, 220])
  // offset (-20, -10) 经 90° * 2 倍变换后偏移 (+20, -40) -> 内容原点 (120, 180)
  assertPointNear([imgContent[4], imgContent[5]], [120, 180])

  // 端口 (40, 10) 基于 contentWorldMatrix 计算：组内位移 (10 - 20 + 40, 0 - 10 + 10) = (30, 0) -> 世界 (100, 260)
  assertPointNear(getPortWorldPointById(index, 'img1', 0), [100, 260])
  // 原向 right 旋转 +90° 后量化方向为 down (90°)
  assert.equal(computePortWorldDirection(index.byUuid.get('img1')!.record, imgAnchor, 0), 'down')
  assert.equal(computePortWorldAngle(index.byUuid.get('img1')!.record, imgAnchor, 0), 90)

  // Ellipse 的历史废弃 offset 不得混入 contentWorldMatrix
  assert.deepEqual(getAnchorWorldMatrix(index, 'el1'), getContentWorldMatrix(index, 'el1'))
})

test('端口缩放映射（portSize !== size）、镜像负缩放与有效母线线段插值', () => {
  const mirroredImg = {
    tag: 'Img',
    uuid: 'm-img',
    position: [50, 80],
    scale: [-1, 1],
    rotate: 0,
    offset: [-30, -20],
    size: [60, 40],
    userData: {
      portSize: [30, 20],
      ellipseData: [{ x: 30, y: 10, dir: 'right' }]
    }
  }
  const anchor = composeAffine(50, 80, 0, -1, 1)
  // port (30,10) 按 size/portSize 放大 2 倍 -> (60, 20)，加 offset (-30,-20) -> (30, 0)，再经 scale [-1,1] + pos (50,80) -> (20, 80)
  assertPointNear(computePortWorldPoint(mirroredImg, anchor, 0), [20, 80])
  assert.equal(computePortWorldDirection(mirroredImg, anchor, 0), 'left')

  const busDoc: Drawing = {
    schemaVersion: 2,
    project: { name: 'p', description: '', background: '#fff', sources: [], entities: [], points: [] },
    children: [
      {
        tag: 'Line',
        uuid: 'bus-ok',
        position: [10, 20],
        points: [[0, 0], [100, 0], [100, 80]],
        userData: { role: 'busbar' }
      },
      {
        tag: 'Line',
        uuid: 'bus-fake',
        position: [10, 20],
        hittable: false,
        points: [[0, 0], [100, 0]],
        userData: { role: 'busbar' }
      }
    ]
  }
  const idx = buildDocIndex(busDoc)
  assertPointNear(getBusbarWorldPointById(idx, 'bus-ok', 1, 0.25), [110, 40])
  // hittable: false 的装饰假母线严禁当作有效母线计算挂点
  assert.equal(getBusbarWorldPointById(idx, 'bus-fake', 0, 0.5), null)
  assert.equal(computeBusbarWorldPoint(busDoc.children[1], IDENTITY_AFFINE, 0, 0.5), null)
})
