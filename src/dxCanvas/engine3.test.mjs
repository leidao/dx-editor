import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

const ts = createRequire(import.meta.url)('typescript')
const noop = () => {}

function makeTrackedTarget(extra = {}) {
  const listeners = new Map()
  return {
    ...extra,
    listeners,
    listenerCount() {
      let total = 0
      for (const set of listeners.values()) total += set.size
      return total
    },
    addEventListener(type, fn) {
      let set = listeners.get(type)
      if (!set) { set = new Set(); listeners.set(type, set) }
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
    font: '', fillStyle: '#000', strokeStyle: '#000', shadowColor: '', shadowBlur: 0,
    shadowOffsetX: 0, shadowOffsetY: 0, globalAlpha: 1, lineWidth: 1,
    textAlign: 'start', textBaseline: 'alphabetic',
    save: noop, restore: noop, scale: noop, translate: noop, rotate: noop,
    clearRect: noop, beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop,
    arc: noop, arcTo: noop, ellipse: noop, rect: noop, roundRect: noop, clip: noop,
    setLineDash: noop, fill: noop, stroke: noop, fillRect: noop, strokeRect: noop,
    fillText: noop, strokeText: noop, drawImage: noop,
    measureText: t => ({ width: Array.from(String(t)).length * 8 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop })
  }
}

function makeMockEl(w = 1200, h = 800) {
  const children = []
  const tracked = makeTrackedTarget({
    style: {}, dataset: {}, className: '', clientWidth: w, clientHeight: h, width: w, height: h,
    children, parentElement: null,
    classList: { add: noop, remove: noop, forEach: noop, contains: () => false },
    appendChild(c) { c.parentElement = tracked; children.push(c); return c },
    remove() {
      const arr = tracked.parentElement?.children
      const idx = arr ? arr.indexOf(tracked) : -1
      if (idx >= 0) arr.splice(idx, 1)
    },
    setAttribute: noop, removeAttribute: noop, setPointerCapture: noop,
    contains: () => true, closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h }),
    getContext: () => makeMockCtx()
  })
  return tracked
}

function walkFiles(dir, matchFn, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) walkFiles(p, matchFn, out)
    else if (matchFn(ent.name, p)) out.push(p)
  }
  return out
}

function resolveRelTs(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec)
  for (const cand of [base, `${base}.ts`, path.join(base, 'index.ts')]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
      return path.relative('.', cand).replace(/\\/g, '/')
    }
  }
  return null
}

let server, dx, editorMod, editorEventMod, dragCanvasMod, boardMod, docMod, cjMod, pagesMod
let rafQueue = []
let nowMs = 1000
let reducedMotion = false
const flushRaf = (advanceMs = 16.7) => {
  nowMs += advanceMs
  const batch = rafQueue.slice()
  rafQueue = []
  for (const fn of batch) fn?.(nowMs)
}

before(async () => {
  const storage = new Map()
  const origPerfNow = performance.now.bind(performance)
  performance.now = () => nowMs
  globalThis.__origPerfNow = origPerfNow

  const winTarget = makeTrackedTarget({
    devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900,
    localStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k)
    },
    matchMedia: q => ({
      matches: String(q).includes('prefers-reduced-motion') ? reducedMotion : false,
      addEventListener: noop, removeEventListener: noop
    }),
    getComputedStyle: el => ({
      position: el?.style?.position || 'static',
      display: el?.style?.display || 'block',
      getPropertyValue: () => ''
    })
  })
  globalThis.window = winTarget
  globalThis.localStorage = winTarget.localStorage
  globalThis.getComputedStyle = winTarget.getComputedStyle
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  globalThis.requestAnimationFrame = fn => { rafQueue.push(fn); return rafQueue.length }
  globalThis.cancelAnimationFrame = id => { if (rafQueue[id - 1]) rafQueue[id - 1] = null }
  globalThis.Image = class {
    src = ''; complete = true; naturalWidth = 48; naturalHeight = 48
    removeAttribute(k) { if (k === 'src') this.src = '' }
  }
  globalThis.document = makeTrackedTarget({
    hidden: false,
    activeElement: null,
    documentElement: { dataset: { theme: 'light' }, style: {} },
    fonts: { addEventListener: noop, removeEventListener: noop },
    createElement: () => makeMockEl()
  })

  server = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    plugins: [{
      name: 'ignore-scss', enforce: 'pre',
      resolveId: id => (id.endsWith('.scss') ? `\0scss:${id}.js` : null),
      load: id => (id.startsWith('\0scss:') ? 'export default ""' : null)
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  ;[dx, editorMod, editorEventMod, dragCanvasMod, boardMod, docMod, cjMod, pagesMod] = await Promise.all([
    '/src/dxCanvas/index.ts',
    '/src/dxEditor/index.ts',
    '/src/dxEditor/event/index.ts',
    '/src/dxEditor/tools/dragCanvas.ts',
    '/src/monitor/preview/board.ts',
    '/src/monitor/document.ts',
    '/src/monitor/chengjiang/drawing.ts',
    '/src/monitor/pages.ts'
  ].map(m => server.ssrLoadModule(m)))
})

after(async () => {
  if (globalThis.__origPerfNow) performance.now = globalThis.__origPerfNow
  await server?.close()
})

