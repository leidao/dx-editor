import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as rules from './rules.ts'

const point = { type: 'number', precision: 2, unit: 'kV' }
const sample = (value, quality = 'good') => ({ value, quality, ts: 1 })

test('only readings that round to zero or reach 10¹² switch to scientific notation', () => {
  assert.equal(rules.formatValue(point, 0), '0.00 kV')
  assert.equal(rules.formatValue(point, 0.005), '0.01 kV')
  assert.equal(rules.formatValue(point, 999999999999), '999999999999.00 kV')
  assert.equal(rules.formatValue(point, -0.004), '-4.00e-3 kV')
  assert.equal(rules.formatValue(point, 1e12), '1.00e+12 kV')
  assert.equal(rules.formatValue(point, -1e308), '-1.00e+308 kV')
  assert.equal(rules.formatValue({ ...point, precision: 0, unit: '' }, 0.25), '3e-1')
  assert.match(rules.formatValue(point, Number.MIN_VALUE), /^\d\.\d{2}e-324 kV$/)
  assert.equal(rules.formatValue(point, Infinity), '—')
  assert.equal(rules.formatValue(point, ' 0\n'), ' 0\n')
})

test('alarm and trend pairs keep normal precision unless distinct values look identical', () => {
  assert.equal(typeof rules.formatPair, 'function')
  assert.deepEqual(rules.formatPair(point, 1, 2), ['1.00 kV', '2.00 kV'])
  assert.deepEqual(rules.formatPair(point, 1, 1, false), ['1.00', '1.00'])
  assert.deepEqual(rules.formatPair(point, NaN, 0), ['—', '0.00 kV'])
  for (const [a, b] of [
    [1.004, 1.003], [1, 1 + Number.EPSILON], [1e-6, 1.0000000000000002e-6],
    [1e-308, 1e-308 + Number.MIN_VALUE], [1e308, 1.0000000000000002e308]
  ]) {
    assert.equal(rules.formatValue(point, a), rules.formatValue(point, b))
    const [left, right] = rules.formatPair(point, a, b, false)
    assert.notEqual(left, right)
    assert.equal(Number(left) < Number(right), a < b)
    assert.deepEqual(rules.formatPair(point, a, b), [left + ' kV', right + ' kV'])
  }
})

test('rounded values stay finite and readable across the scientific notation boundary', () => {
  const [a, b] = rules.formatPair(point, 1e12 - 0.000122, 1e12, false)
  assert.ok(Number(a) < Number(b), 'a low alarm must look lower than its limit')
  for (const n of [Number.MAX_VALUE, -Number.MAX_VALUE]) {
    const label = rules.formatValue({ ...point, unit: '' }, n)
    assert.equal(Number(label), n)
  }
})

test('progress clamps to the endpoints and keeps intermediate ratios across extreme ranges', () => {
  for (const bound of [1e308, Number.MAX_VALUE, Number.MIN_VALUE]) {
    const limits = { low: -bound, high: bound }
    assert.equal(rules.barRatio(limits, -bound), 0)
    assert.equal(rules.barRatio(limits, 0), 0.5)
    assert.equal(rules.barRatio(limits, bound), 1)
  }
  const adjacent = { low: 1, high: 1 + Number.EPSILON }
  assert.equal(rules.barRatio(adjacent, adjacent.low), 0)
  assert.equal(rules.barRatio(adjacent, adjacent.high), 1)
  assert.equal(rules.barRatio(adjacent, Number.MAX_VALUE), 1)
  assert.equal(rules.barRatio(adjacent, NaN), 0)
})

test('a single limit anchors the scale even when adding or subtracting 100 rounds away', () => {
  assert.equal(rules.barRatio({}, 50), 0.5)
  assert.equal(rules.barRatio({ high: -20 }, -70), 0.5)
  assert.equal(rules.barRatio({ low: 20 }, 70), 0.5)
  assert.equal(rules.barRatio({ low: 1e308 }, 1e308), 0)
  assert.equal(rules.barRatio({ low: 1e308 }, Number.MAX_VALUE), 1)
  assert.equal(rules.barRatio({ high: -1e308 }, -1e308), 1)
  assert.equal(rules.barRatio({ high: -1e308 }, -Number.MAX_VALUE), 0)
})

test('trends preserve gaps and ignore invalid extrema across overflowing spans', () => {
  const samples = [sample(-1e308), sample(0), sample(Number.MAX_VALUE, 'stale'),
    sample(NaN), sample(1e308), sample(Infinity), sample('0'), sample(false), sample(0)]
  assert.deepEqual(rules.seriesSegments(samples, 80, 20), [
    [[0, 20], [10, 10]], [[40, 0]], [[80, 10]]
  ])
  assert.deepEqual(rules.seriesSegments([sample(null), sample(1, 'bad')], 80, 20), [])
})

test('constant, subnormal and adjacent readings stay in bounds on finite axes', () => {
  const max = Number.MAX_VALUE
  assert.deepEqual(rules.seriesSegments([sample(max), sample(max), sample(max)], max, 20),
    [[[0, 10], [max / 2, 10], [max, 10]]])
  for (const [low, high] of [[0, Number.MIN_VALUE], [1, 1 + Number.EPSILON]]) {
    assert.deepEqual(rules.seriesSegments([sample(low), sample(high)], 80, 20), [[[0, 20], [80, 0]]])
  }
})
