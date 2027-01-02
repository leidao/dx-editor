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
    }
  }
}

function makeRecordingCtx() {
  const ops = []
  let gradCalls = 0
  let patCalls = 0
  return {
    ops,
    get gradCalls() { return gradCalls },
    get patCalls() { return patCalls },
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
    clip(rule) { ops.push(['clip', rule ?? 'nonzero']) },
    clearRect(x, y, w, h) { ops.push(['clearRect', x, y, w, h]) },
    rect(x, y, w, h) { ops.push(['rect', x, y, w, h]) },
    arc(x, y, r) { ops.push(['arc', x, y, r]) },
    arcTo(x1, y1, x2, y2, r) { ops.push(['arcTo', x1, y1, x2, y2, r]) },
    ellipse(cx, cy, rx, ry) { ops.push(['ellipse', cx, cy, rx, ry]) },
    moveTo(x, y) { ops.push(['M', x, y]) },
    lineTo(x, y) { ops.push(['L', x, y]) },
    bezierCurveTo(x1, y1, x2, y2, x, y) { ops.push(['C', x1, y1, x2, y2, x, y]) },
    setLineDash: noop,
    fill(rule) { ops.push(['fill', rule ?? 'nonzero', this.fillStyle, this.shadowColor, this.shadowBlur]) },
    stroke() { ops.push(['stroke', this.strokeStyle, this.lineWidth, this.shadowColor, this.shadowBlur]) },
    fillRect(x, y, w, h) { ops.push(['fillRect', this.fillStyle, x, y, w, h, this.shadowBlur]) },
    strokeRect(x, y, w, h) { ops.push(['strokeRect', this.strokeStyle, x, y, w, h]) },
    fillText(t, x, y) { ops.push(['fillText', String(t), x, y, this.fillStyle]) },
    strokeText(t, x, y) { ops.push(['strokeText', String(t), x, y]) },
    drawImage: noop,
    measureText: t => ({ width: Array.from(String(t)).length * 8 }),
    createLinearGradient(x0, y0, x1, y1) {
      gradCalls++
      const stops = []
      return {
        kind: 'linear', x0, y0, x1, y1, stops,
        addColorStop(off, c) { stops.push([off, c]) }
      }
    },
    createRadialGradient(fx, fy, r0, cx, cy, r1) {
      gradCalls++
      const stops = []
      return {
        kind: 'radial', fx, fy, r0, cx, cy, r1, stops,
        addColorStop(off, c) { stops.push([off, c]) }
      }
    },
    createPattern(tile, repeat) {
      patCalls++
      return {
        kind: 'pattern',
        tileWidth: tile.width,
        tileHeight: tile.height,
        repeat,
        transform: null,
        setTransform(m) { this.transform = m }
      }
    }
  }
}