test('Engine-3 静态架构门禁：dxCanvas 0 循环依赖、同层图元 0 互引、单文件 <= 350 行、Object2D 0 顶层索引签名且拼写错误编译期直接拦截、全仓 0 原型篡改 / 0 Proxy / 0 原生 select', () => {
  const adj = new Map()
  for (const file of walkFiles('src/dxCanvas', n => n.endsWith('.ts'))) {
    const rel = path.relative('.', file).replace(/\\/g, '/')
    const raw = fs.readFileSync(file, 'utf8')
    const lineCount = raw.replace(/\r?\n$/, '').split(/\r?\n/).length
    assert.ok(lineCount <= 350, `${rel} 行数 ${lineCount} > 350`)

    if (rel.startsWith('src/dxCanvas/controls/')) {
      assert.equal(/querySelector|\.dx-/.test(raw), false, `${rel} 不得耦合任何业务 DOM 选择器或类名`)
    }

    const sf = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest, true)
    if (rel === 'src/dxCanvas/objects/Object2D.ts') {
      for (const st of sf.statements) {
        if (ts.isClassDeclaration(st) && st.name?.text === 'Object2D') {
          const hasIndexSig = st.members.some(m => ts.isIndexSignatureDeclaration(m))
          assert.equal(hasIndexSig, false, 'Object2D 类顶层严禁保留 [key: string]: any 索引签名')
        }
      }
    }

    const deps = new Set()
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
        const spec = st.moduleSpecifier.text, ic = st.importClause
        if (!spec.startsWith('.') || ic?.isTypeOnly) continue
        if (ic && !ic.name && ic.namedBindings && ts.isNamedImports(ic.namedBindings) &&
            ic.namedBindings.elements.length > 0 && ic.namedBindings.elements.every(e => e.isTypeOnly)) continue
        const target = resolveRelTs(file, spec); if (target) deps.add(target)
      } else if (ts.isExportDeclaration(st) && !st.isTypeOnly && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        const spec = st.moduleSpecifier.text
        if (!spec.startsWith('.')) continue
        if (st.exportClause && ts.isNamedExports(st.exportClause) &&
            st.exportClause.elements.length > 0 && st.exportClause.elements.every(e => e.isTypeOnly)) continue
        const target = resolveRelTs(file, spec); if (target) deps.add(target)
      }
    }
    adj.set(rel, [...deps])
  }

  const state = new Map(), stack = [], cycles = []
  const dfs = u => {
    state.set(u, 1); stack.push(u)
    for (const v of adj.get(u) ?? []) {
      if (!state.get(v)) dfs(v)
      else if (state.get(v) === 1) cycles.push([...stack.slice(stack.indexOf(v)), v])
    }
    stack.pop(); state.set(u, 2)
  }
  for (const k of adj.keys()) if (!state.get(k)) dfs(k)
  assert.equal(cycles.length, 0, `检测到循环依赖: ${JSON.stringify(cycles)}`)

  const prims = new Set(['Box.ts', 'Rect.ts', 'Ellipse.ts', 'Line.ts', 'Text.ts', 'Img.ts'].map(n => `src/dxCanvas/objects/${n}`))
  for (const p of prims) for (const d of adj.get(p) ?? []) assert.equal(prims.has(d), false, `同层图元互引: ${p} -> ${d}`)
  for (const d of adj.get('src/dxCanvas/objects/Group.ts') ?? []) assert.equal(prims.has(d), false, `Group 导入子类: ${d}`)

  const proxyHits = [], drawShapeHits = [], drawFrameHits = [], protoHits = [], nativeSelectHits = []
  for (const file of walkFiles('src', n => (n.endsWith('.ts') || n.endsWith('.tsx')) && !n.includes('.test.'))) {
    const rel = path.relative('.', file).replace(/\\/g, '/'), text = fs.readFileSync(file, 'utf8')
    if (/\bnew\s+Proxy\s*\(/.test(text)) proxyHits.push(rel)
    if (/\.drawShape\s*=/.test(text)) drawShapeHits.push(rel)
    if (/\.drawFrame\s*=/.test(text)) drawFrameHits.push(rel)
    if (/Object\.defineProperty\s*\([^,]*prototype\b/.test(text)) protoHits.push(rel)
    if (rel.endsWith('.tsx') && /<(?:select|datalist)\b/.test(text)) nativeSelectHits.push(rel)
  }
  assert.deepEqual(proxyHits, [])
  assert.deepEqual(drawShapeHits, [])
  assert.deepEqual(drawFrameHits, [])
  assert.deepEqual(protoHits, [])
  assert.deepEqual(nativeSelectHits, [])

  // 使用 TypeScript 真实编译器校验：Object2D 拼错属性名（pos / rot / widht）必须编译报错 TS2339，而 userData 开放字段正常放行
  const cfg = ts.readConfigFile('tsconfig.json', p => fs.readFileSync(p, 'utf8'))
  const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, path.resolve('.'))
  const probeFile = path.resolve('src/dxCanvas/__engine3_type_probe__.ts')
  const probeCode = `
    import { Rect, type Object2D } from './index'
    export function probe(node: Object2D, rect: Rect) {
      node.userData.customBizTag = 'ok'
      const a = node.pos
      const b = node.rot
      const c = rect.widht
      return [a, b, c]
    }
  `
  const baseHost = ts.createCompilerHost(parsed.options)
  const origGetSourceFile = baseHost.getSourceFile.bind(baseHost)
  baseHost.getSourceFile = (fileName, langVer, onError, shouldCreate) => {
    if (path.resolve(fileName) === probeFile) {
      return ts.createSourceFile(fileName, probeCode, langVer, true)
    }
    return origGetSourceFile(fileName, langVer, onError, shouldCreate)
  }
  baseHost.fileExists = f => path.resolve(f) === probeFile || ts.sys.fileExists(f)
  baseHost.readFile = f => (path.resolve(f) === probeFile ? probeCode : ts.sys.readFile(f))

  const prog = ts.createProgram([...parsed.fileNames, probeFile], { ...parsed.options, noEmit: true }, baseHost)
  const probeDiags = prog.getSemanticDiagnostics(prog.getSourceFile(probeFile))
  const missingProps = probeDiags
    .filter(d => d.code === 2339 || d.code === 2551)
    .map(d => ts.flattenDiagnosticMessageText(d.messageText, ' '))
  assert.equal(missingProps.length, 3, `期望拦截 pos/rot/widht 共 3 处拼写错误，实际: ${JSON.stringify(missingProps)}`)
  assert.ok(missingProps.some(m => m.includes("'pos'")))
  assert.ok(missingProps.some(m => m.includes("'rot'")))
  assert.ok(missingProps.some(m => m.includes("'widht'")))
})

