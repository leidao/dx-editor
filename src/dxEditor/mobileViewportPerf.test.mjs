import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let adapter
let themeMod
let dxCanvas
let EditorView
let Grid
let Ruler
let resolveRulerPalette
let ToolOperationGraph
let computeNodeMapDpr
let NODEMAP_PIXEL_BUDGET
let emptyProject

const storage = new Map()
let computedStyleCalls = 0

function makeMockElement() {
  return {
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, forEach() {}, contains: () => false },
    clientWidth: 352,
    clientHeight: 804,
    width: 352,
    height: 804,
    appendChild() {},
    removeChild() {},
    remove() {},
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    contains: () => true,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 352, bottom: 804, width: 352, height: 804 }),
    getContext: () => ({
      canvas: { width: 352, height: 804 },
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
      arc() {},
      clip() {},
      fill() {},
      stroke() {},
      fillRect() {},
      strokeRect() {},
      fillText() {},
      strokeText() {},
      setLineDash() {},
      drawImage() {},
      measureText: text => ({ width: String(text).length * 6 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} })
    })
  }
}

before(async () => {
  globalThis.window = {
    devicePixelRatio: 3,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, val) => storage.set(key, String(val)),
      removeItem: key => storage.delete(key)
    },
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: el => {
      computedStyleCalls++
      const vars = el?.__cssVars ?? {}
      return {
        position: el?.__style?.position ?? 'static',
        display: el?.__style?.display ?? 'block',
        getPropertyValue: name => vars[name] ?? ''
      }
    }
  }
  globalThis.getComputedStyle = globalThis.window.getComputedStyle
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = () => {}
  globalThis.Image = class {
    complete = true
    naturalWidth = 40
    naturalHeight = 40
    removeAttribute() {}
  }
  globalThis.document = {
    hidden: false,
    documentElement: {
      dataset: { theme: 'light' },
      style: {},
      __cssVars: {
        '--dx-bg-panel': '#FBF9F4',
        '--dx-border': 'rgba(27, 46, 44, 0.12)',
        '--dx-border-strong': 'rgba(27, 46, 44, 0.22)',
        '--dx-text-3': '#506561',
        '--dx-accent': '#2C5E58'
      }
    },
    createElement: () => makeMockElement(),
    addEventListener() {},
    removeEventListener() {}
  }

  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return `\0test-style:${id}.js` },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  themeMod = await vite.ssrLoadModule('/src/shared/themeStore.ts')
  adapter = await vite.ssrLoadModule('/src/dxEditor/canvasThemeAdapter.ts')
  dxCanvas = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  ;({ EditorView } = await vite.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ Grid } = await vite.ssrLoadModule('/src/dxEditor/objects/grid.ts'))
  ;({ Ruler, resolveRulerPalette } = await vite.ssrLoadModule('/src/dxEditor/objects/ruler2.ts'))
  ;({ default: ToolOperationGraph } = await vite.ssrLoadModule('/src/dxEditor/tools/operationGraph.ts'))
  ;({ computeNodeMapDpr, NODEMAP_PIXEL_BUDGET } = await vite.ssrLoadModule('/src/nodemap/NodeMapBoard.ts'))
  ;({ emptyProject } = await vite.ssrLoadModule('/src/monitor/model.ts'))
})

after(async () => {
  adapter?.clearSvgRasterCache?.()
  await vite?.close()
})

