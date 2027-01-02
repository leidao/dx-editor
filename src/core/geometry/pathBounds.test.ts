import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { computeRecordWorldAabb } from '#core/geometry/bounds2d'
import { computeSvgPathWorldAabb } from '#core/geometry/pathBounds'
import { IDENTITY_AFFINE } from '#core/geometry/transform2d'

describe('E-W3 R1 [Major-1] core/geometry Path 精确圆弧包围盒与紧贴标志位解析', () => {
  it('紧贴标志位圆角顶栏、弦长超直径放大、近整圆大弧与 45° 旋转半圆弧精确匹配解析极值', () => {
    // 1. 紧贴标志位 A20 20 0 0120 0 / A20 20 0 01160 20
    const b1 = computeRecordWorldAabb({
      uuid: 'p1',
      tag: 'Path',
      d: 'M0 20 A20 20 0 0120 0 H140 A20 20 0 01160 20 V90 H0 Z'
    })
    assert.ok(b1)
    assert.ok(Math.abs(b1.minX - 0) < 1e-6)
    assert.ok(Math.abs(b1.minY - 0) < 1e-6)
    assert.ok(Math.abs(b1.maxX - 160) < 1e-6)
    assert.ok(Math.abs(b1.maxY - 90) < 1e-6)

    // 2. 弦长超直径 (弦长 100 > 直径 20 -> 自动放大至 R=50，上半圆 y in [-50, 0])
    const b2 = computeRecordWorldAabb({
      uuid: 'p2',
      tag: 'Path',
      d: 'M 0 0 A 10 10 0 0 1 100 0'
    })
    assert.ok(b2)
    assert.ok(Math.abs(b2.minX - 0) < 1e-6)
    assert.ok(Math.abs(b2.minY - -50) < 1e-6)
    assert.ok(Math.abs(b2.maxX - 100) < 1e-6)
    assert.ok(Math.abs(b2.maxY - 0) < 1e-6)

    // 3. 大弧 M 0 0 A 100 100 0 1 1 0 1 -> 圆心 (sqrt(100^2 - 0.25), 0.5)，四至 [0, -99.5, ~200, 100.5]
    const b3 = computeRecordWorldAabb({
      uuid: 'p3',
      tag: 'Path',
      d: 'M 0 0 A 100 100 0 1 1 0 1'
    })
    assert.ok(b3)
    const exactCx = Math.sqrt(100 * 100 - 0.25)
    assert.ok(Math.abs(b3.minX - 0) < 1e-6)
    assert.ok(Math.abs(b3.minY - -99.5) < 1e-6)
    assert.ok(Math.abs(b3.maxX - (exactCx + 100)) < 1e-5)
    assert.ok(Math.abs(b3.maxY - 100.5) < 1e-6)

    // 4. 旋转 45° 半圆弧 M 0 0 A 50 50 0 0 1 100 0 -> [0, 25*sqrt(2)-50, 25*sqrt(2)+50, 50*sqrt(2)]
    const b4 = computeRecordWorldAabb({
      uuid: 'p4',
      tag: 'Path',
      rotate: Math.PI / 4,
      d: 'M 0 0 A 50 50 0 0 1 100 0'
    })
    assert.ok(b4)
    const c25 = 25 * Math.SQRT2
    assert.ok(Math.abs(b4.minX - 0) < 1e-5)
    assert.ok(Math.abs(b4.minY - (c25 - 50)) < 1e-5)
    assert.ok(Math.abs(b4.maxX - (c25 + 50)) < 1e-5)
    assert.ok(Math.abs(b4.maxY - 50 * Math.SQRT2) < 1e-5)
  })

  it('非法路径、相对指令累加越界与超段路径安全返回 null', () => {
    assert.equal(computeSvgPathWorldAabb('', IDENTITY_AFFINE), null)
    assert.equal(computeSvgPathWorldAabb('L 10 20', IDENTITY_AFFINE), null)
    assert.equal(computeSvgPathWorldAabb('M 0 0 A 10 10 0 2 1 20 20', IDENTITY_AFFINE), null)
    assert.equal(computeSvgPathWorldAabb('M 0 0 h 600000000 h 600000000', IDENTITY_AFFINE), null)
    assert.equal(computeSvgPathWorldAabb('M0 0' + 'h1'.repeat(1025), IDENTITY_AFFINE), null)
  })
})
