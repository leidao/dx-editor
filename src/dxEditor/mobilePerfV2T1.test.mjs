import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let dxCanvas
let textMod
let obj2dMod
let adapter
let docMod
let modelMod

function makeMockCanvasContext(width = 390, height = 844) {
  return {
    canvas: { width, height },
    fillStyle: '#000000',
    strokeStyle: '#000000',
    shadowColor: 'transparent',
    lineWidth: 1,
    font: 'normal normal 12px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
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
    measureText(text) {
      const m = /(\d+(?:\.\d+)?)px/.exec(this.font || '')
      const px = m ? Number(m[1]) : 12
      return { width: String(text).length * (px * 0.6) }
    },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} })
  }
}

function makeMockElement(w = 390, h = 844) {
  const el = {
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, forEach() {}, contains: () => false },
    clientWidth: w,
    clientHeight: h,
    width: w,
    height: h,
    appendChild() {},
    removeChild() {},
    remove() {},
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    contains: () => true,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h }),
    getContext: () => makeMockCanvasContext(el.width || w, el.height || h)
  }
  Object.defineProperty(el, 'clientWidth', {
    get() {
      const parsed = Number.parseFloat(this.style?.width)
      return Number.isFinite(parsed) ? parsed : w
    },
    configurable: true
  })
  Object.defineProperty(el, 'clientHeight', {
    get() {
      const parsed = Number.parseFloat(this.style?.height)
      return Number.isFinite(parsed) ? parsed : h
    },
    configurable: true
  })
  return el
}

before(async () => {
  const storage = new Map()
  globalThis.window = {
    devicePixelRatio: 3,
    innerWidth: 390,
    innerHeight: 844,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, val) => storage.set(key, String(val)),
      removeItem: key => storage.delete(key)
    },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: el => ({
      position: el?.style?.position || 'static',
      display: el?.style?.display || 'block',
      getPropertyValue: () => ''
    })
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
    fonts: { addEventListener() {}, removeEventListener() {} },
    documentElement: { dataset: { theme: 'light' }, style: {} },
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
      resolveId(id) {
        if (id.endsWith('.scss')) return `\0test-style:${id}.js`
      },
      load(id) {
        if (id.startsWith('\0test-style:')) return 'export default ""'
      }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  dxCanvas = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  textMod = await vite.ssrLoadModule('/src/dxCanvas/objects/Text.ts')
  obj2dMod = await vite.ssrLoadModule('/src/dxCanvas/objects/Object2D.ts')
  adapter = await vite.ssrLoadModule('/src/dxEditor/canvasThemeAdapter.ts')
  docMod = await vite.ssrLoadModule('/src/monitor/document.ts')
  modelMod = await vite.ssrLoadModule('/src/monitor/model.ts')
})

after(async () => {
  adapter?.clearSvgRasterCache?.()
  await vite?.close()
})

