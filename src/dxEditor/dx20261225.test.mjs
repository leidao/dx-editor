import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

const baseContainer = {
  clientWidth: 1200,
  clientHeight: 720,
  style: {},
  appendChild() {},
  remove() {},
  contains: () => true,
  addEventListener() {},
  removeEventListener() {},
  getBoundingClientRect: () => ({ left: 0, top: 0, right: 1200, bottom: 720, width: 1200, height: 720 }),
  closest: () => null
}

function makeCanvasStub(box = baseContainer) {
  return {
    width: box.clientWidth * 2,
    height: box.clientHeight * 2,
    clientWidth: box.clientWidth,
    clientHeight: box.clientHeight,
    style: {},
    remove() {},
    getBoundingClientRect: box.getBoundingClientRect,
    getContext: () => ({
      save() {},
      restore() {},
      clearRect() {},
      scale() {},
      translate() {},
      rotate() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      arc() {},
      arcTo() {},
      ellipse() {},
      rect() {},
      roundRect() {},
      stroke() {},
      fill() {},
      fillRect() {},
      strokeRect() {},
      fillText() {},
      strokeText() {},
      setLineDash() {},
      measureText: text => ({ width: String(text ?? '').length * 8 })
    })
  }
}

globalThis.document = {
  hidden: false,
  addEventListener() {},
  removeEventListener() {},
  createElement: () => makeCanvasStub()
}
globalThis.window = {
  devicePixelRatio: 2,
  innerWidth: 1200,
  innerHeight: 720,
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false })
}
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
}
globalThis.requestAnimationFrame = () => 1
globalThis.cancelAnimationFrame = () => {}
globalThis.getComputedStyle = el => el?.__computedStyle ?? { position: 'relative', display: 'block' }
globalThis.Image = class {
  complete = true
  naturalWidth = 40
  naturalHeight = 40
  removeAttribute() {}
}

let server
let Box, Camera, Ellipse, EventDispatcher, Group, Img, Line, OrbitControler, Rect, Scene, Text, Vector2
let Selector, SelectionLayer, SelectArea, LocateHighlightLayer, LineVertexEditor, ResizeGesture, shapeCorners, canResize
let Hotkeys, EditorView, HistoryManager, syncWireConnections, MonitorBoard, emptyProject, MAX_DRAWING_NUMBER
let isVisibleInTree, visibleBounds, collectVisibleBoundsNodes

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return `\0test-style:${id}.js` },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  ;({
    Box,
    Camera,
    Ellipse,
    EventDispatcher,
    Group,
    Img,
    Line,
    OrbitControler,
    Rect,
    Scene,
    Text,
    Vector2
  } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ default: Selector } = await server.ssrLoadModule('/src/dxEditor/selector/index.ts'))
  ;({ SelectionLayer } = await server.ssrLoadModule('/src/dxEditor/selector/selectionLayer.ts'))
  ;({ SelectArea } = await server.ssrLoadModule('/src/dxEditor/selector/selectArea.ts'))
  ;({ LocateHighlightLayer } = await server.ssrLoadModule('/src/dxEditor/selector/locateHighlightLayer.ts'))
  ;({ default: LineVertexEditor } = await server.ssrLoadModule('/src/dxEditor/lineVertexEditor.ts'))
  ;({ ResizeGesture, shapeCorners, canResize } = await server.ssrLoadModule('/src/dxEditor/selector/resize.ts'))
  ;({ default: Hotkeys } = await server.ssrLoadModule('/src/dxEditor/keybord/hotkeys.ts'))
  ;({ EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ default: HistoryManager } = await server.ssrLoadModule('/src/dxEditor/history/historyManager.ts'))
  ;({ syncWireConnections } = await server.ssrLoadModule('/src/dxEditor/wireConnections.ts'))
  ;({ MonitorBoard } = await server.ssrLoadModule('/src/monitor/preview/board.ts'))
  ;({ emptyProject, MAX_DRAWING_NUMBER } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ isVisibleInTree, visibleBounds, collectVisibleBoundsNodes } = await server.ssrLoadModule(
    '/src/dxEditor/visibility.ts'
  ))
})