test('getViewportFitPadding: respects explicit base=48 lock while compacting base===undefined on <480px mobile viewports', () => {
  const makeMockEditor = (stageWidth, rulerVisible = true) => ({
    ruler: { visible: rulerVisible },
    domElement: {
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        right: stageWidth,
        bottom: 804,
        width: stageWidth,
        height: 804
      }),
      closest: () => null
    }
  })

  // 1. 390px 窄屏（扣除左侧 38px Rail 后舞台宽 352px）：base === undefined 收窄为 12px 基础留白、含 20px 标尺侧留 28px
  const mobile390 = makeMockEditor(352, true)
  assert.deepEqual(EditorView.prototype.getViewportFitPadding.call(mobile390), {
    top: 28,
    right: 12,
    bottom: 12,
    left: 28
  })
  const mobile390NoRuler = makeMockEditor(352, false)
  assert.deepEqual(EditorView.prototype.getViewportFitPadding.call(mobile390NoRuler), {
    top: 12,
    right: 12,
    bottom: 12,
    left: 12
  })

  // 2. 兼容锁：即使在 352px 窄屏下，显式传 base=48 仍 100% 返回 48px 对称留白
  assert.deepEqual(EditorView.prototype.getViewportFitPadding.call(mobile390, 48), {
    top: 48,
    right: 48,
    bottom: 48,
    left: 48
  })

  // 3. 1440px 宽屏：base === undefined 与显式传 base=48 均保持 48px
  const desktop1440 = makeMockEditor(1396, true)
  assert.deepEqual(EditorView.prototype.getViewportFitPadding.call(desktop1440), {
    top: 48,
    right: 48,
    bottom: 48,
    left: 48
  })
  assert.deepEqual(EditorView.prototype.getViewportFitPadding.call(desktop1440, 48), {
    top: 48,
    right: 48,
    bottom: 48,
    left: 48
  })

  // 4. width=0 无布局 Node stub：base === undefined 安全回退 48px
  const zeroStub = makeMockEditor(0, true)
  assert.deepEqual(EditorView.prototype.getViewportFitPadding.call(zeroStub), {
    top: 48,
    right: 48,
    bottom: 48,
    left: 48
  })
})