test('Scene 64px viewport culling: skips far offscreen nodes, preserves 32px edge nodes, keeps exact scene.bounds and keeps detached Group offscreen export intact', () => {
  const { Scene, Group, Rect } = dxCanvas
  const container = makeMockElement(400, 300)
  const scene = new Scene({ container })
  try {
    assert.equal(scene._canvas.style.touchAction, 'none')
    assert.equal(scene.isEnableCamera, true)
    assert.equal(scene.isHitBounds, true)

    scene.camera.zoom = 1
    scene.camera.position.set(0, 0)

    const counts = { inside: 0, nearEdge: 0, farOffscreen: 0, unoptimized: 0 }

    const insideRect = new Rect({ position: [50, 60], width: 40, height: 30 })
    insideRect.computeBoundsBox()
    const origInsideDraw = insideRect.drawShape.bind(insideRect)
    insideRect.drawShape = ctx => {
      counts.inside++
      origInsideDraw(ctx)
    }

    // 位于视口右边界 (x=400) 外侧 32px 处 [420..432]，落在 +64px 安全区内，绝不能被误裁
    const nearEdgeRect = new Rect({ position: [420, 100], width: 12, height: 20 })
    nearEdgeRect.computeBoundsBox()
    const origNearDraw = nearEdgeRect.drawShape.bind(nearEdgeRect)
    nearEdgeRect.drawShape = ctx => {
      counts.nearEdge++
      origNearDraw(ctx)
    }

    // 位于视口外 500px 远处 [900..960]，超出 +64px 安全区，必须跳过绘制
    const farRect = new Rect({ position: [900, 100], width: 60, height: 40 })
    farRect.computeBoundsBox()
    farRect.drawShape = () => {
      counts.farOffscreen++
    }

    // 显式关闭包围盒优化的对象即使在远处也照常绘制
    const unoptRect = new Rect({ position: [1200, 100], width: 30, height: 30, enableBoundsBoxOptimize: false })
    unoptRect.computeBoundsBox()
    unoptRect.drawShape = () => {
      counts.unoptimized++
    }

    const layerGroup = new Group()
    layerGroup.add(insideRect, nearEdgeRect, farRect, unoptRect)
    layerGroup.computeBoundsBox()
    scene.add(layerGroup)

    scene.drawFrame()

    // 对外 scene.bounds 必须保持精确视口 [0,0]..[400,300]，cullBounds 外扩 64px 为 [-64,-64]..[464,364]
    assert.deepEqual(
      [scene.bounds.min.x, scene.bounds.min.y, scene.bounds.max.x, scene.bounds.max.y],
      [0, 0, 400, 300]
    )
    assert.deepEqual(
      [scene.cullBounds.min.x, scene.cullBounds.min.y, scene.cullBounds.max.x, scene.cullBounds.max.y],
      [-64, -64, 464, 364]
    )

    assert.equal(counts.inside, 1, 'in-viewport node must draw')
    assert.equal(counts.nearEdge, 1, 'node within 32px outside viewport edge must NOT be culled')
    assert.equal(counts.farOffscreen, 0, 'far offscreen node must be culled')
    assert.equal(counts.unoptimized, 1, 'node with enableBoundsBoxOptimize=false must draw')

    // 脱离 Scene 的独立离屏 Group/Object2D（如 exportPng.ts 克隆组）：isEnableCamera 必须为 false 且远端坐标正常绘制
    const detachedGroup = new Group()
    let detachedDraws = 0
    const detachedFar = new Rect({ position: [2800, 1900], width: 80, height: 50 })
    detachedFar.computeBoundsBox()
    detachedFar.drawShape = () => {
      detachedDraws++
    }
    detachedGroup.add(detachedFar)
    assert.equal(detachedGroup.isEnableCamera, false)
    assert.equal(detachedFar.isEnableCamera, false)
    detachedGroup.draw(makeMockCanvasContext())
    assert.equal(detachedDraws, 1, 'detached offscreen group must never cull children')

    // --- 红队 Major-1 对抗反例：高倍缩放 (zoom = 4, 视口 [0..100, 0..75]) 粗描边、大阴影、32 世界单位告警波纹与负缩放 ---
    scene.clear()
    scene.camera.zoom = 4
    scene.camera.position.set(0, 0)

    const zoom4Counts = { thickStroke: 0, groupedHeavyShadow: 0, ripple28: 0, far500: 0 }

    // 反例 1：矩形 position.x = 117.5, width = 6, lineWidth = 40（几何盒 [117.5, 123.5] 在 64px/4=16 即 x=116 外，但半线宽 20 伸入 x=97.5 视口内）
    const thickStrokeRect = new Rect({
      position: [117.5, 10],
      width: 6,
      height: 20,
      style: { strokeStyle: '#ff0000', lineWidth: 40 }
    })
    thickStrokeRect.computeBoundsBox()
    thickStrokeRect.drawShape = () => {
      zoom4Counts.thickStroke++
    }

    // 反例 1b：包裹在空样式父 Group 内的超粗描边+阴影矩形（几何盒 x=152 > cullBounds.max.x=136，靠半线宽 40 + 阴影 30 = 70 伸入 x=82 视口内）
    const heavyChild = new Rect({
      position: [152, 10],
      width: 10,
      height: 20,
      style: { strokeStyle: '#ff0000', lineWidth: 80, shadowBlur: 20, shadowOffsetX: -10 }
    })
    heavyChild.computeBoundsBox()
    heavyChild.drawShape = () => {
      zoom4Counts.groupedHeavyShadow++
    }
    const wrapperGroup = new Group()
    wrapperGroup.add(heavyChild)
    wrapperGroup.computeBoundsBox()

    // 反例 2：zoom = 4 下节点位于视口外 28 世界单位（x=128，其 32 世界单位告警波纹进入 [96..100] 视口）
    const rippleEdgeNode = new Rect({
      position: [128, 20],
      width: 6,
      height: 6
    })
    rippleEdgeNode.computeBoundsBox()
    rippleEdgeNode.drawShape = () => {
      zoom4Counts.ripple28++
    }

    // 真正远处屏外图元 (x = 500)
    const farZoom4Node = new Rect({
      position: [500, 20],
      width: 20,
      height: 20
    })
    farZoom4Node.computeBoundsBox()
    farZoom4Node.drawShape = () => {
      zoom4Counts.far500++
    }

    scene.add(thickStrokeRect, wrapperGroup, rippleEdgeNode, farZoom4Node)
    scene.drawFrame()

    assert.deepEqual(
      [scene.bounds.min.x, scene.bounds.min.y, scene.bounds.max.x, scene.bounds.max.y],
      [0, 0, 100, 75]
    )
    assert.deepEqual(
      [scene.cullBounds.min.x, scene.cullBounds.min.y, scene.cullBounds.max.x, scene.cullBounds.max.y],
      [-36, -36, 136, 111]
    )
    assert.equal(zoom4Counts.thickStroke, 1, 'zoom=4 rect at x=117.5 with lineWidth=40 must NOT be culled')
    assert.equal(zoom4Counts.groupedHeavyShadow, 1, 'grouped rect with heavy stroke+shadow reaching viewport must NOT be culled')
    assert.equal(zoom4Counts.ripple28, 1, 'zoom=4 node 28 world units outside viewport (32-unit alarm ripple) must NOT be culled')
    assert.equal(zoom4Counts.far500, 0, 'far offscreen node at x=500 must still be culled')

    // 负缩放翻转保护：cullBounds 不反转
    scene.camera.zoom = -4
    scene.computeBoundsBox()
    assert.ok(scene.cullBounds.min.x < scene.cullBounds.max.x)
    assert.ok(scene.cullBounds.min.y < scene.cullBounds.max.y)
  } finally {
    scene.destroy()
  }
})

