import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
const ts = createRequire(import.meta.url)('typescript')
const noop = () => {}
function makeMockCtx(onMeasure) {
  return {
    font: '', fillStyle: '', strokeStyle: '', shadowColor: '', lineWidth: 1, textAlign: 'start', textBaseline: 'alphabetic',
    save: noop, restore: noop, scale: noop, translate: noop, rotate: noop, clearRect: noop, beginPath: noop, closePath: noop,
    moveTo: noop, lineTo: noop, arcTo: noop, ellipse: noop, rect: noop, clip: noop, fill: noop, stroke: noop, fillRect: noop,
    strokeRect: noop, fillText: noop, strokeText: noop, setLineDash: noop, drawImage: noop,
    measureText(t) { onMeasure?.(t); return { width: Array.from(String(t)).length * 9 } }
  }
}
function makeMockEl() {
  return {
    style: {}, clientWidth: 1200, clientHeight: 800, width: 1200, height: 800,
    appendChild: noop, remove: noop, removeAttribute: noop, addEventListener: noop, removeEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }), getContext: () => makeMockCtx()
  }
}
function makeVite() {
  return createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    plugins: [{ name: 'ignore-scss', enforce: 'pre', resolveId: id => (id.endsWith('.scss') ? `\0scss:${id}.js` : null), load: id => (id.startsWith('\0scss:') ? 'export default ""' : null) }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }
  })
}
let server, dx, docMod, cjMod, pagesMod, tableMod, visMod, selAreaMod
before(async () => {
  globalThis.window = { devicePixelRatio: 2, addEventListener: noop, removeEventListener: noop, getComputedStyle: el => ({ position: el?.style?.position || 'static' }) }
  globalThis.getComputedStyle = globalThis.window.getComputedStyle
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  globalThis.requestAnimationFrame = () => 1; globalThis.cancelAnimationFrame = noop
  globalThis.Image = class { src = ''; complete = true; naturalWidth = 48; naturalHeight = 48; removeAttribute(k) { if (k === 'src') this.src = '' } }
  globalThis.document = { fonts: { addEventListener: noop, removeEventListener: noop }, createElement: () => makeMockEl(), addEventListener: noop, removeEventListener: noop }
  server = await makeVite()
  ;[dx, tableMod, visMod, selAreaMod, docMod, cjMod, pagesMod] = await Promise.all([
    '/src/dxCanvas/index.ts', '/src/dxCanvas/objects/drawingTable.ts', '/src/dxEditor/visibility.ts',
    '/src/dxEditor/selector/selectArea.ts', '/src/monitor/document.ts', '/src/monitor/chengjiang/drawing.ts', '/src/monitor/pages.ts'
  ].map(m => server.ssrLoadModule(m)))
})
after(async () => { await server?.close() })
function walkTs(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name); if (ent.isDirectory()) walkTs(p, out); else if (p.endsWith('.ts')) out.push(p)
  }
  return out
}
function resolveRelTs(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec)
  for (const cand of [base, `${base}.ts`, path.join(base, 'index.ts')])
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return path.relative('.', cand).replace(/\\/g, '/')
  return null
}