test('canvasThemeAdapter: high-DPR SVG bucket math, 5-arg vs 9-arg drawImage boundary, 120ms async upgrade, raw passthrough and LRU<=64 GPU zeroing', async () => {
  const {
    MAX_SVG_RASTER_CACHE,
    computeSvgRasterBucket,
    computeSvgRasterDimensions,
    rewriteSvgUriForRasterSize,
    putSvgRasterCache,
    getSvgRasterCacheEntry,
    getSvgRasterCacheSize,
    clearSvgRasterCache,
    resolveCanvasThemeProfile,
    installSceneThemeAdapter
  } = adapter

  clearSvgRasterCache()

  // 1. 分档计算与 2048px 物理像素单边上限
  assert.equal(computeSvgRasterBucket(1, 1), 1)
  assert.equal(computeSvgRasterBucket(2, 1), 2)
  assert.equal(computeSvgRasterBucket(3, 1), 4)
  assert.equal(computeSvgRasterBucket(3, 2.5), 8)
  assert.equal(computeSvgRasterBucket(3, 20), 8)

  assert.deepEqual(computeSvgRasterDimensions(36, 58, 3, 2.5), {
    bucket: 8,
    pw: 288,
    ph: 464
  })
  const capped = computeSvgRasterDimensions(1200, 800, 3, 2.5)
  assert.equal(capped.pw, 2048)
  assert.equal(capped.ph, Math.round(800 * (2048 / 1200)))

  const rawSvgUri =
    'data:image/svg+xml,' +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 58" width="36" height="58"><path d="M0 0L36 58" stroke="#FF8082"/></svg>')
  const sizedUri = rewriteSvgUriForRasterSize(rawSvgUri, 288, 464)
  const decodedSized = decodeURIComponent(sizedUri.split(',')[1])
  assert.ok(decodedSized.includes('viewBox="0 0 36 58"'))
  assert.ok(decodedSized.includes('width="288"'))
  assert.ok(decodedSized.includes('height="464"'))

  // 2. LRU <= 64 淘汰显式置 canvas.width = canvas.height = 0
  const allocated = []
  for (let i = 0; i < 70; i++) {
    const c = { width: 128, height: 128, id: i }
    allocated.push(c)
    putSvgRasterCache(`light:darkSrc|svg-${i}|128x128`, c)
    if (i === 10) {
      // 访问刷新第 0 项，确保其不被最早淘汰
      getSvgRasterCacheEntry('light:darkSrc|svg-0|128x128')
    }
  }
  assert.equal(getSvgRasterCacheSize(), MAX_SVG_RASTER_CACHE)
  // svg-0 被刷新保留，svg-1..svg-6 被淘汰且宽高归零
  assert.equal(allocated[0].width, 128)
  for (let evictedIdx = 1; evictedIdx <= 6; evictedIdx++) {
    assert.equal(allocated[evictedIdx].width, 0, `evicted #${evictedIdx} width must be 0`)
    assert.equal(allocated[evictedIdx].height, 0, `evicted #${evictedIdx} height must be 0`)
  }
  clearSvgRasterCache()
  assert.equal(getSvgRasterCacheSize(), 0)
  assert.equal(allocated[0].width, 0)
  assert.equal(allocated[69].width, 0)

  // 3. 5 参数 vs 9 参数 drawImage 边界 + 单帧 profile 复用 + followTheme=false 高清直通
  const prevCreateElement = globalThis.document.createElement
  const createdOffscreens = []
  globalThis.document.createElement = tag => {
    if (tag === 'canvas') {
      const off = {
        tag: 'offscreen-canvas',
        width: 0,
        height: 0,
        getContext: () => ({
          clearRect() {},
          drawImage() {}
        })
      }
      createdOffscreens.push(off)
      return off
    }
    return makeMockElement()
  }

  try {
    const drawCalls = []
    let profileReads = 0
    let currentProfile = resolveCanvasThemeProfile('#0C1D31', 'light', true)
    const svgImageObj = { src: rawSvgUri, complete: true, naturalWidth: 36, naturalHeight: 58 }

    const fakeScene = {
      dpr: 3,
      camera: { zoom: 2.5, position: { x: 0, y: 0 }, transformInvert() {} },
      children: [],
      ctx: {
        fillStyle: '#000',
        strokeStyle: '#000',
        shadowColor: 'transparent',
        lineWidth: 1,
        save() {},
        restore() {},
        fillRect() {},
        drawImage(src, ...args) {
          drawCalls.push({ src, args })
        }
      },
      renderCalls: 0,
      render() {
        this.renderCalls++
      },
      drawFrame() {
        this.ctx.fillStyle = '#102740'
        this.ctx.fillRect(0, 0, 100, 100)
        // 5 参数无裁剪调用（rest.length === 4）
        this.ctx.drawImage(svgImageObj, 10, 20, 36, 58)
        // 9 参数带 view 裁剪调用（rest.length === 8）—— 绝不能替换源图像
        this.ctx.drawImage(svgImageObj, 0, 0, 18, 29, 60, 20, 18, 29)
      }
    }

    const detach = installSceneThemeAdapter(fakeScene, () => {
      profileReads++
      return currentProfile
    })

    // 第 1 帧（交互帧）：getProfile 仅调 1 次；同步帧内 0 离屏光栅化，两次 drawImage 均维持 HTMLImageElement
    fakeScene.drawFrame()
    assert.equal(profileReads, 1, 'profile must be computed once per drawFrame')
    assert.equal(createdOffscreens.length, 0, 'interactive frame must not synchronously rasterize offscreen canvas')
    assert.equal(drawCalls.length, 2)
    assert.notEqual(drawCalls[0].src.tag, 'offscreen-canvas')
    assert.notEqual(drawCalls[1].src.tag, 'offscreen-canvas')

    // 等待镜头静止 > 120ms 后，异步光栅化完成并触发 scene.render()
    await new Promise(r => setTimeout(r, 150))
    assert.equal(createdOffscreens.length, 1)
    assert.equal(createdOffscreens[0].width, 288)
    assert.equal(createdOffscreens[0].height, 464)
    assert.ok(fakeScene.renderCalls >= 1)

    // 第 2 帧：5 参数调用命中高清离屏 Canvas，9 参数裁剪调用严格维持 HTMLImageElement！
    drawCalls.length = 0
    fakeScene.drawFrame()
    assert.equal(drawCalls.length, 2)
    assert.equal(drawCalls[0].src.tag, 'offscreen-canvas')
    assert.notEqual(drawCalls[1].src.tag, 'offscreen-canvas', '9-arg cropped drawImage must never be replaced with scaled canvas')
    assert.ok(drawCalls[1].src instanceof globalThis.Image)

    // 切换 profile.enabled = false（关闭跟随主题）但 dpr*zoom = 7.5 > 1.25：直通不改色但仍启用高清分档替换
    currentProfile = resolveCanvasThemeProfile('#0C1D31', 'light', false)
    drawCalls.length = 0
    fakeScene.drawFrame()
    await new Promise(r => setTimeout(r, 150))
    drawCalls.length = 0
    fakeScene.drawFrame()
    assert.equal(drawCalls[0].src.tag, 'offscreen-canvas')
    assert.equal(drawCalls[1].src, svgImageObj)

    // detach 销毁时自动释放 GPU 离屏纹理（width=height=0）
    detach()
    for (const off of createdOffscreens) {
      assert.equal(off.width, 0)
      assert.equal(off.height, 0)
    }
  } finally {
    globalThis.document.createElement = prevCreateElement
    themeMod.setWorkbenchTheme('light')
  }
})

