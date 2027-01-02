import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite, canvasMod, Creator, MonitorBoard, createBinding, createPoint, emptyProject

function createCanvasStub(width = 800, height = 600) {
  const ctx = {
    save() {},
    restore() {},
    clearRect() {},
    scale() {},
    translate() {},
    rotate() {},
    transform() {},
    setTransform() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    roundRect() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    strokeText() {},
    setLineDash() {},
    drawImage() {},
    measureText: text => ({ width: String(text).length * 7 }),
    isPointInPath: () => false,
    isPointInStroke: () => false
  }
  const el = {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    style: {},
    getContext: () => ctx,
    remove() {}
  }
  return el
}

before(async () => {
  globalThis.Image = class { src = '' }
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  globalThis.getComputedStyle = () => ({ position: 'relative' })
  globalThis.window = {
    devicePixelRatio: 1,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false })
  }
  globalThis.document = {
    hidden: false,
    createElement: () => createCanvasStub(),
    addEventListener() {},
    removeEventListener() {},
    fonts: { addEventListener() {}, removeEventListener() {} }
  }

  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  canvasMod = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  ;({ Creator } = await vite.ssrLoadModule('/src/dxCanvas/utils/index.ts'))
  Creator.register(canvasMod.Group)
  ;({ createBinding, createPoint, emptyProject } = await vite.ssrLoadModule('/src/monitor/model.ts'))
  ;({ MonitorBoard } = await vite.ssrLoadModule('/src/monitor/preview/board.ts'))
})

after(() => vite?.close())

/** 构建可控虚拟时钟与严格遵循 HTML5 规范（本轮回调内新注册的 rAF 留待下一帧执行）的帧调度器 */
function installVirtualRaf(initialNow = 0) {
  let now = initialNow
  let nextId = 1
  const queue = new Map()
  const origPerfNow = performance.now.bind(performance)
  const origRaf = globalThis.requestAnimationFrame
  const origCaf = globalThis.cancelAnimationFrame

  performance.now = () => now
  globalThis.requestAnimationFrame = cb => {
    const id = nextId++
    queue.set(id, cb)
    return id
  }
  globalThis.cancelAnimationFrame = id => {
    queue.delete(id)
  }

  return {
    get now() { return now },
    get pendingCount() { return queue.size },
    advanceClockOnly(deltaMs) {
      now += deltaMs
    },
    /** 推进到 now + deltaMs 并仅执行本帧进入前已排队的 rAF 回调；回调内部新注册的 rAF 严格留在下一帧 */
    stepFrame(deltaMs, perDrawCpuMs = 0) {
      now += deltaMs
      const snapshot = [...queue.entries()]
      for (const [id] of snapshot) queue.delete(id)
      const frameStart = now
      for (const [id, cb] of snapshot) {
        // 若前一个同帧回调通过 cancelAnimationFrame 取消了后续回调，此处不应再执行
        if (id === -1) continue
        cb(frameStart)
        if (perDrawCpuMs > 0) now = frameStart + perDrawCpuMs
      }
    },
    restore() {
      performance.now = origPerfNow
      globalThis.requestAnimationFrame = origRaf
      globalThis.cancelAnimationFrame = origCaf
    }
  }
}

/** 支持同帧内前序回调 cancelAnimationFrame 取消同帧尚未执行的后序回调 */
function installCancellableVirtualRaf(initialNow = 0) {
  let now = initialNow
  let nextId = 1
  const queue = new Map()
  const cancelled = new Set()
  const origPerfNow = performance.now.bind(performance)
  const origRaf = globalThis.requestAnimationFrame
  const origCaf = globalThis.cancelAnimationFrame

  performance.now = () => now
  globalThis.requestAnimationFrame = cb => {
    const id = nextId++
    queue.set(id, cb)
    return id
  }
  globalThis.cancelAnimationFrame = id => {
    cancelled.add(id)
    queue.delete(id)
  }

  return {
    get now() { return now },
    get pendingCount() { return queue.size },
    setNow(value) { now = value },
    stepFrame(deltaMs) {
      now += deltaMs
      const frameTime = now
      const batch = [...queue.entries()]
      for (const [id] of batch) queue.delete(id)
      for (const [id, cb] of batch) {
        if (cancelled.has(id)) continue
        cb(frameTime)
      }
    },
    restore() {
      performance.now = origPerfNow
      globalThis.requestAnimationFrame = origRaf
      globalThis.cancelAnimationFrame = origCaf
    }
  }
}