test('ViewportController：双指世界锚点捏合、左手虎口占 isPrimary 防瘫痪、2指抬1指无缝续拖、桌面/触控分级阈值与 rAF 同步冲刷', () => {
  const { Camera, ViewportController, Vector2 } = dx
  const dom = makeMockEl(800, 600)
  const camera = new Camera()
  const scene = {
    camera,
    viewPort: { viewportWidth: 800, viewportHeight: 600 },
    getPageByClient: (cx, cy) => new Vector2(cx, cy),
    getWorldByPage: (px, py) => new Vector2((px + camera.position.x) / camera.zoom, (py + camera.position.y) / camera.zoom)
  }

  const taps = []
  let pinchStarts = 0
  const vp = new ViewportController(scene, {
    minZoom: 0.2,
    maxZoom: 5,
    desktopDragThreshold: 4,
    touchDragThreshold: 8,
    domElement: dom,
    hooks: {
      onTap: ev => taps.push([ev.pointerType, ev.clientX, ev.clientY]),
      onPinchStart: () => { pinchStarts++ }
    }
  })

  try {
    // 1. 分级阈值：桌面鼠标移动 3px (<4px) 为轻点，移动 5px (>=4px) 为平移；触控移动 7px (<=8px) 为轻点，移动 12px (>8px) 为平移
    vp.handlePointerDown({ pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 100, clientY: 100 })
    vp.handlePointerMove({ pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 103, clientY: 100 })
    vp.handlePointerUp({ pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 103, clientY: 100 })
    assert.equal(taps.length, 1)
    assert.deepEqual(camera.position.toArray(), [0, 0])

    vp.handlePointerDown({ pointerId: 2, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 100, clientY: 100 })
    vp.handlePointerMove({ pointerId: 2, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 105, clientY: 100 })
    vp.handlePointerUp({ pointerId: 2, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 105, clientY: 100 })
    assert.equal(taps.length, 1, '超过桌面 4px 阈值后抬起不得触发 tap')
    assert.deepEqual(camera.position.toArray(), [-5, 0])
    camera.position.set(0, 0)

    vp.handlePointerDown({ pointerId: 3, pointerType: 'touch', button: 0, isPrimary: false, clientX: 200, clientY: 200 })
    vp.handlePointerMove({ pointerId: 3, pointerType: 'touch', button: 0, isPrimary: false, clientX: 207, clientY: 200 })
    vp.handlePointerUp({ pointerId: 3, pointerType: 'touch', button: 0, isPrimary: false, clientX: 207, clientY: 200 })
    assert.equal(taps.length, 2, '触控 <=8px 抖动且 isPrimary=false 仍应正常触发 tap')
    assert.deepEqual(camera.position.toArray(), [0, 0])

    // 2. 左手虎口在画布外占走 isPrimary=true，右手两根非 primary 触点 (id=11,12, isPrimary=false) 双指捏合 + 第 3 指 (id=13) 擦碰抗干扰
    // 固定第 1 指在 (200, 300)，第 2 指从 (300, 300) 拉开到 (400, 300) => 间距 100->200 (zoom 1->2)，第 1 指对应的世界坐标 (200, 300) 必须严丝合缝钉在屏幕 (200, 300)
    vp.handlePointerDown({ pointerId: 11, pointerType: 'touch', button: 0, isPrimary: false, clientX: 200, clientY: 300 })
    vp.handlePointerDown({ pointerId: 12, pointerType: 'touch', button: 0, isPrimary: false, clientX: 300, clientY: 300 })
    assert.equal(pinchStarts, 1)

    // 第 3 指擦碰必须被安全忽略
    vp.handlePointerDown({ pointerId: 13, pointerType: 'touch', button: 0, isPrimary: false, clientX: 700, clientY: 500 })
    vp.handlePointerMove({ pointerId: 13, pointerType: 'touch', button: 0, isPrimary: false, clientX: 750, clientY: 520 })

    // 同一帧内连续多次 touch pointermove 仅排 1 次 rAF 合批
    vp.handlePointerMove({ pointerId: 12, pointerType: 'touch', button: 0, isPrimary: false, clientX: 350, clientY: 300 })
    vp.handlePointerMove({ pointerId: 12, pointerType: 'touch', button: 0, isPrimary: false, clientX: 400, clientY: 300 })
    assert.equal(camera.zoom, 1, 'rAF 冲刷前应合批挂起')
    flushRaf()

    assert.equal(camera.zoom, 2)
    // 世界坐标 (200, 300) 在屏幕上的位置 = world * zoom - camera.position = (400, 600) - (200, 300) = (200, 300)
    const stationaryScreenX = 200 * camera.zoom - camera.position.x
    const stationaryScreenY = 300 * camera.zoom - camera.position.y
    assert.ok(Math.abs(stationaryScreenX - 200) < 1e-6 && Math.abs(stationaryScreenY - 300) < 1e-6)

    // 3. 2 指抬 1 指（抬起第 2 指 id=12），剩余第 1 指 id=11 从 (200, 300) 向右下方平移 (+30, +20) 至 (230, 320)，零跳变且松手零误触 tap
    const posBeforeLift = camera.position.clone()
    vp.handlePointerUp({ pointerId: 12, pointerType: 'touch', button: 0, isPrimary: false, clientX: 400, clientY: 300 })
    assert.deepEqual(camera.position.toArray(), posBeforeLift.toArray(), '抬起单指瞬间相机坐标零跳变')

    vp.handlePointerMove({ pointerId: 11, pointerType: 'touch', button: 0, isPrimary: false, clientX: 230, clientY: 320 })
    // 未等 rAF 直接触发 pointerup，必须自动同步冲刷最后一帧位移
    vp.handlePointerUp({ pointerId: 11, pointerType: 'touch', button: 0, isPrimary: false, clientX: 230, clientY: 320 })
    assert.equal(camera.zoom, 2)
    assert.deepEqual(camera.position.toArray(), [posBeforeLift.x - 30, posBeforeLift.y - 20])
    assert.equal(taps.length, 2, '双指捏合续拖结束后抬起最后一指绝不能误触发 tap')
  } finally {
    vp.destroy()
  }
})

