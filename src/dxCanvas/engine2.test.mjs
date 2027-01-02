import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

const ts = createRequire(import.meta.url)('typescript')
const noop = () => {}

function makeRecordingCtx(log) {
  return {
    font: '', fillStyle: '#000', strokeStyle: '#000', shadowColor: '', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
    globalAlpha: 1, globalCompositeOperation: 'source-over', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
    miterLimit: 10, lineDashOffset: 0, textAlign: 'start', textBaseline: 'alphabetic',
    save() { log?.push(['save']) }, restore() { log?.push(['restore']) },
    scale(x, y) { log?.push(['scale', x, y]) },
    translate(x, y) { log?.push(['translate', Number(x.toFixed(3)), Number(y.toFixed(3))]) },
    rotate(r) { if (r) log?.push(['rotate', Number(r.toFixed(4))]) },
    clearRect: noop, beginPath: noop, closePath: noop, arcTo: noop, ellipse: noop, roundRect: noop, clip: noop,
    moveTo(x, y) { log?.push(['M', Math.round(x), Math.round(y)]) },
    lineTo(x, y) { log?.push(['L', Math.round(x), Math.round(y)]) },
    arc(x, y, r) { log?.push(['arc', Math.round(x) || 0, Math.round(y) || 0, Number(r.toFixed(2)), typeof this.fillStyle === 'string' ? this.fillStyle : '[grad]', typeof this.strokeStyle === 'string' ? this.strokeStyle : '[grad]']) },
    rect(x, y, w, h) { log?.push(['rect', Math.round(x), Math.round(y), Math.round(w), Math.round(h)]) },
    setLineDash(d) { if (d?.length) log?.push(['dash', ...d]) },
    fill() { log?.push(['fill', typeof this.fillStyle === 'string' ? this.fillStyle : '[grad]', Number(this.globalAlpha.toFixed(3))]) },
    stroke() { log?.push(['stroke', typeof this.strokeStyle === 'string' ? this.strokeStyle : '[grad]', Number(this.lineWidth.toFixed(2)), Number(this.globalAlpha.toFixed(3))]) },
    fillRect(x, y, w, h) { log?.push(['fillRect', this.fillStyle, Math.round(x), Math.round(y), Math.round(w), Math.round(h)]) },
    strokeRect(x, y, w, h) { log?.push(['strokeRect', this.strokeStyle, Number(x.toFixed(1)), Number(y.toFixed(1)), Math.round(w), Math.round(h)]) },
    fillText(t, x, y) { log?.push(['fillText', this.fillStyle, String(t), Math.round(x), Math.round(y)]) },
    strokeText(t) { log?.push(['strokeText', this.strokeStyle, String(t)]) },
    drawImage(_src, ...args) { log?.push(['drawImage', args.map(n => Math.round(n)), Number(this.globalAlpha.toFixed(3))]) },
    measureText(t) { return { width: Array.from(String(t)).length * 8 } },
    createLinearGradient() { return { addColorStop(off, c) { log?.push(['stop', off, c]) } } },
    createRadialGradient() { return { addColorStop: noop } }
  }
}

function makeMockEl(w = 1440, h = 900) {
  const children = []
  const el = {
    style: {}, dataset: {}, className: '', clientWidth: w, clientHeight: h, width: w, height: h, children, parentElement: null,
    classList: { add: noop, remove: noop, forEach: noop, contains: () => false },
    appendChild(c) { c.parentElement = el; children.push(c); return c },
    remove() { const arr = el.parentElement?.children; const idx = arr ? arr.indexOf(el) : -1; if (idx >= 0) arr.splice(idx, 1) },
    setAttribute: noop, removeAttribute: noop, addEventListener: noop, removeEventListener: noop,
    contains: () => true, closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h }),
    getContext: () => makeRecordingCtx()
  }
  return el
}

function walkFiles(dir, matchFn, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) walkFiles(p, matchFn, out); else if (matchFn(ent.name, p)) out.push(p)
  }
  return out
}

function resolveRelTs(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec)
  for (const cand of [base, `${base}.ts`, path.join(base, 'index.ts')])
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return path.relative('.', cand).replace(/\\/g, '/')
  return null
}

let server, dx, adapterMod, editorMod, presMod, boardMod, docMod, cjMod, pagesMod, modelMod
let rafQueue = []
const flushRaf = () => { const b = rafQueue.slice(); rafQueue = []; for (const fn of b) fn?.(16.7) }