after(async () => {
  await server?.close()
})

function setupEditorScene(...items) {
  const camera = new Camera()
  const sky = new Scene({ container: baseContainer, camera })
  const tree = new Scene({ container: baseContainer, camera }).add(...items)
  sky.render = () => {}
  tree.render = () => {}
  const orbitControler = new OrbitControler(tree, { minZoom: 0.04, maxZoom: 50 })
  const editor = Object.assign(new EventDispatcher(), {
    suspended: false,
    fitToWindow: false,
    domElement: baseContainer,
    camera,
    sky,
    tree,
    orbitControler,
    ruler: { visible: true },
    cursor: { setCursor() {}, getCursor: () => 'auto' },
    tool: { activeTool: null, getActiveToolName: () => 'operationGraph' },
    project: emptyProject('测试工程'),
    render() {},
    renderTree() {},
    renderContent() {},
    renderTreeVisualOnly() {},
    getViewportFitPadding(base = 48, overrides) {
      return EditorView.prototype.getViewportFitPadding.call(this, base, overrides)
    },
    pruneHiddenOverlays() {
      return EditorView.prototype.pruneHiddenOverlays.call(this)
    }
  })
  editor.selector = new Selector(editor)
  const selectionLayer = new SelectionLayer(editor)
  const locateHighlight = new LocateHighlightLayer(editor)
  editor.selectionLayer = selectionLayer
  editor.locateHighlight = locateHighlight
  sky.add(selectionLayer, locateHighlight)
  editor.vertexEditor = new LineVertexEditor(editor)
  editor.hotkeys = new Hotkeys(editor)
  return { editor, sky, tree, camera, orbitControler, selectionLayer, locateHighlight }
}

function recordSkyOps(sky) {
  const ops = { fillRects: [], arcs: [], strokes: 0 }
  sky.ctx = {
    save() {},
    restore() {},
    clearRect() {},
    scale() {},
    translate() {},
    rotate() {},
    setLineDash() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    stroke() {
      ops.strokes++
    },
    fill() {},
    fillRect(x, y, w, h) {
      ops.fillRects.push([x, y, w, h])
    },
    strokeRect() {},
    arc(x, y, r) {
      ops.arcs.push([x, y, r])
    }
  }
  sky.drawFrame()
  return ops
}

test('DX-20261225-01: isVisibleInTree & visibleBounds respect ancestor Groups while preserving TextEditInner Box bounds', () => {
  const tree = new Group()
  const visibleChild = new Rect({ position: [20, 30], width: 80, height: 40 })
  const hiddenFarChild = new Rect({ position: [9000, 8000], width: 200, height: 200, visible: false })
  const group = new Group({ name: '复合组' }).add(visibleChild, hiddenFarChild)
  const allHiddenGroup = new Group({ name: '全隐藏子项组' }).add(
    new Rect({ position: [400, 400], width: 50, height: 50, visible: false })
  )
  const outerHidden = new Group({ name: '隐藏父组', visible: false }).add(
    new Rect({ position: [10, 10], width: 30, height: 30, visible: true })
  )

  const labelText = new Text({ text: '主变温度', style: { fontSize: 16 } })
  const transparentBox = new Box({
    position: [120, 160],
    padding: [16, 10],
    style: {},
    children: []
  }).add(labelText)
  tree.add(group, allHiddenGroup, outerHidden, transparentBox)

  assert.equal(isVisibleInTree(visibleChild, tree), true)
  assert.equal(isVisibleInTree(hiddenFarChild, tree), false)
  assert.equal(isVisibleInTree(outerHidden.children[0], tree), false)

  // Group.bounds 本身保持底层不变，而 visibleBounds 仅返回可见子树包围盒
  assert.equal(group.bounds.maxX, 9200)
  const gb = visibleBounds(group, tree)
  assert.ok(gb)
  assert.deepEqual([gb.minX, gb.minY, gb.maxX, gb.maxY], [20, 30, 100, 70])
  assert.equal(visibleBounds(allHiddenGroup, tree), undefined)
  assert.equal(visibleBounds(outerHidden, tree), undefined)
  assert.equal(collectVisibleBoundsNodes(tree.children, tree).length, 2)

  // TextEditInner 内联编辑临时将 text.visible 设为 false 时，传入 editingUuid 仍完整保留 Box 外框包围盒
  const boxBefore = [
    transparentBox.bounds.minX,
    transparentBox.bounds.minY,
    transparentBox.bounds.maxX,
    transparentBox.bounds.maxY
  ]
  labelText.visible = false
  assert.equal(visibleBounds(transparentBox, tree), undefined)
  const editingBounds = visibleBounds(transparentBox, tree, labelText.uuid)
  assert.ok(editingBounds)
  assert.deepEqual(
    [editingBounds.minX, editingBounds.minY, editingBounds.maxX, editingBounds.maxY],
    boxBefore
  )
})

