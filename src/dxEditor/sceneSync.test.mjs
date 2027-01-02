import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let EditorView
let Img, Line, Rect, Text, Vector2
let emptyProject
let insertRecordsCommand, moveLayerAfterTargetCommand
let ToolDrawText, ToolOperationGraph, PointerEvent

const SAFE_SVG =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#1767DD"/></svg>'
  )

function makeMockContainer(width = 1280, height = 800) {
  const childNodes = []
  return {
    clientWidth: width,
    clientHeight: height,
    childNodes,
    children: childNodes,
    classList: new Set(),
    style: {},
    dataset: {},
    appendChild(el) {
      childNodes.push(el)
      return el
    },
    removeChild(el) {
      const idx = childNodes.indexOf(el)
      if (idx >= 0) childNodes.splice(idx, 1)
      return el
    },
    addEventListener() {},
    removeEventListener() {},
    contains: () => true,
    closest: () => null,
    querySelector: () => null,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      width,
      height
    })
  }
}

before(async () => {
  const storage = new Map()
  globalThis.localStorage = {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
    clear: () => storage.clear()
  }
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 0)
  globalThis.cancelAnimationFrame = id => clearTimeout(id)
  globalThis.getComputedStyle = () => ({ position: 'relative', display: 'block' })
  globalThis.Image = class {
    src = ''
    onload = null
    onerror = null
    decode() {
      return Promise.resolve()
    }
    removeAttribute(attr) {
      if (attr === 'src') this.src = ''
    }
  }
  globalThis.document = {
    documentElement: { dataset: {}, style: { setProperty() {} } },
    fonts: { ready: Promise.resolve(), addEventListener() {}, removeEventListener() {} },
    createElement: () => {
      let textVal = ''
      return {
        width: 1280,
        height: 800,
        clientWidth: 1280,
        clientHeight: 800,
        style: {},
        classList: new Set(),
        setAttribute() {},
        focus() {},
        get textContent() {
          return textVal
        },
        set textContent(v) {
          textVal = String(v ?? '')
        },
        get innerText() {
          return textVal
        },
        set innerText(v) {
          textVal = String(v ?? '')
        },
        remove() {},
        addEventListener() {},
        removeEventListener() {},
        getContext: () => ({
        save() {},
        restore() {},
        scale() {},
        translate() {},
        rotate() {},
        transform() {},
        setTransform() {},
        clearRect() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        rect() {},
        roundRect() {},
        arc() {},
        ellipse() {},
        fill() {},
        stroke() {},
        clip() {},
        fillRect() {},
        strokeRect() {},
        fillText() {},
        strokeText() {},
        drawImage() {},
        setLineDash() {},
        measureText: text => ({ width: String(text).length * 8 })
      })
      }
    }
  }
  globalThis.window = {
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getSelection: () => ({ selectAllChildren() {} }),
    addEventListener() {},
    removeEventListener() {},
    confirm: () => true
  }

  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [
      {
        name: 'ignore-scss-in-scene-sync-test',
        enforce: 'pre',
        resolveId(id) {
          if (id.endsWith('.scss')) return '\0test-style:' + id + '.js'
        },
        load(id) {
          if (id.startsWith('\0test-style:')) return 'export default ""'
        }
      }
    ],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({ EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ Img, Line, Rect, Text, Vector2 } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ insertRecordsCommand, moveLayerAfterTargetCommand } = await server.ssrLoadModule(
    '/src/dxEditor/commands/editorCommands.ts'
  ))
  ;({ default: ToolDrawText } = await server.ssrLoadModule('/src/dxEditor/tools/drawText.ts'))
  ;({ default: ToolOperationGraph } = await server.ssrLoadModule('/src/dxEditor/tools/operationGraph.ts'))
  ;({ PointerEvent } = await server.ssrLoadModule('/src/dxEditor/event/index.ts'))
})

after(async () => {
  await server?.close()
})