function makeMockCanvas(w = 1200, h = 800) {
  const ctx = makeRecordingCtx()
  const el = makeTrackedTarget({
    style: {},
    clientWidth: w,
    clientHeight: h,
    width: w,
    height: h,
    parentElement: null,
    setAttribute: noop,
    removeAttribute: noop,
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

let server, dx, schemaMod

before(async () => {
  globalThis.window = makeTrackedTarget({
    devicePixelRatio: 2,
    innerWidth: 1200,
    innerHeight: 800,
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    getComputedStyle: el => ({ position: el?.style?.position || 'relative' })
  })
  globalThis.getComputedStyle = globalThis.window.getComputedStyle
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = noop
  globalThis.document = makeTrackedTarget({
    hidden: false,
    fonts: { addEventListener: noop, removeEventListener: noop },
    createElement: tag => (tag === 'canvas' ? makeMockCanvas() : makeMockContainer())
  })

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

  ;[schemaMod, dx] = await Promise.all([
    server.ssrLoadModule('/src/dxCanvas/schema.ts'),
    server.ssrLoadModule('/src/dxCanvas/index.ts')
  ])
})

after(async () => {
  await server?.close()
})

test('E-W3 椭圆弧 A 全部 6 类边界与受控 d 解析门禁：紧贴标志位、rx=0 退化、负半径、弦长放大、起终点重合及 <1e-6 包围盒 / <1e-3px 弧长精度', () => {
  const { parseSvgPathD, VECTOR_LIMITS } = schemaMod
  const { buildPathArcTable, computePathBounds, sampleArcTable } = dx

  // 1. 紧贴标志位简写：A10 10 0 0120 20 与 a10,10 0 10-20.5.5
  const compact1 = parseSvgPathD('M10 10 A10 10 0 0120 20')
  const spaced1 = parseSvgPathD('M10 10 A10 10 0 0 1 20 20')
  assert.equal(compact1.ok, true)
  assert.equal(spaced1.ok, true)
  assert.deepEqual(compact1.commands, spaced1.commands, '紧贴标志位 0120 必须精确拆解为 largeArc=0, sweep=1, x=20')

  const compactRel = parseSvgPathD('M30 30a10,10 0 10-20.5.5')
  const spacedRel = parseSvgPathD('M30 30 a 10 10 0 1 0 -20.5 0.5')
  assert.equal(compactRel.ok, true)
  assert.deepEqual(compactRel.commands, spacedRel.commands)

  // 2. rx=0 或 ry=0 退化为直线段 L
  const zeroRx = parseSvgPathD('M0 0 A0 25 30 1 1 30 40')
  const zeroRy = parseSvgPathD('M0 0 A25 0 30 0 0 30 40')
  assert.equal(zeroRx.ok, true)
  assert.equal(zeroRy.ok, true)
  assert.deepEqual(zeroRx.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 30, y: 40 }
  ])
  assert.deepEqual(zeroRy.commands, zeroRx.commands)
  assert.ok(Math.abs(buildPathArcTable(zeroRx.commands).totalLength - 50) < 1e-9)

  // 3. 负半径取绝对值等价
  const negR = parseSvgPathD('M0 0 A-40 -25 25 1 1 50 30')
  const posR = parseSvgPathD('M0 0 A40 25 25 1 1 50 30')
  assert.equal(negR.ok, true)
  assert.deepEqual(negR.commands, posR.commands)

  // 4. 弦长大于直径（弦长 100 > 直径 20）：按比例均匀放大至半径 50，0 NaN
  const scaled = parseSvgPathD('M0 0 A10 10 0 0 1 100 0')
  assert.equal(scaled.ok, true)
  const scaledBox = computePathBounds(scaled.commands)
  assert.ok(Math.abs(scaledBox.minX - 0) < 1e-6)
  assert.ok(Math.abs(scaledBox.maxX - 100) < 1e-6)
  assert.ok(Math.abs(scaledBox.minY - -50) < 1e-6)
  assert.ok(Math.abs(scaledBox.maxY - 0) < 1e-6)
  const scaledArc = buildPathArcTable(scaled.commands)
  assert.ok(Math.abs(scaledArc.totalLength - 50 * Math.PI) < 1e-3, `放大半圆弧长误差: ${Math.abs(scaledArc.totalLength - 50 * Math.PI)}`)

  // 5. 起终点重合直接忽略（不产出无效曲线或 NaN）
  const coincident = parseSvgPathD('M25 35 A40 40 0 1 1 25 35 L45 35')
  assert.equal(coincident.ok, true)
  assert.deepEqual(coincident.commands, [
    { op: 'M', x: 25, y: 35 },
    { op: 'L', x: 45, y: 35 }
  ])

  // 6. 整圆与 35° 旋转椭圆：三次贝塞尔解析极值包围盒误差 < 1e-6，弧长与采样点误差 < 1e-3 px
  const fullCircle = parseSvgPathD('M150 50 A100 100 0 1 1 -50 50 A100 100 0 1 1 150 50 Z')
  assert.equal(fullCircle.ok, true)
  // 每个 180° 半圆按 15° (π/12) 拆 12 段 C，共 24 段 C
  assert.equal(fullCircle.commands.filter(c => c.op === 'C').length, 24)
  const circleBox = computePathBounds(fullCircle.commands)
  assert.ok(Math.abs(circleBox.minX - -50) < 1e-6)
  assert.ok(Math.abs(circleBox.minY - -50) < 1e-6)
  assert.ok(Math.abs(circleBox.maxX - 150) < 1e-6)
  assert.ok(Math.abs(circleBox.maxY - 150) < 1e-6)

  const circleArc = buildPathArcTable(fullCircle.commands)
  const expectedCircumference = 200 * Math.PI
  assert.ok(
    Math.abs(circleArc.totalLength - expectedCircumference) < 1e-3,
    `整圆周长误差 ${Math.abs(circleArc.totalLength - expectedCircumference)} >= 1e-3`
  )
  const quarterSample = sampleArcTable(circleArc, expectedCircumference * 0.25)
  assert.ok(quarterSample)
  assert.ok(Math.hypot(quarterSample.x - 50, quarterSample.y - 150) < 1e-3)

  // 35° 旋转椭圆解析极值公式 vs 理论椭圆极值 (sqrt((rx*cosφ)^2 + (ry*sinφ)^2))
  const rx = 80, ry = 35, deg = 35, phi = (deg * Math.PI) / 180
  const pEastX = rx * Math.cos(phi), pEastY = rx * Math.sin(phi)
  const pWestX = -pEastX, pWestY = -pEastY
  const rotEllipse = parseSvgPathD(
    `M${pEastX} ${pEastY} A${rx} ${ry} ${deg} 1 1 ${pWestX} ${pWestY} A${rx} ${ry} ${deg} 1 1 ${pEastX} ${pEastY} Z`
  )
  assert.equal(rotEllipse.ok, true)
  const rotBox = computePathBounds(rotEllipse.commands)
  const exactHalfW = Math.hypot(rx * Math.cos(phi), ry * Math.sin(phi))
  const exactHalfH = Math.hypot(rx * Math.sin(phi), ry * Math.cos(phi))
  assert.ok(Math.abs(rotBox.maxX - exactHalfW) < 1e-6 && Math.abs(rotBox.minX + exactHalfW) < 1e-6)
  assert.ok(Math.abs(rotBox.maxY - exactHalfH) < 1e-6 && Math.abs(rotBox.minY + exactHalfH) < 1e-6)

  // 受控安全边界：拒绝 >16KB、>1024 段、未授权指令 S/T、非法标志位、控制字符与相对累加坐标越界 (Minor-2)
  assert.equal(parseSvgPathD('').ok, false)
  assert.equal(parseSvgPathD('L10 10').ok, false)
  assert.equal(parseSvgPathD('M0 0 S10 10 20 20').ok, false)
  assert.equal(parseSvgPathD('M0 0 T20 20').ok, false)
  assert.equal(parseSvgPathD('M0 0 A10 10 0 2 1 20 20').code, 'INVALID_FLAG')
  assert.equal(parseSvgPathD('M0 0 L10 10\x07').code, 'CONTROL_CHAR')
  assert.equal(parseSvgPathD('M0 0 h600000000 h600000000').code, 'INVALID_NUMBER')
  assert.equal(parseSvgPathD('M0 0 v-600000000 v-600000000').code, 'INVALID_NUMBER')
  assert.equal(parseSvgPathD('M0 0 l600000000 0 l600000000 0').code, 'INVALID_NUMBER')
  assert.equal(parseSvgPathD('M0 0 c600000000 0 600000000 0 600000000 0 c600000000 0 0 0 0 0').code, 'INVALID_NUMBER')
  assert.equal(parseSvgPathD('M0 0 q600000000 0 600000000 0 q600000000 0 0 0').code, 'INVALID_NUMBER')
  assert.equal(parseSvgPathD('M600000000 0 m600000000 0').code, 'INVALID_NUMBER')
  const over16kb = 'M0 0 ' + 'L100 200 '.repeat(2000)
  assert.ok(Buffer.byteLength(over16kb, 'utf8') > VECTOR_LIMITS.maxPathDBytes)
  assert.equal(parseSvgPathD(over16kb).code, 'PATH_TOO_LARGE')
  const over1024Segs = 'M0 0' + 'h1'.repeat(1025)
  assert.equal(parseSvgPathD(over1024Segs).code, 'TOO_MANY_SEGMENTS')
})

test('E-W3 VectorPath 渲染、evenodd 镂空拾取、clipShape 容器内外拾取、4 种 fillPattern 与渐变缓存', () => {
  const { Creator, Group, Box, Rect, Scene, Vector2, VectorPath, clearVectorStyleCache } = dx

  const container = makeMockContainer(800, 600)
  const scene = new Scene({ container })
  clearVectorStyleCache()

  try {
    // 1. VectorPath evenodd 同向双环镂空拾取与 Canvas bezierCurveTo 同源渲染
    const donut = new VectorPath({
      uuid: 'donut-path',
      position: [100, 100],
      d: 'M0 0 H100 V100 H0 Z M25 25 H75 V75 H25 Z',
      fillRule: 'evenodd',
      style: {
        fillGradient: {
          type: 'linear',
          x0: 0, y0: 0, x1: 100, y1: 100,
          stops: [
            { offset: 0, color: '#0E6E9E' },
            { offset: 1, color: '#38BDF8' }
          ]
        },
        strokeStyle: '#183452',
        lineWidth: 2
      }
    })
    scene.add(donut)
    scene.drawFrame()

    // 镂空中心 (150, 150) 在 evenodd 下不命中，环带 (115, 150) 命中
    assert.equal(donut.isPointInGraph(new Vector2(150, 150)), false)
    assert.equal(scene.isPointInGraph(new Vector2(150, 150)), null)
    assert.equal(donut.isPointInGraph(new Vector2(115, 150)), donut)
    assert.equal(scene.isPointInGraph(new Vector2(115, 150)), donut)

    // 切换为 nonzero 后同向内环中心命中
    donut.fillRule = 'nonzero'
    assert.equal(donut.isPointInGraph(new Vector2(150, 150)), donut)
    donut.fillRule = 'evenodd'

    // Creator 反序列化与 clone 往返无损
    const cloned = Creator.get('Path').one(donut.toJSON())
    assert.equal(cloned instanceof VectorPath, true)
    assert.equal(cloned.fillRule, 'evenodd')
    assert.deepEqual(cloned.toJSON(), donut.toJSON())

    // 渐变版本缓存：连续重绘不重复创建 CanvasGradient
    const gradBefore = scene.ctx.gradCalls
    scene.markFullRedraw()
    scene.drawFrame()
    assert.equal(scene.ctx.gradCalls, gradBefore, '同样式同主题连续帧必须命中 CanvasGradient 缓存')

    // 2. clipShape (Group ellipse + Box path) 裁剪区内外拾取（含 Scene 空间哈希路径）
    const clippedGroup = new Group({
      uuid: 'clip-grp',
      position: [300, 100],
      clipShape: { type: 'ellipse', cx: 50, cy: 50, rx: 40, ry: 30 }
    })
    const bigChild = new Rect({
      uuid: 'big-child',
      width: 100,
      height: 100,
      style: { fillStyle: '#254F82' }
    })
    clippedGroup.add(bigChild)

    const clippedBox = new Box({
      uuid: 'clip-box',
      position: [450, 100],
      padding: [10, 10],
      clipShape: { type: 'path', d: 'M0 0 L60 0 L60 60 Z' },
      style: { fillStyle: '#FBF9F4', strokeStyle: '#254F82' }
    })
    clippedBox.add(new Rect({ uuid: 'box-inner', width: 60, height: 60, style: { fillStyle: '#38BDF8' } }))
    scene.add(clippedGroup, clippedBox)
    scene.drawFrame()

    // 椭圆中心 (350, 150) 在裁剪区内 -> 命中 bigChild；矩形四角 (305, 105) 在椭圆外 -> 不命中！
    assert.equal(clippedGroup.isPointInGraph(new Vector2(350, 150)), bigChild)
    assert.equal(scene.isPointInGraph(new Vector2(350, 150)), bigChild)
    assert.equal(clippedGroup.isPointInGraph(new Vector2(305, 105)), false)
    assert.equal(scene.isPointInGraph(new Vector2(305, 105)), null)

    // Box 三角形裁剪路径：右上半区 (490, 110) 命中，左下半区 (460, 145) 被裁剪排除！
    assert.equal(clippedBox.isPointInGraph(new Vector2(490, 110)), clippedBox)
    assert.equal(clippedBox.isPointInGraph(new Vector2(460, 145)), false)

    // 3. 全部 4 种参数化矢量图案缓存与无 createPattern 安全降级
    const kinds = ['hatch-45', 'hatch-cross', 'dots', 'stripe']
    for (let i = 0; i < kinds.length; i++) {
      scene.add(
        new Rect({
          position: [100 + i * 70, 260],
          width: 50,
          height: 40,
          style: {
            fillPattern: {
              type: kinds[i],
              color: '#254F82',
              background: '#FBF9F4',
              spacing: 10,
              strokeWidth: 1.5,
              radius: 2
            }
          }
        })
      )
    }
    const patBefore = scene.ctx.patCalls
    scene.markFullRedraw()
    scene.drawFrame()
    assert.equal(scene.ctx.patCalls - patBefore, 4, '4 种图案各生成 1 张离屏瓦片')
    scene.markFullRedraw()
    scene.drawFrame()
    assert.equal(scene.ctx.patCalls - patBefore, 4, '第 2 帧完全复用已缓存的 CanvasPattern')
  } finally {
    scene.destroy()
  }
})

test('E-W3 pathLabel 防倒字切向翻转、LOD 跳过外发光与 glow / pathLabel 脏矩形物理像素外扩零截断', () => {
  const {
    Line,
    Rect,
    Scene,
    VectorPath,
    buildPathArcTable,
    buildPolylineArcTable,
    computeVisualOverflowPad,
    computeVisualOverflowPhysicalPx,
    layoutPathLabelGlyphs,
    parseSvgPathD
  } = dx

  // 1. 正向 (0,50)->(100,50) 与反向 (100,50)->(0,50) 的防倒字对比
  const lrTable = buildPolylineArcTable([[0, 50], [100, 50]])
  const rlTable = buildPolylineArcTable([[100, 50], [0, 50]])

  const lrLayout = layoutPathLabelGlyphs(lrTable, { text: '10kV', offset: -12, upright: true })
  const rlLayout = layoutPathLabelGlyphs(rlTable, { text: '10kV', offset: -12, upright: true })
  const rlRaw = layoutPathLabelGlyphs(rlTable, { text: '10kV', offset: -12, upright: false })

  assert.equal(lrLayout.flipped, false)
  assert.equal(rlLayout.flipped, true, '反向路径默认 upright=true 必须自动翻转防倒字')
  assert.equal(rlRaw.flipped, false, '显式 upright=false 保留原始切线方向')

  // 翻转后所有字形角度为 0（正立），字符从左向右递增阅读（绝不反序成 Vk01），且法向偏移同样落在 y=38 上方
  for (let i = 0; i < rlLayout.glyphs.length; i++) {
    assert.ok(Math.abs(rlLayout.glyphs[i].angleRad) < 1e-6)
    assert.ok(Math.abs(rlLayout.glyphs[i].y - 38) < 1e-6)
    if (i > 0) {
      assert.ok(rlLayout.glyphs[i].x > rlLayout.glyphs[i - 1].x, '防倒字翻转后字符屏幕 X 顺序仍须从左向右递增')
    }
  }

  // 下半圆弧从右向左扫掠：开启 upright 后每个字符的 cos(angleRad) >= 0，绝不倒悬
  const semi = parseSvgPathD('M100 0 A50 50 0 0 1 0 0')
  const semiLayout = layoutPathLabelGlyphs(buildPathArcTable(semi.commands), { text: '母联Ⅰ回', upright: true })
  assert.equal(semiLayout.flipped, true)
  for (const g of semiLayout.glyphs) {
    assert.ok(Math.cos(g.angleRad) >= -1e-6, `圆弧字形角 ${g.angleRad} 不得倒立`)
  }

  // 2. glow 脏矩形外扩（不受 zoom<1 错缩）+ LOD 0 启用 / LOD 1,2 自动跳过 + pathLabel 外框纳入脏区
  const container = makeMockContainer(1000, 700)
  const scene = new Scene({ container })
  try {
    const glowRect = new Rect({
      uuid: 'glow-node',
      position: [200, 200],
      width: 80,
      height: 40,
      style: {
        fillStyle: '#0E6E9E',
        glow: { color: '#38BDF8', blur: 20 }
      }
    })
    const labeledLine = new Line({
      uuid: 'labeled-line',
      points: [[100, 400], [300, 400]],
      pathLabel: { text: '110kV江北线', offset: -24, fontSize: 14 },
      style: { strokeStyle: '#C9362B', lineWidth: 2 }
    })
    const labeledPath = new VectorPath({
      uuid: 'labeled-path',
      d: 'M400 300 A80 80 0 0 1 560 300',
      pathLabel: { text: '旁路母线', offset: -16, fontSize: 12 },
      style: { strokeStyle: '#254F82', lineWidth: 2 }
    })
    scene.add(glowRect, labeledLine, labeledPath)

    // computeVisualOverflowPad 纳入 glow.blur * 2 = 40，且 zoom=0.5 时物理像素外扩仍 >= 42px（绝不缩水为 20px）
    assert.ok(computeVisualOverflowPad(glowRect, 1) >= 40)
    assert.ok(computeVisualOverflowPhysicalPx(glowRect, 0.5, 1.5) >= 42)
    assert.ok(computeVisualOverflowPad(labeledLine, 1) >= 24)

    // LOD 0 (zoom = 1): glow 生效，shadowBlur === 20
    scene.camera.zoom = 1
    scene.ctx.ops.length = 0
    scene.drawFrame()
    const lod0Fill = scene.ctx.ops.find(op => op[0] === 'fillRect' && op[6] === 20)
    assert.ok(lod0Fill, 'LOD 0 下应输出 blur=20 的柔和外发光')

    // 触发局部脏矩形重绘（zoom=0.5? 注意 zoom>=0.45 仍为 LOD 0）：核实物理脏矩形完整包裹 20*2=40px 外发光边缘
    scene.camera.zoom = 0.5
    scene.markFullRedraw()
    scene.drawFrame() // 建立 zoom=0.5 基准帧 (dpr=2, world 200..280 -> screen 100..140 -> phys 200..280)
    glowRect.style = { ...glowRect.style, fillStyle: '#1D56B8' }
    glowRect.updateStateStyle()
    scene.ctx.ops.length = 0
    scene.drawFrame()
    assert.equal(scene.lastPassWasPartial, true, '单节点改色应走局部脏矩形重绘')
    const clipRectOp = scene.ctx.ops.find(op => op[0] === 'rect')
    assert.ok(clipRectOp, '局部重绘应设置物理裁剪框')
    const [, rx, ry, rw, rh] = clipRectOp
    // 物理矩形本体 [200..280, 200..240]，四向外扩 >= 40px => rx <= 160, rx+rw >= 320, ry <= 160, ry+rh >= 280
    assert.ok(rx <= 160 && rx + rw >= 320 && ry <= 160 && ry + rh >= 280, `脏矩形未完整包裹 glow: ${JSON.stringify(clipRectOp)}`)

    // LOD 1 (zoom = 0.3 < 0.45): 自动跳过外发光（shadowBlur === 0）
    scene.camera.zoom = 0.3
    scene.markFullRedraw()
    scene.ctx.ops.length = 0
    scene.drawFrame()
    const lod1GlowHits = scene.ctx.ops.filter(op => op[0] === 'fillRect' && op[6] > 0)
    assert.equal(lod1GlowHits.length, 0, 'LOD 1/2 必须自动跳过 glow 外发光')
  } finally {
    scene.destroy()
  }
})

test('E-W3 R1 防回归 [Major-2 & Major-3]：水平/垂直粗描边路径场景拾取、fillStyle=none 空心矩形不误命中及旋转 180° pathLabel 脏区缓存不变性', () => {
  const { Line, Scene, Vector2, VectorPath, computeVisualOverflowPhysicalPx } = dx
  const container = makeMockContainer(900, 700)
  const scene = new Scene({ container })
  try {
    // 1. [Major-2] 水平粗描边路径 M 0 200 L 200 200 (lineWidth=8) 经 SpatialHashGrid 在 (100, 202) 准确点中
    const horizStrokePath = new VectorPath({
      uuid: 'horiz-stroke',
      d: 'M 0 200 L 200 200',
      style: { strokeStyle: '#254F82', lineWidth: 8 }
    })
    const vertStrokePath = new VectorPath({
      uuid: 'vert-stroke',
      d: 'M 320 50 L 320 250',
      style: { strokeStyle: '#254F82', lineWidth: 2 }
    })
    // 2. [Major-2] fillStyle: 'none' 与 'transparent' 空心闭合矩形：点击内部中心 (50, 50) 必须返回 null，点击边框 (50, 1) 命中
    const hollowNoneRect = new VectorPath({
      uuid: 'hollow-none',
      d: 'M 0 0 H 100 V 100 H 0 Z',
      style: { fillStyle: 'none', strokeStyle: '#183452', lineWidth: 4 }
    })
    const hollowTransparentRect = new VectorPath({
      uuid: 'hollow-trans',
      position: [400, 0],
      d: 'M 0 0 H 100 V 100 H 0 Z',
      style: { fillStyle: 'transparent', strokeStyle: '#183452', lineWidth: 4 }
    })

    scene.add(horizStrokePath, vertStrokePath, hollowNoneRect, hollowTransparentRect)
    scene.drawFrame()

    assert.equal(scene.isPointInGraph(new Vector2(100, 202)), horizStrokePath, '水平粗描边路径 (100, 202) 必须命中')
    assert.equal(scene.isPointInGraph(new Vector2(100, 203.8)), horizStrokePath, '粗描边外沿 (100, 203.8) 必须命中')
    assert.equal(scene.isPointInGraph(new Vector2(322, 150)), vertStrokePath, '垂直开放描边路径 (322, 150) 必须命中')

    assert.equal(hollowNoneRect.isPointInGraph(new Vector2(50, 50)), false)
    assert.equal(scene.isPointInGraph(new Vector2(50, 50)), null, 'fillStyle: none 空心矩形中心 (50, 50) 严禁误命中')
    assert.equal(scene.isPointInGraph(new Vector2(50, 1.5)), hollowNoneRect, '空心矩形描边上 (50, 1.5) 应正常命中')
    assert.equal(scene.isPointInGraph(new Vector2(450, 50)), null, 'fillStyle: transparent 空心矩形中心严禁误命中')

    // 3. [Major-3] 拱形路径在 rotate=0 时 offset:+24 落于拱内，旋转 180° 后防倒字翻至拱外，_labelPadCache 一次性覆盖双方向
    const archPath = new VectorPath({
      uuid: 'rot-arch-label',
      position: [500, 420],
      d: 'M -80 0 A 80 80 0 0 1 80 0',
      pathLabel: { text: '110kV旁路母线', offset: 24, upright: true, fontSize: 16 },
      style: { strokeStyle: '#C9362B', lineWidth: 2 }
    })
    const asymLine = new Line({
      uuid: 'rot-line-label',
      position: [500, 540],
      points: [[0, 0], [120, 0], [120, 60]],
      pathLabel: { text: '母联分段', ratio: 0.25, offset: 22, upright: true, fontSize: 14 },
      style: { strokeStyle: '#254F82', lineWidth: 2 }
    })
    scene.add(archPath, asymLine)
    scene.markFullRedraw()
    scene.drawFrame()

    const padAtZero = archPath.getPathLabelLocalPad()
    assert.ok(padAtZero >= 34, `rotate=0 时即应缓存包含翻转方向的最大外扩 (>=34)，实测 ${padAtZero}`)
    assert.ok(asymLine.getPathLabelLocalPad() >= 30)

    archPath.rotate = Math.PI
    assert.equal(archPath.getPathLabelLocalPad(), padAtZero, '旋转 180° 后局部外扩上界保持稳定且充分')
    assert.ok(computeVisualOverflowPhysicalPx(archPath, 1, 2) >= 70)

    // 4. [Major-1] VectorPath.bounds 与 core/geometry 四组圆弧反例完全一致
    const vp1 = new VectorPath({ d: 'M0 20 A20 20 0 0120 0 H140 A20 20 0 01160 20 V90 H0 Z' })
    assert.deepEqual([vp1.bounds.min.x, vp1.bounds.min.y, vp1.bounds.max.x, vp1.bounds.max.y].map(v => Math.round(v * 1e4) / 1e4), [0, 0, 160, 90])
    const vp2 = new VectorPath({ d: 'M 0 0 A 10 10 0 0 1 100 0' })
    assert.deepEqual([vp2.bounds.min.x, vp2.bounds.min.y, vp2.bounds.max.x, vp2.bounds.max.y].map(v => Math.round(v * 1e4) / 1e4), [0, -50, 100, 0])
    const vp3 = new VectorPath({ d: 'M 0 0 A 100 100 0 1 1 0 1' })
    assert.ok(Math.abs(vp3.bounds.min.x) < 1e-6 && Math.abs(vp3.bounds.min.y + 99.5) < 1e-6 && Math.abs(vp3.bounds.max.x - (Math.sqrt(10000 - 0.25) + 100)) < 1e-5 && Math.abs(vp3.bounds.max.y - 100.5) < 1e-6)
    const vp4 = new VectorPath({ d: 'M 0 0 A 50 50 0 0 1 100 0', rotate: Math.PI / 4 })
    assert.ok(Math.abs(vp4.bounds.min.x) < 1e-5 && Math.abs(vp4.bounds.min.y - (25 * Math.SQRT2 - 50)) < 1e-5 && Math.abs(vp4.bounds.max.x - (25 * Math.SQRT2 + 50)) < 1e-5 && Math.abs(vp4.bounds.max.y - 50 * Math.SQRT2) < 1e-5)
  } finally {
    scene.destroy()
  }
})
