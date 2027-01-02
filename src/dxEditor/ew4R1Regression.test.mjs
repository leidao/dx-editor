import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

function makeMockDomNode(tag = 'div', w = 800, h = 600) {
  const children = []
  const listeners = new Map()
  const classSet = new Set()
  const node = {
    tagName: tag.toUpperCase(),
    className: '',
    style: { cssText: '' },
    width: w,
    height: h,
    clientWidth: w,
    clientHeight: h,
    offsetWidth: w,
    offsetHeight: h,
    hidden: false,
    parentNode: null,
    children,
    classList: {
      add: (...cls) => cls.forEach(c => classSet.add(c)),
      remove: (...cls) => cls.forEach(c => classSet.delete(c)),
      contains: c => classSet.has(c)
    },
    getAttribute() {
      return null
    },
    setAttribute() {},
    getClientRects() {
      return this.offsetWidth > 0 && this.offsetHeight > 0 ? [{ width: this.offsetWidth, height: this.offsetHeight }] : []
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight }
    },
    appendChild(child) {
      child.parentNode = node
      children.push(child)
      return child
    },
    removeChild(child) {
      const idx = children.indexOf(child)
      if (idx >= 0) children.splice(idx, 1)
      child.parentNode = null
      return child
    },
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this)
    },
    contains(target) {
      if (target === node) return true
      return children.some(c => c === target || (c.contains && c.contains(target)))
    },
    closest() {
      return null
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    listenerCount() {
      let total = 0
      for (const s of listeners.values()) total += s.size
      return total
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    getContext() {
      return {
        canvas: node,
        save() {},
        restore() {},
        scale() {},
        rotate() {},
        translate() {},
        transform() {},
        setTransform() {},
        resetTransform() {},
        clearRect() {},
        fillRect() {},
        strokeRect() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        rect() {},
        arc() {},
        quadraticCurveTo() {},
        fill() {},
        stroke() {},
        clip() {},
        fillText() {},
        strokeText() {},
        drawImage() {},
        setLineDash() {},
        measureText: t => ({ width: String(t).length * 8 }),
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} })
      }
    }
  }
  return node
}

let activeForegroundDialogs = []
globalThis.HTMLElement = class {}
globalThis.HTMLInputElement = class extends globalThis.HTMLElement {}
globalThis.HTMLTextAreaElement = class extends globalThis.HTMLElement {}
globalThis.requestAnimationFrame = cb => setTimeout(() => cb(Date.now()), 0)
globalThis.cancelAnimationFrame = id => clearTimeout(id)
globalThis.getComputedStyle = () => ({ position: 'relative', display: 'block', visibility: 'visible' })
globalThis.window = {
  devicePixelRatio: 1,
  innerWidth: 1440,
  innerHeight: 900,
  getComputedStyle: globalThis.getComputedStyle,
  addEventListener() {},
  removeEventListener() {}
}
globalThis.document = {
  createElement: tag => makeMockDomNode(tag, 300, 150),
  querySelectorAll: () => activeForegroundDialogs
}
globalThis.Image = class { src = '' }

let server
let Scene, Rect, Vector2, loadMinimapOverlay, loadInkMarkupOverlay
let classifyInkMarkupKey
let handleEditorKeyDown, handleEditorKeyUp, resizeEditorAt
let ResizeGesture

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return `\0test-style:${id}.js` },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: {
      alias: {
        '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'),
        '@dx/canvas': path.resolve('src/dxCanvas/index.ts'),
        '@': path.resolve('src')
      }
    },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom'
  })
  ;[
    { Scene, Rect, Vector2, loadMinimapOverlay, loadInkMarkupOverlay },
    { classifyInkMarkupKey },
    { handleEditorKeyDown, handleEditorKeyUp, resizeEditorAt },
    { ResizeGesture }
  ] = await Promise.all([
    server.ssrLoadModule('/src/dxCanvas/index.ts'),
    server.ssrLoadModule('/src/shared/overlays/InkMarkupSession.tsx'),
    server.ssrLoadModule('/src/dxEditor/interactionController.ts'),
    server.ssrLoadModule('/src/dxEditor/selector/resize.ts')
  ])
})

after(async () => {
  await server?.close()
})