test('SceneSync 增量同步：added/changed/removed 仅更新受影响 Object2D，保持无关节点 === 引用与 SpatialHashGrid 命中序一致', () => {
  const editor = new EditorView({
    container: makeMockContainer(),
    requestDiscard: async () => true
  })
  try {
    editor.importJson({
      schemaVersion: 2,
      project: emptyProject('增量同步单测'),
      children: [
        { tag: 'Rect', uuid: 'r-bottom', name: '底层块', position: [100, 100], width: 80, height: 80 },
        { tag: 'Rect', uuid: 'r-top', name: '顶层块', position: [100, 100], width: 80, height: 80 },
        { tag: 'Rect', uuid: 'r-bystander', name: '旁路静态块', position: [300, 100], width: 50, height: 50 }
      ]
    })

    const bottomRef = editor.getLiveNode('r-bottom')
    const topRef = editor.getLiveNode('r-top')
    const bystanderRef = editor.getLiveNode('r-bystander')
    assert.ok(bottomRef instanceof Rect && topRef instanceof Rect && bystanderRef instanceof Rect)

    // 1. 初始重叠区域 (140, 140) 拾取命中后绘制的 r-top
    assert.equal(editor.tree.isPointInGraph(new Vector2(140, 140))?.uuid, 'r-top')

    // 2. changed：修改 r-bottom 尺寸，验证全部存活实例引用 === 不重建
    editor.transact('调整尺寸', tx => tx.update('r-bottom', { width: 90 }))
    assert.equal(editor.getLiveNode('r-bottom'), bottomRef)
    assert.equal(editor.getLiveNode('r-top'), topRef)
    assert.equal(editor.getLiveNode('r-bystander'), bystanderRef)
    assert.equal(bottomRef.width, 90)

    // 3. reorder（置顶与图层拖拽重排）：SpatialHashGrid 立即按最新图层顺序命中上层图元
    editor.selector.select(bottomRef)
    editor.moveSelectionToEdge('top')
    assert.deepEqual(
      editor.tree.children.map(n => n.uuid),
      ['r-top', 'r-bystander', 'r-bottom']
    )
    assert.equal(editor.tree.isPointInGraph(new Vector2(140, 140))?.uuid, 'r-bottom')

    moveLayerAfterTargetCommand(editor, 'r-top', 'r-bottom')
    assert.equal(editor.tree.isPointInGraph(new Vector2(140, 140))?.uuid, 'r-top')

    // 4. added + removed：插入新图元再撤销移除，旁路节点 === 不变且移除的选中 Img 不回写 src
    editor.transact('添加', tx =>
      tx.insert({
        tag: 'Img',
        uuid: 'img-added',
        name: '新增开关',
        position: [420, 100],
        size: [40, 40],
        src: SAFE_SVG
      })
    )
    const addedImg = editor.getLiveNode('img-added')
    assert.ok(addedImg instanceof Img)
    editor.selector.select(addedImg)
    editor.history.undo()
    assert.equal(editor.getLiveNode('img-added'), undefined)
    assert.equal(addedImg.parent, undefined)
    assert.equal(addedImg.src, '')
    assert.equal(editor.getLiveNode('r-bystander'), bystanderRef)
  } finally {
    editor.destroy()
  }
})

