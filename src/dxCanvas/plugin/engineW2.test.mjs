import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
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
    font: '',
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
    beginPath() { ops.push(['beginPath']) },
    closePath() { ops.push(['closePath']) },
    clip() { ops.push(['clip']) },
    clearRect(x, y, w, h) { ops.push(['clearRect', x, y, w, h]) },
    rect(x, y, w, h) { ops.push(['rect', x, y, w, h]) },
    roundRect: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    moveTo(x, y) { ops.push(['M', x, y]) },
    lineTo(x, y) { ops.push(['L', x, y]) },
    setLineDash: noop,
    fill() { ops.push(['fill', this.fillStyle, this.shadowBlur]) },
    stroke() { ops.push(['stroke', this.strokeStyle, this.lineWidth, this.shadowBlur]) },
    fillRect(x, y, w, h) { ops.push(['fillRect', this.fillStyle, x, y, w, h, this.shadowBlur]) },
    strokeRect(x, y, w, h) { ops.push(['strokeRect', this.strokeStyle, x, y, w, h]) },
    fillText(t, x, y) { ops.push(['fillText', String(t), x, y]) },
    strokeText(t, x, y) { ops.push(['strokeText', String(t), x, y]) },
    drawImage(_src, ...args) { ops.push(['drawImage', ...args]) },
    measureText: t => ({ width: Array.from(String(t)).length * 8 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop })
  }
}

function makeMockCanvas(w = 1200, h = 800) {
  const ctx = makeRecordingCtx()
  const attrs = new Map()
  const el = makeTrackedTarget({
    style: {},
    clientWidth: w,
    clientHeight: h,
    width: w,
    height: h,
    parentElement: null,
    setAttribute(k, v) { attrs.set(k, String(v)) },
    getAttribute(k) { return attrs.get(k) ?? null },
    removeAttribute(k) { attrs.delete(k) },
    remove() {
      const arr = el.parentElement?.children
      const idx = arr ? arr.indexOf(el) : -1
      if (idx >= 0) arr.splice(idx, 1)
      el.parentElement = null
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h }),
    getContext: () => ctx
  })
  return el
}

function makeMockContainer(w = 1200, h = 800) {
  const children = []
  const container = makeTrackedTarget({
    style: { position: 'relative' },
    clientWidth: w,
    clientHeight: h,
    children,
    appendChild(child) {
      child.parentElement = container
      child.clientWidth = w
      child.clientHeight = h
      children.push(child)
      return child
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h })
  })
  return container
}

let server, dx
let nowMs = 1000
let rafNextId = 1
const rafQueue = new Map()
let rafRequestTotal = 0
let reducedMotion = false
let mediaTarget
let docTarget
let origPerfNow

function stepRaf(deltaMs = 16.6667) {
  nowMs += deltaMs
  const batch = [...rafQueue.entries()]
  rafQueue.clear()
  for (const [, cb] of batch) cb(nowMs)
}

before(async () => {
  origPerfNow = performance.now.bind(performance)
  performance.now = () => nowMs

  mediaTarget = makeTrackedTarget()
  Object.defineProperty(mediaTarget, 'matches', {
    get: () => reducedMotion,
    configurable: true
  })

  globalThis.window = makeTrackedTarget({
    devicePixelRatio: 2,
    innerWidth: 1200,
    innerHeight: 800,
    matchMedia: q => (String(q).includes('prefers-reduced-motion') ? mediaTarget : { matches: false }),
    getComputedStyle: el => ({ position: el?.style?.position || 'relative' })
  })
  globalThis.getComputedStyle = globalThis.window.getComputedStyle
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  globalThis.requestAnimationFrame = cb => {
    rafRequestTotal++
    const id = rafNextId++
    rafQueue.set(id, cb)
    return id
  }
  globalThis.cancelAnimationFrame = id => {
    rafQueue.delete(id)
  }
  globalThis.Image = class {
    src = ''
    complete = true
    naturalWidth = 36
    naturalHeight = 36
    removeAttribute(k) {
      if (k === 'src') this.src = ''
    }
  }
  docTarget = makeTrackedTarget({
    hidden: false,
    fonts: { addEventListener: noop, removeEventListener: noop },
    createElement: tag => (tag === 'canvas' ? makeMockCanvas() : makeMockContainer())
  })
  globalThis.document = docTarget

  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    resolve: {
      alias: {
        '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'),
        '@dx/canvas': path.resolve('src/dxCanvas/index.ts')
      }
    },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  dx = await server.ssrLoadModule('/src/dxCanvas/index.ts')
})