before(async () => {
  const storage = new Map()
  globalThis.window = {
    devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900,
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) },
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    addEventListener: noop, removeEventListener: noop,
    getComputedStyle: el => ({ position: el?.style?.position || 'static', display: el?.style?.display || 'block', getPropertyValue: () => '' })
  }
  globalThis.localStorage = globalThis.window.localStorage
  globalThis.getComputedStyle = globalThis.window.getComputedStyle
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  globalThis.requestAnimationFrame = fn => { rafQueue.push(fn); return rafQueue.length }
  globalThis.cancelAnimationFrame = id => { if (rafQueue[id - 1]) rafQueue[id - 1] = null }
  globalThis.Image = class { src = ''; complete = true; naturalWidth = 48; naturalHeight = 48; removeAttribute(k) { if (k === 'src') this.src = '' } }
  globalThis.document = {
    hidden: false, documentElement: { dataset: { theme: 'light' }, style: {} },
    fonts: { addEventListener: noop, removeEventListener: noop },
    createElement: () => makeMockEl(), addEventListener: noop, removeEventListener: noop
  }
  server = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    plugins: [{ name: 'ignore-scss', enforce: 'pre', resolveId: id => (id.endsWith('.scss') ? `\0scss:${id}.js` : null), load: id => (id.startsWith('\0scss:') ? 'export default ""' : null) }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }
  })
  ;[dx, adapterMod, editorMod, presMod, boardMod, docMod, cjMod, pagesMod, modelMod] = await Promise.all([
    '/src/dxCanvas/index.ts', '/src/dxEditor/canvasThemeAdapter.ts', '/src/dxEditor/index.ts',
    '/src/monitor/preview/presentation.ts', '/src/monitor/preview/board.ts', '/src/monitor/document.ts',
    '/src/monitor/chengjiang/drawing.ts', '/src/monitor/pages.ts', '/src/monitor/model.ts'
  ].map(m => server.ssrLoadModule(m)))
})

after(async () => { adapterMod?.clearSvgRasterCache?.(); await server?.close() })

test('Engine-2 静态门禁：dxCanvas 0 循环依赖、同层图元 0 互引、单文件 <= 350 行，且全仓生产源码 0 new Proxy / 0 .drawShape= / 0 .drawFrame=', () => {
  const adj = new Map()
  for (const file of walkFiles('src/dxCanvas', n => n.endsWith('.ts'))) {
    const rel = path.relative('.', file).replace(/\\/g, '/'), raw = fs.readFileSync(file, 'utf8')
    const lineCount = raw.replace(/\r?\n$/, '').split(/\r?\n/).length
    assert.ok(lineCount <= 350, `${rel} 行数 ${lineCount} > 350`)
    const sf = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest, true), deps = new Set()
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
    for (const v of adj.get(u) ?? []) { if (!state.get(v)) dfs(v); else if (state.get(v) === 1) cycles.push([...stack.slice(stack.indexOf(v)), v]) }
    stack.pop(); state.set(u, 2)
  }
  for (const k of adj.keys()) if (!state.get(k)) dfs(k)
  assert.equal(cycles.length, 0, `存在循环依赖: ${JSON.stringify(cycles)}`)
  const prims = new Set(['Box.ts', 'rect.ts', 'Ellipse.ts', 'Line.ts', 'Text.ts', 'Img.ts'].map(n => `src/dxCanvas/objects/${n}`))
  for (const p of prims) for (const d of adj.get(p) ?? []) assert.equal(prims.has(d), false, `同层图元互引: ${p} -> ${d}`)
  for (const d of adj.get('src/dxCanvas/objects/Group.ts') ?? []) assert.equal(prims.has(d), false, `Group 导入子类: ${d}`)

  const proxyHits = [], drawShapeHits = [], drawFrameHits = [], treeRenderHits = []
  for (const file of walkFiles('src', n => (n.endsWith('.ts') || n.endsWith('.tsx')) && !n.includes('.test.'))) {
    const rel = path.relative('.', file).replace(/\\/g, '/'), text = fs.readFileSync(file, 'utf8')
    if (/\bnew\s+Proxy\s*\(/.test(text)) proxyHits.push(rel)
    if (/\.drawShape\s*=/.test(text)) drawShapeHits.push(rel)
    if (/\.drawFrame\s*=/.test(text)) drawFrameHits.push(rel)
    if (/this\.tree\.render\s*=/.test(text)) treeRenderHits.push(rel)
  }
  assert.deepEqual(proxyHits, []); assert.deepEqual(drawShapeHits, []); assert.deepEqual(drawFrameHits, []); assert.deepEqual(treeRenderHits, [])
})