function createContainer(width = 800, height = 600) {
  const listeners = new Map()
  return {
    listeners,
    el: {
      style: { position: 'relative' },
      clientWidth: width,
      clientHeight: height,
      appendChild(child) {
        child.clientWidth = width
        child.clientHeight = height
      },
      addEventListener(type, fn) { listeners.set(type, fn) },
      removeEventListener(type) { listeners.delete(type) },
      setPointerCapture() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height, width, height })
    }
  }
}

function createRotorDrawing() {
  const project = emptyProject('帧调度回归转子')
  project.entities.push({ id: 'motor', name: '主泵电机', code: 'M1', kind: '电机', location: '泵房', voltage: '10 kV' })
  project.points.push(createPoint('motor', 'sim', {
    id: 'amps', name: '电流', key: 'motor.amps', unit: 'A', precision: 0
  }))
  const rotate = createBinding('amps', 'rotate', { when: 'positive', speed: 1 })
  const value = createBinding('amps', 'value')
  return {
    schemaVersion: 2,
    project,
    children: [{
      tag: 'Rect',
      uuid: 'blade',
      name: '转子叶片',
      position: [-96, -12],
      width: 192,
      height: 24,
      style: { fillStyle: '#EE3388', strokeStyle: '#EE3388' },
      userData: { entityId: 'motor', bindings: [value, rotate] }
    }]
  }
}

const activeSnapshot = (val = 42, ts = 1000) => ({
  samples: { amps: { value: val, quality: 'good', ts } },
  history: {},
  alarms: [],
  sources: {},
  overrides: {}
})

test('DX-20261229-01: 到期动效帧在当前 rAF 内同步完成重绘且同帧合批零双绘，暂停立即注销循环、恢复首帧即刻更新几何姿态', t => {
  const raf = installCancellableVirtualRaf(0)
  const { el } = createContainer()
  const drawing = createRotorDrawing()
  const board = new MonitorBoard(el, drawing, () => {}, () => {}, () => {})
  t.after(() => {
    board.destroy()
    assert.equal(raf.pendingCount, 0)
    raf.restore()
  })

  let drawCalls = 0
  const rawDrawFrame = board.drawFrame.bind(board)
  board.drawFrame = () => {
    drawCalls++
    rawDrawFrame()
  }

  const blade = board.getObjectById('blade')

  // 初始静止开启（motion = false），首帧在 t = 16ms 渲染静态水平姿态
  board.update(activeSnapshot(42, 10), false, 1)
  raf.stepFrame(16)
  assert.equal(blade.rotate, 0)
  drawCalls = 0

  // 开启动效（motion = true）：同时挂起 tick 与 Scene.render，推进 350ms 单帧后必须在当帧直接完成旋转，且合批仅画 1 次
  board.update(activeSnapshot(42, 20), true, 1)
  raf.stepFrame(350)
  assert.equal(drawCalls, 1, '同帧 tick 与 render 应合批为单次 drawFrame，绝不双绘')
  // 2 rad/s * 0.35s = 0.70 rad
  assert.ok(Math.abs(blade.rotate - 0.7) < 1e-6, `到期 rAF 当帧应立即旋转至 0.7 rad，实际为 ${blade.rotate}`)

  // 暂停动效（motion = false）：必须立即注销挂起的 animate rAF，仅保留 1 次静态刷新帧
  board.update(activeSnapshot(42, 30), false, 1)
  assert.equal(raf.pendingCount, 1, '暂停后应立即取消 animate 循环，仅剩单次 render 帧')
  raf.stepFrame(48)
  assert.equal(raf.pendingCount, 0, '静态帧完成后不应残留后台空转 rAF')
  const frozenAngle = blade.rotate
  assert.ok(Math.abs(frozenAngle - 0.7) < 1e-6)

  // 暂停期间即使实时采样持续更新，旋转角仍严格冻结
  board.update(activeSnapshot(45, 2000), false, 1)
  raf.stepFrame(500)
  assert.equal(blade.rotate, frozenAngle)

  // 再次恢复动效（motion = true）：经过 40ms + 350ms 两步单帧推进，每步均在当帧立即推进旋转角（无二次 rAF 滞后）
  drawCalls = 0
  board.update(activeSnapshot(45, 2500), true, 1)
  raf.stepFrame(40)
  assert.equal(drawCalls, 1)
  assert.ok(Math.abs(blade.rotate - (frozenAngle + 0.08)) < 1e-6)

  raf.stepFrame(350)
  assert.equal(drawCalls, 2)
  assert.ok(Math.abs(blade.rotate - (frozenAngle + 0.78)) < 1e-6)
})

