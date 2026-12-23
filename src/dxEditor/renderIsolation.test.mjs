import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let Group, Img, Line, Rect, Text, Vector2, OrbitEvent
let EditorView, EditorEvent, HistoryManager, DocumentSession
let ToolDrawWire, ToolDrawBusbar, Selector, LineVertexEditor
let emptyProject

before(async () => {
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        measureText: () => ({ width: 20 }),
        save() {},
        restore() {}
      })
    })
  }
  globalThis.Image = class {
    src = ''
    onload = null
    onerror = null
    removeAttribute(name) { if (name === 'src') this.src = '' }
  }
  globalThis.window = { addEventListener() {}, removeEventListener() {}, confirm: () => true }
  const storage = new Map()
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key)
  }

  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return '\0test-style:' + id + '.js' },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({ Group, Img, Line, Rect, Text, Vector2, OrbitEvent } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ EditorEvent } = await server.ssrLoadModule('/src/dxEditor/event/editorEvent.ts'))
  ;({ default: HistoryManager } = await server.ssrLoadModule('/src/dxEditor/history/historyManager.ts'))
  ;({ default: DocumentSession } = await server.ssrLoadModule('/src/dxEditor/documentSession.ts'))
  ;({ default: ToolDrawWire } = await server.ssrLoadModule('/src/dxEditor/tools/drawWire.ts'))
  ;({ default: ToolDrawBusbar } = await server.ssrLoadModule('/src/dxEditor/tools/drawBusbar.ts'))
  ;({ default: Selector } = await server.ssrLoadModule('/src/dxEditor/selector/index.ts'))
  ;({ default: LineVertexEditor } = await server.ssrLoadModule('/src/dxEditor/lineVertexEditor.ts'))
  ;({ emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
})

after(async () => { await server?.close() })

const SVG_ICON = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#254F82"/></svg>'
)