test('ViewportController：世界边界限位与撞边回拖零死区、非对称 fitBounds、flyTo 三次缓动与取消、Meta2d.js 19e15399 输入框聚焦防误滚缩放及 destroy 零泄漏', () => {
  const { Camera, ViewportController, Vector2 } = dx
  const dom = makeMockEl(800, 600)
  const baseWinListeners = globalThis.window.listenerCount()
  const baseDocListeners = globalThis.document.listenerCount()
  const baseDomListeners = dom.listenerCount()

  const camera = new Camera()
  const scene = {
    camera,
    viewPort: { viewportWidth: 800, viewportHeight: 600 },
    getPageByClient: (cx, cy) => new Vector2(cx, cy),
    getWorldByPage: (px, py) => new Vector2((px + camera.position.x) / camera.zoom, (py + camera.position.y) / camera.zoom)
  }

  const vp = new ViewportController(scene, {
    minZoom: 0.25,
    maxZoom: 4,
    windowPointerTracking: true,
    domElement: dom,
    clampWorldBounds: { minX: 0, minY: 0, maxX: 1000, maxY: 800 }
  })
  assert.equal(vp instanceof ViewportController, true, 'OrbitControler 薄兼容适配器必须继承 ViewportController')
  assert.equal('OrbitControler' in dx, false, 'OrbitControler 历史兼容类已彻底移除')
  assert.ok(globalThis.window.listenerCount() > baseWinListeners)
  assert.ok(dom.listenerCount() > baseDomListeners)

  try {
    // 1. 撞边限位与反向回拖第 1 像素零死区响应
    camera.zoom = 1
    camera.position.set(0, 0)
    vp.pointerdown({ clientX: 400, clientY: 300 })
    // 大幅向右拖动鼠标 (+2000px => 期望 camera.position.x 变小撞左边界并被限位截断)
    vp.pointermove({ clientX: 2400, clientY: 300 })
    const clampedLeftX = camera.position.x
    assert.ok(clampedLeftX > -600, `期望被世界左边界限位截断，实际 x=${clampedLeftX}`)
    // 立即反向往回拖 1px（clientX 从 2400 -> 2399），必须第 1 像素即刻响应 +1px，零死区粘滞！
    vp.pointermove({ clientX: 2399, clientY: 300 })
    assert.equal(camera.position.x, clampedLeftX + 1, '撞边后反向回拖第 1px 必须立即跟手响应，零死区')
    vp.pointerup()

    // 2. 四边非对称 FitPadding fitBounds：扣除左栏 200px、顶栏 60px、右栏 100px、底栏 40px 后，图元中心精准落于可用视口中心
    vp.setWorldBounds(null)
    vp.fitBounds(
      { minX: 100, minY: 200, maxX: 300, maxY: 300 },
      { padding: { top: 60, right: 100, bottom: 40, left: 200 }, maxZoom: 4 }
    )
    // 可用区宽 = 800 - 200 - 100 = 500，高 = 600 - 60 - 40 = 500；图元 200x100 => zoom = min(500/200, 500/100) = 2.5
    // 可用区中心 = (200 + 250, 60 + 250) = (450, 310)；图元世界中心 (200, 250)
    assert.equal(camera.zoom, 2.5)
    const centerScreen = new Vector2(200 * camera.zoom - camera.position.x, 250 * camera.zoom - camera.position.y)
    assert.deepEqual(centerScreen.toArray(), [450, 310])

    // 3. flyTo 平滑三次缓动与中途取消
    camera.zoom = 1
    camera.position.set(0, 0)
    let completed = 0
    vp.flyTo({ zoom: 2, x: 300, y: 200 }, { durationMs: 200, onComplete: () => { completed++ } })
    assert.equal(vp.isFlying, true)
    flushRaf(100) // t = 0.5 => ease = 1 - 0.5^3 = 0.875
    assert.ok(Math.abs(camera.zoom - 1.875) < 1e-6)
    assert.ok(Math.abs(camera.position.x - 262.5) < 1e-6)
    assert.equal(completed, 0)

    // 中途取消后推进 rAF 不再改变相机
    vp.cancelFly()
    assert.equal(vp.isFlying, false)
    flushRaf(150)
    assert.ok(Math.abs(camera.zoom - 1.875) < 1e-6)
    assert.equal(completed, 0)

    // 完整飞达终态 & prefers-reduced-motion 自动瞬移
    vp.flyTo({ zoom: 2, x: 300, y: 200 }, { durationMs: 100, onComplete: () => { completed++ } })
    flushRaf(120)
    assert.equal(camera.zoom, 2)
    assert.deepEqual(camera.position.toArray(), [300, 200])
    assert.equal(completed, 1)

    reducedMotion = true
    vp.flyTo({ zoom: 1.5, x: 80, y: 60 }, { durationMs: 400 })
    assert.equal(vp.isFlying, false)
    assert.equal(camera.zoom, 1.5)
    assert.deepEqual(camera.position.toArray(), [80, 60])
    reducedMotion = false

    // 4. Meta2d.js 19e15399 规则：当 <input> / <textarea> / <select> / [contenteditable] 聚焦时自动忽略滚轮缩放与键盘平移
    const snapZoom = camera.zoom
    const snapPos = camera.position.toArray()
    for (const activeMock of [
      { tagName: 'INPUT' },
      { tagName: 'TEXTAREA' },
      { tagName: 'SELECT' },
      { tagName: 'DIV', isContentEditable: true },
      { tagName: 'DIV', getAttribute: k => (k === 'contenteditable' ? 'true' : null) }
    ]) {
      globalThis.document.activeElement = activeMock
      let wheelPrevented = false
      const handledWheel = vp.handleWheel({
        deltaX: 30, deltaY: -120, deltaMode: 0, ctrlKey: true, clientX: 400, clientY: 300,
        preventDefault() { wheelPrevented = true }
      })
      assert.equal(handledWheel, false)
      assert.equal(wheelPrevented, false, '输入框聚焦时不得劫持原生滚轮 preventDefault')
      assert.equal(camera.zoom, snapZoom)
      assert.deepEqual(camera.position.toArray(), snapPos)

      const handledKey = vp.panByKey({ key: 'ArrowLeft', preventDefault: noop })
      assert.equal(handledKey, false)
      assert.deepEqual(camera.position.toArray(), snapPos)
    }

    // 焦点切回普通画布/非编辑元素后，滚轮指数缩放与键盘平移立即恢复正常
    globalThis.document.activeElement = { tagName: 'CANVAS' }
    assert.equal(vp.handleWheel({ deltaX: 0, deltaY: -100, deltaMode: 0, ctrlKey: false, clientX: 400, clientY: 300, preventDefault: noop }), true)
    assert.ok(camera.zoom > snapZoom)
    const beforeKeyX = camera.position.x
    assert.equal(vp.panByKey({ key: 'ArrowRight', preventDefault: noop }, 50), true)
    assert.equal(camera.position.x, beforeKeyX + 50)
  } finally {
    globalThis.document.activeElement = null
    reducedMotion = false
    vp.destroy()
  }

  // 5. destroy() 后监听器 100% 彻底释放，零残留
  assert.equal(dom.listenerCount(), baseDomListeners)
  assert.equal(globalThis.window.listenerCount(), baseWinListeners)
  assert.equal(globalThis.document.listenerCount(), baseDocListeners)
})

