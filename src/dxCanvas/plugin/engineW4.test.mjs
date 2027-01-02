import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'

const noop = () => {}

function makeTrackedTarget(extra = {}) {
  const listeners = new Map()
  return {
    ...extra,
    listeners,
    addEventListener(type, fn) {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(ev)
    }
  }
}

function makeRecordingCtx() {
  const ops = []
  return {
    ops,
    font: '12px sans-serif',
    fillStyle: '#000',
    strokeStyle: '#000',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    lineDashOffset: 0,
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save() { ops.push(['save']) },
    restore() { ops.push(['restore']) },
    scale(x, y) { ops.push(['scale', x, y]) },
    translate(x, y) { ops.push(['translate', x, y]) },
    rotate(r) { ops.push(['rotate', r]) },
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    beginPath() { ops.push(['beginPath']) },
    closePath() { ops.push(['closePath']) },
    clip() { ops.push(['clip']) },
    clearRect(x, y, w, h) { ops.push(['clearRect', x, y, w, h]) },
    rect(x, y, w, h) { ops.push(['rect', x, y, w, h]) },
    roundRect: noop,
    arc(x, y, r) { ops.push(['arc', x, y, r]) },
    arcTo: noop,
    ellipse: noop,
    moveTo(x, y) { ops.push(['M', x, y]) },
    lineTo(x, y) { ops.push(['L', x, y]) },
    quadraticCurveTo(cx, cy, x, y) { ops.push(['Q', cx, cy, x, y]) },
    bezierCurveTo: noop,
    setLineDash(d) { ops.push(['dash', Array.isArray(d) ? [...d] : []]) },
    getLineDash: () => [],
    fill() { ops.push(['fill', this.fillStyle]) },
    stroke() { ops.push(['stroke', this.strokeStyle, this.lineWidth]) },
    fillRect(x, y, w, h) { ops.push(['fillRect', this.fillStyle, x, y, w, h]) },
    strokeRect(x, y, w, h) { ops.push(['strokeRect', this.strokeStyle, x, y, w, h]) },
    fillText(t, x, y) { ops.push(['fillText', String(t), x, y]) },
    strokeText(t, x, y) { ops.push(['strokeText', String(t), x, y]) },
    drawImage(_src, ...args) { ops.push(['drawImage', ...args]) },
    measureText: t => ({ width: Array.from(String(t)).length * 8 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: () => null
  }
}

let createdDomCanvases = []

function makeMockElement(tag = 'div', w = 1200, h = 800) {
  const children = []
  const ctx = tag === 'canvas' ? makeRecordingCtx() : null
  const el = makeTrackedTarget({
    tagName: tag.toUpperCase(),
    className: '',
    style: {},
    children,
    clientWidth: w,
    clientHeight: h,
    width: w,
    height: h,
    appendChild(child) {
      child.parentElement = el
      children.push(child)
      return child
    },
    removeChild(child) {
      const idx = children.indexOf(child)
      if (idx >= 0) children.splice(idx, 1)
    },
    remove() {
      if (el.parentElement) el.parentElement.removeChild(el)
    },
    setAttribute: noop,
    removeAttribute: noop,
    setPointerCapture: noop,
    releasePointerCapture: noop,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: Number.parseFloat(el.style?.width) || el.clientWidth || w,
      height: Number.parseFloat(el.style?.height) || el.clientHeight || h
    }),
    getContext: () => ctx,
    toDataURL: (type = 'image/png') =>
      `data:${type};base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQIW2NgAAIAAAUAAR4f7BQAAAAASUVORK5CYII=`,
    toBlob(cb, type = 'image/png') {
      cb(new Blob(['mock-png-bytes'], { type }))
    }
  })
  if (tag === 'canvas') createdDomCanvases.push(el)
  return el
}

