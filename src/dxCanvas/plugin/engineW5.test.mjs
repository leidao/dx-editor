import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

const noop = () => {}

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
    setLineDash: noop,
    getLineDash: () => [],
    fill() { ops.push(['fill', this.fillStyle]) },
    stroke() { ops.push(['stroke', this.strokeStyle, this.lineWidth]) },
    fillRect(x, y, w, h) { ops.push(['fillRect', this.fillStyle, x, y, w, h]) },
    strokeRect(x, y, w, h) { ops.push(['strokeRect', this.strokeStyle, x, y, w, h]) },
    fillText(t, x, y) { ops.push(['fillText', String(t), x, y]) },
    strokeText(t, x, y) { ops.push(['strokeText', String(t), x, y]) },
    drawImage(_src, ...args) { ops.push(['drawImage', ...args]) },
    measureText: t => ({ width: Array.from(String(t)).length * 7 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: () => null
  }
}

let createdDomCanvases = []

function makeMockElement(tag = 'div', w = 1200, h = 800) {
  const children = []
  const ctx = tag === 'canvas' ? makeRecordingCtx() : null
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    style: {},
    children,
    get clientWidth() { return Number.parseFloat(this.style?.width) || w },
    get clientHeight() { return Number.parseFloat(this.style?.height) || h },
    width: w,
    height: h,
    addEventListener: noop,
    removeEventListener: noop,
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
    getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }),
    getContext: () => ctx,
    toDataURL: (type = 'image/png') =>
      `data:${type};base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQIW2NgAAIAAAUAAR4f7BQAAAAASUVORK5CYII=`,
    toBlob(cb, type = 'image/png') {
      cb(new Blob(['som-png-bytes'], { type }))
    }
  }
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
  globalThis.requestAnimationFrame = cb => setTimeout(() => cb(Date.now()), 0)
  globalThis.cancelAnimationFrame = id => clearTimeout(id)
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

test('renderSetOfMark：长边 <= 1280px 等比钳制、主编号深青徽章与碰撞标签朱红徽章区分绘制、短引线与离屏画布零泄漏释放', async () => {
  const { Scene, Rect, Text, renderSetOfMark, loadSetOfMarkRenderer } = dx
  const mod = await loadSetOfMarkRenderer()
  assert.equal(typeof mod.renderSetOfMark, 'function')

  delete globalThis.OffscreenCanvas
  const container = makeMockElement('div', 2560, 1600)
  const scene = new Scene({ container })
  scene.add(
    new Rect({ position: [200, 160], width: 120, height: 80, style: { fillStyle: '#0e7c6b' } }),
    new Text({ position: [220, 190], text: 'QF901', style: { fontSize: 16, fillStyle: '#1e293b' } })
  )
  scene.flushRender()

  createdDomCanvases = []
  const res = await renderSetOfMark(
    scene,
    [
      { label: '1', kind: 'primary', badgeBox: { x: 80, y: 60, width: 22, height: 18 } },
      {
        label: 'T1',
        kind: 'colliding-label',
        badgeBox: { x: 140, y: 52, width: 24, height: 18 },
        leader: { fromX: 152, fromY: 70, toX: 152, toY: 88 }
      }
    ],
    { dark: false }
  )

  // 1) 2560x1600 超大视口必须等比缩放到 1280x800（长边严格 <= 1280px）
  assert.equal(res.width, 1280)
  assert.equal(res.height, 800)
  assert.equal(res.markCount, 2)
  assert.ok(res.blob.size > 0)
  assert.ok(res.dataUrl.startsWith('data:image/png'))

  // 2) 检查绘制指令：主编号深青色 #0D4F6B 与碰撞标签朱红色 #C83E1D 区分填充，短引线与徽章文字均已绘制
  assert.equal(createdDomCanvases.length, 1)
  const surfaceCanvas = createdDomCanvases[0]
  const recordedOps = surfaceCanvas.getContext().ops
  assert.ok(recordedOps.some(op => op[0] === 'fill' && op[1] === '#0D4F6B'), '应绘制深青/墨蓝主编号徽章')
  assert.ok(recordedOps.some(op => op[0] === 'fill' && op[1] === '#C83E1D'), '应绘制朱红碰撞标签徽章')
  assert.ok(recordedOps.some(op => op[0] === 'stroke' && op[1] === '#C83E1D'), '应绘制碰撞标签短引线')
  assert.ok(recordedOps.some(op => op[0] === 'fillText' && op[1] === '1'))
  assert.ok(recordedOps.some(op => op[0] === 'fillText' && op[1] === 'T1'))

  // 3) 离屏画布必须在返回前安全释放（宽高归零）
  assert.equal(surfaceCanvas.width, 0, '离屏画布宽度必须归零释放位图缓冲')
  assert.equal(surfaceCanvas.height, 0, '离屏画布高度必须归零释放位图缓冲')

  // 4) 竖向长视口 1400x2100 等比钳制高度 <= 1280px，以及世界坐标直接投影模式
  const tallRes = await renderSetOfMark(
    scene,
    [{ label: '2', worldX: 300, worldY: 260, targetWorldX: 280, targetWorldY: 240 }],
    { width: 1400, height: 2100, dark: true }
  )
  assert.equal(tallRes.height, 1280)
  assert.equal(tallRes.width, 853)
  assert.equal(tallRes.markCount, 1)

  scene.destroy()
})

test('renderSetOfMark：无 DOM 纯 Node 环境透明降级 0 崩溃产出合法 PNG Blob 与 DataURL', async () => {
  const { renderSetOfMark } = dx
  const savedDoc = globalThis.document
  const savedWin = globalThis.window
  try {
    delete globalThis.OffscreenCanvas
    delete globalThis.document
    delete globalThis.window

    const headlessRes = await renderSetOfMark(
      { viewPort: { viewportWidth: 1920, viewportHeight: 1080 }, children: [] },
      [
        { label: '1', kind: 'primary', worldX: 100, worldY: 100 },
        { label: 'T1', kind: 'colliding-label', worldX: 240, worldY: 160 }
      ]
    )
    assert.equal(headlessRes.width, 1280)
    assert.equal(headlessRes.height, 720)
    assert.equal(headlessRes.markCount, 2)
    assert.ok(headlessRes.blob.size > 0)
    assert.ok(headlessRes.dataUrl.startsWith('data:image/png;base64,'))
  } finally {
    globalThis.document = savedDoc
    globalThis.window = savedWin
  }
})