test('NodeMapBoard computeNodeMapDpr: 8.3M pixel area budget unlocks native 3.0x on mobile while capping 4K desktop', () => {
  assert.equal(NODEMAP_PIXEL_BUDGET, 8_300_000)
  // 390×804 @ 3x 手机跑满原生 DPR = 3.0
  assert.equal(computeNodeMapDpr(3, 390, 804), 3)
  // 1440×860 @ 2x 笔记本跑满原生 DPR = 2.0
  assert.equal(computeNodeMapDpr(2, 1440, 860), 2)
  // 3840×2160 (4K) @ 3x 大屏安全封顶 <= 1.5
  const dpr4k = computeNodeMapDpr(3, 3840, 2160)
  assert.ok(dpr4k <= 1.5 && dpr4k >= 1.0, `expected 4K DPR in [1.0, 1.5], got ${dpr4k}`)
})

test('Grid & Ruler: single-path batching, 20px clip boundary, 0 per-frame getComputedStyle/measureText and minimal stub fallback', () => {
  const { Camera, ViewportController, OrbitEvent, EventDispatcher, Vector2, Rect } = dxCanvas

  // 1. Grid 单次 beginPath + N 次 rect + 1 次 fill（以及无 rect stub 安全回退 fillRect）
  const grid = new Grid()
  const mockScene = {
    viewPort: { viewportWidth: 352, viewportHeight: 804 },
    camera: { zoom: 0.165 },
    getPageByWorld: () => new Vector2(0, 0),
    render() {}
  }
  grid.parent = { getScene: () => mockScene }

  const batchCounts = { beginPath: 0, rect: 0, fill: 0, fillRect: 0, stroke: 0 }
  grid.drawShape({
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    save() {},
    restore() {},
    beginPath() { batchCounts.beginPath++ },
    moveTo() {},
    lineTo() {},
    stroke() { batchCounts.stroke++ },
    rect() { batchCounts.rect++ },
    fill() { batchCounts.fill++ },
    fillRect() { batchCounts.fillRect++ }
  })
  assert.ok(batchCounts.rect > 1000, `expected >1000 batched grid rects, got ${batchCounts.rect}`)
  assert.equal(batchCounts.fill, 1, 'all grid dots must be filled in 1 single ctx.fill() call')
  assert.equal(batchCounts.fillRect, 0, 'batched grid must issue 0 fillRect calls')

  // 无 ctx.rect 极简 stub 安全回退 fillRect
  let fallbackFillRects = 0
  grid.drawShape({
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    fillRect() { fallbackFillRects++ }
  })
  assert.equal(fallbackFillRects, batchCounts.rect)

  // 2. Ruler：20px L 型 clip() 硬裁剪、单次刻度 stroke、拖拽/平移高频帧 0 次 getComputedStyle & 0 次 measureText
  const camera = new Camera()
  camera.zoom = 0.2
  let skyRenderCount = 0
  const sky = {
    tag: 'Scene',
    dpr: 3,
    camera,
    viewPort: { viewportWidth: 352, viewportHeight: 804, width: 1056, height: 2412 },
    children: [],
    getScene() {
      return this
    },
    add(node) {
      node.parent = this
      this.children.push(node)
    },
    remove(node) {
      node.parent = undefined
      this.children = this.children.filter(n => n !== node)
    },
    render() {
      skyRenderCount++
    },
    getWorldByPage: (px, py) => new Vector2((px + camera.position.x) / camera.zoom, (py + camera.position.y) / camera.zoom),
    getPageByWorld: (wx, wy) => new Vector2(wx * camera.zoom - camera.position.x, wy * camera.zoom - camera.position.y),
    getPageLenByWorld: (w, h) => new Vector2(w * camera.zoom, h * camera.zoom)
  }
  const selectedRect = new Rect({ position: [100, 120], width: 200, height: 80 })
  selectedRect.computeBoundsBox()
  const tree = { children: [selectedRect] }
  selectedRect.parent = tree

  const orbitControler = new ViewportController(sky, { minZoom: 0.04, maxZoom: 50 })
  const mockEditor = Object.assign(new EventDispatcher(), {
    sky,
    tree,
    camera,
    orbitControler,
    selector: { list: [selectedRect], editing: false }
  })

  const palette = resolveRulerPalette()
  assert.equal(palette.bg, '#FBF9F4')

  const ruler = new Ruler(mockEditor)
  assert.equal(ruler.visible, true)

  const clipRects = []
  let clipCalls = 0
  let strokeCalls = 0
  let measureTextCalls = 0
  let fillTextCalls = 0
  const rulerCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    beginPath() {},
    rect(x, y, w, h) {
      clipRects.push([x, y, w, h])
    },
    clip() {
      clipCalls++
    },
    moveTo() {},
    lineTo() {},
    stroke() {
      strokeCalls++
    },
    fillRect() {},
    fillText() {
      fillTextCalls++
    },
    measureText() {
      measureTextCalls++
      return { width: 12 }
    }
  }

  computedStyleCalls = 0
  // 模拟连续 15 帧相机平移重绘标尺
  for (let i = 0; i < 15; i++) {
    camera.position.set(i * 10, i * 6)
    orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('move'))
    ruler.group.drawShape(rulerCtx)
  }

  assert.equal(computedStyleCalls, 0, 'high-frequency pan/drag frames must trigger 0 getComputedStyle calls')
  assert.equal(measureTextCalls, 0, 'direct-paint ruler must trigger 0 measureText calls')
  assert.equal(clipCalls, 15, 'every ruler frame must enforce 20px L-band ctx.clip()')
  assert.deepEqual(clipRects.slice(0, 2), [
    [0, 0, 352, 20],
    [0, 20, 20, 784]
  ])
  // 每帧 2 次 stroke（1 次合并刻度线 + 1 次分界边线）
  assert.equal(strokeCalls, 30)
  assert.ok(fillTextCalls > 30)

  // 缺 clip / rect / translate 的极简 Node stub 安全回退不抛错
  assert.doesNotThrow(() => {
    ruler.group.drawShape({
      save() {},
      restore() {},
      fillRect() {},
      fillText() {}
    })
  })

  // 显式调用 drawShape() 失效色板缓存，下一帧重算 1 次色板
  ruler.drawShape()
  ruler.group.drawShape(rulerCtx)
  assert.equal(computedStyleCalls, 1)
  assert.ok(skyRenderCount >= 16)

  ruler.destroy()
  assert.equal(sky.children.length, 0)
})