after(async () => {
  if (origPerfNow) performance.now = origPerfNow
  await server?.close()
})

test('E-W2 AnimationScheduler：单 rAF 同帧合批、返回 false 自动卸载、单通道异常隔离、后台休眠 0 帧与 prefers-reduced-motion 冻结', () => {
  const { AnimationScheduler } = dx
  rafQueue.clear()
  reducedMotion = false
  docTarget.hidden = false

  const summaries = []
  const scheduler = new AnimationScheduler({
    afterFrame: s => summaries.push(s)
  })

  try {
    let baseTicks = 0
    let overlayTicks = 0
    let oneShotTicks = 0
    let caughtErrors = 0
    let lastOverlayDt = -1

    const reqBefore = rafRequestTotal
    scheduler.addTrack({
      id: 'base-60',
      targetFps: 60,
      layer: 'base',
      tick: () => {
        baseTicks++
        return true
      }
    })
    scheduler.addTrack({
      id: 'boom-track',
      layer: 'overlay',
      tick: () => {
        throw new Error('boom-in-track')
      },
      onError: () => {
        caughtErrors++
      }
    })
    scheduler.addTrack({
      id: 'overlay-30',
      targetFps: 30,
      layer: 'overlay',
      tick: (_now, dt) => {
        overlayTicks++
        lastOverlayDt = dt
        return true
      }
    })
    scheduler.addTrack({
      id: 'oneshot',
      layer: 'overlay',
      respectReducedMotion: false,
      tick: () => {
        oneShotTicks++
        return false
      }
    })

    // 4 条通道同帧合批仅申请 1 个底层 requestAnimationFrame
    assert.equal(rafRequestTotal - reqBefore, 1)
    assert.equal(rafQueue.size, 1)
    assert.equal(scheduler.activeTrackCount, 4)

    stepRaf(20)
    assert.equal(baseTicks, 1)
    assert.equal(overlayTicks, 1)
    assert.equal(oneShotTicks, 1)
    assert.equal(caughtErrors, 1, '抛错通道应被 try/catch 隔离且触发 onError')
    assert.equal(scheduler.hasTrack('oneshot'), false, '返回 false 的通道必须自动卸载')
    assert.equal(scheduler.activeTrackCount, 3)
    assert.equal(summaries.length, 1)
    assert.equal(summaries[0].baseTicked, true)
    assert.equal(summaries[0].overlayTicked, true)

    // 推进 16ms (< 30fps 节流门限)：60fps 通道触发，30fps 通道跳过
    stepRaf(16)
    assert.equal(baseTicks, 2)
    assert.equal(overlayTicks, 1)

    // 再推进 18ms (距上次 30fps 触发累计 34ms >= 30ms)：30fps 通道触发且 dtMs === 34
    stepRaf(18)
    assert.equal(baseTicks, 3)
    assert.equal(overlayTicks, 2)
    assert.equal(lastOverlayDt, 34)

    // 页签切后台：立即取消挂起 rAF，后台触发率严格为 0 次/秒
    docTarget.hidden = true
    docTarget.dispatch('visibilitychange')
    assert.equal(rafQueue.size, 0, '切入后台应立即停止 rAF')
    const baseAtHide = baseTicks
    stepRaf(5000)
    assert.equal(baseTicks, baseAtHide, '后台期间不得触发任何 tick')

    // 页签切回前台：自动恢复且首帧 dtMs 不包含后台休眠的 5000ms
    docTarget.hidden = false
    docTarget.dispatch('visibilitychange')
    assert.equal(rafQueue.size, 1)
    stepRaf(20)
    assert.equal(baseTicks, baseAtHide + 1)
    assert.equal(lastOverlayDt, 20, '切回前台首帧 dtMs 必须剔除后台休眠时长')

    // 开启 prefers-reduced-motion: reduce：默认通道全部冻结并停掉空转 rAF
    reducedMotion = true
    mediaTarget.dispatch('change')
    assert.equal(rafQueue.size, 0, '全部活跃通道被 reduced-motion 冻结时应立即停止 rAF 空转')

    // 注册显式 respectReducedMotion: false 的必要交互通道仍正常调度，其余默认通道保持冻结
    let criticalTicks = 0
    const frozenOverlayCount = overlayTicks
    scheduler.addTrack({
      id: 'critical-timeline',
      layer: 'base',
      respectReducedMotion: false,
      tick: () => {
        criticalTicks++
        return false
      }
    })
    assert.equal(rafQueue.size, 1)
    stepRaf(16)
    assert.equal(criticalTicks, 1)
    assert.equal(overlayTicks, frozenOverlayCount, 'reduced-motion 下连续流动/闪烁通道必须保持冻结')
    assert.equal(rafQueue.size, 0)

    // 关闭 reduced-motion：冻结通道自动解冻恢复
    reducedMotion = false
    mediaTarget.dispatch('change')
    assert.equal(rafQueue.size, 1)

    // Minor-1：通道在 tick 内以相同 id 注册新通道替换自身并返回 false（或调旧解绑函数）时，严禁误删新通道
    let replacementTicks = 0
    const offOriginal = scheduler.addTrack({
      id: 'self-replace',
      layer: 'overlay',
      respectReducedMotion: false,
      tick: () => {
        scheduler.addTrack({
          id: 'self-replace',
          layer: 'overlay',
          respectReducedMotion: false,
          tick: () => {
            replacementTicks++
            return false
          }
        })
        return false
      }
    })
    stepRaf(20)
    offOriginal()
    assert.equal(scheduler.hasTrack('self-replace'), true, '同 id 自替换的新通道不得被旧通道卸载逻辑误删')
    stepRaf(20)
    assert.equal(replacementTicks, 1, '新替换通道应在下一帧正常触发')
    assert.equal(scheduler.hasTrack('self-replace'), false)
  } finally {
    reducedMotion = false
    docTarget.hidden = false
    scheduler.destroy()
    assert.equal(scheduler.activeTrackCount, 0)
    assert.equal(rafQueue.size, 0)
  }
})