test('E-W4 R1 [Blocking-1 & Major-1]: 批注键盘分流拦截底图快捷键、Ctrl/Cmd+Z 路由撤销笔迹、前台弹窗放行 Escape 且卸载零残留', async () => {
  activeForegroundDialogs = []
  const mkKey = (key, extra = {}) => ({
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    target: null,
    ...extra
  })

  // [Blocking-1] 无前台弹窗时：Ctrl/Cmd+Z 导向批注撤销，Ctrl+A / Delete / Backspace / 方向键 / 单键工具全部拦截
  assert.equal(classifyInkMarkupKey(mkKey('z', { ctrlKey: true })), 'undo')
  assert.equal(classifyInkMarkupKey(mkKey('z', { metaKey: true })), 'undo')
  assert.equal(classifyInkMarkupKey(mkKey('a', { ctrlKey: true })), 'block')
  assert.equal(classifyInkMarkupKey(mkKey('Delete')), 'block')
  assert.equal(classifyInkMarkupKey(mkKey('Backspace')), 'block')
  assert.equal(classifyInkMarkupKey(mkKey('ArrowLeft')), 'block')
  assert.equal(classifyInkMarkupKey(mkKey('l')), 'block')
  assert.equal(classifyInkMarkupKey(mkKey('m')), 'block')
  assert.equal(classifyInkMarkupKey(mkKey('Escape')), 'exit')

  // [Major-1] 前台存在可见弹窗/抽屉或输入框焦点时，Escape 必须透传给前台弹窗，绝不抢退批注
  const modalEl = makeMockDomNode('div', 480, 320)
  activeForegroundDialogs = [modalEl]
  assert.equal(classifyInkMarkupKey(mkKey('Escape')), 'passthrough')
  activeForegroundDialogs = []

  const inputTarget = Object.assign(new globalThis.HTMLInputElement(), {
    tagName: 'INPUT',
    closest: sel => (String(sel).includes('input') ? {} : null)
  })
  assert.equal(classifyInkMarkupKey(mkKey('Escape', { target: inputTarget })), 'passthrough')

  // 运行预览根容器 .dx-run 自身带 role="dialog"，绝不能误判为前台子弹窗阻挡 Escape 退出批注
  const previewRoot = Object.assign(new globalThis.HTMLElement(), {
    tagName: 'DIV',
    closest: sel =>
      String(sel).includes('[role="dialog"]')
        ? { classList: { contains: cls => cls === 'dx-run' } }
        : null
  })
  assert.equal(classifyInkMarkupKey(mkKey('Escape', { target: previewRoot })), 'exit')

  // [Major-1] 有笔迹时退出并卸载批注：画布 DOM、事件监听与同步装饰器计数全部归 0
  const { InkMarkupOverlay } = await loadInkMarkupOverlay()
  const stageContainer = makeMockDomNode('div', 800, 600)
  const inkHost = makeMockDomNode('div', 800, 600)
  const scene = new Scene({ container: stageContainer })
  const ink = new InkMarkupOverlay({ active: true })
  const unmount = ink.mount(scene, inkHost)
  const unsubDecor = scene.addDecorator({
    id: 'dx-ink-markup-sync-hook',
    order: 950,
    paint: () => ink.sync(scene)
  })
  ink.handlePointerDown({ clientX: 50, clientY: 50, pressure: 0.5, pointerType: 'pen', button: 0, pointerId: 1 })
  ink.handlePointerMove({ clientX: 140, clientY: 90, pressure: 0.6, pointerType: 'pen', button: 0, pointerId: 1 })
  ink.handlePointerUp({ clientX: 140, clientY: 90, pressure: 0.6, pointerType: 'pen', button: 0, pointerId: 1 })
  assert.equal(ink.strokeCount, 1)
  assert.equal(inkHost.children.length, 1)

  ink.clear()
  unsubDecor()
  unmount()
  ink.destroy()
  assert.equal(ink.strokeCount, 0)
  assert.equal(inkHost.children.length, 0)
  assert.equal(inkHost.listenerCount(), 0)
  assert.equal(
    scene.getDecorators().filter(d => d.id === 'dx-ink-markup-sync-hook').length,
    0
  )
  scene.destroy()
})

test('E-W4 R1 [Major-2]: 运行预览同缩放比例切换新 Scene 实例时，MinimapOverlay 重绑立即刷新新页底图并驱动新相机', async () => {
  const { MinimapOverlay } = await loadMinimapOverlay()
  const hostA = makeMockDomNode('div', 800, 600)
  const hostB = makeMockDomNode('div', 800, 600)
  const miniCardHost = makeMockDomNode('div', 168, 116)

  const scenePage1 = new Scene({ container: hostA })
  scenePage1.camera.zoom = 1
  scenePage1.add(new Rect({ position: [100, 100], width: 120, height: 80, style: { fillStyle: '#2563eb' } }))
  scenePage1.flushRender()

  const scenePage2 = new Scene({ container: hostB })
  scenePage2.camera.zoom = 1 // 与第 1 页缩放比例完全一致
  scenePage2.add(
    new Rect({ position: [900, 700], width: 240, height: 160, style: { fillStyle: '#0e7c6b' } }),
    new Rect({ position: [1400, 950], width: 180, height: 120, style: { fillStyle: '#d97706' } })
  )
  scenePage2.flushRender()

  // 第 1 页挂载鹰眼
  const mini1 = new MinimapOverlay({ width: 168, height: 116 })
  const cleanup1 = mini1.mount(scenePage1, miniCardHost)
  assert.equal(mini1.thumbRenderCount, 1)

  // 同缩放切到第 2 页：卸载旧实例并重绑新 Scene
  cleanup1()
  mini1.destroy()
  const mini2 = new MinimapOverlay({ width: 168, height: 116 })
  const cleanup2 = mini2.mount(scenePage2, miniCardHost)
  assert.equal(mini2.thumbRenderCount, 1, '新 Scene 重绑后即使缩放百分比相同也必须立即绘制新页缩略底图')

  const page1CamBefore = scenePage1.camera.position.x
  const page2CamBefore = scenePage2.camera.position.x
  const canvasEl = miniCardHost.children[0]
  // 模拟点击新鹰眼跳转到左上角
  mini2.handlePointerDown({ clientX: 16, clientY: 16, button: 0, pointerId: 1 })
  mini2.handlePointerUp({ pointerId: 1 })
  assert.equal(scenePage1.camera.position.x, page1CamBefore, '旧页相机不应再被触碰')
  assert.notEqual(scenePage2.camera.position.x, page2CamBefore, '新页相机必须响应鹰眼点击跳转')
  assert.ok(canvasEl)

  cleanup2()
  mini2.destroy()
  scenePage1.destroy()
  scenePage2.destroy()
})