function installBrowserMocks() {
  globalThis.window = {
    devicePixelRatio: 2,
    addEventListener: noop,
    removeEventListener: noop,
    getComputedStyle: el => ({ position: el?.style?.position || 'static' })
  }
  globalThis.getComputedStyle = globalThis.window.getComputedStyle
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  let nextRaf = 1
  const rafTimers = new Map()
  globalThis.requestAnimationFrame = cb => {
    const id = nextRaf++
    const t = setTimeout(() => {
      rafTimers.delete(id)
      cb(Date.now())
    }, 0)
    rafTimers.set(id, t)
    return id
  }
  globalThis.cancelAnimationFrame = id => {
    const t = rafTimers.get(id)
    if (t) {
      clearTimeout(t)
      rafTimers.delete(id)
    }
  }
  globalThis.Image = class {
    src = ''
    complete = true
    naturalWidth = 32
    naturalHeight = 32
    removeAttribute(k) {
      if (k === 'src') this.src = ''
    }
  }
  globalThis.document = {
    fonts: { addEventListener: noop, removeEventListener: noop },
    createElement: tag => makeMockElement(tag, 1200, 800),
    addEventListener: noop,
    removeEventListener: noop
  }
}

let server
let dx

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    resolve: {
      alias: {
        '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'),
        '@dx/canvas': path.resolve('src/dxCanvas/index.ts'),
        '@': path.resolve('src')
      }
    },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  delete globalThis.document
  delete globalThis.window
  delete globalThis.OffscreenCanvas
  dx = await server.ssrLoadModule('@dx/canvas')
  installBrowserMocks()
})

after(async () => {
  await server?.close()
})

test('createRenderSurface：OffscreenCanvas 优先、无 fillText / typeof OffscreenCanvas === "undefined" 透明降级 DOM Canvas，以及无 DOM 纯 Node 测量降级', async () => {
  const { createRenderSurface } = dx

  // 1) 显式模拟 typeof OffscreenCanvas === 'undefined'：必须透明降级到 DOM HTMLCanvasElement
  delete globalThis.OffscreenCanvas
  assert.equal(typeof OffscreenCanvas, 'undefined')
  const domSurface = createRenderSurface(320, 180)
  assert.equal(domSurface.backend, 'dom')
  assert.equal(domSurface.width, 320)
  assert.equal(domSurface.height, 180)
  assert.equal(typeof domSurface.ctx.fillText, 'function')
  domSurface.ctx.fillStyle = '#0e7c6b'
  domSurface.ctx.fillRect(0, 0, 40, 20)
  const domBlob = await domSurface.toBlob('image/png')
  assert.ok(domBlob.size > 0)
  assert.ok(domSurface.toDataURL('image/png').startsWith('data:image/png'))
  domSurface.resize(400, 240)
  assert.equal(domSurface.width, 400)
  assert.equal(domSurface.height, 240)
  const backingDomEl = domSurface.imageSource
  domSurface.dispose()
  assert.equal(domSurface.isDisposed, true)
  assert.equal(domSurface.width, 0)
  assert.equal(backingDomEl.width, 0)
  assert.equal(backingDomEl.height, 0)

  // 2) OffscreenCanvas 存在但 getContext('2d') 缺少 fillText：释放临时 offscreen 缓冲后自动降级到 DOM HTMLCanvasElement
  let rejectedOffscreen = null
  globalThis.OffscreenCanvas = class {
    constructor(w, h) {
      this.width = w
      this.height = h
      rejectedOffscreen = this
    }
    getContext() { return { fillRect: noop } }
  }
  const degradedDom = createRenderSurface(160, 90)
  assert.equal(degradedDom.backend, 'dom')
  assert.equal(rejectedOffscreen.width, 0, '回退前必须清零释放不兼容 OffscreenCanvas 的位图缓冲')
  assert.equal(rejectedOffscreen.height, 0)
  degradedDom.dispose()

  // 3) OffscreenCanvas 完整支持 2D + fillText：优先选用 offscreen 后端
  let lastOffscreen = null
  globalThis.OffscreenCanvas = class {
    constructor(w, h) {
      this.width = w
      this.height = h
      this._ctx = makeRecordingCtx()
      lastOffscreen = this
    }
    getContext() { return this._ctx }
    async convertToBlob({ type = 'image/png' } = {}) {
      return new Blob(['offscreen-png'], { type })
    }
  }
  const offSurface = createRenderSurface(200, 140)
  assert.equal(offSurface.backend, 'offscreen')
  assert.equal(offSurface.width, 200)
  assert.equal(offSurface.height, 140)
  const offBlob = await offSurface.toBlob('image/png')
  assert.equal(await offBlob.text(), 'offscreen-png')
  assert.ok(offSurface.toDataURL().startsWith('data:image/png'))
  offSurface.resize(256, 128)
  assert.equal(lastOffscreen.width, 256)
  offSurface.dispose()
  assert.equal(lastOffscreen.width, 0)
  assert.equal(lastOffscreen.height, 0)

  // 4) 纯 Node 无 DOM 且无 OffscreenCanvas：透明降级为 headless 数学测量表面，0 ReferenceError
  const savedDoc = globalThis.document
  try {
    delete globalThis.OffscreenCanvas
    delete globalThis.document
    const headless = createRenderSurface(240, 120)
    assert.equal(headless.backend, 'headless')
    headless.ctx.font = '16px sans-serif'
    const m = headless.ctx.measureText('主变A')
    assert.ok(m.width > 20)
    const hb = await headless.toBlob()
    assert.ok(hb.size > 0)
    headless.resize(100, 50)
    assert.equal(headless.width, 100)
    headless.dispose()
    assert.equal(headless.width, 0)
  } finally {
    globalThis.document = savedDoc
    delete globalThis.OffscreenCanvas
  }
})