test('E-W2 Scene 按需双层表面：overlay 默认 false 保持单画布，overlay: true + overlayMaxDpr: 1.5 独立封顶 DPR、静止期底图 0 重绘及 destroy 释放', () => {
  const { Scene, Rect } = dx
  const prevDpr = globalThis.window.devicePixelRatio
  globalThis.window.devicePixelRatio = 3

  try {
    // 1. 默认 overlay: false -> 仅创建 1 张画布（保证 EditorView 3 张画布与查看器单画布契约）
    const singleHost = makeMockContainer(390, 844)
    const singleScene = new Scene({ container: singleHost })
    assert.equal(singleHost.children.length, 1)
    assert.equal(singleScene.overlayCanvas, null)
    singleScene.destroy()
    assert.equal(singleHost.children.length, 0)

    // 2. overlay: true + overlayMaxDpr: 1.5 -> 手机端底图跑满 DPR=3.0，前景动效层封顶 DPR=1.5
    const dualHost = makeMockContainer(390, 844)
    let overlayDraws = 0
    const dualScene = new Scene({
      container: dualHost,
      overlay: true,
      overlayMaxDpr: 1.5,
      overlayRenderer: ctx => {
        overlayDraws++
        ctx.fillRect(0, 0, 12, 12)
      }
    })
    dualScene.add(new Rect({ position: [20, 20], width: 80, height: 60, style: { fillStyle: '#2A6B62' } }))

    assert.equal(dualHost.children.length, 2)
    assert.equal(dualScene.dpr, 3)
    assert.equal(dualScene.overlayDpr, 1.5)
    assert.equal(dualScene._canvas.width, 390 * 3)
    assert.equal(dualScene._canvas.height, 844 * 3)
    assert.equal(dualScene.overlayCanvas.width, Math.trunc(390 * 1.5))
    assert.equal(dualScene.overlayCanvas.height, Math.trunc(844 * 1.5))
    assert.equal(dualScene.overlayCanvas.style.pointerEvents, 'none')
    assert.equal(dualScene.overlayCanvas.getAttribute('aria-hidden'), 'true')

    dualScene.flushRender()
    const baseCountAfterInit = dualScene.baseRenderCount
    const baseOpsAfterInit = dualScene.ctx.ops.length
    assert.equal(baseCountAfterInit, 1)
    assert.equal(overlayDraws, 1)

    // 相机静止连续刷新 30 帧前景 overlay：底图 base 重绘严格为 0 次
    for (let i = 0; i < 30; i++) {
      dualScene.flushOverlayRender()
    }
    assert.equal(dualScene.baseRenderCount, baseCountAfterInit, '相机静止仅刷新 overlay 时 base 必须 0 重绘')
    assert.equal(dualScene.ctx.ops.length, baseOpsAfterInit, '底图 ctx 不得产生任何 clearRect 或绘制调用')
    assert.equal(overlayDraws, 31)

    const overlayRef = dualScene.overlayCanvas
    dualScene.destroy()
    assert.equal(dualHost.children.length, 0, 'destroy 必须移除底图与覆盖层全部 DOM 节点')
    assert.equal(overlayRef.width, 0, 'destroy 必须将覆盖层位图尺寸归零释放显存')
    assert.equal(overlayRef.height, 0)
  } finally {
    globalThis.window.devicePixelRatio = prevDpr
  }
})