test('Engine-1 架构门禁：0 循环依赖、同层图元 0 互引、单文件 <= 350 行、死代码清理与独立 Creator 反序列化', async () => {
  assert.equal(fs.existsSync('src/dxCanvas/core/animation.ts') || fs.existsSync('src/dxCanvas/core/clock.ts'), false)
  const adj = new Map()
  for (const file of walkTs('src/dxCanvas')) {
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
  for (const extra of ['src/dxEditor/selector/selectArea.ts', 'src/dxCanvas/engine1.test.mjs']) {
    const lines = fs.readFileSync(extra, 'utf8').replace(/\r?\n$/, '').split(/\r?\n/).length
    assert.ok(lines <= 350, `${extra} 行数 ${lines} > 350`)
  }
  const state = new Map(), stack = [], cycles = []
  const dfs = u => {
    state.set(u, 1); stack.push(u)
    for (const v of adj.get(u) ?? []) { if (!state.get(v)) dfs(v); else if (state.get(v) === 1) cycles.push([...stack.slice(stack.indexOf(v)), v]) }
    stack.pop(); state.set(u, 2)
  }
  for (const k of adj.keys()) if (!state.get(k)) dfs(k)
  assert.equal(cycles.length, 0, `检测到循环依赖: ${JSON.stringify(cycles)}`)
  const prims = new Set(['Box.ts', 'rect.ts', 'Ellipse.ts', 'Line.ts', 'Text.ts', 'Img.ts'].map(n => `src/dxCanvas/objects/${n}`))
  for (const p of prims) for (const d of adj.get(p) ?? []) assert.equal(prims.has(d), false, `同层图元互引: ${p} -> ${d}`)
  for (const d of adj.get('src/dxCanvas/objects/Group.ts') ?? []) assert.equal(prims.has(d), false, `Group 导入子类: ${d}`)
  let fires = 0
  const v = new dx.Vector2(1, 2).bindChange(() => { fires++ })
  assert.equal(Object.keys(v).includes('_onChange'), false); assert.deepStrictEqual(v, new dx.Vector2(1, 2))
  assert.deepStrictEqual(JSON.parse(JSON.stringify(new dx.Vector2(3, 4))), { x: 3, y: 4 })
  v.set(10, 20); v.add({ x: 5, y: -3 }); v.x += 2; assert.equal(fires, 3)
  const isolated = await makeVite()
  try {
    const utilsOnly = await isolated.ssrLoadModule('/src/dxCanvas/utils/index.ts')
    for (const tag of ['Group', 'Box', 'Rect', 'Ellipse', 'Line', 'Text', 'Img'])
      assert.equal(typeof utilsOnly.Creator.get(tag)?.one, 'function', `Creator.get(${tag}) 未自动注册`)
  } finally { await isolated.close() }
})

function oracleTree(node, parentMat, map) {
  const { Matrix3, Bounds, Vector2, alignRatio, baselineRatio } = dx
  const local = new Matrix3().compose(node.position.x, node.position.y, node.rotate, node.scale.x, node.scale.y)
  const anchor = parentMat ? new Matrix3().multiplyMatrices(parentMat, local) : local.clone()
  const content = (node.tag === 'Img' || node.tag === 'Text') ? new Matrix3().multiplyMatrices(anchor, new Matrix3().makeTranslation(node.offset.x, node.offset.y)) : anchor.clone()
  const bounds = new Bounds(), addPt = (x, y) => bounds.expand(new Vector2(x, y).applyMatrix3(anchor))
  const addRect = (x, y, w, h) => { addPt(x, y); addPt(x + w, y); addPt(x, y + h); addPt(x + w, y + h) }
  if (node.tag === 'Rect') addRect(0, 0, node.width, node.height)
  else if (node.tag === 'Ellipse') addRect(-Math.abs(node.width) / 2, -Math.abs(node.height) / 2, Math.abs(node.width), Math.abs(node.height))
  else if (node.tag === 'Img') addRect(node.offset.x, node.offset.y, node.size.x, node.size.y)
  else if (node.tag === 'Text') { const s = node.size; addRect(node.offset.x + s.x * alignRatio[node._style.textAlign], node.offset.y + s.y * baselineRatio[node._style.textBaseline], s.x, s.y) }
  else if (node.tag === 'Line') {
    const pts = node.getPoints(); for (const [x, y] of pts) addPt(x, y)
    if (pts.length > 0) { const e = anchor.elements, pad = node.pickingBuffer / 2, px = pad * Math.hypot(e[0], e[3]), py = pad * Math.hypot(e[1], e[4]); bounds.min.x -= px; bounds.min.y -= py; bounds.max.x += px; bounds.max.y += py }
  } else if (node.tag === 'Group') {
    for (const c of node.children) { oracleTree(c, anchor, map); bounds.include(map.get(c).bounds) }
  } else if (node.tag === 'Box') {
    for (const c of node.children) oracleTree(c, anchor, map)
    const [a, b, , c0, d] = anchor.elements, [pw, ph] = node.padding
    if (!b && !c0 && a && d) {
      for (const ch of node.children) bounds.include(map.get(ch).bounds)
      if (bounds.minX <= bounds.maxX) { bounds.min.x -= pw / 2; bounds.min.y -= ph / 2; bounds.max.x += pw / 2; bounds.max.y += ph / 2 }
    } else {
      const lb = new Bounds()
      for (const ch of node.children) if (map.get(ch).bounds.minX <= map.get(ch).bounds.maxX) ch.expandTransformedContentBounds(lb, new Matrix3().compose(ch.position.x, ch.position.y, ch.rotate, ch.scale.x, ch.scale.y))
      if (lb.minX <= lb.maxX) { const dx0 = pw / (2 * (Math.hypot(a, b) || 1)), dy0 = ph / (2 * (Math.hypot(c0, d) || 1)); addRect(lb.minX - dx0, lb.minY - dy0, lb.width + dx0 * 2, lb.height + dy0 * 2) }
    }
  }
  map.set(node, { anchor, content, bounds })
}

test('Engine-1 属性测试：1,000 次随机树变换下 bounds / anchorWorldMatrix / contentWorldMatrix 误差 < 1e-9 且防外部篡改', () => {
  const { Scene, Group, Box, Rect, Ellipse, Line, Text, Img, Matrix3 } = dx
  const scene = new Scene({ container: makeMockEl() })
  let seed = 20270101
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }, rng = (a, b) => a + (b - a) * rnd()
  const gRoot = new Group({ position: [50, -30], rotate: 0.2 }), gA = new Group({ position: [20, 40], scale: [1.2, -0.8] })
  const gB = new Group({ position: [-60, 15], rotate: -0.4 }), gC = new Group({ position: [10, 10] })
  const box1 = new Box({ position: [30, -20], padding: [12, 8], cornerRadius: 4 }).add(new Text({ text: 'QF-101', offset: [4, -2], style: { fontSize: 14, textAlign: 'center', textBaseline: 'middle' } }))
  const leaves = [
    new Rect({ position: [12, 18], width: 64, height: 32 }), new Ellipse({ position: [-25, 30], width: 48, height: 28 }),
    new Line({ position: [5, -10], points: [[0, 0], [40, 15], [75, -20]] }),
    new Text({ position: [15, 25], offset: [8, -6], text: '110kV母线', style: { fontSize: 16, textAlign: 'left', textBaseline: 'top' } }),
    new Img({ position: [-18, -24], offset: [-16, -16], size: [32, 32], src: 'data:image/svg+xml,a' }), box1
  ]
  gA.add(leaves[0], leaves[1], gC); gC.add(leaves[2], leaves[3]); gB.add(leaves[4], leaves[5]); gRoot.add(gA, gB); scene.add(gRoot)
  const groups = [gRoot, gA, gB, gC], allNodes = [...groups, ...leaves, box1.children[0]], junk = new Matrix3().set(9, 8, 7, 6, 5, 4, 3, 2, 1)
  try {
    for (let step = 0; step < 1000; step++) {
      const target = allNodes[Math.floor(rnd() * allNodes.length)], op = step % 7
      if (op === 0) { target.position.x += rng(-25, 25); target.position.y += rng(-25, 25) }
      else if (op === 1) target.scale.set((rnd() < 0.3 ? -1 : 1) * rng(0.5, 1.8), (rnd() < 0.3 ? -1 : 1) * rng(0.5, 1.8))
      else if (op === 2) target.rotate = rng(-Math.PI, Math.PI)
      else if (op === 3 && (target.tag === 'Img' || target.tag === 'Text')) { target.offset.x += rng(-8, 8); target.offset.y += rng(-8, 8) }
      else if (op === 4) groups[Math.floor(rnd() * groups.length)].add(leaves[Math.floor(rnd() * leaves.length)])
      else if (op === 5) { const lf = leaves[Math.floor(rnd() * leaves.length)], p = lf.parent; lf.remove(); (p ?? gRoot).add(lf) }
      else {
        target.worldMatrix.multiply(junk); target.anchorWorldMatrix.multiply(junk); target.contentWorldMatrix.multiply(junk)
        scene.camera.zoom = rng(0.5, 2.5); scene.camera.position.set(rng(-100, 100), rng(-100, 100))
        const pvSnap = scene.camera.pvMatrix.elements.slice(); scene.camera.pvMatrix.multiply(junk); assert.deepStrictEqual(scene.camera.pvMatrix.elements, pvSnap)
      }
      const expected = new Map(); for (const top of scene.children) oracleTree(top, null, expected)
      for (const [node, exp] of expected) {
        const aw = node.anchorWorldMatrix.elements, cw = node.contentWorldMatrix.elements
        for (let k = 0; k < 9; k++) assert.ok(Math.abs(aw[k] - exp.anchor.elements[k]) < 1e-9 && Math.abs(cw[k] - exp.content.elements[k]) < 1e-9)
        if (exp.bounds.minX <= exp.bounds.maxX) {
          const nb = node.bounds
          assert.ok(Math.abs(nb.min.x - exp.bounds.min.x) < 1e-9 && Math.abs(nb.min.y - exp.bounds.min.y) < 1e-9 && Math.abs(nb.max.x - exp.bounds.max.x) < 1e-9 && Math.abs(nb.max.y - exp.bounds.max.y) < 1e-9)
        }
      }
    }
  } finally { scene.destroy() }
})