test('DX-20261225-01: hiding item or ancestor Group leaves zero ghost selection, vertex handles, locate pulse, or accidental Delete/nudge', () => {
  const childRect = new Rect({ position: [100, 100], width: 120, height: 80 })
  const childWire = new Line({ position: [0, 0], points: [[100, 220], [260, 220]], userData: { role: 'wire' } })
  const parentGroup = new Group({ name: '间隔A' }).add(childRect, childWire)
  const { editor, sky, locateHighlight, selectionLayer } = setupEditorScene(parentGroup)

  // 1. 聚焦并选中组合内子矩形后，父组被设为不可见 -> LocateHighlightLayer 与 SelectionLayer 零幽灵绘制
  editor.selector.select(childRect)
  editor.selector.hoverTarget = childWire
  locateHighlight.highlight(childRect, 1600)
  assert.ok(recordSkyOps(sky).strokes > 0)

  parentGroup.visible = false
  const opsHiddenGroup = recordSkyOps(sky)
  assert.equal(opsHiddenGroup.strokes, 0)
  assert.equal(opsHiddenGroup.fillRects.length, 0)
  assert.equal(opsHiddenGroup.arcs.length, 0)
  assert.equal(locateHighlight.activeTarget, undefined)
  assert.equal(canResize(childRect, editor.tree), false)
  assert.equal(selectionLayer.hit({ clientX: 220, clientY: 180, pointerType: 'mouse' }), undefined)

  // 即便未调 pruneHiddenOverlays，按 Delete 或方向键也绝不误删/误移父组已隐藏的子图元
  editor.hotkeys.deleteSelected()
  assert.equal(childRect.parent, parentGroup)
  editor.selector.onKeyDown({
    origin: { code: 'ArrowRight', ctrlKey: false, metaKey: false, altKey: false, target: null, preventDefault() {} }
  })
  assert.deepEqual(childRect.position.toArray(), [100, 100])

  // 2. 选中组合内导线后父组隐藏 -> LineVertexEditor 不可命中或拖拽顶点
  parentGroup.visible = true
  editor.selector.select(childWire)
  assert.equal(editor.vertexEditor.selectedLine, childWire)
  parentGroup.visible = false
  assert.equal(editor.vertexEditor.selectedLine, null)
  assert.equal(editor.vertexEditor.capture({ origin: { clientX: 100, clientY: 220 } }), false)

  // pruneHiddenOverlays 主动清空残留选区与 hoverTarget
  editor.pruneHiddenOverlays()
  assert.deepEqual(editor.selector.list, [])
  assert.equal(editor.selector.hoverTarget, null)
})