test('单一真源拖拽停靠点与瞬态路由边界：30 帧拖拽折叠为 1 步撤销、rollback 零残留、跳弧与平行车道绝不污染 DocStore', () => {
  const editor = new EditorView({
    container: makeMockContainer(),
    requestDiscard: async () => true
  })
  try {
    editor.importJson({
      schemaVersion: 2,
      project: emptyProject('拖拽与瞬态几何边界'),
      children: [
        {
          tag: 'Img',
          uuid: 'dev-1',
          name: '断路器1',
          position: [100, 100],
          size: [40, 40],
          src: SAFE_SVG,
          userData: { ellipseData: [{ x: 40, y: 20 }], portSize: [40, 40] }
        },
        {
          tag: 'Line',
          uuid: 'w-follow',
          name: '关联导线',
          position: [0, 0],
          points: [[140, 120], [320, 120]],
          userData: { role: 'wire', connections: { start: { targetId: 'dev-1', portIndex: 0 } } }
        },
        {
          tag: 'Line',
          uuid: 'w-parallel',
          name: '异网平行线',
          position: [0, 0],
          points: [[160, 120], [300, 120]],
          userData: { role: 'wire', connections: {} }
        },
        {
          tag: 'Line',
          uuid: 'w-cross',
          name: '异网交叉竖线',
          position: [0, 0],
          points: [[230, 60], [230, 200]],
          userData: { role: 'wire', connections: {} }
        }
      ]
    })

    const liveFollow = editor.getLiveNode('w-follow')
    const liveCross = editor.getLiveNode('w-cross')
    assert.ok(liveFollow instanceof Line && liveCross instanceof Line)

    // 确认画布渲染层已生成平行车道分离折线与跨线跳弧，但 DocStore 文档绝不含任何瞬态字段
    assert.ok(liveFollow.getRoutedPoints(), '渲染期应计算平行车道偏移')
    assert.ok(liveCross.getJumpArcs().length > 0, '渲染期应计算跨线跳弧')
    const rawFollow = editor.docStore.index.byUuid.get('w-follow').record
    const rawCross = editor.docStore.index.byUuid.get('w-cross').record
    assert.deepEqual(rawFollow.points, [[140, 120], [320, 120]])
    assert.deepEqual(rawCross.points, [[230, 60], [230, 200]])
    assert.equal('routedPoints' in rawFollow, false)
    assert.equal('jumpArcs' in rawCross, false)

    // 1. 模拟按下 markStop -> 30 帧连续拖拽设备 -> squashStop 折叠为 1 条历史记录
    const stop1 = editor.beginStop()
    for (let f = 1; f <= 30; f++) {
      editor.transact('移动', tx => tx.update('dev-1', { position: [100 + f * 2, 100 + f] }), {
        interactive: true,
        focusUuids: ['dev-1']
      })
    }
    assert.deepEqual(liveFollow.getPoints()[0], [200, 150])
    editor.squashStop(stop1, '移动', ['dev-1'])
    assert.equal(editor.history.current, 0)
    assert.equal(Object.keys(editor.history.queue).length, 1)

    // 1 次 undo 精准回到拖拽起点 (100, 100) 与导线端点 (140, 120)，1 次 redo 精准回到终点
    editor.history.undo()
    assert.equal(editor.history.current, -1)
    assert.deepEqual(editor.getLiveNode('dev-1').position.toArray(), [100, 100])
    assert.deepEqual(liveFollow.getPoints()[0], [140, 120])

    editor.history.redo()
    assert.equal(editor.history.current, 0)
    assert.deepEqual(editor.getLiveNode('dev-1').position.toArray(), [160, 130])
    assert.deepEqual(liveFollow.getPoints()[0], [200, 150])

    // 2. 再次按下拖拽中途触发 rollbackStop（对应 Escape / pointercancel），回退至停靠点且不新增历史步
    const stop2 = editor.beginStop()
    for (let f = 1; f <= 10; f++) {
      editor.transact('移动', tx => tx.update('dev-1', { position: [160 + f * 5, 130 + f * 3] }), {
        interactive: true
      })
    }
    assert.deepEqual(liveFollow.getPoints()[0], [250, 180])
    editor.rollbackStop(stop2)
    assert.equal(editor.history.current, 0)
    assert.equal(Object.keys(editor.history.queue).length, 1)
    assert.deepEqual(editor.getLiveNode('dev-1').position.toArray(), [160, 130])
    assert.deepEqual(liveFollow.getPoints()[0], [200, 150])
  } finally {
    editor.destroy()
  }
})