test('强类型 NodeUserData + getSymbolPorts / setSymbolPorts 封装、Schema v2 toJSON() 字节级零漂移与静态编辑工具注册表零原型污染', () => {
  const { Scene, Img, Text, Box, Rect, Line, Creator, getSymbolPorts, setSymbolPorts } = dx
  const { EditorView } = editorMod
  const { MonitorBoard } = boardMod

  // 1. getSymbolPorts / setSymbolPorts 读写封装与持久化字段 userData.ellipseData 100% 字节级对齐
  assert.deepEqual(getSymbolPorts(null), [])
  assert.deepEqual(getSymbolPorts(undefined), [])
  const sym = new Img({ name: '断路器', position: [20, 40], size: [36, 58], src: 'data:image/svg+xml,a', userData: { portSize: [36, 58] } })
  assert.deepEqual(getSymbolPorts(sym), [])

  const inputPorts = [
    { x: 18, y: 0, name: '进线端', dir: 'up' },
    { x: 18, y: 58, name: undefined, dir: undefined }
  ]
  setSymbolPorts(sym, inputPorts)
  inputPorts[0].x = 999
  assert.equal(getSymbolPorts(sym)[0].x, 18, 'setSymbolPorts 必须防御外部入参原地变异')
  assert.deepStrictEqual(sym.toJSON().userData, {
    portSize: [36, 58],
    ellipseData: [
      { x: 18, y: 0, name: '进线端', dir: 'up' },
      { x: 18, y: 58 }
    ]
  })

  setSymbolPorts(sym, null)
  assert.equal('ellipseData' in sym.toJSON().userData, false, '清空端口时不得残留 ellipseData: undefined 脏键')

  // 2. 静态编辑工具注册表替代 Object.defineProperty 原型链篡改
  const editorHost = makeMockEl(1200, 800)
  const editor = new EditorView({ container: editorHost, requestDiscard: async () => true })
  const board = new MonitorBoard(makeMockEl(1200, 800), docMod.normalizeDocument(cjMod.chengjiangStation()), noop, noop, noop)
  try {
    assert.equal(Object.hasOwn(Img.prototype, 'editOuter'), false, '严禁在 Img.prototype 上篡改注入 editOuter')
    assert.equal(Object.hasOwn(Text.prototype, 'editInner'), false, '严禁在 Text.prototype 上篡改注入 editInner')
    assert.equal(Object.hasOwn(Box.prototype, 'editInner'), false, '严禁在 Box.prototype 上篡改注入 editInner')

    assert.equal(new Img().editOuter, 'ImgEditOuter')
    assert.equal(new Img().editInner, 'EditTool')
    assert.equal(new Text().editInner, 'TextEditInner')
    assert.equal(new Box().editInner, 'BoxEditInner')
    assert.equal(new Rect().editOuter, 'EditTool')
    assert.equal(new Line().editOuter, 'EditTool')

    class CustomDerivedImg extends Img {
      get tag() { return 'CustomDerivedImg' }
    }
    const derived = new CustomDerivedImg()
    assert.equal(derived.editOuter, 'ImgEditOuter', '未单独注册的子类应沿继承链自动复用父类编辑工具')
    CustomDerivedImg.setEditOuter('CustomImgOuter')
    assert.equal(derived.editOuter, 'CustomImgOuter')
    assert.equal(new Img().editOuter, 'ImgEditOuter', '子类注册不得污染父类注册表')
    assert.equal(Object.hasOwn(CustomDerivedImg.prototype, 'editOuter'), false)
  } finally {
    board.destroy()
    editor.destroy()
  }

  // 3. 澄江 110kV 与东港多页示范工程全树反序列化 -> 渲染 -> toJSON() 字节级零漂移
  const cjDoc = docMod.normalizeDocument(cjMod.chengjiangStation())
  const dgPages = pagesMod.getAllDrawingPages(docMod.normalizeDocument(pagesMod.buildDemoMultiPageDrawing()))
  for (const rawChildren of [cjDoc.children, dgPages[0].children, dgPages[1].children]) {
    const s1 = new Scene({ container: makeMockEl(1440, 900) })
    const s2 = new Scene({ container: makeMockEl(1440, 900) })
    try {
      s1.add(...rawChildren.map(it => Creator.get(it.tag).one(it)))
      s1.drawFrame()
      const snap1 = JSON.stringify(s1.children.map(n => n.toJSON()))
      s2.add(...JSON.parse(snap1).map(it => Creator.get(it.tag).one(it)))
      s2.drawFrame()
      const snap2 = JSON.stringify(s2.children.map(n => n.toJSON()))
      assert.equal(snap2, snap1, 'Schema v2 往返序列化 JSON 必须字节级 100% 零漂移')
    } finally {
      s1.destroy()
      s2.destroy()
    }
  }
})