test('DX-20261225-01: SelectArea marquee skips hidden subtrees and all-hidden shell Groups', () => {
  const visibleNear = new Rect({ position: [40, 40], width: 60, height: 60 })
  const hiddenFar = new Rect({ position: [700, 500], width: 100, height: 100, visible: false })
  const mixedGroup = new Group({ name: '含隐藏远端子的组' }).add(visibleNear, hiddenFar)
  const shellGroup = new Group({ name: '全隐藏空壳组' }).add(
    new Rect({ position: [200, 200], width: 80, height: 80, visible: false })
  )
  const { editor } = setupEditorScene(mixedGroup, shellGroup)
  const area = new SelectArea(editor)

  // 在隐藏子图元原本所在的 (680..820, 480..620) 空白区域拉框 -> 绝不隔空误选 mixedGroup
  area.setPoistion(new Vector2(680, 480))
  area.setRect(new Vector2(820, 620))
  assert.deepEqual(editor.selector.list, [])
  area.clear()

  // 在全隐藏子项的 shellGroup 区域 (180..300, 180..300) 拉框 -> 绝不选中空壳组
  area.setPoistion(new Vector2(180, 180))
  area.setRect(new Vector2(300, 300))
  assert.deepEqual(editor.selector.list, [])
  area.clear()

  // 在真实可见子图元 (20..120, 20..120) 区域拉框 -> 正常选中 mixedGroup
  area.setPoistion(new Vector2(20, 20))
  area.setRect(new Vector2(120, 120))
  assert.deepEqual(editor.selector.list, [mixedGroup])
  area.clear()
})

test('DX-20261225-01: Hotkeys.showAll and MonitorBoard ignore far-away hidden elements and hidden layers', () => {
  const mainRect = new Rect({ position: [100, 120], width: 160, height: 80 })
  const hiddenOutlier = new Rect({ position: [25000, 18000], width: 300, height: 300, visible: false })
  const groupWithHiddenOutlier = new Group().add(
    new Rect({ position: [120, 130], width: 40, height: 40 }),
    new Rect({ position: [-20000, -16000], width: 200, height: 200, visible: false })
  )
  const { editor, camera } = setupEditorScene(mainRect, hiddenOutlier, groupWithHiddenOutlier)

  editor.hotkeys.showAll()
  assert.equal(camera.zoom, 2)
  // 中心应严格对齐可见图元 [100..260, 120..200] 的中心 (180, 160) -> camera = (180*2 - 600, 160*2 - 360) = (-240, -40)
  assert.deepEqual(camera.position.toArray(), [-240, -40])

  // 全部隐藏时调用 showAll 安全兜底，绝不产生 NaN / Infinity
  mainRect.visible = false
  groupWithHiddenOutlier.visible = false
  editor.hotkeys.showAll()
  assert.ok(Number.isFinite(camera.zoom) && camera.zoom > 0)
  assert.ok(Number.isFinite(camera.position.x) && Number.isFinite(camera.position.y))

  // MonitorBoard 预览态全图适配同样排除 visible: false 的远端隐藏图层
  const drawing = {
    schemaVersion: 2,
    project: emptyProject('预览隐藏层测试'),
    children: [
      { tag: 'Rect', uuid: 'main-box', name: '主画面', position: [100, 100], width: 300, height: 200, style: { fillStyle: '#2563eb' } },
      {
        tag: 'Group',
        uuid: 'hidden-25d-layer',
        name: '隐藏备用层',
        visible: false,
        children: [
          { tag: 'Rect', uuid: 'far-hidden', name: '远端', position: [18000, 14000], width: 500, height: 500, style: { fillStyle: '#ef4444' } }
        ]
      }
    ]
  }
  const board = new MonitorBoard(
    baseContainer,
    drawing,
    () => {},
    () => {},
    () => {}
  )
  assert.ok(board.camera.zoom >= 2, `expected zoom >= 2 without hidden layer, got ${board.camera.zoom}`)
  board.setLayerVisible('hidden-25d-layer', true)
  board.fit(false)
  assert.ok(board.camera.zoom < 0.2, `expected zoom < 0.2 once hidden layer becomes visible, got ${board.camera.zoom}`)
  board.destroy()
})