test('Engine-2 ThemePaletteService + themeVersion 节点缓存与澄江/东港 Schema v2 toJSON() 字节级零漂移', () => {
  const { Scene, Rect, Box, Line, Ellipse, Text, Creator } = dx
  const { resolveCanvasThemeProfile, createThemeColorResolver, installSceneThemeAdapter } = adapterMod
  const log = [], scene = new Scene({ container: makeMockEl(1200, 800) })
  scene.ctx = makeRecordingCtx(log)
  try {
    const dynamicRect = new Rect({ position: [10, 10], width: 16, height: 16, style: { fillStyle: '#102740', strokeStyle: '#25415D', lineWidth: 1.5 } })
    scene.add(
      dynamicRect,
      new Rect({ position: [10, 140], width: 200, height: 100, style: { fillStyle: '#102740', strokeStyle: '#25415D', lineWidth: 1.5 } }),
      new Rect({ position: [40, 10], width: 120, height: 32, style: { fillStyle: '#34536F' }, userData: { widget: 'bar' } }),
      new Rect({ position: [40, 50], width: 60, height: 40, style: { fillStyle: '#FF8082' }, userData: { colorRole: 'accent' } }),
      new Box({ position: [240, 20], padding: [8, 6], style: { fillStyle: '#102740', strokeStyle: '#25415D' } }).add(
        new Text({ text: '主变', style: { fillStyle: '#EFF7FF', fontSize: 14 } })
      ),
      new Line({ position: [0, 100], points: [[0, 0], [100, 0]], style: { strokeStyle: '#FF8082', lineWidth: 3 } }),
      new Ellipse({ position: [100, 100], width: 8, height: 8, style: { fillStyle: '#EFF7FF' }, userData: { junction: true } })
    )
    let mapCalls = 0
    const lightBase = createThemeColorResolver(resolveCanvasThemeProfile('#0C1D31', 'light', true))
    const instrumentedLight = { ...lightBase, mapColor(c, role) { mapCalls++; return lightBase.mapColor(c, role) } }
    scene.themePalette.setResolver(instrumentedLight)
    const v1 = scene.themeVersion; assert.ok(v1 >= 1)

    scene.drawFrame()
    assert.ok(mapCalls > 0)
    // 16×16 无元数据小方块走 ink 高对比深墨 #162423；200×100 大卡片走 surface 暖宣纸 #FBF9F4
    assert.equal(log.some(op => op[0] === 'fillRect' && op[1] === '#162423' && op[4] === 16), true)
    assert.equal(log.some(op => op[0] === 'fillRect' && op[1] === '#FBF9F4' && op[4] === 200), true)
    assert.equal(log.some(op => op[0] === 'fillRect' && op[1] === '#DCD6C8' && op[5] === 32), true)
    assert.equal(log.some(op => op[0] === 'fill' && op[1] === '#162423'), true)

    mapCalls = 0
    scene.themePalette.setResolver(instrumentedLight)
    assert.equal(scene.themeVersion, v1)
    scene.drawFrame(); scene.drawFrame()
    assert.equal(mapCalls, 0, '同 themeVersion 连续帧必须 0 次重复计算颜色')

    // 同 themeVersion 下将 16×16 小方块动态拉大为 180×90 大卡片再缩回 16×16，不得命中旧尺寸角色缓存
    log.length = 0
    dynamicRect.setRect(180, 90)
    scene.drawFrame()
    assert.equal(log.some(op => op[0] === 'fillRect' && op[1] === '#FBF9F4' && op[4] === 180 && op[5] === 90), true)
    assert.equal(log.some(op => op[0] === 'strokeRect' && op[1] === 'rgba(27, 46, 44, 0.18)' && op[4] === 180), true)
    log.length = 0
    dynamicRect.setRect(16, 16)
    scene.drawFrame()
    assert.equal(log.some(op => op[0] === 'fillRect' && op[1] === '#162423' && op[4] === 16 && op[5] === 16), true)
    assert.equal(log.some(op => op[0] === 'strokeRect' && op[1] === '#526A66' && op[4] === 16), true)

    log.length = 0
    scene.themePalette.setResolver(createThemeColorResolver(resolveCanvasThemeProfile('#0C1D31', 'dark', true)))
    assert.equal(scene.themeVersion, v1 + 1)
    scene.drawFrame()
    assert.equal(log.some(op => op[0] === 'fillRect' && op[1] === '#EFECE4' && op[4] === 16), true)
    assert.equal(log.some(op => op[0] === 'fillRect' && op[1] === '#152423' && op[4] === 200), true)
    assert.equal(log.some(op => op[0] === 'fillText' && op[1] === '#EFECE4'), true)
  } finally { scene.destroy() }

  const cjDoc = docMod.normalizeDocument(cjMod.chengjiangStation())
  const dgPages = pagesMod.getAllDrawingPages(docMod.normalizeDocument(pagesMod.buildDemoMultiPageDrawing()))
  for (const rawChildren of [cjDoc.children, dgPages[0].children, dgPages[1].children]) {
    const s = new Scene({ container: makeMockEl(1440, 900) })
    let mode = 'light'
    const detach = installSceneThemeAdapter(s, () => resolveCanvasThemeProfile('#0C1D31', mode, true))
    try {
      const nodes = rawChildren.map(it => Creator.get(it.tag).one(it))
      s.add(...nodes)
      const baseline = s.children.map(n => n.toJSON()), baselineKeys = s.children.map(n => Object.keys(n).sort())
      s.drawFrame(); mode = 'dark'; s.drawFrame()
      assert.deepStrictEqual(s.children.map(n => n.toJSON()), baseline)
      assert.deepStrictEqual(s.children.map(n => Object.keys(n).sort()), baselineKeys)
    } finally { detach(); s.destroy() }
  }
})