test('cloneJsonObject, Object2D.toJSON and Line.toJSON: strip undefined/functions, normalize non-finite numbers and pass normalizeDocument', () => {
  const { Rect, Line } = dxCanvas
  const { cloneJsonObject } = obj2dMod

  const directCloned = cloneJsonObject({ a: 1, b: undefined, c: Number.NaN, fn: () => {} })
  assert.deepEqual(directCloned, { a: 1, c: null })
  assert.equal('b' in directCloned, false)
  assert.equal('fn' in directCloned, false)

  // --- 红队 Major-2 对抗反例：自有 "__proto__" 键绝不能改写克隆对象原型或污染 Object.prototype ---
  const protoPayload = JSON.parse('{"__proto__": {"polluted": true, "fillStyle": "#ff0000"}, "ok": 1}')
  const clonedProto = cloneJsonObject(protoPayload)
  assert.equal(Object.getPrototypeOf(clonedProto), Object.prototype)
  assert.equal(Object.hasOwn(clonedProto, '__proto__'), true)
  assert.equal(clonedProto.fillStyle, undefined)
  assert.equal(clonedProto.polluted, undefined)
  assert.equal(Object.prototype.polluted, undefined)
  assert.equal(({}).polluted, undefined)
  assert.equal(clonedProto.ok, 1)

  const protoRectJson = new Rect({
    uuid: 'rect-proto-guard',
    name: '原型防护矩形',
    position: [0, 0],
    width: 30,
    height: 20,
    userData: protoPayload,
    style: protoPayload
  }).toJSON()
  assert.equal(Object.getPrototypeOf(protoRectJson.userData), Object.prototype)
  assert.equal(protoRectJson.userData.fillStyle, undefined)
  assert.equal(protoRectJson.userData.polluted, undefined)
  assert.equal(protoRectJson.userData.ok, 1)
  assert.equal(Object.getPrototypeOf(protoRectJson.style), Object.prototype)
  assert.equal(protoRectJson.style.polluted, undefined)
  assert.equal(Object.prototype.polluted, undefined)

  const dirtyPayload = {
    keepStr: '110kV澄江母线',
    keepZero: -0,
    keepFalse: false,
    keepNull: null,
    dropUndef: undefined,
    dropFn: () => 42,
    dropSym: Symbol('tag'),
    nanNum: Number.NaN,
    posInf: Number.POSITIVE_INFINITY,
    negInf: Number.NEGATIVE_INFINITY,
    nested: {
      ok: 12.5,
      emptyKey: undefined,
      arr: [1, undefined, () => {}, Number.NaN, 'ok', { a: 2, b: undefined }]
    }
  }

  const rect = new Rect({
    uuid: 'rect-json-1',
    name: '测试卡片',
    position: [20, 40],
    width: 100,
    height: 60,
    style: {
      fillStyle: '#102740',
      strokeStyle: undefined,
      lineWidth: 2,
      shadowBlur: undefined
    },
    hoverStyle: { strokeStyle: undefined },
    selectStyle: {},
    userData: dirtyPayload
  })

  const line = new Line({
    uuid: 'line-json-1',
    name: '测试母线',
    points: [
      [10, 20],
      [120, 20],
      [120, 90]
    ],
    style: {
      strokeStyle: '#FF8082',
      lineWidth: 3,
      fillStyle: undefined
    }
  })

  const rectJson = rect.toJSON()
  const lineJson = line.toJSON()

  // 与 JSON.parse(JSON.stringify(...)) 100% 深相等，且不含任何值为 undefined 的自有键
  assert.deepEqual(rectJson.userData, JSON.parse(JSON.stringify(dirtyPayload)))
  assert.equal(Object.is(rectJson.userData.keepZero, 0), true)
  assert.equal('dropUndef' in rectJson.userData, false)
  assert.equal('dropFn' in rectJson.userData, false)
  assert.equal('strokeStyle' in rectJson.style, false)
  assert.equal('shadowBlur' in rectJson.style, false)
  assert.equal('strokeStyle' in rectJson.hoverStyle, false)

  // Line.toJSON 点集为独立深拷贝，修改原 line.points 不污染导出快照
  assert.deepEqual(lineJson.points, [
    [10, 20],
    [120, 20],
    [120, 90]
  ])
  line.points[0][0] = 999
  assert.equal(lineJson.points[0][0], 10)

  // 通过 src/monitor/document.ts normalizeDocument 严格 schema 校验（不触发 INVALID_STYLE）
  const validRect = new Rect({
    uuid: 'rect-doc-valid',
    name: '合规矩形',
    position: [10, 15],
    width: 80,
    height: 40,
    style: {
      fillStyle: '#102740',
      strokeStyle: undefined,
      lineWidth: 2
    },
    userData: {
      entityId: undefined
    }
  })
  const validLine = new Line({
    uuid: 'line-doc-valid',
    name: '合规导线',
    points: [
      [0, 0],
      [100, 0]
    ],
    style: {
      strokeStyle: '#38BDF8',
      lineWidth: 2,
      shadowColor: undefined
    }
  })
  const normalized = docMod.normalizeDocument({
    schemaVersion: 2,
    project: modelMod.emptyProject('序列化校验工程'),
    children: [validRect.toJSON(), validLine.toJSON()]
  })
  assert.equal(normalized.children.length, 2)
  assert.equal(normalized.children[0].uuid, 'rect-doc-valid')
  assert.equal(normalized.children[1].uuid, 'line-doc-valid')
})