/** 构建带有精确分层渲染计数器和拓扑同步计数器的受控 EditorView 沙箱 */
function createInstrumentedEditor(t) {
  const counts = {
    ground: 0,
    treeRaw: 0,
    sky: 0,
    syncWireVisuals: 0,
    interactiveFlags: []
  }

  const tree = new Group()
  tree.getWorldByClient = (x, y) => new Vector2(x, y)
  tree.getWorldLenByPage = (x, y = 0) => new Vector2(x, y)
  tree.getPageLenByWorld = (x, y = 0) => new Vector2(x, y)
  tree.getPageByClient = (x, y) => new Vector2(x, y)
  tree.getPageByWorld = (x, y) => new Vector2(x, y)

  const sky = new Group()
  sky.render = () => { counts.sky++ }
  sky.getPageByClient = (x, y) => new Vector2(x, y)
  sky.getPageByWorld = (x, y) => new Vector2(x, y)
  sky.getWorldByPage = (x, y) => new Vector2(x, y)

  const ground = new Group()
  ground.render = () => { counts.ground++ }

  const orbitListeners = new Map()
  const orbitControler = {
    addEventListener(type, fn) {
      if (!orbitListeners.has(type)) orbitListeners.set(type, new Set())
      orbitListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { orbitListeners.get(type)?.delete(fn) },
    dispatchEvent(type, event) { orbitListeners.get(type)?.forEach(fn => fn(event)) },
    pointerup() {}
  }

  const editor = Object.create(EditorView.prototype)
  editor._listeners = new Map()
  editor.tree = tree
  editor.sky = sky
  editor.ground = ground
  editor.camera = { zoom: 1, position: new Vector2(0, 0) }
  editor.orbitControler = orbitControler
  editor.guideline = { visible: false }
  editor.cursor = {
    current: 'auto',
    setCursor(c) { this.current = c },
    getCursor() { return this.current }
  }
  editor.project = emptyProject('分层渲染测试站')
  editor.tool = { toolMap: new Map(), activeTool: null, setActiveTool() {}, getActiveToolName: () => 'operationGraph' }
  editor.pasteData = new Group()
  editor.locateHighlight = { clear() {} }
  editor.reportError = () => {}
  editor.renderTreeRaw = () => { counts.treeRaw++ }
  tree.render = () => editor.renderTree()
  editor.render = () => {
    editor.ground.render()
    editor.renderContent()
  }

  const origSync = EditorView.prototype.syncWireVisuals
  editor.syncWireVisuals = function (interactive = this.isInteractiveTransform()) {
    counts.syncWireVisuals++
    counts.interactiveFlags.push(interactive)
    return origSync.call(this, interactive)
  }

  editor.selector = new Selector(editor)
  editor.vertexEditor = new LineVertexEditor(editor)
  editor.history = new HistoryManager(editor)
  editor.documentSession = new DocumentSession(editor, async () => true)

  t.after(() => {
    editor.vertexEditor.destroy()
    editor.selector.destroy()
    editor.history.destroy()
    editor.documentSession.destroy()
  })

  const resetCounts = () => {
    counts.ground = 0
    counts.treeRaw = 0
    counts.sky = 0
    counts.syncWireVisuals = 0
    counts.interactiveFlags.length = 0
  }

  return { editor, counts, resetCounts }
}

test('DX-20261223-01: ToolDrawWire 预览、端口吸附、撤销落点期间 tree/ground/拓扑同步均为 0，提交后完整落成，取消零残留', t => {
  const { editor, counts, resetCounts } = createInstrumentedEditor(t)
  const devA = new Img({
    uuid: 'dev-a', name: '断路器A', src: SVG_ICON, position: [100, 100], size: [40, 40],
    userData: { ellipseData: [{ x: 40, y: 20 }], portSize: [40, 40] }
  })
  const devB = new Img({
    uuid: 'dev-b', name: '断路器B', src: SVG_ICON, position: [300, 100], size: [40, 40],
    userData: { ellipseData: [{ x: 0, y: 20 }], portSize: [40, 40] }
  })
  const existingParallel = new Line({
    uuid: 'w-existing', name: '既有导线', position: [0, 0], points: [[140, 120], [300, 120]],
    style: { lineWidth: 2, strokeStyle: '#254F82' },
    userData: { role: 'wire', connections: {} }
  })
  editor.tree.add(devA, devB, existingParallel)

  const tool = new ToolDrawWire(editor)
  editor.tool.activeTool = tool
  tool.active()

  // 统计端口吸附期间 tree.traverse 次数，验证单次会话内端口索引缓存生效
  let traverseCount = 0
  const origTraverse = editor.tree.traverse.bind(editor.tree)
  editor.tree.traverse = fn => {
    traverseCount++
    return origTraverse(fn)
  }

  resetCounts()
  // 1. 悬停吸附 devA 端口并落第一点
  tool.onMove({ origin: { clientX: 141, clientY: 120 } })
  tool.onTap({ origin: { clientX: 141, clientY: 120 } })
  assert.ok(tool.wire, '首点落成应创建草稿导线')
  assert.ok(editor.sky.children.includes(tool.wire), '草稿导线必须位于 sky 层')
  assert.equal(editor.tree.children.includes(tool.wire), false, '草稿导线严禁进入 tree 层')

  // 2. 连续多次指针移动（含接近 devB 端口触发吸附高亮）
  for (let i = 0; i < 8; i++) {
    tool.onMove({ origin: { clientX: 160 + i * 20, clientY: 120 } })
  }
  tool.onMove({ origin: { clientX: 299, clientY: 120 } })

  assert.equal(counts.syncWireVisuals, 0, '连线预览与端口吸附期间拓扑同步次数必须为 0')
  assert.equal(counts.treeRaw, 0, '连线预览期间静态 tree 重绘次数必须为 0')
  assert.equal(counts.ground, 0, '连线预览期间静止 ground 网格重绘次数必须为 0')
  assert.ok(counts.sky >= 10, '连线预览期间 sky 层应正常更新')
  assert.equal(traverseCount, 1, '单次绘制会话连续 pointermove 应复用端口索引，仅遍历 tree 1 次')

  // 3. 中间折点 + undoPoint / redoPoint 仍保持 tree/ground/拓扑 0 重绘
  tool.onTap({ origin: { clientX: 220, clientY: 160 } })
  tool.undoPoint()
  tool.redoPoint()
  assert.equal(counts.syncWireVisuals, 0)
  assert.equal(counts.treeRaw, 0)
  assert.equal(counts.ground, 0)

  // 4. 恢复到端口直连并落成提交（吸附 devB 端口自动完成）
  tool.undoPoint()
  tool.onMove({ origin: { clientX: 300, clientY: 120 } })
  resetCounts()
  tool.onTap({ origin: { clientX: 300, clientY: 120 } })

  assert.equal(tool.wire, null)
  assert.equal(editor.sky.children.some(n => n instanceof Line), false, '提交完成后 sky 层不得残留草稿')
  const committed = editor.tree.children.find(n => n instanceof Line && n.uuid !== 'w-existing')
  assert.ok(committed, '提交完成后导线应正式落入 tree 层')
  assert.deepEqual(committed.userData.connections, {
    start: { targetId: 'dev-a', portIndex: 0 },
    end: { targetId: 'dev-b', portIndex: 0 }
  })
  assert.ok(counts.syncWireVisuals >= 1, '落成提交应触发终态拓扑与平行车道同步')
  assert.equal(counts.interactiveFlags.at(-1), false, '落成提交最终必须处于非交互终态')
  assert.ok(committed.getRoutedPoints(), '与既有共线导线平行重叠后应正确生成分离车道')
  assert.equal(counts.ground, 0, '落成提交未改变视口，不应重绘 ground 层')

  // 5. 再次开画后用 Esc / inactive 取消 -> sky 与 tree 均零残留，tree 零重绘
  resetCounts()
  tool.onTap({ origin: { clientX: 50, clientY: 50 } })
  tool.onMove({ origin: { clientX: 120, clientY: 50 } })
  tool.onKeydown({ origin: { code: 'Escape' } })
  assert.equal(tool.wire, null)
  assert.equal(editor.sky.children.some(n => n instanceof Line), false)
  assert.equal(counts.treeRaw, 0)
  assert.equal(counts.syncWireVisuals, 0)

  tool.onTap({ origin: { clientX: 60, clientY: 60 } })
  tool.onMove({ origin: { clientX: 140, clientY: 60 } })
  tool.inactive()
  assert.equal(tool.wire, null)
  assert.equal(editor.sky.children.length, 0, 'inactive 退出后 sky 层应清空草稿与吸附点')
  assert.equal(counts.treeRaw, 0)
  assert.equal(counts.syncWireVisuals, 0)
})

test('DX-20261223-01: 节点移动后端口吸附索引自动失效，绝不命中过期端口', t => {
  const { editor } = createInstrumentedEditor(t)
  const dev = new Img({
    uuid: 'dev-move', name: '移动设备', src: SVG_ICON, position: [100, 100], size: [40, 40],
    userData: { ellipseData: [{ x: 40, y: 20 }], portSize: [40, 40] }
  })
  editor.tree.add(dev)

  const tool = new ToolDrawWire(editor)
  tool.active()
  // 首次构建索引，命中旧端口 (140, 120)
  tool.onMove({ origin: { clientX: 140, clientY: 120 } })
  assert.ok(tool.activePort)
  assert.equal(tool.activePort.position.x, 140)

  // 模拟外部移动设备并派发 UPDATE 或相机变更 -> 索引必须失效
  dev.position.set(220, 100)
  dev.computeBoundsBox(true)
  editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: dev }))

  // 旧坐标 (140, 120) 绝不能再命中
  tool.onMove({ origin: { clientX: 140, clientY: 120 } })
  assert.equal(tool.activePort, null, '节点移动后不得命中旧端口坐标')
  // 新坐标 (260, 120) 应准确命中
  tool.onMove({ origin: { clientX: 260, clientY: 120 } })
  assert.ok(tool.activePort)
  assert.equal(tool.activePort.position.x, 260)

  // 相机缩放/平移触发 OrbitEvent.CHANGE 也安全清理缓存
  editor.orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('move'))
  tool.onMove({ origin: { clientX: 260, clientY: 120 } })
  assert.ok(tool.activePort)
  tool.inactive()
})