test('Engine-1 样式与持久化红线：_style 幽灵残留清除、Img.src 单一真源与澄江/东港 Schema v2 字节级零漂移', () => {
  const { Rect, Text, Img, Ellipse, Scene, Creator, Vector2, Bounds } = dx
  const rect = new Rect({ width: 50, height: 30, style: { fillStyle: '#112233', strokeStyle: '#ff0000', shadowColor: '#00ff00', shadowBlur: 10 } })
  const styleRef = rect._style; let stroked = 0
  const ctx = { ...makeMockCtx(), strokeRect() { stroked++ } }
  rect.drawShape(ctx); assert.equal(stroked, 1)
  delete rect.style.strokeStyle; delete rect.style.shadowColor; stroked = 0; ctx.shadowColor = ''; rect.drawShape(ctx)
  assert.equal(rect._style === styleRef && rect._style.strokeStyle === undefined && rect._style.shadowColor === undefined, true)
  assert.equal(stroked, 0); assert.equal(ctx.shadowColor, '')
  const txt = new Text({ text: 'A', style: { fontSize: 12, textAlign: 'left', textBaseline: 'top' } })
  assert.equal(txt.bounds.height, 12); txt._style.setOption({ fontSize: 28 }); assert.equal(txt.bounds.height, 28)
  const el = new Ellipse({ width: 40, height: 20, offset: [9, 9] })
  assert.equal('offset' in el || 'offset' in el.toJSON(), false)

  const img = new Img({ position: [10, 20], offset: [5, 6], size: [40, 40], src: 'data:image/svg+xml,init', hoverStyle: { src: 'data:image/svg+xml,hover' }, selectStyle: { src: 'data:image/svg+xml,sel' } })
  assert.deepStrictEqual(img.moMatrix.elements, img.contentWorldMatrix.elements)
  img.src = 'data:image/svg+xml,updated'; assert.equal(img.toJSON().src, 'data:image/svg+xml,updated'); assert.equal('src' in img.toJSON().style, false)
  img.showTransientSrc(img.hoverStyle.src); assert.equal(img.toJSON().src, 'data:image/svg+xml,updated')
  img.setDesignSrc(img.hoverStyle.src); assert.equal(img.toJSON().src, 'data:image/svg+xml,hover')
  img.setOption({ src: img.selectStyle.src }); assert.equal(img.toJSON().src, 'data:image/svg+xml,sel')
  assert.equal(new Img({ position: [10, 10], scale: [0, 0], size: [40, 40] }).isPointInGraph(new Vector2(10, 10)), false)
  const legacyImg = new Img({ style: { src: 'data:image/svg+xml,legacy', globalAlpha: 0.8 } })
  assert.equal(legacyImg.toJSON().src, 'data:image/svg+xml,legacy'); assert.equal('src' in legacyImg.toJSON().style, false)

  for (const Ctor of [Rect, Text, Img, Ellipse, dx.Group]) {
    const victim = new Ctor()
    victim.setOption(JSON.parse('{"__proto__":{"polluted":true},"style":{"__proto__":{"badStyle":1}}}'))
    assert.equal(typeof victim.toJSON, 'function'); assert.equal(({}).polluted, undefined); assert.equal(({}).badStyle, undefined)
  }
  const checkClean = obj => {
    if (!obj || typeof obj !== 'object') return
    if (Array.isArray(obj)) { for (const x of obj) checkClean(x); return }
    for (const k of Object.keys(obj)) { assert.equal(k.startsWith('_'), false, `私有键泄露: ${k}`); checkClean(obj[k]) }
    if (obj.tag === 'Img') assert.equal('src' in (obj.style ?? {}), false)
  }
  const cjDoc = docMod.normalizeDocument(cjMod.chengjiangStation())
  const dgPages = pagesMod.getAllDrawingPages(docMod.normalizeDocument(pagesMod.buildDemoMultiPageDrawing()))
  assert.equal(dgPages.length, 2)
  const qBox = new Bounds(); qBox.set(new Vector2(0, 0), new Vector2(600, 400))
  for (const children of [cjDoc.children, dgPages[0].children, dgPages[1].children]) {
    const s1 = new Scene({ container: makeMockEl() }), s2 = new Scene({ container: makeMockEl() })
    try {
      s1.add(...children.map(item => Creator.get(item.tag).one(item)))
      s1.drawFrame(); void s1.isPointInGraph(new Vector2(200, 200))
      const json1 = s1.children.map(n => n.toJSON()); checkClean(json1)
      s2.add(...json1.map(item => Creator.get(item.tag).one(item)))
      s2.drawFrame(); void s2.queryBounds(qBox)
      assert.deepStrictEqual(s2.children.map(n => n.toJSON()), json1)
    } finally { s1.destroy(); s2.destroy() }
  }
})