test('exportAsync：每 500 图元分片让帧、进度单调递增、视口外全图不漏画，以及 AbortSignal 分片边界零泄漏中止', async () => {
  const { Scene, Rect, exportAsync } = dx
  delete globalThis.OffscreenCanvas

  const container = makeMockElement('div', 400, 300)
  const scene = new Scene({ container })
  // 添加 1200 个分布在远超 400x300 视口范围的图元
  for (let i = 0; i < 1200; i++) {
    const col = i % 40
    const row = Math.floor(i / 40)
    scene.add(
      new Rect({
        position: [col * 120, row * 100],
        width: 40,
        height: 30,
        style: { fillStyle: '#2563eb' }
      })
    )
  }
  scene.flushRender()

  const progresses = []
  let yieldCount = 0
  let overlayCalled = false

  const res = await exportAsync(scene, {
    chunkSize: 500,
    scale: 2,
    background: '#ffffff',
    padding: 16,
    onProgress: p => progresses.push(p),
    onChunkYield: () => { yieldCount++ },
    overlayPainter: (ctx, info) => {
      overlayCalled = true
      assert.ok(info.width > 4000)
      ctx.fillStyle = '#D93829'
      ctx.fillRect(4, 4, 12, 12)
    }
  })

  assert.equal(res.total, 1200)
  assert.equal(res.chunks, 3)
  assert.equal(yieldCount, 2, '1200 图元按 500 分片应在片间让出 2 次主线程帧')
  assert.equal(overlayCalled, true)
  assert.ok(res.blob.size > 0)
  assert.deepEqual(
    progresses.map(p => p.completed),
    [500, 1000, 1200]
  )
  for (let i = 1; i < progresses.length; i++) {
    assert.ok(progresses[i].ratio > progresses[i - 1].ratio)
  }

  // 验证 AbortSignal 在第 1 分片边界立即中止并释放离屏画布（宽高清零）
  createdDomCanvases = []
  const abortCtrl = new AbortController()
  const partialProgress = []
  await assert.rejects(
    () =>
      exportAsync(scene, {
        chunkSize: 500,
        signal: abortCtrl.signal,
        onProgress: p => {
          partialProgress.push(p.completed)
          if (p.completed === 500) abortCtrl.abort()
        }
      }),
    err => err?.name === 'AbortError'
  )
  assert.deepEqual(partialProgress, [500], '触发 abort 后必须在当前 500 分片边界立即停止后续分片')
  assert.ok(createdDomCanvases.length >= 1)
  for (const cvs of createdDomCanvases) {
    assert.equal(cvs.width, 0, '中止导出的离屏画布必须立即清零释放内存')
    assert.equal(cvs.height, 0)
  }

  scene.destroy()
})