test('Text measurement cache: hits cached size on repeated reads and invalidates on setText, fontSize mutation, maxWidth and font load', () => {
  const { Text } = dxCanvas
  const { getTextMeasureCount, invalidateTextMeasureCache } = textMod

  const label = new Text({
    text: '主变 #1 有功',
    style: { fontSize: 14, fontFamily: 'sans-serif', fillStyle: '#222222' }
  })

  const baseCount = getTextMeasureCount()
  const firstSize = label.size
  assert.equal(getTextMeasureCount(), baseCount + 1, 'initial size read measures once')
  assert.ok(firstSize.x > 0 && firstSize.y === 14)

  // 连续多次读取 size 与 computeBoundsBox 均命中实例缓存，0 次额外 measureText
  for (let i = 0; i < 10; i++) {
    const s = label.size
    label.computeBoundsBox()
    assert.deepEqual(s.toArray(), firstSize.toArray())
  }
  assert.equal(getTextMeasureCount(), baseCount + 1, 'cached reads must trigger 0 extra measurements')

  // 1. setText 改文本立即重测变宽
  label.setText('主变 #1 有功功率 128.4 MW')
  const afterTextCount = getTextMeasureCount()
  assert.ok(afterTextCount > baseCount + 1)
  const widerSize = label.size
  assert.ok(widerSize.x > firstSize.x)
  assert.equal(getTextMeasureCount(), afterTextCount, 'subsequent read hits new text cache')

  // 2. 直接原地修改 label.style.fontSize 立即失效并更新宽高
  label.style.fontSize = 24
  const largerSize = label.size
  assert.equal(largerSize.y, 24)
  assert.ok(largerSize.x > widerSize.x)

  // 3. 修改 maxWidth 约束立即重测并截断宽度
  label.maxWidth = 40
  const clampedSize = label.size
  assert.equal(clampedSize.x, 40)

  // 4. Web 字体加载完成触发 invalidateTextMeasureCache() 后自动重测
  const beforeFontReady = getTextMeasureCount()
  invalidateTextMeasureCache()
  void label.size
  assert.equal(getTextMeasureCount(), beforeFontReady + 1)
})