test('Touch vs Mouse separation: touch swiping unselected diagram pans camera (0 marquee / 0 node drag), tap-then-drag moves node, mouse keeps 2px immediate drag', () => {
  const { Rect } = dxCanvas
  const container = makeMockElement()
  const editor = new EditorView({ container, requestDiscard: async () => true })
  try {
    const opTool = new ToolOperationGraph(editor)
    editor.tool.register(opTool)
    editor.tool.setActiveTool('operationGraph')

    editor.importJson({
      schemaVersion: 2,
      project: emptyProject('触控分流单测'),
      children: []
    })
    const card = new Rect({ uuid: 'card-1', position: [60, 60], width: 120, height: 100 })
    card.computeBoundsBox()
    editor.tree.add(card)
    editor.camera.zoom = 1
    editor.camera.position.set(0, 0)

    const pt = (id, type, cx, cy, ts = 0) => ({
      pointerId: id,
      pointerType: type,
      isPrimary: true,
      button: 0,
      clientX: cx,
      clientY: cy,
      x: cx,
      y: cy,
      timeStamp: ts,
      target: container
    })

    // 1. 触控单指按在未选中的 card (100, 100) 上滑动 40px -> 平移相机，card 位置 (60, 60) 纹丝不动且未选中
    editor.onPointerdown(pt(1, 'touch', 100, 100, 10))
    editor.onPointermove(pt(1, 'touch', 140, 130, 30))
    editor.onPointerup(pt(1, 'touch', 140, 130, 50))

    assert.deepEqual(card.position.toArray(), [60, 60], 'unselected card must not be dragged by touch swipe')
    assert.equal(editor.selector.list.length, 0)
    assert.equal(editor.camera.position.x, -40)
    assert.equal(editor.camera.position.y, -30)

    // 复位相机
    editor.camera.position.set(0, 0)

    // 2. 触控单指轻点 (位移 3px <= 8px) 选中 card，随后再次单指按在已选中 card 上拖动 30px -> card 正常移动！
    editor.onPointerdown(pt(2, 'touch', 100, 100, 100))
    editor.onPointermove(pt(2, 'touch', 103, 100, 120))
    editor.onPointerup(pt(2, 'touch', 103, 100, 140))
    assert.equal(editor.selector.list.length, 1)
    assert.equal(editor.selector.list[0], card)

    editor.onPointerdown(pt(3, 'touch', 100, 100, 600))
    editor.onPointermove(pt(3, 'touch', 130, 120, 640))
    editor.onPointerup(pt(3, 'touch', 130, 120, 680))
    assert.deepEqual(card.position.toArray(), [90, 80], 'selected card must move when dragged by touch')
    assert.deepEqual(editor.camera.position.toArray(), [0, 0], 'camera must stay fixed while dragging selected card')

    // 3. 桌面鼠标取消选择后按在未选中的 card (110, 110) 上仅移动 5px (< 8px 但 >= 2px) -> 100% 保持原桌面即点即拖行为！
    editor.selector.cancel()
    assert.equal(editor.selector.list.length, 0)
    editor.onPointerdown(pt(10, 'mouse', 110, 110, 800))
    editor.onPointermove(pt(10, 'mouse', 115, 110, 820))
    editor.onPointerup(pt(10, 'mouse', 115, 110, 840))
    assert.equal(editor.selector.list[0], card)
    assert.deepEqual(card.position.toArray(), [95, 80], 'desktop mouse must keep 2px immediate drag threshold')

    // 4. 双指捏合缩放 (1.0 -> 2.0) + 松开第 2 指后第 1 指继续滑动平滑衔接单指平移，零跳移、零误选
    editor.selector.cancel()
    editor.camera.zoom = 1
    editor.camera.position.set(0, 0)
    const p2 = (id, cx, cy, primary, ts) => ({
      pointerId: id,
      pointerType: 'touch',
      isPrimary: primary,
      button: 0,
      clientX: cx,
      clientY: cy,
      x: cx,
      y: cy,
      timeStamp: ts,
      target: container
    })
    // 双指初始在 (100, 200) 与 (200, 200)，间距 100，中心 (150, 200)
    editor.onPointerdown(p2(21, 100, 200, true, 1000))
    editor.onPointerdown(p2(22, 200, 200, false, 1010))
    // 拉开到 (50, 200) 与 (250, 200)，间距 200 => zoom = 2.0，锚点世界坐标 (150, 200) 保持屏幕 (150, 200)
    editor.onPointermove(p2(21, 50, 200, true, 1025))
    editor.onPointermove(p2(22, 250, 200, false, 1026))
    editor.flushPendingTouchMove()
    assert.equal(editor.camera.zoom, 2)
    assert.deepEqual(editor.camera.position.toArray(), [150, 200])

    // 松开第 2 指，第 1 指从 (50, 200) 平滑向右移动 +20px 到 (70, 200)
    editor.onPointerup(p2(22, 250, 200, false, 1040))
    editor.onPointermove(p2(21, 70, 200, true, 1060))
    editor.onPointerup(p2(21, 70, 200, true, 1080))
    assert.equal(editor.camera.zoom, 2)
    assert.deepEqual(editor.camera.position.toArray(), [130, 200])
    assert.equal(editor.selector.list.length, 0, 'releasing pinch fingers must never trigger accidental tap selection')
  } finally {
    editor.destroy()
  }
})