test('E-W2 DirtyRectTracker：真实视觉溢出外扩公式、1.25/1.5 小数 DPR 物理整数取整、旧+新框合并及 4 类整屏回退条件', () => {
  const {
    Scene,
    Rect,
    Line,
    computeStyleOverflowPhysicalPx,
    computeStyleOverflowScreenPx,
    snapWorldBoundsToPhysicalRect
  } = dx

  // 1. 验证描边/斜接/发光与 CTM 无关 Canvas 2D 物理阴影彻底分离计算
  const padMiterShadow = computeStyleOverflowScreenPx({
    lineWidth: 10,
    lineJoin: 'miter',
    miterLimit: 6,
    shadowBlur: 12,
    shadowOffsetX: -5,
    shadowOffsetY: 3,
    glowPad: 4,
    zoom: 1.25
  })
  // Math.ceil((10 * 0.5 * 6 + 4) * 1.25 + (12 * 2 + 5)) + 2 = Math.ceil(42.5 + 29) + 2 = 72 + 2 = 74
  assert.equal(padMiterShadow, 74)

  // Blocking-2 核心公式：zoom = 0.5 缩小时，无描边大阴影（20*2 + 34 = 74 物理像素）绝不乘 zoom
  assert.equal(
    computeStyleOverflowPhysicalPx({
      lineWidth: 0,
      shadowBlur: 20,
      shadowOffsetX: -34,
      shadowOffsetY: -28,
      zoom: 0.5,
      dpr: 1.5
    }),
    76
  )

  // 2. 验证 1.25 / 1.5 小数 DPR 严格向外对齐物理像素整数边界（floor / ceil）
  for (const fractionalDpr of [1.25, 1.5]) {
    const snapped = snapWorldBoundsToPhysicalRect(
      { minX: 10.3, minY: 20.7, maxX: 55.1, maxY: 88.9 },
      padMiterShadow,
      {
        zoom: 1,
        cameraX: 0,
        cameraY: 0,
        dpr: fractionalDpr,
        bitmapWidth: Math.trunc(1200 * fractionalDpr),
        bitmapHeight: Math.trunc(800 * fractionalDpr)
      }
    )
    assert.ok(snapped)
    assert.equal(Number.isInteger(snapped.minX), true)
    assert.equal(Number.isInteger(snapped.minY), true)
    assert.equal(Number.isInteger(snapped.maxX), true)
    assert.equal(Number.isInteger(snapped.maxY), true)
    assert.ok(snapped.minX <= (10.3 - padMiterShadow) * fractionalDpr || snapped.minX === 0)
    assert.ok(snapped.maxX >= (55.1 + padMiterShadow) * fractionalDpr)
  }

  // 3. 验证图元移动时合并“上一帧旧外扩框 + 当前帧新外扩框”，且不重绘远处静止图元
  const prevDpr = globalThis.window.devicePixelRatio
  globalThis.window.devicePixelRatio = 1.5
  const host = makeMockContainer(1200, 800)
  const scene = new Scene({ container: host })
  try {
    const moving = new Line({
      position: [80, 80],
      points: [[0, 0], [40, 20], [10, 45]],
      style: {
        strokeStyle: '#E11D48',
        lineWidth: 8,
        lineJoin: 'miter',
        miterLimit: 5,
        shadowColor: 'rgba(0,0,0,0.4)',
        shadowBlur: 10,
        shadowOffsetX: 4
      }
    })
    const farStatic = new Rect({
      position: [960, 620],
      width: 90,
      height: 60,
      style: { fillStyle: '#0284C7' }
    })
    // 填充 > 24 个远处静态节点以激活空间哈希脏根筛选
    for (let i = 0; i < 28; i++) {
      scene.add(
        new Rect({
          position: [700 + (i % 7) * 60, 420 + Math.floor(i / 7) * 70],
          width: 30,
          height: 30,
          style: { fillStyle: '#64748B' }
        })
      )
    }
    scene.add(moving, farStatic)

    // 首帧整屏绘制
    scene.drawFrame()
    assert.equal(scene.lastPassWasPartial, false)

    // 移动图元到新位置（与旧框分离 -> 产生旧框 + 新框 2 个整数物理脏矩形）
    scene.ctx.ops.length = 0
    moving.position.set(320, 240)
    scene.drawFrame()
    assert.equal(scene.lastPassWasPartial, true, '单图元局部移动应走局部脏矩形重绘')

    const clearOps = scene.ctx.ops.filter(o => o[0] === 'clearRect')
    assert.equal(clearOps.length, 2, '远距离移动应同时清理旧外扩框与新外扩框')
    for (const [, x, y, w, h] of clearOps) {
      assert.equal(Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(w) && Number.isInteger(h), true)
    }
    // 涵盖旧位置 (80*1.5=120) 与新位置 (320*1.5=480)，且远处 farStatic (#0284C7) 未被重绘
    assert.equal(clearOps.some(([, x, , w]) => x <= 120 && x + w >= 180), true)
    assert.equal(clearOps.some(([, x, , w]) => x <= 480 && x + w >= 540), true)
    assert.equal(scene.ctx.ops.some(o => o[0] === 'fillRect' && o[1] === '#0284C7'), false)

    // 4a. 回退条件 1：连续平移/缩放手势或镜头变化直接回退整屏重绘
    moving.position.set(330, 240)
    scene.camera.position.set(15, 10)
    scene.drawFrame()
    assert.equal(scene.lastPassWasPartial, false, '镜头平移必须回退整屏重绘')

    // 4b. 回退条件 2：离散脏框数量 > 8 直接回退整屏重绘
    const scattered = []
    for (let i = 0; i < 9; i++) {
      const r = new Rect({
        position: [30 + (i % 3) * 420, 30 + Math.floor(i / 3) * 280],
        width: 16,
        height: 16,
        style: { fillStyle: '#22C55E', lineJoin: 'round' }
      })
      scattered.push(r)
      scene.add(r)
    }
    scene.drawFrame() // 消化新增节点整帧或局部基线
    // 确保先建立完整帧基线
    scene.markFullRedraw()
    scene.drawFrame()
    for (const r of scattered) r.style = { fillStyle: '#16A34A', lineJoin: 'round' }
    for (const r of scattered) r.updateStateStyle()
    scene.drawFrame()
    assert.equal(scene.lastPassWasPartial, false, '脏框数量 > 8 时必须自动回退整屏重绘')

    // 4c. 回退条件 3：脏区面积 > 视口面积 35% 直接回退整屏重绘
    const huge = new Rect({ position: [20, 20], width: 820, height: 560, style: { fillStyle: '#CBD5E1' } })
    scene.add(huge)
    scene.markFullRedraw()
    scene.drawFrame()
    huge.updateStateStyle()
    scene.drawFrame()
    assert.equal(scene.lastPassWasPartial, false, '脏区面积 > 35% 视口时必须自动回退整屏重绘')

    // 4d. 回退条件 4：挂载全帧装饰器或跨屏大波纹特效直接回退整屏重绘
    moving.position.set(332, 242)
    scene.markFullFrameEffect()
    scene.drawFrame()
    assert.equal(scene.lastPassWasPartial, false, '跨屏大波纹特效激活时必须回退整屏重绘')

    const offFullDec = scene.addDecorator({ id: 'test:full-after', afterFrame() {} })
    scene.drawFrame()
    moving.position.set(334, 244)
    scene.drawFrame()
    assert.equal(scene.lastPassWasPartial, false, '挂载全帧 afterFrame 装饰器时必须回退整屏重绘')
    offFullDec()
  } finally {
    globalThis.window.devicePixelRatio = prevDpr
    scene.destroy()
  }
})

