import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let EditorView
let Img, Line, Rect, Vector2
let emptyProject
let moveLayerAfterTargetCommand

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
    createElement: () => ({
      width: 1280,
      height: 800,
      clientWidth: 1280,
      clientHeight: 800,
      style: {},
      classList: new Set(),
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
    })
  }
  globalThis.window = {
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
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
    resolve: { alias: { '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({ EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ Img, Line, Rect, Vector2 } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ moveLayerAfterTargetCommand } = await server.ssrLoadModule(
    '/src/dxEditor/commands/editorCommands.ts'
  ))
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