test('DX-20261229-01: 60Hz VSync 存在帧内绘制耗时偏移 (1.8ms) 时仍稳定维持 30fps，不会因时间戳漂移退化为 20fps', t => {
  const raf = installCancellableVirtualRaf(100)
  const { el } = createContainer()
  const board = new MonitorBoard(el, createRotorDrawing(), () => {}, () => {}, () => {})
  t.after(() => {
    board.destroy()
    assert.equal(raf.pendingCount, 0)
    raf.restore()
  })

  let framesPainted = 0
  const rawDrawFrame = board.drawFrame.bind(board)
  board.drawFrame = () => {
    // 模拟真实浏览器进入 drawFrame 前后的主线程耗时偏移（使 performance.now() 晚于 rAF 的 VSync 起点 now）
    raf.setNow(raf.now + 1.8)
    framesPainted++
    rawDrawFrame()
  }

  board.update(activeSnapshot(42, 100), true, 1)
  // 先消化启动首帧
  const baseTime = raf.now
  raf.stepFrame(16.6667)
  framesPainted = 0

  // 连续模拟 1 秒（60 个 60Hz VSync 周期，每次以精确 VSync 栅格递增 16.6667ms）
  for (let i = 1; i <= 60; i++) {
    const targetVsync = baseTime + (i + 1) * (1000 / 60)
    raf.stepFrame(targetVsync - raf.now)
  }

  // 60 个 VSync 周期在 30fps 节拍下应稳定产出 30 帧（若二次 rAF 或无抖动余量则会跌落至 15~20 帧）
  assert.ok(
    framesPainted >= 29 && framesPainted <= 31,
    `60Hz 含帧内耗时下 1 秒应稳定渲染 ~30 帧 (30fps)，实际仅渲染 ${framesPainted} 帧`
  )
})

test('DX-20261229-01: pointermove 悬停命中在首个 rAF 帧内同步完成画布高亮重绘并与同帧动效合批', t => {
  const raf = installVirtualRaf(500)
  const { el, listeners } = createContainer(800, 600)
  const hoveredEvents = []
  const board = new MonitorBoard(
    el,
    createRotorDrawing(),
    () => {},
    () => {},
    () => {},
    undefined,
    info => hoveredEvents.push(info)
  )
  t.after(() => {
    board.destroy()
    assert.equal(raf.pendingCount, 0)
    raf.restore()
  })

  board.update(activeSnapshot(42, 500), false, 1)
  raf.stepFrame(16)

  let drawCalls = 0
  const rawDrawFrame = board.drawFrame.bind(board)
  board.drawFrame = () => {
    drawCalls++
    rawDrawFrame()
  }

  // 光标移入画布中心叶片 (400, 300)
  const onMove = listeners.get('pointermove')
  onMove({ clientX: 400, clientY: 300, pointerType: 'mouse', pointerId: 1 })
  assert.equal(drawCalls, 0, 'pointermove 仅合并预约当前帧 rAF，不在高频事件内同步重绘')

  // 第 1 个 rAF 到来：flushHover 必须在当帧直接完成命中计算、回调通知与画布悬停高亮重绘（零第 2 帧延迟）
  raf.stepFrame(16)
  assert.equal(hoveredEvents.length, 1)
  assert.equal(hoveredEvents[0]?.entityId, 'motor')
  assert.equal(drawCalls, 1, '悬停高亮应在首个 rAF 内当场完成绘制，不得推迟到下一帧')
  assert.equal(raf.pendingCount, 0, '静态悬停绘制完成后不应残留额外排队帧')
})