test('MinimapOverlay：200ms 静止防抖重绘、平移缩放 0 重绘缩略底图、万级图元极速 LOD2 光栅化与点击/拖拽跳转', async () => {
  const { Scene, Rect, Line, ViewportController, loadMinimapOverlay } = dx
  const { MinimapOverlay } = await loadMinimapOverlay()

  const container = makeMockElement('div', 1200, 800)
  const scene = new Scene({ container })
  const vpCtrl = new ViewportController(scene, { minZoom: 0.05, maxZoom: 10 })

  // 构建 10,000 个图元验证 LOD 2 语义色块缩略图极速重绘
  const batch = []
  for (let i = 0; i < 9950; i++) {
    batch.push(
      new Rect({
        position: [(i % 100) * 40, Math.floor(i / 100) * 32],
        width: 18,
        height: 12,
        style: { fillStyle: i % 2 === 0 ? '#0e7c6b' : '#2563eb' }
      })
    )
  }
  for (let i = 0; i < 50; i++) {
    batch.push(
      new Line({
        points: [[0, i * 60], [4000, i * 60]],
        style: { strokeStyle: '#d97706', lineWidth: 3 }
      })
    )
  }
  scene.add(...batch)
  scene.flushRender()

  const minimap = new MinimapOverlay({
    debounceMs: 200,
    viewportController: vpCtrl
  })
  const dispose = scene.usePlugin(minimap)
  assert.equal(minimap.thumbRenderCount, 1, '挂载时绘制首帧 200×140 缩略底图')
  assert.ok(minimap.lastThumbRenderMs < 35, `万级图元缩略重绘耗时过长: ${minimap.lastThumbRenderMs}ms`)
  const initialVpRenders = minimap.viewportRenderCount

  // 1) 连续平移与缩放主相机并等待超过 200ms：只刷新视口方框，缩略底图必须 0 重绘
  vpCtrl.panBy(180, 120)
  scene.flushRender()
  vpCtrl.zoom(1.25)
  scene.flushRender()
  await delay(250)
  assert.equal(minimap.thumbRenderCount, 1, '平移与缩放相机绝不能重绘缩略底图')
  assert.ok(minimap.viewportRenderCount > initialVpRenders, '平移与缩放应实时刷新视口方框')

  // 2) 高频连续改图：未满 200ms 静止期不重绘，静止 200ms 后合并重绘 1 次
  batch[0].position.set(500, 500)
  scene.flushRender()
  await delay(70)
  batch[1].position.set(600, 600)
  scene.flushRender()
  await delay(70)
  assert.equal(minimap.thumbRenderCount, 1, '连续变动未静止满 200ms 前不重绘缩略图')
  await delay(230)
  assert.equal(minimap.thumbRenderCount, 2, '静止满 200ms 后精确重绘 1 次缩略底图')

  // 3) 点击鹰眼远端快速跳转视口 + 拖拽实时平移主相机
  const beforeCamX = scene.camera.position.x
  minimap.handlePointerDown({ clientX: 150, clientY: 95, pointerId: 1, button: 0 })
  minimap.handlePointerUp({ clientX: 150, clientY: 95, pointerId: 1 })
  assert.notEqual(scene.camera.position.x, beforeCamX, '点击鹰眼应立即跳转主相机位置')

  const afterJumpX = scene.camera.position.x
  minimap.handlePointerDown({ clientX: 150, clientY: 95, pointerId: 2, button: 0 })
  minimap.handlePointerMove({ clientX: 110, clientY: 60, pointerId: 2 })
  minimap.handlePointerUp({ clientX: 110, clientY: 60, pointerId: 2 })
  assert.ok(scene.camera.position.x < afterJumpX, '拖拽视口框应实时平移主相机')
  assert.equal(minimap.thumbRenderCount, 2, '拖拽鹰眼视口框期间缩略底图 0 重绘')

  dispose()
  minimap.destroy()
  scene.destroy()
})