test('DX-20261223-01: ToolDrawBusbar 预览阶段 0 次 tree/ground/拓扑重绘，落成正常提交且取消零残留', t => {
  const { editor, counts, resetCounts } = createInstrumentedEditor(t)
  const tool = new ToolDrawBusbar(editor)
  editor.tool.activeTool = tool
  tool.active()

  resetCounts()
  tool.onTap({ origin: { clientX: 100, clientY: 200 } })
  assert.ok(editor.sky.children.includes(tool.busbar))
  assert.equal(editor.tree.children.includes(tool.busbar), false)

  for (let i = 1; i <= 6; i++) {
    tool.onMove({ origin: { clientX: 100 + i * 30, clientY: 200 } })
  }
  assert.equal(counts.syncWireVisuals, 0)
  assert.equal(counts.treeRaw, 0)
  assert.equal(counts.ground, 0)
  assert.ok(counts.sky >= 7)

  // 第二点确认提交
  tool.onTap({ origin: { clientX: 300, clientY: 200 } })
  assert.equal(tool.busbar, null)
  assert.equal(editor.sky.children.length, 0)
  assert.equal(editor.tree.children.length, 1)
  assert.equal(editor.tree.children[0].userData.role, 'busbar')
  assert.ok(counts.syncWireVisuals >= 1)
  assert.equal(counts.ground, 0)

  // 再次起画后按 Esc 取消 -> 零残留且 tree 零重绘
  resetCounts()
  tool.onTap({ origin: { clientX: 50, clientY: 50 } })
  tool.onMove({ origin: { clientX: 150, clientY: 50 } })
  tool.onKeydown({ origin: { code: 'Escape' } })
  assert.equal(tool.busbar, null)
  assert.equal(editor.sky.children.length, 0)
  assert.equal(counts.treeRaw, 0)
  assert.equal(counts.syncWireVisuals, 0)
  tool.inactive()
})