test('DX-20261225-02: 4 edge-midpoint handles lock orthogonal dimension under grid snap, non-grid start size, rotation, mirror, and Shift symmetric aspect', () => {
  const group = new Group({ rotate: 0.38, scale: [1.25, -1.1], position: [24, 68] })
  const shapes = [
    new Rect({ position: [45, 73], width: 33, height: 17, rotate: -0.62 }),
    new Ellipse({ position: [80, 95], width: 33, height: 17, rotate: 0.51, scale: [-1, 1.2] }),
    new Img({ position: [30, 50], size: [33, 17], offset: [-16.5, 4], rotate: -0.95, scale: [-1.4, 0.9] })
  ]
  group.add(...shapes)

  const mid = (a, b) => a.clone().add(b).multiplyScalar(0.5)
  const sizeOf = s => (s instanceof Img ? s.size.toArray() : [s.width, s.height])

  for (const shape of shapes) {
    const initialJson = shape.toJSON()

    // 1. 右边中点 (index 5) 与左边中点 (index 7)：开启网格吸附 step=5，故意施加正交方向大幅手抖偏移，height 必须恒为 17 且对边中点零漂移
    for (const handleIndex of [5, 7]) {
      const c0 = shapeCorners(shape)
      const rightMid = mid(c0[1], c0[2])
      const leftMid = mid(c0[3], c0[0])
      const start = handleIndex === 5 ? rightMid : leftMid
      const fixedOpposite = handleIndex === 5 ? leftMid : rightMid
      const outward = start.clone().sub(fixedOpposite).normalize()
      const ortho = new Vector2(-outward.y, outward.x)
      // 沿外法线拉长 + 故意在垂直方向偏出 37px
      const pointer = start.clone().add(outward.clone().multiplyScalar(26)).add(ortho.clone().multiplyScalar(37))

      const gesture = new ResizeGesture(shape, handleIndex, start)
      gesture.apply(pointer, false, 5)
      const [w, h] = sizeOf(shape)
      assert.equal(h, 17, 'horizontal edge handle must never alter non-grid height 17')
      assert.notEqual(w, 33)
      const c1 = shapeCorners(shape)
      const afterOpposite = handleIndex === 5 ? mid(c1[3], c1[0]) : mid(c1[1], c1[2])
      assert.ok(afterOpposite.distanceTo(fixedOpposite) < 1e-6, `opposite vertical edge drifted: ${afterOpposite.distanceTo(fixedOpposite)}`)
      // 对边两个角点也必须纹丝不动
      if (handleIndex === 5) {
        assert.ok(c1[0].distanceTo(c0[0]) < 1e-6)
        assert.ok(c1[3].distanceTo(c0[3]) < 1e-6)
      } else {
        assert.ok(c1[1].distanceTo(c0[1]) < 1e-6)
        assert.ok(c1[2].distanceTo(c0[2]) < 1e-6)
      }
      gesture.restore()
      assert.deepEqual(shape.toJSON(), initialJson)
    }

    // 2. 上边中点 (index 4) 与下边中点 (index 6)：开启网格吸附 step=5，width 必须恒为 33 且对边零漂移
    for (const handleIndex of [4, 6]) {
      const c0 = shapeCorners(shape)
      const topMid = mid(c0[0], c0[1])
      const bottomMid = mid(c0[2], c0[3])
      const start = handleIndex === 4 ? topMid : bottomMid
      const fixedOpposite = handleIndex === 4 ? bottomMid : topMid
      const outward = start.clone().sub(fixedOpposite).normalize()
      const ortho = new Vector2(-outward.y, outward.x)
      const pointer = start.clone().add(outward.clone().multiplyScalar(22)).add(ortho.clone().multiplyScalar(-41))

      const gesture = new ResizeGesture(shape, handleIndex, start)
      gesture.apply(pointer, false, 5)
      const [w, h] = sizeOf(shape)
      assert.equal(w, 33, 'vertical edge handle must never alter non-grid width 33')
      assert.notEqual(h, 17)
      const c1 = shapeCorners(shape)
      const afterOpposite = handleIndex === 4 ? mid(c1[2], c1[3]) : mid(c1[0], c1[1])
      assert.ok(afterOpposite.distanceTo(fixedOpposite) < 1e-6)
      gesture.restore()
      assert.deepEqual(shape.toJSON(), initialJson)
    }

    // 3. Shift (keepAspect = true) 拖动右边中点 (index 5)：对边中点必须保持固定且正交方向居中对称缩放
    {
      const c0 = shapeCorners(shape)
      const rightMid = mid(c0[1], c0[2])
      const leftMid = mid(c0[3], c0[0])
      const outward = rightMid.clone().sub(leftMid).normalize()
      const pointer = rightMid.clone().add(outward.clone().multiplyScalar(33))
      const gesture = new ResizeGesture(shape, 5, rightMid)
      gesture.apply(pointer, true, 5)
      const [w, h] = sizeOf(shape)
      assert.ok(Math.abs(w / h - 33 / 17) < 1e-6, 'Shift on edge handle must preserve aspect ratio')
      const c1 = shapeCorners(shape)
      const afterLeftMid = mid(c1[3], c1[0])
      assert.ok(afterLeftMid.distanceTo(leftMid) < 1e-6, 'Shift on right handle must keep left edge midpoint anchored on center line')
      gesture.restore()
      assert.deepEqual(shape.toJSON(), initialJson)
    }
  }
})