test('SVG raster cache: caches 1x bitmap at low bird-eye zoom (zoom=0.2, dpr=3) and enforces 96-slot & 36M-pixel GPU eviction', async () => {
  const {
    RUNTIME_SVG_RASTER_CACHE_LIMIT,
    MAX_SVG_RASTER_PIXELS,
    putSvgRasterCache,
    getSvgRasterCacheSize,
    getSvgRasterCachePixels,
    clearSvgRasterCache,
    resolveCanvasThemeProfile,
    installSceneThemeAdapter
  } = adapter

  assert.equal(RUNTIME_SVG_RASTER_CACHE_LIMIT, 96)
  assert.equal(MAX_SVG_RASTER_PIXELS, 36_000_000)
  clearSvgRasterCache()

  // 1. 验证低倍率鸟瞰 (zoom = 0.2, dpr = 3 => dpr*zoom = 0.6 <= 1.25) 照常构建并命中 1x 离屏位图，且切换倍率途中复用旧档位不闪退
  const prevCreateElement = globalThis.document.createElement
  const createdOffscreens = []
  globalThis.document.createElement = tag => {
    if (tag === 'canvas') {
      const off = {
        tag: 'offscreen-canvas',
        width: 0,
        height: 0,
        getContext: () => ({ clearRect() {}, drawImage() {} })
      }
      createdOffscreens.push(off)
      return off
    }
    return makeMockElement()
  }

  try {
    const rawSvgUri =
      'data:image/svg+xml,' +
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 60" width="40" height="60"><path d="M0 0L40 60" stroke="#FF8082"/></svg>')
    const svgImageObj = { src: rawSvgUri, complete: true, naturalWidth: 40, naturalHeight: 60 }
    const drawSources = []

    const fakeScene = {
      dpr: 3,
      camera: { zoom: 0.2, position: { x: 0, y: 0 }, transformInvert() {} },
      children: [],
      ctx: {
        fillStyle: '#000',
        strokeStyle: '#000',
        shadowColor: 'transparent',
        lineWidth: 1,
        save() {},
        restore() {},
        drawImage(src) {
          drawSources.push(src)
        }
      },
      render() {},
      drawFrame() {
        this.ctx.drawImage(svgImageObj, 0, 0, 40, 60)
      }
    }

    const profile = resolveCanvasThemeProfile('#0C1D31', 'light', true)
    const detach = installSceneThemeAdapter(fakeScene, () => profile)

    fakeScene.drawFrame()
    await new Promise(r => setTimeout(r, 150))

    assert.equal(createdOffscreens.length, 1, 'low bird-eye zoom (0.2x @ 3x DPR) must build 1x raster cache')
    assert.equal(createdOffscreens[0].width, 40)
    assert.equal(createdOffscreens[0].height, 60)

    drawSources.length = 0
    fakeScene.drawFrame()
    assert.equal(drawSources[0], createdOffscreens[0], 'bird-eye drawImage must hit cached 1x offscreen canvas')

    // 手势突然放大到 zoom = 1.8（需要 8x 档位，但尚未停手 120ms）：当帧立刻复用现成 1x 离屏位图秒画，绝不退回矢量重解码！
    fakeScene.camera.zoom = 1.8
    drawSources.length = 0
    fakeScene.drawFrame()
    assert.equal(drawSources[0], createdOffscreens[0], 'mid-gesture zoom must reuse nearest cached raster canvas immediately')

    detach()
  } finally {
    globalThis.document.createElement = prevCreateElement
  }

  // 2. 验证 96 槽位上限淘汰并置 width = height = 0
  clearSvgRasterCache()
  const slotCanvases = []
  for (let i = 0; i < 102; i++) {
    const c = { width: 64, height: 64 }
    slotCanvases.push(c)
    putSvgRasterCache(`slot-${i}`, c, RUNTIME_SVG_RASTER_CACHE_LIMIT, MAX_SVG_RASTER_PIXELS)
  }
  assert.equal(getSvgRasterCacheSize(), 96)
  for (let i = 0; i < 6; i++) {
    assert.equal(slotCanvases[i].width, 0)
    assert.equal(slotCanvases[i].height, 0)
  }
  assert.equal(slotCanvases[6].width, 64)

  // 3. 验证 36,000,000 总像素上限：每张 2000×2000 = 4,000,000 px，插入 11 张（44M px）后最多保留 9 张（36M px）
  clearSvgRasterCache()
  const heavyCanvases = []
  for (let i = 0; i < 11; i++) {
    const c = { width: 2000, height: 2000 }
    heavyCanvases.push(c)
    putSvgRasterCache(`heavy-${i}`, c, RUNTIME_SVG_RASTER_CACHE_LIMIT, MAX_SVG_RASTER_PIXELS)
  }
  assert.equal(getSvgRasterCacheSize(), 9)
  assert.ok(getSvgRasterCachePixels() <= MAX_SVG_RASTER_PIXELS)
  assert.equal(heavyCanvases[0].width, 0)
  assert.equal(heavyCanvases[0].height, 0)
  assert.equal(heavyCanvases[1].width, 0)
  assert.equal(heavyCanvases[1].height, 0)
  assert.equal(heavyCanvases[2].width, 2000)

  clearSvgRasterCache()
})