test('DX-20261223-01: 鼠标反复 Hover 导线/母线/矩形/文本/图片图元，拓扑同步与 ground 重绘严格为 0 次', t => {
  const { editor, counts, resetCounts } = createInstrumentedEditor(t)
  const wire = new Line({ uuid: 'w1', points: [[0, 0], [100, 0]], userData: { role: 'wire' } })
  const busbar = new Line({ uuid: 'b1', points: [[0, 40], [100, 40]], userData: { role: 'busbar' } })
  const rect = new Rect({ uuid: 'r1', position: [0, 80], width: 40, height: 20 })
  const text = new Text({ uuid: 't1', position: [0, 120], text: '母线标签' })
  const img = new Img({ uuid: 'i1', position: [0, 160], size: [30, 30], src: SVG_ICON })
  editor.tree.add(wire, busbar, rect, text, img)

  resetCounts()
  let currentHit = null
  editor.selector.findUI = () => currentHit

  for (const target of [wire, busbar, rect, text, img]) {
    currentHit = target
    editor.selector.onMove({ origin: { clientX: 10, clientY: 10 } })
    assert.equal(target.state, 'hoverEnter')
    currentHit = null
    editor.selector.onMove({ origin: { clientX: 500, clientY: 500 } })
    assert.equal(target.state, 'hoverLeave')
  }

  assert.equal(counts.syncWireVisuals, 0, 'Hover 进入/离开任何图元均不得触发全图拓扑/平行车道/跳弧重算')
  assert.equal(counts.ground, 0, 'Hover 期间静止 ground 网格层重绘次数必须为 0')
  assert.ok(counts.treeRaw > 0, '非 Img 图元 Hover 应通过纯视觉重绘正常刷新外观')
})