test('Engine-1 性能压测：1,500 图元(含 600 条 20 段折线)悬停 < 0.15ms、0 Vector2 分配、框选提速 >= 80%、表格第 2 帧 0 测量', t => {
  const { Scene, Group, Box, Rect, Ellipse, Line, Text, Img, Vector2, Bounds } = dx
  const scene = new Scene({ container: makeMockEl() })
  try {
    const lines = [], batch = []
    for (let i = 0; i < 600; i++) {
      const gx = (i % 30) * 260, gy = Math.floor(i / 30) * 260
      const ln = new Line({ position: [gx, gy], points: Array.from({ length: 21 }, (_, k) => [k * 6, k % 2 ? 30 : 0]), style: { strokeStyle: '#38BDF8', lineWidth: 2 } })
      lines.push(ln); batch.push(ln)
    }
    for (let i = 0; i < 900; i++) {
      const gx = (i % 30) * 260 + 130, gy = Math.floor(i / 30) * 260 + 90, m = i % 5
      if (m === 0) batch.push(new Rect({ position: [gx, gy], width: 42, height: 28, style: { fillStyle: '#102740' } }))
      else if (m === 1) batch.push(new Ellipse({ position: [gx, gy], width: 36, height: 36, style: { strokeStyle: '#58CEFA' } }))
      else if (m === 2) batch.push(new Text({ position: [gx, gy], text: `QF-${i}`, style: { fontSize: 12 } }))
      else if (m === 3) batch.push(new Img({ position: [gx, gy], size: [32, 32], src: 'data:image/svg+xml,x' }))
      else batch.push(new Box({ position: [gx, gy], padding: [6, 4] }).add(new Rect({ width: 20, height: 12 })))
    }
    scene.add(...batch); assert.equal(scene.children.length, 1500)
    void scene.isPointInGraph(new Vector2(0, 0))
    const probe = scene.children.find(n => n.tag === 'Rect' && (n.position.x % 128) < 40 && (n.position.y % 128) < 40)
    const beforeMut = scene._spatialGrid.bucketMutationCount
    probe.position.x += 3; probe.position.y += 3; void scene.isPointInGraph(new Vector2(probe.position.x + 5, probe.position.y + 5))
    assert.equal(scene._spatialGrid.bucketMutationCount, beforeMut)
    const hugeBus = new Line({ position: [0, 7950], points: [[0, 0], [9000, 0]] }); scene.add(hugeBus)
    assert.equal(scene.isPointInGraph(new Vector2(4500, 7950)) === hugeBus && scene._spatialGrid.oversizedCount >= 1, true); hugeBus.remove()
    const detached = new Group().add(new Rect({ position: [10, 10], width: 20, height: 20 }))
    assert.equal(Scene.prototype.isPointInGraph.call(detached, new Vector2(15, 15)) === detached.children[0], true)

    const queryPts = Array.from({ length: 400 }, (_, i) => new Vector2((i % 25) * 310 + 18, Math.floor(i / 25) * 310 + 15))
    for (let i = 0; i < 100; i++) scene.isPointInGraph(queryPts[i])
    const t0 = performance.now(); let hits = 0
    for (let i = 0; i < queryPts.length; i++) if (scene.isPointInGraph(queryPts[i])) hits++
    const avgHoverMs = (performance.now() - t0) / queryPts.length
    assert.ok(hits > 0 && avgHoverMs < 0.15, `单次悬停耗时 ${avgHoverMs.toFixed(4)}ms >= 0.15ms`)

    const realDef = Object.defineProperty; let vec2Allocs = 0
    const hitPt = new Vector2(lines[0].position.x + 120, lines[0].position.y), missPt = new Vector2(lines[0].position.x + 6, lines[0].position.y + 1)
    Object.defineProperty = function (target, prop, desc) {
      if (prop === '_onChange' && target instanceof Vector2) vec2Allocs++
      return realDef.call(Object, target, prop, desc)
    }
    try {
      for (let i = 0; i < 200; i++) { assert.equal(lines[0].isPointInGraph(hitPt) === lines[0], true); assert.equal(lines[0].isPointInGraph(missPt), false) }
    } finally { Object.defineProperty = realDef }
    assert.equal(vec2Allocs, 0)

    const mkBox = (x0, y0, x1, y1) => { const b = new Bounds(); b.set(new Vector2(x0, y0), new Vector2(x1, y1)); return b }
    const boxes = Array.from({ length: 120 }, (_, i) => mkBox((i % 15) * 480, Math.floor(i / 15) * 480, (i % 15) * 480 + 220, Math.floor(i / 15) * 480 + 160))
    const scanSelect = box => { const out = []; for (const item of scene.children) { const ib = visMod.visibleBounds(item, scene); if (ib && box.hit(ib)) out.push(item) } return out }
    const gridSelect = box => {
      const cands = scene.queryBounds(box), seen = new Set(), out = []
      for (let i = 0; i < cands.length; i++) {
        let cur = cands[i]; while (cur.parent && cur.parent !== scene) cur = cur.parent
        if (cur.parent === scene && !seen.has(cur)) { seen.add(cur); const ib = visMod.visibleBounds(cur, scene); if (ib && box.hit(ib)) out.push(cur) }
      }
      return out
    }
    for (let i = 0; i < 20; i++) assert.equal(gridSelect(boxes[i]).length, scanSelect(boxes[i]).length)
    const tb0 = performance.now(); for (const b of boxes) scanSelect(b); const bruteMs = performance.now() - tb0
    const tg0 = performance.now(); for (const b of boxes) gridSelect(b); const gridMs = performance.now() - tg0
    const speedup = (bruteMs - gridMs) / bruteMs
    assert.ok(speedup >= 0.8, `框选提速 ${(speedup * 100).toFixed(1)}% < 80%`)

    tableMod.clearTableTextCache(); let measures = 0
    const tblCtx = makeMockCtx(() => { measures++ })
    const tblRect = new Rect({
      width: 240, height: 120, style: { strokeStyle: '#334155' },
      userData: { table: { header: true, fontSize: 13, color: '#1e293b', cells: [['间隔名称', '有功(MW)', '运行状态说明超长需要截断显示列'], ['110kV澄江Ⅰ线', '64.25', '正常并网运行且保护投入无告警']] } }
    })
    tblRect.drawShape(tblCtx); const frame1Measures = measures; assert.ok(frame1Measures > 0)
    measures = 0; tblRect.drawShape(tblCtx); assert.equal(measures, 0)
    t.diagnostic(`hover=${avgHoverMs.toFixed(4)}ms vec2Allocs=${vec2Allocs} selectBrute=${bruteMs.toFixed(2)}ms selectGrid=${gridMs.toFixed(2)}ms speedup=${(speedup * 100).toFixed(1)}% tableF1=${frame1Measures} tableF2=${measures}`)
  } finally { scene.destroy() }
})