test('第 1 轮红队复审回归：ToolDragCanvas 桌面/触控透传不与 panning 冲突、触控短按 lostpointercapture 零误触 tap 且双指失捕正常续拖、异常取消直接丢弃挂起触控位移', () => {
  const { Camera, ViewportController, Vector2 } = dx
  const { EditorView } = editorMod
  const { DragEvent, PointerEvent: EditorPointerEvent } = editorEventMod
  const ToolDragCanvas = dragCanvasMod.default

  // 1 & 2. EditorView + ToolDragCanvas 桌面拖动 60px 松手零误发 TAP，触控拖动松手不锁死编辑器且光标/滚轮/点击全正常
  const editorHost = makeMockEl(1200, 800)
  const editor = new EditorView({ container: editorHost, requestDiscard: async () => true })
  try {
    editor.tool.register(new ToolDragCanvas(editor))
    editor.tool.setActiveTool('dragCanvas')
    assert.equal(editor.cursor.getCursor(), 'grab')

    let dragStarts = 0
    let dragMoves = 0
    let dragEnds = 0
    let tapCount = 0
    let downCount = 0
    let upCount = 0
    editor.addEventListener(DragEvent.START, () => { dragStarts++ })
    editor.addEventListener(DragEvent.DRAG, () => { dragMoves++ })
    editor.addEventListener(DragEvent.END, () => { dragEnds++ })
    editor.addEventListener(EditorPointerEvent.TAP, () => { tapCount++ })
    editor.addEventListener(EditorPointerEvent.DOWN, () => { downCount++ })
    editor.addEventListener(EditorPointerEvent.UP, () => { upCount++ })

    const mkPt = (id, type, cx, cy, ts = 100) => ({
      pointerId: id,
      pointerType: type,
      isPrimary: true,
      button: 0,
      clientX: cx,
      clientY: cy,
      x: cx,
      y: cy,
      timeStamp: ts,
      target: editor.domElement
    })

    // (1) 桌面端在抓手工具下拖动 60px 松手：正常派发 DRAG，0 次误发 TAP，editor.downing === false
    editor.camera.zoom = 1
    editor.camera.position.set(0, 0)
    editor.onPointerdown(mkPt(1, 'mouse', 100, 100, 10))
    assert.equal(editor.downing, true)
    assert.equal(editor.cursor.getCursor(), 'grabbing')
    editor.onPointermove(mkPt(1, 'mouse', 120, 100, 20))
    editor.onPointermove(mkPt(1, 'mouse', 160, 100, 30))
    editor.onPointerup(mkPt(1, 'mouse', 160, 100, 40))

    assert.equal(dragStarts, 1)
    assert.ok(dragMoves >= 1, '桌面抓手拖动必须派发 DragEvent.DRAG')
    assert.equal(dragEnds, 1)
    assert.equal(tapCount, 0, '桌面抓手拖动 60px 松手不得误派发 TAP')
    assert.equal(editor.downing, false)
    assert.equal(editor.cursor.getCursor(), 'grab')
    assert.equal(editor.camera.position.x, -60)

    // (2) 触控端在抓手工具下拖动松手：editor.downing 复位为 false、光标复位为 grab，后续滚轮缩放与鼠标左键点击均 100% 正常工作
    editor.camera.position.set(0, 0)
    editor.onPointerdown(mkPt(2, 'touch', 200, 200, 100))
    assert.equal(editor.downing, true)
    assert.equal(editor.cursor.getCursor(), 'grabbing')
    editor.onPointermove(mkPt(2, 'touch', 230, 200, 116))
    flushRaf()
    editor.onPointermove(mkPt(2, 'touch', 280, 200, 132))
    editor.onPointerup(mkPt(2, 'touch', 280, 200, 148))

    assert.equal(editor.downing, false, '触控抓手松手后 editor.downing 必须复位为 false')
    assert.equal(editor.orbitControler.panning, false)
    assert.equal(editor.cursor.getCursor(), 'grab', '触控抓手松手后光标必须从 grabbing 复位为 grab')
    assert.equal(tapCount, 0, '触控抓手拖动松手不得误派发 TAP')
    assert.equal(editor.camera.position.x, -80)

    const zoomBeforeWheel = editor.camera.zoom
    const wheelOk = editor.orbitControler.handleWheel({
      deltaX: 0,
      deltaY: -120,
      deltaMode: 0,
      ctrlKey: true,
      clientX: 400,
      clientY: 300,
      preventDefault: noop
    })
    assert.equal(wheelOk, true, '触控抓手松手后滚轮缩放必须正常工作')
    assert.ok(editor.camera.zoom > zoomBeforeWheel)

    const downsBeforeClick = downCount
    const upsBeforeClick = upCount
    editor.onPointerdown(mkPt(3, 'mouse', 300, 300, 300))
    editor.onPointerup(mkPt(3, 'mouse', 300, 300, 320))
    assert.equal(downCount, downsBeforeClick + 1, '触控抓手松手后鼠标左键按下必须正常响应')
    assert.equal(upCount, upsBeforeClick + 1, '触控抓手松手后鼠标左键抬起必须正常响应')
    assert.equal(tapCount, 1, '触控抓手松手后鼠标原地点击应正常触发 TAP')
    assert.equal(editor.downing, false)
  } finally {
    editor.destroy()
  }

  // 3 & 4. 触控单指短按 lostpointercapture 零误触 tap + 双指失捕单指续拖 + pointercancel/window.blur 丢弃挂起触控位移
  const dom = makeMockEl(800, 600)
  const camera = new Camera()
  const scene = {
    camera,
    viewPort: { viewportWidth: 800, viewportHeight: 600 },
    getPageByClient: (cx, cy) => new Vector2(cx, cy),
    getWorldByPage: (px, py) => new Vector2((px + camera.position.x) / camera.zoom, (py + camera.position.y) / camera.zoom)
  }

  let mode = 'pan'
  let taps = 0
  let passthroughMoves = 0
  let passthroughUps = 0
  let aborts = 0
  let cameraMoves = 0
  const vp = new ViewportController(scene, {
    minZoom: 0.2,
    maxZoom: 5,
    touchDragThreshold: 8,
    windowPointerTracking: true,
    domElement: dom,
    hooks: {
      classifyPointerDown: () => mode,
      onTap: () => { taps++ },
      onPassthroughMove: () => { passthroughMoves++ },
      onPassthroughUp: () => { passthroughUps++ },
      onAbortSinglePointer: () => { aborts++ }
    }
  })
  vp.addEventListener('change', () => { cameraMoves++ })

  try {
    // (3a) 触控单指短按（移动 5px <= 8px）触发 lostpointercapture：0 次 onTap，hasActivePointers === false
    vp.handlePointerDown({ pointerId: 31, pointerType: 'touch', button: 0, isPrimary: true, clientX: 200, clientY: 200 })
    vp.handlePointerMove({ pointerId: 31, pointerType: 'touch', button: 0, isPrimary: true, clientX: 205, clientY: 200 })
    flushRaf()
    dom.dispatch('lostpointercapture', { pointerId: 31, pointerType: 'touch', clientX: 205, clientY: 200 })
    assert.equal(taps, 0, '触控单指短按失捕绝不能误触发 onTap')
    assert.equal(aborts, 1)
    assert.equal(vp.hasActivePointers, false)
    assert.equal(vp.isGestureActive, false)

    // 单指 passthrough 模式下触发 lostpointercapture 同样走取消而非 onPassthroughUp
    mode = 'passthrough'
    vp.handlePointerDown({ pointerId: 32, pointerType: 'touch', button: 0, isPrimary: true, clientX: 200, clientY: 200 })
    dom.dispatch('lostpointercapture', { pointerId: 32, pointerType: 'touch', clientX: 202, clientY: 200 })
    assert.equal(passthroughUps, 0, '触控单指 passthrough 失捕绝不能误触发 onPassthroughUp')
    assert.equal(aborts, 2)
    assert.equal(vp.hasActivePointers, false)
    mode = 'pan'

    // (3b) 双指捏合中途 1 指触发 lostpointercapture：平滑切回剩余单指续拖，无跳变且松手 0 误触 onTap
    camera.zoom = 1
    camera.position.set(0, 0)
    vp.handlePointerDown({ pointerId: 41, pointerType: 'touch', button: 0, isPrimary: true, clientX: 200, clientY: 300 })
    vp.handlePointerDown({ pointerId: 42, pointerType: 'touch', button: 0, isPrimary: false, clientX: 300, clientY: 300 })
    vp.handlePointerMove({ pointerId: 42, pointerType: 'touch', button: 0, isPrimary: false, clientX: 400, clientY: 300 })
    flushRaf()
    assert.equal(camera.zoom, 2)
    const posBeforeLost = camera.position.clone()

    dom.dispatch('lostpointercapture', { pointerId: 42, pointerType: 'touch', clientX: 400, clientY: 300 })
    assert.equal(vp.hasActivePointers, true, '双指中 1 指失捕后剩余 1 指应继续保持活跃平移')
    assert.deepEqual(camera.position.toArray(), posBeforeLost.toArray(), '失捕切换单指瞬间相机零跳变')

    vp.handlePointerMove({ pointerId: 41, pointerType: 'touch', button: 0, isPrimary: true, clientX: 240, clientY: 325 })
    vp.handlePointerUp({ pointerId: 41, pointerType: 'touch', button: 0, isPrimary: true, clientX: 240, clientY: 325 })
    assert.deepEqual(camera.position.toArray(), [posBeforeLost.x - 40, posBeforeLost.y - 25])
    assert.equal(taps, 0)
    assert.equal(vp.hasActivePointers, false)

    // (4) 触控挂起 pendingTouchMoves 状态下触发 pointercancel / window.blur：挂起位移直接丢弃（0 次提交给相机或 onPassthroughMove）
    camera.zoom = 1
    camera.position.set(0, 0)
    cameraMoves = 0
    vp.handlePointerDown({ pointerId: 51, pointerType: 'touch', button: 0, isPrimary: true, clientX: 100, clientY: 100 })
    vp.handlePointerMove({ pointerId: 51, pointerType: 'touch', button: 0, isPrimary: true, clientX: 180, clientY: 160 })
    assert.equal(cameraMoves, 0, 'rAF 触发前触控位移处于挂起队列')
    vp.handlePointerCancel({ pointerId: 51, pointerType: 'touch' })
    flushRaf()
    assert.equal(cameraMoves, 0, 'pointercancel 必须直接丢弃挂起触控位移，0 次提交给相机')
    assert.deepEqual(camera.position.toArray(), [0, 0])
    assert.equal(vp.hasActivePointers, false)

    vp.handlePointerDown({ pointerId: 52, pointerType: 'touch', button: 0, isPrimary: true, clientX: 100, clientY: 100 })
    vp.handlePointerMove({ pointerId: 52, pointerType: 'touch', button: 0, isPrimary: true, clientX: 190, clientY: 170 })
    globalThis.window.dispatch('blur')
    flushRaf()
    assert.equal(cameraMoves, 0, 'window.blur 必须直接丢弃挂起触控位移，0 次提交给相机')
    assert.deepEqual(camera.position.toArray(), [0, 0])
    assert.equal(vp.hasActivePointers, false)

    mode = 'passthrough'
    passthroughMoves = 0
    passthroughUps = 0
    vp.handlePointerDown({ pointerId: 53, pointerType: 'touch', button: 0, isPrimary: true, clientX: 100, clientY: 100 })
    vp.handlePointerMove({ pointerId: 53, pointerType: 'touch', button: 0, isPrimary: true, clientX: 180, clientY: 160 })
    vp.handlePointerCancel({ pointerId: 53, pointerType: 'touch' })
    flushRaf()
    assert.equal(passthroughMoves, 0, 'pointercancel 必须丢弃挂起触控位移，0 次触发 onPassthroughMove')
    assert.equal(passthroughUps, 0)

    vp.handlePointerDown({ pointerId: 54, pointerType: 'touch', button: 0, isPrimary: true, clientX: 100, clientY: 100 })
    vp.handlePointerMove({ pointerId: 54, pointerType: 'touch', button: 0, isPrimary: true, clientX: 180, clientY: 160 })
    globalThis.window.dispatch('blur')
    flushRaf()
    assert.equal(passthroughMoves, 0, 'window.blur 必须丢弃挂起触控位移，0 次触发 onPassthroughMove')
    assert.equal(passthroughUps, 0)
  } finally {
    vp.destroy()
  }
})