test('SmartSnapOverlay：SpatialHashGrid 局部 40 邻域上限（远端万级节点 0 访问）、5px 磁吸、等距参考线、Alt 禁用与手机精简模式', async () => {
  const { Scene, Rect, loadSmartSnapOverlay } = dx
  const { SmartSnapOverlay, SMART_SNAP_MAX_NEIGHBORS } = await loadSmartSnapOverlay()

  const container = makeMockElement('div', 1000, 700)
  const scene = new Scene({ container })

  // 在视口内 (0..900, 0..600) 放置 55 个邻近兄弟图元
  for (let i = 0; i < 55; i++) {
    scene.add(
      new Rect({
        position: [100 + (i % 11) * 70, 80 + Math.floor(i / 11) * 90],
        width: 40,
        height: 30,
        style: { fillStyle: '#3b82f6' }
      })
    )
  }
  // 在远端 (50000+, 50000+) 放置 5000 个图元，首次建索引后用探针统计 SmartSnap 是否全图遍历
  const farNodes = []
  for (let i = 0; i < 5000; i++) {
    const r = new Rect({
      position: [50000 + (i % 100) * 80, 50000 + Math.floor(i / 100) * 80],
      width: 30,
      height: 20
    })
    farNodes.push(r)
  }
  scene.add(...farNodes)
  scene.flushRender()
  scene._spatialGrid.flush()

  let farBoundsReads = 0
  for (const r of farNodes) {
    const realBounds = r._bounds
    Object.defineProperty(r, 'bounds', {
      configurable: true,
      get() {
        farBoundsReads++
        return realBounds
      }
    })
  }

  const snap = new SmartSnapOverlay({ thresholdPx: 5 })
  scene.usePlugin(snap)

  // 1) 目标在 x=103（离 x=100 邻居左边缘差 3px <= 5px 阈值）：触发磁吸 dx = -3，且邻域严格封顶 40，远端 0 访问
  const r1 = snap.computeSnap(scene, { minX: 103, minY: 82, maxX: 143, maxY: 112 })
  assert.equal(farBoundsReads, 0, '严禁遍历全图远端图元，必须仅通过 SpatialHashGrid 查询视口局部桶')
  assert.equal(r1.neighborCount, SMART_SNAP_MAX_NEIGHBORS)
  assert.equal(r1.snappedX, true)
  assert.equal(r1.dx, -3)
  assert.equal(r1.snappedY, true)
  assert.equal(r1.dy, -2)
  assert.ok(r1.guides.length >= 1 && r1.guides.length <= 3)

  // 2) 超出 5px 阈值（偏差 9px）时不强行吸附
  const farScene = new Scene({ container: makeMockElement('div', 800, 600) })
  const boxA = new Rect({ position: [100, 100], width: 50, height: 40 })
  const boxB = new Rect({ position: [200, 100], width: 50, height: 40 }) // A.maxX=150, B.minX=200 => 间距 50
  farScene.add(boxA, boxB)
  farScene.flushRender()

  const noHit = snap.computeSnap(farScene, { minX: 409, minY: 309, maxX: 459, maxY: 349 })
  assert.equal(noHit.snappedX, false)
  assert.equal(noHit.snappedY, false)

  // 3) 等间距参考线与标牌：B.maxX=250，期望等距 50 => C.minX=300；放在 303 时吸附 dx=-3 并产出等距 badges
  const eqSnap = snap.computeSnap(farScene, { minX: 303, minY: 100, maxX: 353, maxY: 140 })
  assert.equal(eqSnap.snappedX, true)
  assert.equal(eqSnap.dx, -3)
  assert.equal(eqSnap.badges.length, 2)
  assert.equal(eqSnap.badges[0].label, '50')

  // 4) 手机精简模式隐藏细小间距数字标牌，仅保留参考线
  snap.setCompactMode(true)
  const compactSnap = snap.computeSnap(farScene, { minX: 303, minY: 100, maxX: 353, maxY: 140 })
  assert.equal(compactSnap.snappedX, true)
  assert.equal(compactSnap.badges.length, 0)
  snap.setCompactMode(false)

  // 5) 按住 Alt 键或关闭总开关时立即返回零吸附、零参考线
  const altRes = snap.computeSnap(farScene, { minX: 102, minY: 101, maxX: 152, maxY: 141 }, { altKey: true })
  assert.equal(altRes.snappedX, false)
  assert.equal(altRes.guides.length, 0)

  snap.setEnabled(false)
  const offRes = snap.computeSnap(farScene, { minX: 102, minY: 101, maxX: 152, maxY: 141 })
  assert.equal(offRes.snappedX, false)
  assert.equal(offRes.guides.length, 0)

  snap.destroy()
  farScene.destroy()
  scene.destroy()
})

