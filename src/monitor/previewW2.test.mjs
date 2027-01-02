import assert from 'node:assert/strict'
import fs from 'node:fs'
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

function makeMockCtx() {
  return {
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
    save: noop,
    restore: noop,
    scale: noop,
    translate: noop,
    rotate: noop,
    transform: noop,
    setTransform: noop,
    beginPath: noop,
    closePath: noop,
    clip: noop,
    clearRect: noop,
    rect: noop,
    roundRect: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    bezierCurveTo: noop,
    quadraticCurveTo: noop,
    moveTo: noop,
    lineTo: noop,
    setLineDash: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    strokeRect: noop,
    fillText: noop,
    strokeText: noop,
    drawImage: noop,
    measureText: t => ({ width: Array.from(String(t)).length * 8 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    isPointInPath: () => false,
    isPointInStroke: () => false
  }
}

function makeMockCanvas(w = 1000, h = 700) {
  const ctx = makeMockCtx()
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

function makeMockContainer(w = 1000, h = 700) {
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
    setPointerCapture: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h })
  })
  return container
}

let server, MonitorBoard, NodeMapBoard, parseGridDataset, createBinding, createPoint, emptyProject, normalizeDocument, chengjiangStation, buildTopologyGraph, evaluateEnergization
let nowMs = 1000
let rafNextId = 1
const rafQueue = new Map()
let docTarget
let origPerfNow

function stepFrame(deltaMs = 34) {
  nowMs += deltaMs
  const batch = [...rafQueue.entries()]
  rafQueue.clear()
  for (const [, cb] of batch) cb(nowMs)
}