test('Engine-1 红队回归：B-1(G6/G7 置顶与 splice 拾取)、M-1(G11 组内空隙框选)、M-2(D4 原地改 points 重算)与 m-1(D1/D2 共享 Vector2)', () => {
  const { Scene, Group, Rect, Line, Vector2, Bounds } = dx
  const sc = new Scene({ container: makeMockEl() })
  try {
    const a = new Rect({ name: 'a', width: 100, height: 100 }), b = new Rect({ name: 'b', width: 100, height: 100 })
    sc.add(a, b); assert.equal(sc.isPointInGraph(new Vector2(50, 50)) === b, true)
    sc.children = [b, a]; sc.children.forEach((it, i) => { it.index = i })
    assert.equal(sc.isPointInGraph(new Vector2(50, 50)) === a, true)
    sc.children.splice(0, 1); sc.children.splice(1, 0, b)
    assert.equal(sc.isPointInGraph(new Vector2(50, 50)) === b, true); sc.clear()

    const g = new Group().add(new Rect({ width: 10, height: 10 }), new Rect({ position: [200, 200], width: 10, height: 10 }))
    const deep = g.children[0], gapBox = new Bounds(); gapBox.set(new Vector2(80, 80), new Vector2(120, 120)); sc.add(g)
    assert.equal(sc.queryBounds(gapBox).includes(g), true)
    const selData = new Set([deep])
    const area = new selAreaMod.SelectArea({
      tree: sc, sky: sc, selector: {
        editing: false, element: null, leafList: { data: selData, clone: () => ({ data: new Set(selData) }) },
        hasItem: it => selData.has(it), addItem: it => selData.add(it), removeItem: it => selData.delete(it), compareSelectChange: noop
      }
    })
    area.setPoistion(new Vector2(80, 80)); area.setRect(new Vector2(120, 120)); area.clear()
    assert.equal(selData.has(g) && selData.has(deep), true); sc.clear()

    const ln = new Line({ points: [[0, 0], [100, 0]] }); sc.add(ln); void sc.isPointInGraph(new Vector2(50, 0))
    ln.points[1][0] = 500; ln.computeBoundsBox()
    assert.ok(ln.bounds.max.x >= 500 && sc.isPointInGraph(new Vector2(400, 0)) === ln)

    const r1 = new Rect({ width: 20, height: 20 }), r2 = new Rect({ width: 20, height: 20 })
    const oldPos = r1.position; r1.position = new Vector2(10, 0); oldPos.x = 999; assert.equal(r1.bounds.min.x, 10)
    r2.position = r1.position; r1.position.x = 300
    assert.equal(r1.bounds.min.x, 300); assert.equal(r2.bounds.min.x, 300)
  } finally { sc.destroy() }
})