test('InkMarkupOverlay：压感与无压感回退、Douglas-Peucker 路径简化、箭头与 3 预设色、拦截指针、撤销清空合成与零场景树污染', async () => {
  const { Scene, Rect, loadInkMarkupOverlay } = dx
  const { InkMarkupOverlay, INK_PRESET_COLORS, simplifyInkPoints } = await loadInkMarkupOverlay()

  assert.deepEqual(INK_PRESET_COLORS, ['#D93829', '#D97706', '#0E7C6B'])

  // 1) 验证 Douglas-Peucker 简化能将共线抖动点大幅压缩并保留拐点与首尾点
  const noisyLine = []
  for (let i = 0; i <= 50; i++) {
    noisyLine.push({ x: i * 4, y: (i % 2) * 0.3, p: 0.5 })
  }
  const simplified = simplifyInkPoints(noisyLine, 1.5)
  assert.equal(simplified.length, 2)
  assert.equal(simplified[0].x, 0)
  assert.equal(simplified[1].x, 200)

  const container = makeMockElement('div', 800, 600)
  const scene = new Scene({ container })
  const breaker = new Rect({ position: [120, 120], width: 60, height: 60, name: 'QF1' })
  scene.add(breaker)
  scene.flushRender()
  const beforeJson = JSON.stringify(scene.toJSON())

  const ink = new InkMarkupOverlay({ active: false })
  scene.usePlugin(ink)

  // 未激活时不拦截指针事件
  assert.equal(ink.handlePointerDown({ clientX: 130, clientY: 130, button: 0 }), false)

  // 激活后拦截指针事件（消费返回 true 并调用 stopPropagation / preventDefault）
  ink.setActive(true)
  let stopped = 0
  let prevented = 0
  const mkEv = (x, y, pressure, pointerType = 'pen') => ({
    clientX: x,
    clientY: y,
    pressure,
    pointerType,
    button: 0,
    pointerId: 7,
    preventDefault() { prevented++ },
    stopPropagation() { stopped++ }
  })

  // 画第一笔：带动态压感的朱红自由画笔
  assert.equal(ink.handlePointerDown(mkEv(100, 100, 0.25, 'pen')), true)
  for (let i = 1; i <= 30; i++) {
    assert.equal(ink.handlePointerMove(mkEv(100 + i * 5, 100 + (i % 2) * 0.2, 0.3 + i * 0.02, 'pen')), true)
  }
  assert.equal(ink.handlePointerUp(mkEv(255, 100, 0.9, 'pen')), true)
  assert.ok(stopped >= 32 && prevented >= 32)
  assert.equal(ink.strokeCount, 1)
  assert.equal(ink.getStrokes()[0].hasDynamicPressure, true)
  assert.ok(ink.getStrokes()[0].points.length < 10, '自由画笔收笔应经过道格拉斯-普克简化')

  // 画第二笔：无压感鼠标回退 + 青绿指示箭头
  ink.setTool('arrow')
  ink.setColor('#0E7C6B')
  ink.handlePointerDown(mkEv(300, 200, 0, 'mouse'))
  ink.handlePointerMove(mkEv(420, 280, 0, 'mouse'))
  ink.handlePointerUp(mkEv(420, 280, 0, 'mouse'))
  assert.equal(ink.strokeCount, 2)
  assert.equal(ink.getStrokes()[1].tool, 'arrow')
  assert.equal(ink.getStrokes()[1].color, '#0E7C6B')
  assert.equal(ink.getStrokes()[1].hasDynamicPressure, false)

  // 合并绘制到外部截图 Context
  const exportCtx = makeRecordingCtx()
  ink.paintToContext(exportCtx, scene.camera)
  assert.ok(exportCtx.ops.some(op => op[0] === 'stroke' && op[1] === '#D93829'))
  assert.ok(exportCtx.ops.some(op => op[0] === 'fill' && op[1] === '#0E7C6B'))

  // 撤销上一笔 & 一键清空
  assert.equal(ink.undoStroke(), true)
  assert.equal(ink.strokeCount, 1)
  const cleared = ink.clear()
  assert.equal(cleared, 1)
  assert.equal(ink.strokeCount, 0)
  assert.equal(ink.undoStroke(), false)

  // 场景树与序列化 JSON 100% 零污染
  assert.equal(scene.children.length, 1)
  assert.equal(JSON.stringify(scene.toJSON()), beforeJson)

  ink.destroy()
  scene.destroy()
})

