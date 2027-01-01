import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  getEffectiveLineRole,
  getRawLineRole,
  isEffectiveBusbar
} from '#core/topology/lineRole'

test('有效母线判定：仅当 role === busbar 且 hittable !== false 时视为母线', () => {
  assert.equal(isEffectiveBusbar({ tag: 'Line', userData: { role: 'busbar' } }), true)
  assert.equal(isEffectiveBusbar({ tag: 'Line', hittable: true, userData: { role: 'busbar' } }), true)
  assert.equal(isEffectiveBusbar({ tag: 'Line', name: '母线' }), true)

  // hittable: false 的假母线（含历史存档装饰线）一律不视为有效母线，且有效角色降为 drawing 而非 wire
  const fakeDecorativeBus = { tag: 'Line', hittable: false, userData: { role: 'busbar' } }
  assert.equal(getRawLineRole(fakeDecorativeBus), 'busbar')
  assert.equal(isEffectiveBusbar(fakeDecorativeBus), false)
  assert.equal(getEffectiveLineRole(fakeDecorativeBus), 'drawing')

  // 非 Line 图元或普通导线/手绘线均不是母线
  assert.equal(isEffectiveBusbar({ tag: 'Rect', hittable: true, userData: { role: 'busbar' } }), false)
  assert.equal(isEffectiveBusbar({ tag: 'Line', hittable: true, userData: { role: 'drawing' } }), false)
  assert.equal(isEffectiveBusbar({ tag: 'Line', hittable: true, userData: { role: 'wire' } }), false)
  assert.equal(getEffectiveLineRole({ tag: 'Line', hittable: false, userData: { role: 'wire' } }), 'wire')
})
