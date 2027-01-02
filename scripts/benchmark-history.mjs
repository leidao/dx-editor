/**
 * Synthetic, in-memory lock/unlock benchmark. Run from the repo root.
 * Samples include the real serializer, history check, patches and inspection.
 * The separate diff measurement is diagnostic, not an extra edit in the total.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'
import { produce } from 'immer'

globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
globalThis.Image = class {}

const server = await createServer({
  configFile: false, logLevel: 'silent', appType: 'custom',
  plugins: [{
    name: 'ignore-scss-in-node-tests',
    enforce: 'pre',
    resolveId(id) { if (id.endsWith('.scss')) return '\0test-style:' + id + '.js' },
    load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
  }],
  resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }
})

function diagram(size) {
  const children = []
  for (let i = 0; i < size / 100; i++) {
    children.push({
      tag: 'Group', uuid: 'group-' + i, name: i + ' 号间隔', position: [0, i * 30],
      children: Array.from({ length: 99 }, (_, j) => ({
        tag: 'Rect', uuid: 'item-' + i + '-' + j, name: '元件 ' + j,
        position: [j * 30, 0], width: 20, height: 20
      }))
    })
  }
  return { children }
}

function medians(samples) {
  return Object.fromEntries(Object.keys(samples[0]).map(key => {
    const values = samples.map(sample => sample[key]).sort((a, b) => a - b)
    return [key, +values[Math.floor(values.length / 2)].toFixed(2)]
  }))
}

try {
  const { EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts')
  const { Group } = await server.ssrLoadModule('/src/dxCanvas/index.ts')
  const { default: History } = await server.ssrLoadModule('/src/dxEditor/history/historyManager.ts')
  const { reconcileSnapshot } = await server.ssrLoadModule('/src/dxEditor/history/reconcileSnapshot.ts')
  const { inspectDrawing } = await server.ssrLoadModule('/src/monitor/inspection.ts')

  for (const size of [1000, 10000]) {
    const editor = Object.assign(Object.create(EditorView.prototype), {
      _listeners: new Map(), tree: new Group(), selector: { cancel() {} },
      tool: { toolMap: new Map() }, render() {}
    })
    editor.tree.render = () => {}
    editor.history = new History(editor)
    editor.importJson(diagram(size))
    const item = editor.tree.children[0].children[0]
    let last = editor.getDocument()
    const samples = []
    for (let i = 0; i < 10; i++) {
      item.locked = !item.locked
      const start = performance.now()
      editor.history.change()
      const changed = performance.now()
      const drawing = editor.getDocument()
      const serialized = performance.now()
      const checked = inspectDrawing(drawing)
      const inspected = performance.now()
      assert.equal(checked.objects, size)
      const beginDiff = performance.now()
      const next = produce(last, draft => {
        reconcileSnapshot(draft, drawing, last)
      }, patches => { assert.equal(patches.length, 1) })
      const done = performance.now()
      assert.equal(!!next.children[0].children[0].locked, item.locked)
      assert.equal(next.children[1], last.children[1])
      last = next
      assert.equal(editor.history.queue[i].redo.length, 1)
      if (i >= 3) samples.push({
        historyMs: changed - start, serializeMs: serialized - changed, inspectMs: inspected - serialized,
        diffOnlyMs: done - beginDiff, editAndInspectMs: inspected - start
      })
    }
    console.log(JSON.stringify({ size, repetitions: samples.length, median: medians(samples) }))
    editor.history.destroy()
  }
} finally {
  await server.close()
}