test('DX-20261223-01: 拖拽图元与拖动连线顶点正常触发交互同步且不重绘静止 ground 网格层', t => {
  const { editor, counts, resetCounts } = createInstrumentedEditor(t)
  const w1 = new Line({ uuid: 'w1', points: [[0, 100], [200, 100]], userData: { role: 'wire' } })
  const w2 = new Line({ uuid: 'w2', points: [[20, 140], [180, 140]], userData: { role: 'wire' } })
  editor.tree.add(w1, w2)

  // 1. 拖拽 w2 向上与 w1 共线
  editor.selector.select(w2)
  editor.selector.findUI = () => w2
  resetCounts()
  editor.selector.onDown({ origin: { clientX: 100, clientY: 140, x: 100, y: 140 } })
  editor.dragging = true
  editor.selector.onDragStart({ origin: { clientX: 100, clientY: 120, x: 100, y: 120 } })
  editor.selector.onDrag({ origin: { clientX: 100, clientY: 100, x: 100, y: 100 } })
  editor.dragging = false
  editor.selector.onDragEnd({ origin: { clientX: 100, clientY: 100, x: 100, y: 100 } })

  assert.equal(counts.ground, 0, '拖拽图元期间视口未变化，不应重绘静止 ground 层')
  assert.ok(counts.syncWireVisuals >= 2, '拖拽与结束应正常触发交互态与终态拓扑同步')
  assert.equal(counts.interactiveFlags.at(-1), false)
  assert.ok(w1.getRoutedPoints() && w2.getRoutedPoints(), '拖拽重合后应正确完成平行通道分离')

  // 2. 拖动连线顶点期间同样不重绘 ground 层
  editor.selector.select(w1)
  resetCounts()
  assert.equal(editor.vertexEditor.capture({ origin: { clientX: 0, clientY: 100 } }), true)
  editor.vertexEditor.onDragStart({ origin: { clientX: 10, clientY: 100 } })
  editor.vertexEditor.onDragEnd({ origin: { clientX: 10, clientY: 100 } })
  assert.equal(counts.ground, 0, '拖动连线顶点期间不应重绘 ground 层')
  assert.ok(counts.syncWireVisuals >= 1)
  assert.equal(counts.interactiveFlags.at(-1), false)
})

test('DX-20261223-02: setRoutingConfig 持久化写入 project.routing、支持 Undo/Redo 恢复且跨工程零污染', t => {
  const { editor } = createInstrumentedEditor(t)
  editor.importJson({
    schemaVersion: 2,
    project: emptyProject('工程A'),
    children: [
      { tag: 'Line', uuid: 'a1', position: [0, 0], points: [[0, 100], [200, 100]], userData: { role: 'wire' } },
      { tag: 'Line', uuid: 'a2', position: [0, 0], points: [[20, 100], [180, 100]], userData: { role: 'wire' } }
    ]
  })
  assert.equal(editor.documentSession.dirty, false)
  assert.equal(editor.getRoutingConfig().parallelLaneSpacing, 10)

  // 修改通道间距与上限 -> 写入 project.routing、标脏、入历史栈
  editor.setRoutingConfig({ parallelLaneSpacing: 18, maxLaneEdges: 12 })
  assert.equal(editor.documentSession.dirty, true)
  assert.deepEqual(editor.project.routing, {
    separateParallelConnectors: true,
    parallelLaneSpacing: 18,
    maxLaneEdges: 12
  })
  const exported = editor.getDocument()
  assert.deepEqual(exported.project.routing, {
    separateParallelConnectors: true,
    parallelLaneSpacing: 18,
    maxLaneEdges: 12
  })

  // Undo 恢复默认 10px，Redo 重新恢复 18px
  assert.equal(editor.history.undoName, '修改连线通道配置')
  editor.history.undo()
  assert.equal(editor.getRoutingConfig().parallelLaneSpacing, 10)
  assert.equal(editor.project.routing, undefined)
  editor.history.redo()
  assert.equal(editor.getRoutingConfig().parallelLaneSpacing, 18)
  assert.equal(editor.project.routing.maxLaneEdges, 12)

  // 切换到无 routing 字段的历史旧工程 B -> 必须回退默认配置（10px / 8 / true），绝不被工程 A 污染
  editor.importJson({
    schemaVersion: 2,
    project: emptyProject('历史旧工程B'),
    children: []
  })
  assert.deepEqual(editor.getRoutingConfig(), {
    separateParallelConnectors: true,
    parallelLaneSpacing: 10,
    maxLaneEdges: 8
  })
  assert.equal(editor.history.current, -1, '导入切换工程不得污染撤销历史栈')

  // 重新导入工程 A 的导出快照 -> 完整保真 18px 与 12 车道上限并正确渲染分离折线
  editor.importJson(JSON.parse(JSON.stringify(exported)))
  assert.deepEqual(editor.getRoutingConfig(), {
    separateParallelConnectors: true,
    parallelLaneSpacing: 18,
    maxLaneEdges: 12
  })
  const [l1, l2] = editor.tree.children
  assert.ok(Math.abs(Math.abs(l2.getRoutedPoints()[2][1] - l1.getRoutedPoints()[2][1]) - 18) < 1e-4)
})