test('红队 R1 防回归：160 帧长拖拽保留前置历史、文字内联编辑在途新建/切页零报错单步撤销、校验失败清理暂存节点', () => {
  const errors = []
  const container = makeMockContainer()
  const editor = new EditorView({
    container,
    reportError: msg => errors.push(msg),
    requestDiscard: async () => true
  })
  try {
    editor.tool.register(new ToolOperationGraph(editor))
    const drawTextTool = new ToolDrawText(editor)
    editor.tool.register(drawTextTool)

    // 1. Blocking-1（10 步 + 160 帧 -> 11 步；50 步 + 160 帧 -> 50 步保留最近 49 步 + 本次 1 步）
    editor.importJson({
      schemaVersion: 2,
      project: emptyProject('长拖拽防挤占测试'),
      children: [{ tag: 'Rect', uuid: 'r-drag', name: '滑块', position: [0, 0], width: 40, height: 40 }]
    })
    for (let i = 1; i <= 10; i++) {
      editor.transact('移动', tx => tx.update('r-drag', { position: [i * 5, 0] }))
    }
    const stop10 = editor.beginStop()
    for (let f = 1; f <= 160; f++) {
      editor.transact('移动', tx => tx.update('r-drag', { position: [50 + f, f] }), { interactive: true })
    }
    editor.squashStop(stop10, '移动', ['r-drag'])
    assert.equal(Object.keys(editor.history.queue).length, 11)
    for (let u = 0; u < 11; u++) editor.history.undo()
    assert.deepEqual(editor.getLiveNode('r-drag').position.toArray(), [0, 0])

    editor.importJson({
      schemaVersion: 2,
      project: emptyProject('满栈长拖拽防挤占测试'),
      children: [{ tag: 'Rect', uuid: 'r-drag50', name: '滑块50', position: [0, 0], width: 40, height: 40 }]
    })
    for (let i = 1; i <= 50; i++) {
      editor.transact('移动', tx => tx.update('r-drag50', { position: [i * 2, 0] }))
    }
    const stop50 = editor.beginStop()
    for (let f = 1; f <= 160; f++) {
      editor.transact('移动', tx => tx.update('r-drag50', { position: [100 + f, f] }), { interactive: true })
    }
    editor.squashStop(stop50, '移动', ['r-drag50'])
    assert.equal(Object.keys(editor.history.queue).length, 50)
    assert.equal(editor.docStore.historyDepth, 50)

    // 2. Major-1：stagePreparedNode 后若事务校验失败，暂存表必须立即归零且不污染场景树
    const badPrepared = new Rect({ uuid: 'staged-bad', name: '越界块', position: [10, 10], width: 30, height: 30 })
    editor.stagePreparedNode(badPrepared)
    assert.equal(editor.getStagedPreparedCount(), 1)
    const failedCommit = insertRecordsCommand(editor, [
      { tag: 'Rect', uuid: 'staged-bad', name: '越界块', position: [Number.NaN, 10], width: 30, height: 30 }
    ])
    assert.equal(failedCommit, null)
    assert.equal(editor.getStagedPreparedCount(), 0)
    assert.equal(editor.getLiveNode('staged-bad'), undefined)
    badPrepared.destroy()
    errors.length = 0

    // 3. Blocking-2：新建文字处于内联输入态时直接新建页面 -> 0 报错、成功切到新页、切回原页文字完整且仅占 1 步撤销
    editor.importJson({
      schemaVersion: 2,
      project: emptyProject('内联文字切页结算测试'),
      children: []
    })
    const mainPageId = editor.getActivePageId()
    editor.tool.setActiveTool('drawText')
    drawTextTool.onTap(new PointerEvent('tap', { clientX: 200, clientY: 180 }))
    assert.equal(editor.selector.editing, true)
    const editBox = container.childNodes.at(-1)
    editBox.innerText = '主变进线柜'

    const page2 = editor.addPage('二号画面')
    assert.deepEqual(errors, [])
    assert.equal(editor.getActivePageId(), page2.id)
    assert.equal(editor.selector.editing, false)
    assert.equal(editor.tree.children.length, 0)

    // 切回原页核验文字内容完整且仅占 1 条历史记录
    editor.switchPage(mainPageId)
    assert.equal(editor.tree.children.length, 1)
    assert.ok(editor.tree.children[0] instanceof Text)
    assert.equal(editor.tree.children[0].getText(), '主变进线柜')
    assert.equal(editor.docStore.historyDepth, 1)
    assert.equal(Object.keys(editor.history.queue).length, 1)
    editor.history.undo()
    assert.equal(editor.tree.children.length, 0)
    assert.equal(editor.docStore.canUndo, false)

    // 4. R2 Blocking-1：双页工程下（新建文字在途直接 switchPage + 双击改字在途直接 switchPage）切回后文字/撤销栈/相机缩放/serializeWithActiveSnapshot 全一致
    editor.importJson({
      schemaVersion: 2,
      project: emptyProject('双页在途文字切页回归'),
      children: [],
      pages: [
        { id: 'p-1', name: '一号主画面', children: [] },
        { id: 'p-2', name: '二号子画面', children: [{ tag: 'Rect', uuid: 'p2-r1', position: [20, 20], width: 50, height: 40 }] }
      ],
      activePageId: 'p-1'
    })
    editor.fitToWindow = false
    editor.camera.zoom = 1.75
    editor.camera.position.set(42, -18)

    // ① 新建文字输入框未关时直接 switchPage 切到已有第 2 页再切回第 1 页
    editor.tool.setActiveTool('drawText')
    drawTextTool.onTap(new PointerEvent('tap', { clientX: 220, clientY: 160 }))
    assert.equal(editor.selector.editing, true)
    container.childNodes.at(-1).innerText = '新建切页保留字'
    editor.switchPage('p-2')
    assert.deepEqual(errors, [])
    assert.equal(editor.getActivePageId(), 'p-2')
    assert.equal(
      editor.serializeWithActiveSnapshot(editor.getActivePageSnapshot()),
      JSON.stringify(editor.getDocument())
    )

    editor.switchPage('p-1')
    assert.equal(editor.tree.children.length, 1)
    assert.equal(editor.tree.children[0].getText(), '新建切页保留字')
    assert.equal(editor.docStore.historyDepth, 1)
    assert.equal(editor.camera.zoom, 1.75)
    assert.deepEqual([editor.camera.position.x, editor.camera.position.y], [42, -18])
    assert.equal(
      editor.serializeWithActiveSnapshot(editor.getActivePageSnapshot()),
      JSON.stringify(editor.getDocument())
    )

    // ② 双击修改已有文字输入框未关时调整视角并直接切到第 2 页再切回第 1 页
    const existingTextNode = editor.tree.children[0]
    editor.selector.openInnerEditor(existingTextNode)
    assert.equal(editor.selector.editing, true)
    container.childNodes.at(-1).innerText = '双击改后保留字'
    editor.camera.zoom = 2.25
    editor.camera.position.set(88, 36)
    editor.switchPage('p-2')
    assert.deepEqual(errors, [])
    assert.equal(
      editor.serializeWithActiveSnapshot(editor.getActivePageSnapshot()),
      JSON.stringify(editor.getDocument())
    )

    editor.switchPage('p-1')
    assert.equal(editor.tree.children[0].getText(), '双击改后保留字')
    assert.equal(editor.docStore.historyDepth, 2)
    assert.equal(editor.camera.zoom, 2.25)
    assert.deepEqual([editor.camera.position.x, editor.camera.position.y], [88, 36])
    assert.equal(
      editor.serializeWithActiveSnapshot(editor.getActivePageSnapshot()),
      JSON.stringify(editor.getDocument())
    )

    // ③ 连续撤销回空 -> 新建第 2 个文字中途切页 -> 切回再撤销 0 报错
    editor.history.undo()
    assert.equal(editor.tree.children[0].getText(), '新建切页保留字')
    editor.history.undo()
    assert.equal(editor.tree.children.length, 0)
    assert.equal(editor.docStore.canUndo, false)

    editor.tool.setActiveTool('drawText')
    drawTextTool.onTap(new PointerEvent('tap', { clientX: 260, clientY: 200 }))
    container.childNodes.at(-1).innerText = '二次新建切页字'
    editor.switchPage('p-2')
    editor.switchPage('p-1')
    assert.equal(editor.tree.children.length, 1)
    assert.equal(editor.tree.children[0].getText(), '二次新建切页字')
    assert.equal(editor.docStore.historyDepth, 1)
    editor.history.undo()
    assert.equal(editor.tree.children.length, 0)
    assert.equal(editor.docStore.canUndo, false)
    assert.deepEqual(errors, [])
  } finally {
    editor.destroy()
  }
})