test('DX-20261225-02: <22px edge auto-hides midpoint handles, corners win priority, cursors follow screen normal, and legacy Img portSize snapshots cleanly', () => {
  const rect = new Rect({ position: [100, 100], width: 160, height: 80 })
  const { editor, sky, selectionLayer } = setupEditorScene(rect)
  editor.selector.select(rect)

  // 160x80 图元：4 角柄 + 4 边中点共 8 个 7x7 手柄方块
  assert.equal(recordSkyOps(sky).fillRects.length, 8)
  assert.equal(selectionLayer.hit({ clientX: 180, clientY: 100, pointerType: 'mouse' })?.cursor, 'ns-resize')
  assert.equal(selectionLayer.hit({ clientX: 260, clientY: 140, pointerType: 'mouse' })?.cursor, 'ew-resize')
  assert.equal(selectionLayer.hit({ clientX: 180, clientY: 180, pointerType: 'mouse' })?.cursor, 'ns-resize')
  assert.equal(selectionLayer.hit({ clientX: 100, clientY: 140, pointerType: 'mouse' })?.cursor, 'ew-resize')

  // 旋转 90° 后，原顶边朝右 (ew-resize)，原右边朝下 (ns-resize)
  rect.rotate = Math.PI / 2
  rect.computeBoundsBox(true)
  const rotatedCorners = shapeCorners(rect)
  const rotTopMid = rotatedCorners[0].clone().add(rotatedCorners[1]).multiplyScalar(0.5)
  const rotRightMid = rotatedCorners[1].clone().add(rotatedCorners[2]).multiplyScalar(0.5)
  assert.equal(
    selectionLayer.hit({ clientX: rotTopMid.x, clientY: rotTopMid.y, pointerType: 'mouse' })?.cursor,
    'ew-resize'
  )
  assert.equal(
    selectionLayer.hit({ clientX: rotRightMid.x, clientY: rotRightMid.y, pointerType: 'mouse' })?.cursor,
    'ns-resize'
  )

  // 小尺寸高度 < 22px (120 x 16)：上下边中点显示，左右边中点自动隐藏（共 4 + 2 = 6 个手柄），且左右边中点不响应拾取
  rect.rotate = 0
  rect.width = 120
  rect.height = 16
  rect.computeBoundsBox(true)
  assert.equal(recordSkyOps(sky).fillRects.length, 6)
  assert.equal(selectionLayer.hit({ clientX: 220, clientY: 108, pointerType: 'mouse' }), undefined)
  assert.equal(selectionLayer.hit({ clientX: 160, clientY: 100, pointerType: 'mouse' })?.index, 4)

  // 22x22 边界触控重叠测试：touch 半径 13px 同时覆盖角点 (100,100) 与顶边中点 (111,100)，在 (105,100) 处角点 index=0 必须优先于边中点 index=4
  rect.width = 22
  rect.height = 22
  rect.computeBoundsBox(true)
  assert.equal(recordSkyOps(sky).fillRects.length, 8)
  const cornerPriorityHit = selectionLayer.hit({ clientX: 105, clientY: 100, pointerType: 'touch' })
  assert.equal(cornerPriorityHit?.index, 0)

  // 旧版缺失 portSize 的 Img 缩放补写 portSize、超界限制 MAX_DRAWING_NUMBER、restore 与 HistoryManager Undo 完整还原
  const legacyImg = new Img({
    uuid: 'legacy-dev',
    position: [200, 200],
    size: [40, 40],
    src: 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20width%3D%2240%22%20height%3D%2240%22/%3E',
    userData: { ellipseData: [{ x: 40, y: 20 }] }
  })
  const attachedWire = new Line({
    uuid: 'legacy-wire',
    points: [[240, 220], [320, 220]],
    userData: { role: 'wire', connections: { start: { targetId: 'legacy-dev', portIndex: 0 } } }
  })
  editor.tree.clear()
  editor.tree.add(legacyImg, attachedWire)
  editor.getDocument = () => ({
    schemaVersion: 2,
    project: editor.project,
    children: editor.tree.children.map(c => c.toJSON())
  })
  editor.exportJson = EditorView.prototype.exportJson.bind(editor)
  editor.prepareChildren = EditorView.prototype.prepareChildren.bind(editor)
  editor.replaceChildren = EditorView.prototype.replaceChildren.bind(editor)
  editor.getRoutingOptions = () => ({ separateParallelConnectors: true, parallelLaneSpacing: 10, maxLaneEdges: 8, interactive: false })
  const history = new HistoryManager(editor)
  history.reset()

  // 先测试取消还原 (restore) 不残留 portSize，且超大拖拽被限制在 MAX_DRAWING_NUMBER
  const cancelDrag = new ResizeGesture(legacyImg, 5, new Vector2(240, 220))
  cancelDrag.apply(new Vector2(MAX_DRAWING_NUMBER * 2, 220), false, 5)
  assert.equal(legacyImg.size.x, MAX_DRAWING_NUMBER)
  assert.deepEqual(legacyImg.userData.portSize, [40, 40])
  cancelDrag.restore()
  assert.deepEqual(legacyImg.size.toArray(), [40, 40])
  assert.equal(legacyImg.userData.portSize, undefined)

  // 正式完成右边中点缩放 40 -> 80，验证端口跟随到 x=280 且单步 Undo 完整还原
  const commitDrag = new ResizeGesture(legacyImg, 5, new Vector2(240, 220))
  commitDrag.apply(new Vector2(280, 220), false, 5)
  syncWireConnections(editor.tree)
  history.change()
  assert.deepEqual(legacyImg.size.toArray(), [80, 40])
  assert.deepEqual(legacyImg.userData.portSize, [40, 40])
  assert.deepEqual(attachedWire.getPoints()[0], [280, 220])

  history.undo()
  const restoredImg = editor.tree.getObjectById('legacy-dev')
  const restoredWire = editor.tree.getObjectById('legacy-wire')
  assert.deepEqual(restoredImg.size.toArray(), [40, 40])
  assert.equal(restoredImg.userData.portSize, undefined)
  assert.deepEqual(restoredWire.getPoints()[0], [240, 220])
  history.destroy()
})