test('E-W2 R1 红队回归：Blocking-2 zoom=0.5 多 DPR 物理阴影零截断 + StandStyle 斜接脏标 + Major-1/2 + Minor-2', () => {
  const { Scene, Rect, Line } = dx
  const prevDpr = globalThis.window.devicePixelRatio

  try {
    // 1. Blocking-2：zoom = 0.5（LOD 0）+ DPR 1.0 / 1.25 / 1.5 下无描边大负偏移阴影移动与隐藏零截断
    for (const dpr of [1.0, 1.25, 1.5]) {
      globalThis.window.devicePixelRatio = dpr
      const host = makeMockContainer(1200, 900)
      const sc = new Scene({ container: host })
      try {
        sc.camera.zoom = 0.5
        for (let i = 0; i < 26; i++) {
          sc.add(new Rect({ position: [1600 + (i % 6) * 80, 1200 + Math.floor(i / 6) * 80], width: 20, height: 20, style: { fillStyle: '#94A3B8' } }))
        }
        const shadowCard = new Rect({
          position: [300, 300],
          width: 80,
          height: 60,
          style: {
            fillStyle: '#0F172A',
            shadowColor: 'rgba(15, 23, 42, 0.85)',
            shadowBlur: 20,
            shadowOffsetX: -34,
            shadowOffsetY: -28
          }
        })
        sc.add(shadowCard)
        sc.drawFrame()
        assert.equal(sc.renderPassState.lod, 0)
        // Minor-2：非 composite 模式下刚完成绘制后 hasPendingBaseRender 必须为 false
        assert.equal(sc.hasPendingBaseRender, false, `DPR=${dpr} 非 composite 绘制完成后 hasPendingBaseRender 应为 false`)

        sc.ctx.ops.length = 0
        shadowCard.position.set(760, 620)
        assert.equal(sc.hasPendingBaseRender, true, '节点移动后 hasPendingBaseRender 应立即变为 true')
        sc.drawFrame()
        assert.equal(sc.lastPassWasPartial, true)
        const expectedOldMinX = Math.floor(300 * 0.5 * dpr - 76)
        const expectedOldMinY = Math.floor(300 * 0.5 * dpr - 76)
        const clearOps = sc.ctx.ops.filter(o => o[0] === 'clearRect')
        assert.equal(
          clearOps.some(([, x, y]) => x <= expectedOldMinX && y <= expectedOldMinY),
          true,
          `DPR=${dpr} zoom=0.5 旧位置 clearRect 必须完整覆盖 -76 物理像素阴影溢出`
        )

        sc.ctx.ops.length = 0
        shadowCard.visible = false
        sc.drawFrame()
        const expectedMovedMinX = Math.floor(760 * 0.5 * dpr - 76)
        const hideClears = sc.ctx.ops.filter(o => o[0] === 'clearRect')
        assert.equal(
          hideClears.some(([, x]) => x <= expectedMovedMinX),
          true,
          `DPR=${dpr} zoom=0.5 隐藏节点时 clearRect 必须完整覆盖物理阴影区`
        )
      } finally {
        sc.destroy()
      }
    }

    // 2. Blocking-2：修改 StandStyle 的 lineJoin / lineCap / miterLimit 触发脏标记
    globalThis.window.devicePixelRatio = 1
    const styleHost = makeMockContainer(600, 400)
    const styleScene = new Scene({ container: styleHost })
    try {
      const miterLine = new Line({
        position: [40, 40],
        points: [[0, 40], [50, 0], [20, 60]],
        style: { strokeStyle: '#DC2626', lineWidth: 10, lineJoin: 'round', lineCap: 'butt', miterLimit: 4 }
      })
      styleScene.add(miterLine)
      styleScene.drawFrame()
      assert.equal(styleScene.hasPendingBaseRender, false)
      miterLine._style.setOption({ lineJoin: 'miter', miterLimit: 18, lineCap: 'square' })
      assert.equal(styleScene.dirtyTracker.hasPendingDirty, true, '修改 lineJoin/miterLimit/lineCap 必须标记脏区')
      assert.equal(styleScene.hasPendingBaseRender, true)
    } finally {
      styleScene.destroy()
    }

    // 3. Major-1：运行时由 overlay: false 切入 'composite' 后仅移动单节点，首帧必须整屏重绘保留静止背景
    const switchHost = makeMockContainer(800, 600)
    const switchScene = new Scene({ container: switchHost })
    try {
      const staticBg = new Rect({ position: [10, 10], width: 760, height: 560, style: { fillStyle: '#1E293B' } })
      const smallDot = new Rect({ position: [100, 100], width: 20, height: 20, style: { fillStyle: '#38BDF8' } })
      switchScene.add(staticBg, smallDot)
      switchScene.drawFrame()

      switchScene.setOverlayEnabled('composite')
      smallDot.position.set(160, 140)
      const cacheCtx = switchScene._overlaySurface.baseCacheCtx
      cacheCtx.ops.length = 0
      switchScene.drawFrame()
      assert.equal(switchScene.lastPassWasPartial, false, '切入 composite 首帧必须强制整屏重绘底图缓存')
      assert.equal(
        cacheCtx.ops.some(o => o[0] === 'fillRect' && o[1] === '#1E293B'),
        true,
        '切入 composite 首帧必须将静止背景完整绘制进离屏底图缓存'
      )
    } finally {
      switchScene.destroy()
    }

    // 4. Major-2：composite 模式下平移相机或切换主题后直接调 drawOverlayFrame()，必须自动更新底图
    const compHost = makeMockContainer(800, 600)
    const compScene = new Scene({ container: compHost, overlay: 'composite' })
    try {
      const card = new Rect({ position: [50, 50], width: 100, height: 80, style: { fillStyle: '#FFFFFF' } })
      compScene.add(card)
      compScene.drawFrame()
      const baseAfterInit = compScene.baseRenderCount
      assert.equal(compScene.hasPendingBaseRender, false)

      // 平移相机后直接调用 drawOverlayFrame()
      compScene.camera.position.set(120, 60)
      assert.equal(compScene.hasPendingBaseRender, true)
      compScene.drawOverlayFrame()
      assert.equal(compScene.baseRenderCount, baseAfterInit + 1, '平移相机后调 drawOverlayFrame 必须自动重绘底图')
      assert.equal(compScene.hasPendingBaseRender, false)

      // 切换主题解析器后直接调用 drawOverlayFrame()
      compScene.themePalette.setResolver({
        enabled: true,
        theme: 'dark',
        cacheKey: 'dark-r1',
        mapColor: () => '#182927'
      })
      assert.equal(compScene.hasPendingBaseRender, true)
      const cacheCtx = compScene._overlaySurface.baseCacheCtx
      cacheCtx.ops.length = 0
      compScene.drawOverlayFrame()
      assert.equal(compScene.baseRenderCount, baseAfterInit + 2, '切换主题后调 drawOverlayFrame 必须自动重绘底图')
      assert.equal(cacheCtx.ops.some(o => o[0] === 'fillRect' && o[1] === '#182927'), true)
    } finally {
      compScene.destroy()
    }
  } finally {
    globalThis.window.devicePixelRatio = prevDpr
  }
})