before(async () => {
  origPerfNow = performance.now.bind(performance)
  performance.now = () => nowMs

  globalThis.Path2D = class {
    moveTo() {}
    lineTo() {}
  }
  globalThis.Image = class {
    src = ''
    complete = true
    naturalWidth = 36
    naturalHeight = 36
    removeAttribute(k) { if (k === 'src') this.src = '' }
  }
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  globalThis.window = makeTrackedTarget({
    devicePixelRatio: 2,
    innerWidth: 1200,
    innerHeight: 800,
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    getComputedStyle: el => ({ position: el?.style?.position || 'relative' })
  })
  globalThis.getComputedStyle = globalThis.window.getComputedStyle
  globalThis.requestAnimationFrame = cb => {
    const id = rafNextId++
    rafQueue.set(id, cb)
    return id
  }
  globalThis.cancelAnimationFrame = id => {
    rafQueue.delete(id)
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
    plugins: [
      {
        name: 'ignore-scss',
        enforce: 'pre',
        resolveId: id => (id.endsWith('.scss') ? `\0scss:${id}.js` : null),
        load: id => (id.startsWith('\0scss:') ? 'export default ""' : null)
      }
    ],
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

  ;({ MonitorBoard } = await server.ssrLoadModule('/src/monitor/preview/board.ts'))
  ;({ NodeMapBoard } = await server.ssrLoadModule('/src/nodemap/NodeMapBoard.ts'))
  ;({ parseGridDataset } = await server.ssrLoadModule('/src/nodemap/parser.ts'))
  ;({ createBinding, createPoint, emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts'))
  ;({ chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ buildTopologyGraph, evaluateEnergization } = await server.ssrLoadModule('/src/core/topology/topologyEnergize.ts'))
})

after(async () => {
  if (origPerfNow) performance.now = origPerfNow
  await server?.close()
})

test('E-W2 三端合流静态校验：MonitorBoard / MotionCanvas / PlaybackBar / NodeMapBoard 零手写 requestAnimationFrame 循环', () => {
  const targets = [
    'src/monitor/MotionCanvas.tsx',
    'src/monitor/preview/PlaybackBar.tsx',
    'src/nodemap/NodeMapBoard.ts'
  ]
  // 若 preview/board.ts 已拆分为子模块，一并扫描 src/monitor/preview/ 下全部 .ts/.tsx
  const previewFiles = fs
    .readdirSync('src/monitor/preview')
    .filter(f => f.endsWith('.ts') || f.endsWith('.tsx'))
    .map(f => path.posix.join('src/monitor/preview', f))
    .filter(f => !f.endsWith('index.tsx'))

  for (const rel of [...new Set([...targets, ...previewFiles])]) {
    const src = fs.readFileSync(rel, 'utf8')
    assert.equal(
      /\brequestAnimationFrame\s*\(/.test(src),
      false,
      `${rel} 仍残留手写 requestAnimationFrame 调用，应统一委托给 AnimationScheduler`
    )
  }
})

test('E-W2 MonitorBoard 按需双层渲染：DOM 保持单画布契约，相机静止且潮流 + 脉冲 + 告警闪烁同时运行时 base 静态图元层 0 重绘', () => {
  rafQueue.clear()
  docTarget.hidden = false
  const container = makeMockContainer(1000, 700)

  const project = emptyProject('双层零底图重绘验收')
  project.entities.push({
    id: 'feeder1',
    code: 'QF111',
    name: '1号馈线',
    kind: '断路器',
    location: '10kV室',
    voltage: '10 kV'
  })
  project.points.push(
    createPoint('feeder1', 'sim', { id: 'p-flow', name: '电流', key: 'qf111.i', unit: 'A', precision: 1 }),
    createPoint('feeder1', 'sim', { id: 'p-alarm', name: '过流告警', key: 'qf111.alm', type: 'boolean' })
  )

  const drawing = {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Line',
        uuid: 'wire-1',
        name: '馈线导线',
        position: [0, 0],
        points: [[40, 120], [420, 120]],
        style: { strokeStyle: '#0EA5E9', lineWidth: 4 },
        userData: {
          role: 'wire',
          entityId: 'feeder1',
          bindings: [createBinding('p-flow', 'flow', { when: 'positive', variant: 'particles' })]
        }
      },
      {
        tag: 'Rect',
        uuid: 'breaker-1',
        name: '馈线开关',
        position: [200, 90],
        width: 48,
        height: 48,
        style: { fillStyle: '#EF4444' },
        userData: {
          entityId: 'feeder1',
          bindings: [createBinding('p-alarm', 'blink', { when: 'on', variant: 'breathe', activeColor: '#F59E0B' })]
        }
      },
      {
        tag: 'Rect',
        uuid: 'static-card',
        name: '静态背景板',
        position: [20, 220],
        width: 300,
        height: 120,
        style: { fillStyle: '#1E293B' },
        userData: {}
      }
    ]
  }

  const board = new MonitorBoard(container, drawing, noop, noop, noop)
  try {
    // 验证 viewer.spec.ts 单画布 DOM 契约不被破坏
    assert.equal(container.children.length, 1, '.dx-run-canvas 容器内必须保持单 canvas DOM 元素')

    const snapshot = {
      samples: {
        'p-flow': { value: 128.5, quality: 'good', ts: 1000 },
        'p-alarm': { value: true, quality: 'good', ts: 1000 }
      },
      history: {},
      alarms: [],
      sources: {},
      overrides: {}
    }

    // 启动潮流 + 告警闪烁，并触发 focusObjectById 启动 1600ms 定位脉冲波纹
    board.update(snapshot, true, 1)
    board.focusObjectById('breaker-1', 'feeder1', 'p-flow', 1.0, false)
    stepFrame(34)

    const baseAfterFirstFrame = board.baseRenderCount
    const overlayAfterFirstFrame = board.overlayRenderCount
    assert.ok(baseAfterFirstFrame >= 1)

    // 相机静止连续推进 45 帧（潮流粒子 + 呼吸闪烁 + 定位脉冲同时运行）：base 层重绘严格为 0
    for (let i = 0; i < 45; i++) {
      stepFrame(34)
    }
    assert.equal(
      board.baseRenderCount,
      baseAfterFirstFrame,
      '相机静止且仅潮流/脉冲/告警闪烁运行时，base 静态图元层必须 0 重绘'
    )
    assert.ok(
      board.overlayRenderCount >= overlayAfterFirstFrame + 40,
      `前景 overlay 应持续刷新，实际增量 ${board.overlayRenderCount - overlayAfterFirstFrame}`
    )

    // 页签切入后台：rAF 立即归零
    docTarget.hidden = true
    docTarget.dispatch('visibilitychange')
    assert.equal(rafQueue.size, 0, '切入后台后 MonitorBoard rAF 必须立即归零')
    docTarget.hidden = false
    docTarget.dispatch('visibilitychange')
    assert.ok(rafQueue.size >= 1, '切回前台自动恢复调度')
  } finally {
    docTarget.hidden = false
    board.destroy()
    assert.equal(rafQueue.size, 0)
  }
})

test('E-W2 NodeMapBoard 托管双画布与调度器：保持双 canvas DOM 契约、移动端动效层 DPR=1.5 封顶且静止期底图 0 重绘', () => {
  rafQueue.clear()
  docTarget.hidden = false
  const prevDpr = globalThis.window.devicePixelRatio
  const prevWidth = globalThis.window.innerWidth
  globalThis.window.devicePixelRatio = 3
  globalThis.window.innerWidth = 390

  const rawFixture = {
    name: '节点地图双层调度测试',
    synthetic: true,
    mapping: [
      { elementId: 'n_1', elementType: 'NODE', bizType: 'powerPlant', bizName: '江北燃机', extraInfo: { x: 100, y: 120, vl: '500', zn: '江北' } },
      { elementId: 'n_2', elementType: 'NODE', bizType: 'substation', bizName: '江南枢纽', extraInfo: { x: 460, y: 360, vl: '500', zn: '江南' } },
      { elementId: 'e_1', elementType: 'EDGE', bizType: 'line', bizName: '500kV江北江南线', extraInfo: { sn: 'n_1', en: 'n_2', vt: '500', td: { sp: 680, wv: -420 } } }
    ]
  }
  const dataset = parseGridDataset(rawFixture)
  const container = makeMockContainer(390, 804)
  const board = new NodeMapBoard(container, dataset, {
    onSelect: noop,
    onHover: noop,
    onZoomChange: noop
  })

  try {
    // 1. 保持 .dx-nodemap-stage canvas === 2 且手机端底图 DPR=3.0、动效层封顶 DPR=1.5
    assert.equal(container.children.length, 2)
    assert.equal(board.dpr, 3)
    assert.equal(board.overlayDpr, 1.5)
    assert.equal(board.motionCanvas, board.overlayCanvas)

    stepFrame(34)
    const baseBefore = board.baseRenderCount
    const overlayBefore = board.overlayRenderCount

    // 2. 相机静止推进 30 帧粒子潮流：底图 Path2D 合批层 0 重绘
    for (let i = 0; i < 30; i++) {
      stepFrame(34)
    }
    assert.equal(board.baseRenderCount, baseBefore, 'NodeMapBoard 相机静止期底图必须 0 重绘')
    assert.ok(board.overlayRenderCount >= overlayBefore + 25)

    // 3. 页签切入后台：rAF 立即归零
    docTarget.hidden = true
    docTarget.dispatch('visibilitychange')
    assert.equal(rafQueue.size, 0)
  } finally {
    docTarget.hidden = false
    globalThis.window.devicePixelRatio = prevDpr
    globalThis.window.innerWidth = prevWidth
    board.destroy()
    assert.equal(container.children.length, 0)
    assert.equal(rafQueue.size, 0)
  }
})

test('E-W2 R1 红队回归（Blocking-1）：告警停播/启播 + 变色框/进度条 + 同帧读数跳动零白洞，澄江 110kV 分闸失电 + 同帧电压跳动底图同步全绘', () => {
  rafQueue.clear()
  docTarget.hidden = false

  // 1. 告警闪烁开->关->开 + 变色框绿->红 + 进度条跳变 + 同帧文本读数跳动
  const container = makeMockContainer(1000, 700)
  const project = emptyProject('告警停播防白洞验收')
  project.entities.push({
    id: 'dev1',
    code: 'QF1',
    name: '馈线柜',
    kind: '断路器',
    location: '10kV室',
    voltage: '10 kV'
  })
  project.points.push(
    createPoint('dev1', 'sim', { id: 'p-alm', name: '告警', key: 'qf1.alm', type: 'boolean' }),
    createPoint('dev1', 'sim', { id: 'p-col', name: '状态', key: 'qf1.st', type: 'boolean' }),
    createPoint('dev1', 'sim', { id: 'p-bar', name: '负载', key: 'qf1.ld', low: 0, high: 100 }),
    createPoint('dev1', 'sim', { id: 'p-txt', name: '电流', key: 'qf1.i', unit: 'A', precision: 1 })
  )
  const drawing = {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Rect',
        uuid: 'alarm-box',
        name: '告警设备',
        position: [60, 80],
        width: 50,
        height: 50,
        style: { fillStyle: '#0EA5E9' },
        userData: {
          entityId: 'dev1',
          bindings: [createBinding('p-alm', 'blink', { when: 'on', variant: 'breathe', activeColor: '#F59E0B' })]
        }
      },
      {
        tag: 'Rect',
        uuid: 'color-box',
        name: '状态灯',
        position: [160, 80],
        width: 40,
        height: 40,
        style: { fillStyle: '#64748B' },
        userData: {
          entityId: 'dev1',
          bindings: [createBinding('p-col', 'color', { when: 'on', activeColor: '#22C55E', inactiveColor: '#EF4444' })]
        }
      },
      {
        tag: 'Rect',
        uuid: 'bar-box',
        name: '负载条',
        position: [240, 90],
        width: 100,
        height: 16,
        style: { fillStyle: '#1E293B' },
        userData: {
          entityId: 'dev1',
          widget: 'bar',
          bindings: [createBinding('p-bar', 'bar', { when: 'always', activeColor: '#38BDF8', inactiveColor: '#0F172A' })]
        }
      },
      {
        tag: 'Text',
        uuid: 'far-readout',
        name: '远处电流读数',
        position: [760, 520],
        text: '0.0 A',
        style: { fillStyle: '#0F172A', fontSize: 16 },
        userData: {
          entityId: 'dev1',
          bindings: [createBinding('p-txt', 'value', { when: 'always', prefix: 'I=' })]
        }
      }
    ]
  }

  let baseFills = []
  const origCreateEl = docTarget.createElement
  docTarget.createElement = tag => {
    const el = origCreateEl(tag)
    if (tag === 'canvas') {
      const ctx = el.getContext('2d')
      const origFillRect = ctx.fillRect
      ctx.fillRect = function (x, y, w, h) {
        baseFills.push({ target: el, fillStyle: this.fillStyle, x, y, w, h })
        return origFillRect.call(this, x, y, w, h)
      }
    }
    return el
  }

  const board = new MonitorBoard(container, drawing, noop, noop, noop)
  try {
    const baseCacheCanvas = board._overlaySurface.baseCacheCanvas

    // 帧 1：告警闪烁开启（托管至 overlay，底图缓存不应含 #0EA5E9）、状态灯绿 #22C55E、进度条 30%
    baseFills = []
    board.update(
      {
        samples: {
          'p-alm': { value: true, quality: 'good', ts: 100 },
          'p-col': { value: true, quality: 'good', ts: 100 },
          'p-bar': { value: 30, quality: 'good', ts: 100 },
          'p-txt': { value: 12.3, quality: 'good', ts: 100 }
        },
        history: {},
        alarms: [],
        sources: {},
        overrides: {}
      },
      true,
      1
    )
    stepFrame(34)
    assert.equal(baseFills.some(f => f.target === baseCacheCanvas && f.fillStyle === '#0EA5E9'), false)
    assert.equal(baseFills.some(f => f.target === baseCacheCanvas && f.fillStyle === '#22C55E'), true)

    // 帧 2：告警由开变关 + 变色框由绿变红 + 进度条 30->85 + 远处文本读数同帧跳动
    baseFills = []
    board.update(
      {
        samples: {
          'p-alm': { value: false, quality: 'good', ts: 200 },
          'p-col': { value: false, quality: 'good', ts: 200 },
          'p-bar': { value: 85, quality: 'good', ts: 200 },
          'p-txt': { value: 48.9, quality: 'good', ts: 200 }
        },
        history: {},
        alarms: [],
        sources: {},
        overrides: {}
      },
      true,
      1
    )
    stepFrame(34)
    assert.equal(board.lastPassWasPartial, false, '底图失效时严禁被同帧单个文本读数带入局部脏矩形裁切')
    assert.equal(baseFills.some(f => f.target === baseCacheCanvas && f.fillStyle === '#0EA5E9'), true, '告警停播后设备必须立即重绘回底图缓存，严禁留白洞')
    assert.equal(baseFills.some(f => f.target === baseCacheCanvas && f.fillStyle === '#EF4444'), true, '变色框必须同步更新为红色')
    assert.equal(baseFills.some(f => f.target === baseCacheCanvas && f.fillStyle === '#38BDF8' && Math.abs(f.w - 85) < 1e-3), true, '进度条宽度必须同步更新至 85')

    // 帧 3：告警由关再变开 + 同帧文本读数跳动 -> 底图缓存必须整屏清空重绘，不残留旧实心 #0EA5E9
    baseFills = []
    board.update(
      {
        samples: {
          'p-alm': { value: true, quality: 'good', ts: 300 },
          'p-col': { value: false, quality: 'good', ts: 300 },
          'p-bar': { value: 85, quality: 'good', ts: 300 },
          'p-txt': { value: 52.1, quality: 'good', ts: 300 }
        },
        history: {},
        alarms: [],
        sources: {},
        overrides: {}
      },
      true,
      1
    )
    stepFrame(34)
    assert.equal(board.lastPassWasPartial, false)
    assert.equal(baseFills.some(f => f.target === baseCacheCanvas && f.fillStyle === '#0EA5E9'), false, '告警重新开启时底图缓存不得残留旧实心设备像素')
  } finally {
    docTarget.createElement = origCreateEl
    board.destroy()
  }

  // 2. 澄江 110kV 断开进线开关引起拓扑失电 + 同帧电压读数跳动 -> 全部失电导线底图立即整屏重绘
  const cjContainer = makeMockContainer(1280, 800)
  const cjDrawing = normalizeDocument(chengjiangStation())
  const cjBoard = new MonitorBoard(cjContainer, cjDrawing, noop, noop, noop)
  try {
    const graph = buildTopologyGraph(cjDrawing.children, cjDrawing.project)
    const allClosedResult = evaluateEnergization(graph, sw => sw.defaultClosed)
    const initSamples = {}
    for (const pt of cjDrawing.project.points) {
      initSamples[pt.id] = { value: pt.type === 'boolean' ? true : 110.2, quality: 'good', ts: 100 }
    }
    cjBoard.setTopologySimulation(graph, allClosedResult)
    cjBoard.update({ samples: initSamples, history: {}, alarms: [], sources: {}, overrides: {} }, false, 1)
    stepFrame(34)

    // 找到 1 个原本合闸的进线断路器将其断开，同时修改数值测点触发同帧 Text 读数跳动
    const targetBreaker = [...graph.switches.values()].find(sw => sw.defaultClosed && sw.switchKind === 'breaker')
    assert.ok(targetBreaker)
    const trippedResult = evaluateEnergization(graph, sw => (sw.uuid === targetBreaker.uuid ? false : sw.defaultClosed))
    assert.ok(trippedResult.energizedCount < allClosedResult.energizedCount)

    const nextSamples = { ...initSamples }
    for (const pt of cjDrawing.project.points) {
      if (pt.type === 'number') {
        nextSamples[pt.id] = { value: 0.0, quality: 'good', ts: 200 }
        break
      }
    }
    cjBoard.setTopologySimulation(graph, trippedResult)
    cjBoard.update({ samples: nextSamples, history: {}, alarms: [], sources: {}, overrides: {} }, false, 1)
    stepFrame(34)
    assert.equal(cjBoard.lastPassWasPartial, false, '澄江拓扑失电 + 同帧读数跳动必须走整屏底图重绘')
  } finally {
    cjBoard.destroy()
    assert.equal(rafQueue.size, 0)
  }
})
