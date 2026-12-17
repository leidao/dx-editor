import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyPatches, enablePatches, produce } from 'immer'
import { reconcileSnapshot } from './reconcileSnapshot.ts'

test('history retains zero, false and empty string values', () => {
  const draft = { shape: { x: 10, visible: true, label: 'old' } }
  reconcileSnapshot(draft, { shape: { x: 0, visible: false, label: '' } })
  assert.deepEqual(draft, { shape: { x: 0, visible: false, label: '' } })
})

test('history deletes a value that was previously falsy', () => {
  const draft = { shape: { x: 0, visible: false, label: '' } }
  reconcileSnapshot(draft, { shape: {} })
  assert.deepEqual(draft, { shape: {} })
})

test('history removes deleted keys and truncates nested child arrays', () => {
  const draft = { shape: { removed: 'old', children: [{ name: 'A' }, { name: 'B' }] } }
  reconcileSnapshot(draft, { shape: { children: [{ name: 'updated' }] } })
  assert.deepEqual(draft, { shape: { children: [{ name: 'updated' }] } })
})

test('reconciliation never obtains draft proxies for unchanged siblings or reads the draft to compare', () => {
  const previous = { children: [{ uuid: 'a', points: [[1, 2]] }], project: { name: 'before' } }
  const next = structuredClone(previous)
  next.project.name = 'after'
  const visited = []
  const draft = new Proxy(structuredClone(previous), {
    get(target, key) { visited.push(key); return target[key] }
  })
  reconcileSnapshot(draft, next, previous)
  assert.equal(visited.includes('children'), false)
  assert.deepEqual(draft, next)
  assert.equal(previous.project.name, 'before')
})

test('nested additions, removals, type changes and empty values survive patches in both directions', () => {
  enablePatches()
  const base = { project: { name: 'a', enabled: false }, children: [
    { id: 1, userData: { tags: [], extra: 0 }, color: null, points: [[1, 2], [3, 4]] },
    { id: 2, points: [] }
  ] }
  const fixtures = [
    { project: { name: '', enabled: true }, children: [{ id: 2, userData: null, points: { x: 0 } }] },
    { project: { name: '恢复', enabled: false }, children: [
      { id: 1, userData: { tags: [1], text: '' }, points: [[0, 0]] }, { id: 2, points: [] }, { id: 3 }
    ] },
    { project: {}, children: [] }, base, structuredClone(base)
  ]
  let previous = base
  for (const candidate of fixtures) {
    let redo, undo
    const next = produce(previous, draft => {
      reconcileSnapshot(draft, candidate, previous)
    }, (patches, inverse) => { redo = patches; undo = inverse })
    assert.deepEqual(next, candidate)
    assert.deepEqual(applyPatches(previous, redo), candidate)
    assert.deepEqual(applyPatches(next, undo), previous)
    if (candidate === fixtures.at(-1)) {
      assert.equal(redo.length, 0)
      assert.equal(next, previous)
    }
    previous = next
  }
})