test('DX-20261225-02: asymmetric OrbitControler.zoomGraph & EditorView.getViewportFitPadding avoid 20px ruler and narrow floating sidebars safely', () => {
  const rect = new Rect({ position: [100, 100], width: 200, height: 100 }) // center = (200, 150)
  rect.computeBoundsBox()

  // 1. 窄屏 900x720 展开右侧 284px 悬浮属性栏
  const camera1 = { zoom: 1, position: new Vector2() }
  const orbit1 = new OrbitControler({ camera: camera1, viewPort: { viewportWidth: 900, viewportHeight: 720 } }, { minZoom: 0.04, maxZoom: 50 })
  let rightSide = {
    hidden: false,
    offsetWidth: 284,
    __computedStyle: { position: 'absolute', display: 'block' },
    getBoundingClientRect: () => ({ left: 616, top: 0, right: 900, bottom: 720, width: 284, height: 720 })
  }
  let leftSide = {
    hidden: true,
    offsetWidth: 0,
    __computedStyle: { position: 'static', display: 'none' },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })
  }
  const mockEditor = {
    ruler: { visible: true },
    domElement: {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 900, bottom: 720, width: 900, height: 720 }),
      closest: sel => (sel === '.dx-work-area' ? {
        querySelector: q => (q === '.dx-library-side' ? leftSide : q === '.dx-property-side' ? rightSide : null)
      } : null)
    }
  }
  const padRightOpen = EditorView.prototype.getViewportFitPadding.call(mockEditor, 48)
  assert.deepEqual(padRightOpen, { top: 48, right: 332, bottom: 48, left: 48 })

  orbit1.zoomGraph([rect], padRightOpen, 2)
  // 可见安全区 X 为 [48 .. 568]，中心 X = 308（远小于右栏左边界 616）
  const screenCenterX1 = 200 * camera1.zoom - camera1.position.x
  const screenRightEdge1 = 300 * camera1.zoom - camera1.position.x
  assert.ok(Math.abs(screenCenterX1 - 308) < 1e-6)
  assert.ok(screenRightEdge1 <= 568 + 1e-6, `diagram right edge ${screenRightEdge1} must stay clear of 616px floating panel`)

  // 2. 窄屏 760x720 展开左侧 213px 悬浮图元库且开启 20px 标尺（取 Math.max(20, 213) + 48 = 261，不重复叠加 20px）
  rightSide.hidden = true
  leftSide = {
    hidden: false,
    offsetWidth: 213,
    __computedStyle: { position: 'absolute', display: 'block' },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 213, bottom: 720, width: 213, height: 720 })
  }
  mockEditor.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, right: 760, bottom: 720, width: 760, height: 720 })
  const padLeftOpen = EditorView.prototype.getViewportFitPadding.call(mockEditor, 48)
  assert.deepEqual(padLeftOpen, { top: 48, right: 48, bottom: 48, left: 261 })

  // 3. 小 base（如 20px）开启标尺自动抬升至 48px (20+28)，宽屏默认 base=48 无悬浮栏保持对称 {48,48,48,48}
  leftSide.hidden = true
  assert.deepEqual(EditorView.prototype.getViewportFitPadding.call(mockEditor, 20), {
    top: 48,
    right: 20,
    bottom: 20,
    left: 48
  })
  assert.deepEqual(EditorView.prototype.getViewportFitPadding.call(mockEditor, 48), {
    top: 48,
    right: 48,
    bottom: 48,
    left: 48
  })

  // 4. 极窄视口 (260x100) 下传入超大非对称遮挡边距绝不产出 NaN / Infinity / 零或负缩放
  const cameraTiny = { zoom: 1, position: new Vector2() }
  const orbitTiny = new OrbitControler({ camera: cameraTiny, viewPort: { viewportWidth: 260, viewportHeight: 100 } }, { minZoom: 0.04, maxZoom: 50 })
  orbitTiny.zoomGraph([rect], { top: 68, right: 332, bottom: 68, left: 261 }, 2)
  assert.ok(Number.isFinite(cameraTiny.zoom) && cameraTiny.zoom >= 0.04)
  assert.ok(Number.isFinite(cameraTiny.position.x) && Number.isFinite(cameraTiny.position.y))
})