test('E-W2 LODPolicy 三档切换：LOD0 全细节、LOD1 关阴影/跳 <7px 文字与表格字/跳弧直连、LOD2 <6px 设备语义色块与母线原色保留', () => {
  const { Scene, Line, Text, Rect, Img, resolveLodLevel, emptyTable } = dx

  assert.equal(resolveLodLevel(1.0, false), 0)
  assert.equal(resolveLodLevel(0.45, false), 0)
  assert.equal(resolveLodLevel(1.0, true), 1)
  assert.equal(resolveLodLevel(0.3, false), 1)
  assert.equal(resolveLodLevel(0.15, false), 1)
  assert.equal(resolveLodLevel(0.14, false), 2)
  assert.equal(resolveLodLevel(0.08, true), 2)

  const host = makeMockContainer(1200, 800)
  const scene = new Scene({ container: host })
  try {
    const wire = new Line({
      position: [0, 0],
      points: [[0, 0], [200, 0]],
      style: { strokeStyle: '#DC2626', lineWidth: 4, shadowColor: '#DC2626', shadowBlur: 8 },
      userData: { role: 'wire' }
    })
    wire.setJumpArcs([{ segmentIndex: 0, points: [[90, 0], [100, -12], [110, 0]] }])

    const busbar = new Line({
      position: [0, 40],
      points: [[0, 0], [300, 0]],
      style: { strokeStyle: '#B21F55', lineWidth: 6 },
      userData: { role: 'busbar' }
    })

    const smallText = new Text({
      position: [20, 80],
      text: '微标签',
      style: { fillStyle: '#1E293B', fontSize: 12 }
    })
    const titleText = new Text({
      position: [20, 140],
      text: '主标题',
      style: { fillStyle: '#0F172A', fontSize: 120 }
    })

    const table = emptyTable()
    table.fontSize = 14
    table.cells = [['间隔', '负荷'], ['1#', '42MW']]
    const tableRect = new Rect({
      position: [20, 200],
      width: 180,
      height: 80,
      style: { strokeStyle: '#334155', lineWidth: 1 },
      userData: { table }
    })

    const deviceImg = new Img({
      position: [260, 20],
      size: [40, 40],
      src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>',
      userData: { tintColor: '#0EA5E9' }
    })

    scene.add(wire, busbar, smallText, titleText, tableRect, deviceImg)

    // --- LOD 0 (zoom = 1.0, interactive = false) ---
    scene.camera.zoom = 1.0
    scene.ctx.ops.length = 0
    scene.drawFrame()
    assert.equal(scene.renderPassState.lod, 0)
    assert.equal(scene.ctx.ops.some(o => o[0] === 'stroke' && o[1] === '#DC2626' && o[3] === 8), true, 'LOD0 开启阴影')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'L' && o[2] === -12), true, 'LOD0 绘制跳弧折点')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'fillText' && o[1] === '微标签'), true, 'LOD0 绘制 12px 文字')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'fillText' && o[1] === '间隔'), true, 'LOD0 绘制表格文字')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'drawImage'), true, 'LOD0 设备走 drawImage')

    // --- LOD 1 (zoom = 0.30 -> 12px 文字屏幕字号 3.6px < 7px，14px 表格文字 4.2px < 7px，120px 标题 36px >= 7px) ---
    scene.camera.zoom = 0.3
    scene.ctx.ops.length = 0
    scene.drawFrame()
    assert.equal(scene.renderPassState.lod, 1)
    assert.equal(scene.ctx.ops.some(o => o[0] === 'stroke' && o[1] === '#DC2626' && o[3] === 0), true, 'LOD1 关闭阴影')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'L' && o[2] === -12), false, 'LOD1 跳过跳弧直连折线')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'fillText' && o[1] === '微标签'), false, 'LOD1 跳过 <7px 文字')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'fillText' && o[1] === '间隔'), false, 'LOD1 跳过 <7px 表格文字')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'fillText' && o[1] === '主标题'), true, 'LOD1 保留 >=7px 大标题')

    // --- LOD 1 手势态 (zoom = 1.0, interactive = true -> 关闭阴影与跳弧) ---
    scene.camera.zoom = 1.0
    scene.setInteractive(true)
    scene.ctx.ops.length = 0
    scene.drawFrame()
    assert.equal(scene.renderPassState.lod, 1)
    assert.equal(scene.ctx.ops.some(o => o[0] === 'stroke' && o[3] > 0), false, '手势平移期间关闭阴影')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'L' && o[2] === -12), false, '手势平移期间跳过跳弧')
    scene.setInteractive(false)

    // --- LOD 2 (zoom = 0.10 -> 40x40 设备仅 4px < 6px 改画语义色块，120px 标题 12px >= 10px 保留，母线/带电线原色保留) ---
    scene.camera.zoom = 0.1
    scene.ctx.ops.length = 0
    scene.drawFrame()
    assert.equal(scene.renderPassState.lod, 2)
    assert.equal(scene.ctx.ops.some(o => o[0] === 'drawImage'), false, 'LOD2 <6px 设备跳过 drawImage')
    assert.equal(
      scene.ctx.ops.some(o => o[0] === 'fillRect' && o[1] === '#0EA5E9' && o[4] === 40 && o[5] === 40),
      true,
      'LOD2 <6px 设备改画语义色块'
    )
    assert.equal(scene.ctx.ops.some(o => o[0] === 'stroke' && o[1] === '#B21F55'), true, 'LOD2 主干母线保持原色可见')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'stroke' && o[1] === '#DC2626'), true, 'LOD2 带电线路保持原色可见')
    assert.equal(scene.ctx.ops.some(o => o[0] === 'fillText' && o[1] === '微标签'), false, 'LOD2 跳过 <10px 文字')
  } finally {
    scene.destroy()
  }
})