test('Engine-2 SceneRenderDecorator：测点绘制 + 拓扑失电 + 趋势框正序/逆序组合 100% 一致、卸载零残留与 beforeRender 正门', () => {
  const { Scene, Line, Rect, Img } = dx
  const { createPoint, createBinding } = modelMod
  const { Presentation, createPresentationDecorator, createTopologyDeEnergizeDecorator, createPreviewTrendFrameDecorator } = presMod

  const ptPower = createPoint('e1', 'sim', { id: 'p-mw', name: '有功', low: 0, high: 100 })
  const ptClosed = createPoint('e1', 'sim', { id: 'p-sw', name: '开关', type: 'boolean' })
  const points = new Map([[ptPower.id, ptPower], [ptClosed.id, ptClosed]])
  const snapshot = {
    samples: { 'p-mw': { value: 48, quality: 'good', ts: 1000 }, 'p-sw': { value: true, quality: 'good', ts: 1000 } },
    history: { 'p-mw': [{ value: 30, quality: 'good', ts: 900 }, { value: 48, quality: 'good', ts: 1000 }] },
    alarms: [], overrides: {}, sources: {}
  }

  const buildStage = reverseOrder => {
    const ops = [], sc = new Scene({ container: makeMockEl(800, 600) })
    sc.ctx = makeRecordingCtx(ops)
    sc.add(
      new Line({
        uuid: 'wire-bound', position: [20, 40], points: [[0, 0], [160, 0]], style: { strokeStyle: '#FF8082', lineWidth: 4 },
        userData: {
          role: 'wire',
          bindings: [
            createBinding('p-sw', 'color', { activeColor: '#FF8082', inactiveColor: '#738CA9' }),
            createBinding('p-mw', 'flow', { when: 'always', followSign: true, variant: 'arrows', activeColor: '#EFF7FF' })
          ]
        }
      }),
      new Line({ uuid: 'bus-static', position: [20, 90], points: [[0, 0], [200, 0]], style: { strokeStyle: '#58CEFA', lineWidth: 6 } }),
      new Img({ uuid: 'img-static', position: [240, 80], size: [36, 36], src: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><circle cx="18" cy="18" r="12" stroke="#58CEFA"/></svg>') }),
      new Rect({ uuid: 'trend-1', position: [20, 140], width: 200, height: 80, style: { fillStyle: '#0B1E33' }, userData: { widget: 'trend', bindings: [createBinding('p-mw', 'value', { activeColor: '#64EDC6' })] } })
    )
    const initialJson = sc.children.map(n => n.toJSON())
    const views = Presentation.install(sc, points)
    for (const v of views) { v.update(snapshot); v.frame(1.2) }
    for (const n of sc.children) assert.equal(Object.hasOwn(n, 'drawShape'), false)

    const topoDec = createTopologyDeEnergizeDecorator()
    topoDec.setDeEnergizedNodes(new Map([['wire-bound', { color: '#5D6B69', alpha: 0.58 }], ['bus-static', { color: '#5D6B69', alpha: 0.58 }], ['img-static', { color: '#5D6B69', alpha: 0.58 }]]))
    const presDec = createPresentationDecorator(views), trendDec = createPreviewTrendFrameDecorator(() => 'dark')
    for (const d of (reverseOrder ? [trendDec, presDec, topoDec] : [topoDec, presDec, trendDec])) sc.addDecorator(d)
    sc.drawFrame()
    return { sc, ops, views, topoDec, presDec, trendDec, initialJson }
  }

  const fwd = buildStage(false), rev = buildStage(true)
  try {
    assert.deepStrictEqual(rev.ops, fwd.ops, '正序与逆序注册多装饰器的绘制指令序列必须 100% 一致')
    assert.equal(fwd.ops.some(o => o[0] === 'strokeRect' && o[1] === 'rgba(142, 184, 174, 0.26)'), true)
    assert.equal(fwd.ops.some(o => o[0] === 'stroke' && o[1] === '#EFF7FF'), false)

    fwd.sc.removeDecorator(fwd.topoDec); fwd.ops.length = 0; fwd.sc.drawFrame()
    assert.equal(fwd.ops.some(o => o[0] === 'stroke' && o[1] === '#FF8082'), true)
    assert.equal(fwd.ops.some(o => o[0] === 'stroke' && o[1] === '#EFF7FF'), true)

    fwd.sc.removeDecorator(fwd.presDec); fwd.sc.removeDecorator(fwd.trendDec)
    assert.deepStrictEqual(fwd.sc.children.map(n => n.toJSON()), fwd.initialJson)

    let beforeRenderHits = 0
    const hookScene = new Scene({ container: makeMockEl(400, 300), beforeRender: () => { beforeRenderHits++ } })
    hookScene.scheduleRender(); flushRaf(); assert.equal(beforeRenderHits, 0)
    hookScene.render(); flushRaf(); assert.equal(beforeRenderHits, 1)
    hookScene.destroy()
  } finally {
    for (const v of [...fwd.views, ...rev.views]) v.destroy()
    fwd.sc.destroy(); rev.sc.destroy()
  }
})

test('Engine-2 computeLayerDpr 像素面积预算跨分辨率校验 + 20px 窄带标尺纯平移期 sky 画布 0 重绘', () => {
  const { computeLayerDpr, DEFAULT_MAX_LAYER_PIXELS, OrbitEvent } = dx
  const { EditorView } = editorMod, { MonitorBoard } = boardMod
  assert.equal(DEFAULT_MAX_LAYER_PIXELS, 8_300_000)
  assert.equal(computeLayerDpr(390, 844, 3), 3)
  assert.equal(computeLayerDpr(1440, 900, 2), 2)
  const dpr4k = computeLayerDpr(3840, 2160, 2)
  assert.ok(dpr4k < 2 && Math.trunc(3840 * dpr4k) * Math.trunc(2160 * dpr4k) <= DEFAULT_MAX_LAYER_PIXELS)

  const prevDpr = globalThis.window.devicePixelRatio
  globalThis.window.devicePixelRatio = 2
  const stageHost = makeMockEl(3840, 2160), stage4k = makeMockEl(3840, 2160)
  stageHost.appendChild(stage4k)
  const editor = new EditorView({ container: stage4k, requestDiscard: async () => true })
  const board = new MonitorBoard(makeMockEl(3840, 2160), docMod.normalizeDocument(cjMod.chengjiangStation()), noop, noop, noop)
  try {
    assert.ok(editor.tree._canvas.width * editor.tree._canvas.height <= DEFAULT_MAX_LAYER_PIXELS)
    assert.ok(board._canvas.width * board._canvas.height <= DEFAULT_MAX_LAYER_PIXELS)

    stage4k.clientWidth = 1440; stage4k.clientHeight = 900
    editor.ground.resize(); editor.tree.resize(); editor.sky.resize(); flushRaf()

    assert.equal(editor.ruler.visible, true)
    assert.ok(editor.ruler.topCanvas && editor.ruler.leftCanvas)
    assert.equal(editor.ruler.topCanvas.style.pointerEvents, 'none')
    assert.equal(editor.ruler.leftCanvas.style.pointerEvents, 'none')
    assert.equal(editor.sky.children.includes(editor.ruler.group), false)

    editor.ruler.flushRender()
    const bandPixels = editor.ruler.topCanvas.width * editor.ruler.topCanvas.height + editor.ruler.leftCanvas.width * editor.ruler.leftCanvas.height
    const fullPixels = editor.sky._canvas.width * editor.sky._canvas.height
    assert.ok(bandPixels / fullPixels < 0.04)

    editor.selector.cancel(); editor.selector.hoverTarget = null; flushRaf()
    let skyRenderCalls = 0, skyDrawCalls = 0
    const origSkyRender = editor.sky.render, origSkyDraw = editor.sky.drawFrame.bind(editor.sky)
    editor.sky.render = () => { skyRenderCalls++; origSkyRender() }
    editor.sky.drawFrame = () => { skyDrawCalls++; origSkyDraw() }
    const rulerPaintsBefore = editor.ruler.bandPaintCount

    for (let i = 1; i <= 30; i++) {
      editor.camera.position.set(i * 15, i * 8)
      if (i % 5 === 0) editor.camera.zoom = 0.8 + i * 0.02
      editor.orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent(i % 5 === 0 ? 'wheel' : 'move'))
      flushRaf()
    }
    assert.equal(skyRenderCalls, 0); assert.equal(skyDrawCalls, 0)
    assert.equal(editor.ruler.bandPaintCount - rulerPaintsBefore, 30)

    assert.deepEqual(editor.getViewportFitPadding(20), { top: 48, right: 20, bottom: 20, left: 48 })
    editor.ruler.visible = false
    assert.equal(editor.ruler.topCanvas.style.display, 'none')
    assert.deepEqual(editor.getViewportFitPadding(20), { top: 20, right: 20, bottom: 20, left: 20 })
    editor.ruler.visible = true
    assert.equal(editor.ruler.topCanvas.style.display, 'block')
  } finally {
    globalThis.window.devicePixelRatio = prevDpr
    board.destroy(); editor.destroy()
  }
})

test('Engine-2 红队复审回归（M1 + m1~m6, m9）：小方块/细条/表格线/bar外框 4 种主题对比度 >= 3:1、装饰器传递性排序、跨 Scene 防串色、异常栈配平、液位罐主题与 SVG 失败冷却', async () => {
  const { Scene, Group, Rect, Img, computeLayerDpr, MIN_LAYER_DPR, getSvgVectorCacheSize, getSvgRasterCacheSize, clearSvgRasterCache } = dx
  const { resolveCanvasThemeProfile, installSceneThemeAdapter, contrastRatio, toOpaqueColorHex } = adapterMod
  const { createPoint, createBinding } = modelMod
  const { Presentation, createPresentationDecorator } = presMod
  const sampleTable = { header: true, fontSize: 14, color: '#213654', cells: [['项目', '数值'], ['A', '1'], ['B', '2']] }

  // 1. M1：无元数据小实心 Rect、细长条、表格网格线与 kpi-bar 外框在 4 种 profile 下对比度 >= 3.0:1
  const profiles = [
    ['light:darkSrc', resolveCanvasThemeProfile('#0C1D31', 'light', true), '#0C1D31'],
    ['light:lightSrc', resolveCanvasThemeProfile('#F6F9FD', 'light', true), '#F6F9FD'],
    ['dark:darkSrc', resolveCanvasThemeProfile('#0C1D31', 'dark', true), '#0C1D31'],
    ['dark:lightSrc', resolveCanvasThemeProfile('#F6F9FD', 'dark', true), '#F6F9FD']
  ]
  for (const [label, profile, srcBg] of profiles) {
    const ops = [], sc = new Scene({ container: makeMockEl(600, 400) })
    sc.ctx = makeRecordingCtx(ops)
    const detach = installSceneThemeAdapter(sc, () => profile)
    try {
      sc.add(
        new Rect({ position: [10, 10], width: 16, height: 16, style: { fillStyle: '#333333' } }),
        new Rect({ position: [36, 10], width: 16, height: 16, style: { fillStyle: '#FFFFFF' } }),
        new Rect({ position: [62, 10], width: 4, height: 4, style: { fillStyle: '#1E3A5F' } }),
        new Rect({ position: [80, 10], width: 120, height: 8, style: { fillStyle: '#1B68D7' } }),
        new Rect({ position: [80, 26], width: 120, height: 8, style: { fillStyle: '#34536F' } }),
        new Rect({ position: [10, 60], width: 240, height: 96, style: { strokeStyle: '#516b89', lineWidth: 1 }, userData: { table: sampleTable } }),
        new Rect({ position: [260, 60], width: 240, height: 96, style: { strokeStyle: '#8FA3B8', lineWidth: 1 }, userData: { table: sampleTable } }),
        new Rect({ position: [10, 180], width: 368, height: 9, style: { fillStyle: '#152826', strokeStyle: '#213B38', lineWidth: 0.8 }, userData: { widget: 'bar' } })
      )
      sc.drawFrame()

      const crOnBg = rawOut => contrastRatio(toOpaqueColorHex(String(rawOut), profile.canvasBg), profile.canvasBg)
      const fills16 = ops.filter(o => o[0] === 'fillRect' && o[4] === 16 && o[5] === 16)
      assert.ok(crOnBg(fills16[0][1]) >= 3.0, `${label} 16x16 #333333 CR=${crOnBg(fills16[0][1]).toFixed(2)} < 3.0`)
      if (contrastRatio('#FFFFFF', srcBg) >= 3.0 || profile.theme === 'dark') {
        assert.ok(crOnBg(fills16[1][1]) >= 3.0, `${label} 16x16 #FFFFFF CR=${crOnBg(fills16[1][1]).toFixed(2)} < 3.0`)
      }
      const fill4x4 = ops.find(o => o[0] === 'fillRect' && o[4] === 4 && o[5] === 4)
      assert.ok(crOnBg(fill4x4[1]) >= 3.0, `${label} 4x4 #1E3A5F CR=${crOnBg(fill4x4[1]).toFixed(2)} < 3.0`)

      const bars120 = ops.filter(o => o[0] === 'fillRect' && o[4] === 120 && o[5] === 8)
      assert.ok(crOnBg(bars120[0][1]) >= 3.0, `${label} 120x8 #1B68D7 CR=${crOnBg(bars120[0][1]).toFixed(2)} < 3.0`)
      if (contrastRatio('#34536F', srcBg) >= 3.0) {
        assert.ok(crOnBg(bars120[1][1]) >= 3.0, `${label} 120x8 #34536F CR=${crOnBg(bars120[1][1]).toFixed(2)} < 3.0`)
      }

      const tableStrokes = ops.filter(o => o[0] === 'strokeRect' && o[4] === 240 && o[5] === 96)
      assert.ok(crOnBg(tableStrokes[0][1]) >= 3.0, `${label} table #516b89 CR=${crOnBg(tableStrokes[0][1]).toFixed(2)} < 3.0`)
      if (contrastRatio('#8FA3B8', srcBg) >= 3.0 || profile.theme === 'dark') {
        assert.ok(crOnBg(tableStrokes[1][1]) >= 3.0, `${label} table #8FA3B8 CR=${crOnBg(tableStrokes[1][1]).toFixed(2)} < 3.0`)
      }

      const kpiStroke = ops.find(o => o[0] === 'strokeRect' && o[4] === 368 && o[5] === 9)
      assert.ok(crOnBg(kpiStroke[1]) >= 3.0, `${label} kpi-bar stroke CR=${crOnBg(kpiStroke[1]).toFixed(2)} < 3.0`)
    } finally { detach(); sc.destroy() }
  }

  // 2. m1：同 priority 下含无 id 装饰器的严格传递性排序（正序 vs 逆序有 id 顺序 100% 一致且优先于无 id）
  const runMixedOrder = reverse => {
    const seq = [], sc = new Scene({ container: makeMockEl(200, 200) })
    sc.add(new Rect({ width: 20, height: 20, style: { fillStyle: '#333' } }))
    const decA = { id: 'b-id', priority: 5, beforeNode() { seq.push('b-id') } }
    const decB = { priority: 5, beforeNode() { seq.push('anon-1') } }
    const decC = { id: 'a-id', priority: 5, beforeNode() { seq.push('a-id') } }
    for (const d of (reverse ? [decC, decB, decA] : [decA, decB, decC])) sc.addDecorator(d)
    sc.drawFrame(); sc.destroy()
    return seq
  }
  assert.deepEqual(runMixedOrder(false), ['a-id', 'b-id', 'anon-1'])
  assert.deepEqual(runMixedOrder(true), ['a-id', 'b-id', 'anon-1'])

  // 3. m2：computeLayerDpr 超大面积乘法溢出保护，钳制于 [0.25, effectiveMax] 绝不返回 0
  assert.equal(MIN_LAYER_DPR, 0.25)
  assert.equal(computeLayerDpr(1e200, 1e200, 2), 0.25)
  assert.equal(computeLayerDpr(1e160, 1e160, 3), 0.25)
  assert.equal(computeLayerDpr(1e100, 1e100, 2), 0.25)
  assert.equal(computeLayerDpr(-10, 0, NaN), 1)

  // 4. m3：跨 Scene（相同 themeVersion === 1）迁移同一节点绝不命中旧 Scene 颜色缓存串色
  const opsA = [], opsB = []
  const scA = new Scene({ container: makeMockEl(300, 200) }), scB = new Scene({ container: makeMockEl(300, 200) })
  scA.ctx = makeRecordingCtx(opsA); scB.ctx = makeRecordingCtx(opsB)
  const offA = installSceneThemeAdapter(scA, () => resolveCanvasThemeProfile('#F6F9FD', 'dark', true))
  const offB = installSceneThemeAdapter(scB, () => resolveCanvasThemeProfile('#0C1D31', 'light', true))
  try {
    const sharedCard = new Rect({ width: 100, height: 80, style: { fillStyle: '#FFFFFF' } })
    scA.add(sharedCard); scA.drawFrame(); scB.drawFrame()
    assert.equal(scA.themeVersion, 1); assert.equal(scB.themeVersion, 1)
    assert.equal(opsA.find(o => o[0] === 'fillRect')[1], '#182927')
    scA.remove(sharedCard); scB.add(sharedCard); opsB.length = 0; scB.drawFrame()
    assert.equal(opsB.find(o => o[0] === 'fillRect')[1], '#FBF9F4')
  } finally { offA(); offB(); scA.destroy(); scB.destroy() }

  // 5. m4：同一 Scene 重复调用 installSceneThemeAdapter 的引用计数保护
  const scDup = new Scene({ container: makeMockEl(300, 200) })
  const dupOff1 = installSceneThemeAdapter(scDup, () => resolveCanvasThemeProfile('#0C1D31', 'light', true))
  const dupOff2 = installSceneThemeAdapter(scDup, () => resolveCanvasThemeProfile('#0C1D31', 'dark', true))
  assert.equal(scDup.getDecorators().length, 2)
  assert.equal(scDup.svgRasterService.active, true)
  dupOff1()
  assert.equal(scDup.svgRasterService.active, true)
  scDup.drawFrame()
  assert.equal(scDup.themePalette.theme, 'dark')
  dupOff2()
  assert.equal(scDup.svgRasterService.active, false)
  assert.equal(scDup.themePalette.resolver, null)
  assert.equal(scDup.getDecorators().length, 0)
  scDup.destroy()

  // 6. m5：装饰器抛出异常时 ctx.save() / ctx.restore() 栈深 100% 归零
  let stackDepth = 0
  const stackCtx = { ...makeRecordingCtx(), save() { stackDepth++ }, restore() { stackDepth-- } }
  const scThrow = new Scene({ container: makeMockEl(300, 200) })
  scThrow.ctx = stackCtx
  scThrow.add(new Group().add(new Rect({ width: 40, height: 40, style: { fillStyle: '#333' } })))
  scThrow.addDecorator({
    id: 'test:boom',
    paintNode(node, _s, _c, next) {
      if (node.tag === 'Rect') throw new Error('decorator-boom')
      next()
    }
  })
  assert.throws(() => scThrow.drawFrame(), /decorator-boom/)
  assert.equal(stackDepth, 0)
  scThrow.destroy()

  // 7. m6：预览态 tank / tankIso 液位罐跟随宣纸亮色主题映射 inactiveColor 与液位主色
  const ptTank = createPoint('tank', 'sim', { id: 'tk-1', low: 0, high: 4 })
  for (const widget of ['tank', 'tankIso']) {
    const tankOps = [], scTank = new Scene({ container: makeMockEl(300, 300) })
    scTank.ctx = makeRecordingCtx(tankOps)
    const offTank = installSceneThemeAdapter(scTank, () => resolveCanvasThemeProfile('#0E1716', 'light', true))
    const tankNode = new Rect({
      width: 120, height: 160,
      userData: { widget, bindings: [createBinding('tk-1', 'bar', { activeColor: '#38BDF8', inactiveColor: '#071426' })] }
    })
    scTank.add(tankNode)
    const views = Presentation.install(scTank, new Map([[ptTank.id, ptTank]]))
    views[0].update({ samples: { 'tk-1': { value: 2.5, quality: 'good', ts: 100 } }, history: {}, alarms: [], overrides: {}, sources: {} })
    views[0].frame(0.5)
    scTank.addDecorator(createPresentationDecorator(views))
    scTank.drawFrame()
    const paintedColors = tankOps.flatMap(o => [o[1], o[2]]).filter(v => typeof v === 'string')
    assert.equal(paintedColors.includes('#DCD6C8'), true, `${widget} 罐腔底色未宣纸化`)
    assert.equal(paintedColors.includes('#0E6E9E'), true, `${widget} 主液位色未映射为高对比靛青`)
    for (const v of views) v.destroy()
    offTank(); scTank.destroy()
  }

  // 8. m9：SvgRasterService 租约归零清理矢量缓存 + onerror 失败 key 短期冷却防重复解码
  clearSvgRasterCache()
  const OrigImage = globalThis.Image
  let rasterFailAttempts = 0
  globalThis.Image = class {
    complete = false; naturalWidth = 0; naturalHeight = 0; _src = ''
    onload = null; onerror = null
    removeAttribute(k) { if (k === 'src') this._src = '' }
    get src() { return this._src }
    set src(v) {
      this._src = String(v)
      if (this._src.includes('bad-svg') && this._src.includes('width%3D%2264%22')) {
        rasterFailAttempts++
        queueMicrotask(() => this.onerror?.())
      } else {
        this.complete = true; this.naturalWidth = 48; this.naturalHeight = 48
        queueMicrotask(() => this.onload?.())
      }
    }
  }
  try {
    const scSvg = new Scene({ container: makeMockEl(400, 300) })
    scSvg.dpr = 2
    const offSvg = installSceneThemeAdapter(scSvg, () => resolveCanvasThemeProfile('#0C1D31', 'light', true))
    const goodSvg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path stroke="#FF8082" d="M0 0L32 32"/></svg>')
    const badSvg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" id="bad-svg" width="32" height="32"><path d="M0 0"/></svg>')
    const imgGood = new Img({ position: [10, 10], size: [32, 32], src: goodSvg })
    const imgBad = new Img({ position: [60, 10], size: [32, 32], src: badSvg })
    await new Promise(r => setTimeout(r, 10))
    scSvg.add(imgGood, imgBad)
    const beforeAttempts = rasterFailAttempts
    scSvg.drawFrame()
    assert.ok(getSvgVectorCacheSize() > 0)
    await new Promise(r => setTimeout(r, 150))
    assert.equal(rasterFailAttempts - beforeAttempts, 1)

    for (let i = 0; i < 4; i++) scSvg.drawFrame()
    await new Promise(r => setTimeout(r, 150))
    assert.equal(rasterFailAttempts - beforeAttempts, 1)

    offSvg(); scSvg.destroy()
    assert.equal(getSvgVectorCacheSize(), 0)
    assert.equal(getSvgRasterCacheSize(), 0)
  } finally {
    globalThis.Image = OrigImage
  }
})