test('E-W4 R1 [Major-3]: 缩放图形拖拽手柄静止期间按下/松开 Alt 键立即重算清除与恢复智能对齐参考线', () => {
  const shape = new Rect({ uuid: 'r-target', position: [100, 100], width: 80, height: 60 })
  const treeHost = makeMockDomNode('div', 800, 600)
  const tree = new Scene({ container: treeHost })
  tree.add(shape)
  tree.flushRender()

  const gesture = new ResizeGesture(shape, 2, new Vector2(180, 160))
  const altLog = []
  let activeGuides = 0
  let skyRenders = 0
  const patches = []

  const host = {
    suspended: false,
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    downing: false,
    tree: {
      getWorldByClient: (x, y) => new Vector2(x, y)
    },
    sky: {
      render() {
        skyRenders++
      }
    },
    resizing: {
      pointer: 1,
      gesture,
      stop: 1
    },
    smartSnap: {
      adjustResizeInput(rawPoint, _g, altKey) {
        altLog.push(altKey)
        if (altKey) {
          activeGuides = 0
          return { point: rawPoint, step: 1 }
        }
        activeGuides = 2
        // 未按 Alt 时将右边缘从 198 磁吸到 200
        return { point: new Vector2(200, rawPoint.y), step: 0 }
      },
      endSession() {
        activeGuides = 0
      }
    },
    transact(_label, fn) {
      fn({
        update(_id, patch) {
          patches.push(patch)
          if (typeof patch.width === 'number') shape.width = patch.width
          if (typeof patch.height === 'number') shape.height = patch.height
        }
      })
    },
    dispatchEvent() {}
  }

  // 1) 拖拽右下角手柄移到 (198, 160)：未按 Alt，磁吸到 x=200 => width=100，产生 2 条参考线
  resizeEditorAt(host, { pointerId: 1, clientX: 198, clientY: 160, shiftKey: false, altKey: false })
  assert.equal(shape.width, 100)
  assert.equal(activeGuides, 2)

  // 2) 鼠标静止不移动，直接按下 Alt 键：必须立即以 altKey=true 重算清空参考线、回退到真实鼠标位置 width=98 并重绘 sky
  const skyBeforeAltDown = skyRenders
  handleEditorKeyDown(host, {
    key: 'Alt',
    altKey: true,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    repeat: false,
    target: null,
    preventDefault() {}
  })
  assert.equal(altLog.at(-1), true)
  assert.equal(activeGuides, 0, '按下 Alt 无需移动鼠标即刻清空智能对齐参考线')
  assert.equal(shape.width, 98)
  assert.ok(skyRenders > skyBeforeAltDown, '按下 Alt 必须立即刷新 sky 覆盖层')

  // 3) 鼠标仍静止不移动，松开 Alt 键：立即恢复磁吸 width=100 与参考线
  handleEditorKeyUp(host, {
    key: 'Alt',
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    target: null,
    preventDefault() {}
  })
  assert.equal(altLog.at(-1), false)
  assert.equal(activeGuides, 2, '松开 Alt 无需移动鼠标即刻恢复磁吸参考线')
  assert.equal(shape.width, 100)

  // 4) [Blocking-1] 当批注激活导致 host.suspended = true 时，编辑器底图彻底忽略键盘事件
  host.suspended = true
  const logLenBeforeSuspended = altLog.length
  handleEditorKeyDown(host, {
    key: 'Alt',
    altKey: true,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    repeat: false,
    target: null,
    preventDefault() {}
  })
  assert.equal(altLog.length, logLenBeforeSuspended)

  tree.destroy()
})