test('E-W4 R1 回归 [Major-4]：预览静止期遥测 Text 连续跳字 0 重绘鹰眼底图，视口外远端图元改位置/尺寸经 SceneRenderPass 准确触发 200ms 防抖刷新', async () => {
  const { Scene, Rect, Text, loadMinimapOverlay } = dx
  const { MinimapOverlay } = await loadMinimapOverlay()

  const container = makeMockElement('div', 800, 600)
  const scene = new Scene({ container })
  const inViewReadout = new Text({
    position: [120, 100],
    text: '14.5 MW',
    style: { fontSize: 14, fillStyle: '#0e7c6b' }
  })
  const farEquipment = new Rect({
    position: [6000, 5000],
    width: 80,
    height: 50,
    style: { fillStyle: '#2563eb' }
  })
  scene.add(inViewReadout, farEquipment)
  scene.flushRender()

  const minimap = new MinimapOverlay({ debounceMs: 120 })
  scene.usePlugin(minimap)
  assert.equal(minimap.thumbRenderCount, 1)

  // 1) 模拟运行预览静止态下每秒遥测读数连续跳字重绘：几何与结构未变，鹰眼缩略底图必须 0 重绘
  for (const val of ['14.6 MW', '14.7 MW', '14.9 MW']) {
    inViewReadout.setText(val)
    scene.flushRender()
    await delay(60)
  }
  await delay(180)
  assert.equal(minimap.thumbRenderCount, 1, '遥测文字跳字绝不能引起鹰眼缩略底图反复重绘')

  // 2) 修改远在 800×600 视口之外的图元位置：物理脏矩形被视口裁剪为空，仍须同步通知覆盖层并在防抖后重绘鹰眼
  farEquipment.position.set(7200, 5400)
  scene.flushRender()
  assert.equal(scene.lastPassWasPartial, true)
  assert.equal(minimap.thumbRenderCount, 1, '防抖期内尚未重绘')
  await delay(160)
  assert.equal(minimap.thumbRenderCount, 2, '视口外远端改图在静止满防抖期后必须重绘鹰眼底图')

  minimap.destroy()
  scene.destroy()
})
