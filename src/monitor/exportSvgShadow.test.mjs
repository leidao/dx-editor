import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'

let vite, exportSvg, measureInkBounds, buildExportNodes, emptyProject

function makeCanvas() {
  const context = {
    font: '12px sans-serif',
    save() {}, restore() {}, beginPath() {}, rotate() {},
    scale() {}, translate() {}, moveTo() {}, lineTo() {}, closePath() {},
    arcTo() {}, stroke() {}, fill() {}, strokeRect() {}, fillRect() {},
    ellipse() {}, fillText() {}, strokeText() {}, drawImage() {},
    getImageData(_x, _y, w, h) {
      return { data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }
    },
    measureText(text) {
      return {
        width: text.length * 8,
        actualBoundingBoxLeft: 1,
        actualBoundingBoxRight: text.length * 8,
        actualBoundingBoxAscent: 8,
        actualBoundingBoxDescent: 2
      }
    }
  }
  return {
    width: 300,
    height: 150,
    getContext: () => context
  }
}

before(async () => {
  globalThis.document = {
    createElement: makeCanvas,
    fonts: { ready: Promise.resolve(), check: () => true }
  }
  globalThis.Image = class {
    set src(value) {
      this.url = value
      queueMicrotask(() => {
        this.complete = true
        this.naturalWidth = 40
        this.onload?.()
      })
    }
    get src() { return this.url }
    removeAttribute(name) { if (name === 'src') this.url = undefined }
  }
  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  ;({ emptyProject } = await vite.ssrLoadModule('/src/monitor/model.ts'))
  ;({ exportSvg } = await vite.ssrLoadModule('/src/monitor/exportSvg.ts'))
  ;({ measureInkBounds, buildExportNodes } = await vite.ssrLoadModule('/src/monitor/exportPng.ts'))
})

beforeEach(() => {
  document.fonts = { ready: Promise.resolve(), check: () => true }
})

after(() => vite?.close())

const drawing = (children, projectOverrides = {}) => ({
  schemaVersion: 2,
  project: { ...emptyProject('SVG 阴影与半透明一致性测试'), ...projectOverrides },
  children
})

const SPRITE_SVG = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" viewBox="0 0 80 40">' +
  '<rect width="40" height="40" fill="#1767dd"/><rect x="40" width="40" height="40" fill="#d52324"/></svg>'
)

const JUNCTION_SRC = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="#254F82"/></svg>'
)

function assertWellFormedAndUniqueIds(xml) {
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'))
  const stripped = xml.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, '')
  assert.equal(stripped.includes('&'), false, '存在未转义的 &')

  const stack = []
  const ids = new Set()
  const tagRe = /<(\/?)([a-zA-Z_][\w:.-]*)([^>]*?)(\/?)>/g
  let match
  while ((match = tagRe.exec(xml)) !== null) {
    const [, closing, name, attrs, selfClosing] = match
    if (!closing) {
      // 严禁任何单个元素同时携带 filter 与 opacity（或 filter 与 clip-path）
      const hasFilter = /\bfilter\s*=/.test(attrs)
      const hasOpacity = /\bopacity\s*=/.test(attrs)
      const hasClip = /\bclip-path\s*=/.test(attrs)
      assert.equal(
        hasFilter && hasOpacity,
        false,
        `标签 <${name}${attrs}> 同时携带了 filter 与 opacity，会触发 SVG 先滤镜后透明失真`
      )
      assert.equal(
        hasFilter && hasClip,
        false,
        `标签 <${name}${attrs}> 同时携带了 filter 与 clip-path，会导致阴影被裁剪框切掉`
      )
      const idMatch = attrs.match(/\bid="([^"]+)"/)
      if (idMatch) {
        assert.equal(ids.has(idMatch[1]), false, `重复的 SVG id="${idMatch[1]}"`)
        ids.add(idMatch[1])
      }
    }
    if (closing) {
      assert.equal(stack.pop(), name, `标签闭合不匹配: </${name}>`)
    } else if (!selfClosing) {
      stack.push(name)
    }
  }
  assert.deepEqual(stack, [])
  return ids
}

test('DX-20261230-01: 全部 7 类图元在半透明 (globalAlpha < 1) + 阴影下严格外层 filter、内层 opacity/clip-path，且保留语义节点标签', async () => {
  const shadow = {
    shadowColor: 'rgba(15, 23, 42, 0.45)',
    shadowBlur: 10,
    shadowOffsetX: 8,
    shadowOffsetY: 6
  }
  const doc = drawing([
    {
      uuid: 's-rect', tag: 'Rect', position: [20, 30], width: 80, height: 50,
      style: { fillStyle: '#ef4444', strokeStyle: '#991b1b', lineWidth: 2, globalAlpha: 0.5, ...shadow }
    },
    {
      uuid: 's-table', tag: 'Rect', position: [140, 30], width: 120, height: 60,
      style: { fillStyle: '#ffffff', strokeStyle: '#334155', lineWidth: 1, globalAlpha: 0.6, ...shadow },
      userData: { table: { header: true, color: '#1e293b', fontSize: 12, cells: [['间隔', '状态'], ['101', '合']] } }
    },
    {
      uuid: 's-line', tag: 'Line', points: [[20, 140], [220, 140]],
      style: { strokeStyle: '#2563eb', lineWidth: 4, globalAlpha: 0.55, ...shadow },
      userData: { role: 'wire', connections: { end: { targetId: 's-junc', portIndex: 0 } } }
    },
    {
      uuid: 's-junc', tag: 'Img', name: '连接点', position: [220, 140], size: [12, 12], offset: [-6, -6],
      src: JUNCTION_SRC,
      style: { globalAlpha: 0.65, ...shadow },
      userData: { junction: true, ellipseData: [{ x: 6, y: 6 }], portSize: [12, 12] }
    },
    {
      uuid: 's-ell', tag: 'Ellipse', position: [320, 60], width: 50, height: 30,
      style: { fillStyle: '#10b981', globalAlpha: 0.5, ...shadow }
    },
    {
      uuid: 's-pie', tag: 'Ellipse', position: [400, 60], width: 40, height: 40, startAngle: 0, endAngle: 120,
      style: { fillStyle: '#f59e0b', globalAlpha: 0.5, ...shadow }
    },
    {
      uuid: 's-text', tag: 'Text', position: [60, 210], text: '主变 10kV\n半透明阴影',
      style: { fillStyle: '#0f172a', fontSize: 16, globalAlpha: 0.7, ...shadow }
    },
    {
      uuid: 's-img-clip', tag: 'Img', position: [200, 200], size: [40, 40], offset: [-20, -20],
      view: { x: 0, y: 0, width: 40, height: 40 }, src: SPRITE_SVG,
      style: { globalAlpha: 0.6, ...shadow }
    },
    {
      uuid: 's-box', tag: 'Box', position: [300, 200], padding: [14, 8], cornerRadius: 4,
      style: { fillStyle: '#eef5ff', strokeStyle: '#1767dd', globalAlpha: 0.5, ...shadow },
      children: [{ uuid: 's-box-txt', tag: 'Text', text: 'QF101', style: { fillStyle: '#1767dd', fontSize: 12 } }]
    },
    {
      uuid: 's-group', tag: 'Group', position: [420, 200],
      style: { globalAlpha: 0.45, ...shadow },
      children: [
        { uuid: 's-grp-r1', tag: 'Rect', width: 30, height: 30, style: { fillStyle: '#6366f1' } },
        { uuid: 's-grp-r2', tag: 'Rect', position: [15, 15], width: 30, height: 30, style: { fillStyle: '#ec4899' } }
      ]
    }
  ])

  const { svg } = await exportSvg(doc)
  assertWellFormedAndUniqueIds(svg)

  // 1. rgba 阴影颜色应拆分为标准 flood-color + flood-opacity
  assert.match(svg, /<feDropShadow dx="8" dy="6" stdDeviation="5" flood-color="rgb\(15, 23, 42\)" flood-opacity="0\.45"\/>/)

  // 2. 外层 <g filter="url(#...)"> 包裹内层带 opacity 的语义节点
  assert.match(svg, /<g transform="translate\(20 30\)" filter="url\(#dx-shadow-[0-9a-f]{8}-\d+\)"><rect data-uuid="s-rect"[^>]*opacity="0\.5"\/>/)
  assert.match(svg, /<g filter="url\(#dx-shadow-[0-9a-f]{8}-\d+\)"><path data-uuid="s-line" data-role="wire"[^>]*opacity="0\.55"\/>/)
  assert.match(svg, /<g transform="translate\(220 140\)" filter="url\(#dx-shadow-[0-9a-f]{8}-\d+\)"><circle data-uuid="s-junc" data-role="junction"[^>]*opacity="0\.65"\/>/)
  assert.match(svg, /<g transform="translate\(320 60\)" filter="url\(#dx-shadow-[0-9a-f]{8}-\d+\)"><ellipse data-uuid="s-ell"[^>]*opacity="0\.5"\/>/)
  assert.match(svg, /<g transform="translate\(400 60\)" filter="url\(#dx-shadow-[0-9a-f]{8}-\d+\)"><path data-uuid="s-pie"[^>]*opacity="0\.5"\/>/)
  assert.match(svg, /<g transform="translate\(60 210\)" filter="url\(#dx-shadow-[0-9a-f]{8}-\d+\)"><text data-uuid="s-text"[^>]*opacity="0\.7">/)

  // 3. 带 view 裁剪的 Img：外层承载 filter，内层承载 opacity 与 clip-path，阴影不被图片框切掉
  assert.match(
    svg,
    /<g transform="translate\(200 200\)" filter="url\(#dx-shadow-[0-9a-f]{8}-\d+\)"><g data-uuid="s-img-clip" opacity="0\.6" clip-path="url\(#dx-img-clip-[0-9a-f]{8}-\d+\)"><image /
  )

  // 4. 表格 Rect、Box、Group：Group 级阴影生效，且每个复合容器仅输出一次 opacity（内层底框不重复叠加）
  assert.match(svg, /<g transform="translate\(140 30\)" filter="url\(#dx-shadow-[0-9a-f]{8}-\d+\)"><g data-uuid="s-table" data-role="table" opacity="0\.6">/)
  assert.match(svg, /<g transform="translate\(300 200\)" filter="url\(#dx-shadow-[0-9a-f]{8}-\d+\)"><g data-uuid="s-box" opacity="0\.5">/)
  assert.match(svg, /<g transform="translate\(420 200\)" filter="url\(#dx-shadow-[0-9a-f]{8}-\d+\)"><g data-uuid="s-group" opacity="0\.45">/)
})

test('DX-20261230-01: 零高水平导线与大偏移小图元使用 userSpaceOnUse 充裕滤镜区，不因 objectBoundingBox 消失或截断', async () => {
  const doc = drawing([
    {
      uuid: 'h-wire', tag: 'Line', points: [[0, 100], [200, 100]],
      style: { strokeStyle: '#1e40af', lineWidth: 4, shadowColor: '#000000', shadowOffsetX: 0, shadowOffsetY: 16, shadowBlur: 8 },
      userData: { role: 'wire' }
    },
    {
      uuid: 'tiny-far-shadow', tag: 'Rect', position: [50, 20], width: 20, height: 20,
      style: { fillStyle: '#dc2626', globalAlpha: 0.5, shadowColor: '#111827', shadowOffsetX: 70, shadowOffsetY: -50, shadowBlur: 12 }
    }
  ])

  const { svg, viewBox } = await exportSvg(doc)
  assertWellFormedAndUniqueIds(svg)

  // 所有滤镜均采用 userSpaceOnUse + sRGB 色彩空间（对齐 Canvas 2D 合成色域）且宽高严格大于覆盖范围
  const filterRe = /<filter id="([^"]+)" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB" x="(-?\d+)" y="(-?\d+)" width="(\d+)" height="(\d+)">/g
  const filters = []
  let m
  while ((m = filterRe.exec(svg)) !== null) {
    filters.push({ id: m[1], x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) })
  }
  assert.equal(filters.length, 2)

  // 1. 零高水平线 y=100, dy=16, blur=8 => 滤镜区必须覆盖 y ∈ [96, 132] 且高度 > 40
  const wireFilter = filters[0]
  assert.ok(wireFilter.x <= -10 && wireFilter.x + wireFilter.w >= 210)
  assert.ok(wireFilter.y <= 88 && wireFilter.y + wireFilter.h >= 132, `水平线滤镜高度不足: ${JSON.stringify(wireFilter)}`)

  // 2. 20×20 小矩形（局部 0..20）偏移 (+70, -50)，阴影落在 [70..90, -50..-30]，滤镜区必须完整包住本体与远端阴影
  const rectFilter = filters[1]
  assert.ok(rectFilter.x <= -20 && rectFilter.x + rectFilter.w >= 110, `远端 X 阴影被滤镜区截断: ${JSON.stringify(rectFilter)}`)
  assert.ok(rectFilter.y <= -70 && rectFilter.y + rectFilter.h >= 40, `远端 Y 阴影被滤镜区截断: ${JSON.stringify(rectFilter)}`)

  // 3. viewBox 同步由 measureInkBounds 为 (-50 - 3*12) 的上方阴影留足 EXPORT_MARGIN=16 边距
  const [vbLeft, vbTop, vbW, vbH] = viewBox.split(' ').map(Number)
  // 小矩形顶 y=20，阴影上界 = 20 - 50 - 36 = -66，加 16px 边距 => vbTop <= -82
  assert.ok(vbTop <= -82, `viewBox 上边界未留足阴影边距: viewBox=${viewBox}`)
  // 水平线右端 x=200（小矩形阴影右界 = 50+20+70+36 = 176），加边距后右界 >= 216
  assert.ok(vbLeft + vbW >= 216, `viewBox 右边界不足: viewBox=${viewBox}`)
  assert.ok(vbTop + vbH >= 100 + 2 + 16 + 24 + 16, `viewBox 下边界未包含导线下方阴影: viewBox=${viewBox}`)
})

test('DX-20261230-01: 自身旋转/镜像图元与旋转镜像父组内子图元的阴影偏移方向均保持与 Canvas 2D 输出空间一致，并兼容视口缩放模式', async () => {
  const doc = drawing([
    // 顶层自身旋转 90° + X 轴镜像：外层 <g> 仅承载 translate，内层 <rect> 承载 rotate/scale，故 feDropShadow 仍为世界坐标 (+12, +18)
    {
      uuid: 'self-rot-mirror', tag: 'Rect', position: [100, 100], rotate: Math.PI / 2, scale: [-1, 2], width: 40, height: 20,
      style: { fillStyle: '#2563eb', globalAlpha: 0.6, shadowColor: '#000000', shadowOffsetX: 12, shadowOffsetY: 18, shadowBlur: 6 }
    },
    // 嵌套在旋转 90° + X 轴镜像父组内的子矩形：父变换矩阵 L = [[0, -1], [-1, 0]]，逆变换将世界 (+10, +20) 映射为局部 (-20, -10)
    {
      uuid: 'parent-rot-mirror', tag: 'Group', position: [300, 200], rotate: Math.PI / 2, scale: [-1, 1],
      children: [
        {
          uuid: 'nested-child', tag: 'Rect', position: [10, 5], width: 30, height: 20,
          style: { fillStyle: '#16a34a', globalAlpha: 0.5, shadowColor: '#111111', shadowOffsetX: 10, shadowOffsetY: 20, shadowBlur: 4 }
        }
      ]
    }
  ])

  const full = await exportSvg(doc)
  assertWellFormedAndUniqueIds(full.svg)
  assert.match(
    full.svg,
    /<g transform="translate\(100 100\)" filter="url\(#(dx-shadow-[0-9a-f]{8}-\d+)\)"><rect transform="rotate\(90\) scale\(-1 2\)" data-uuid="self-rot-mirror"[^>]*opacity="0\.6"\/>/
  )
  assert.match(full.svg, /<feDropShadow dx="12" dy="18" stdDeviation="3" flood-color="#000000"\/>/)
  assert.match(full.svg, /<feDropShadow dx="-20" dy="-10" stdDeviation="2" flood-color="#111111"\/>/)

  // 视口导出模式：zoom=1.5, dpr=2 => 相机图层阴影除以 (zoom * dpr = 3)，enableCamera=false 固定层仅除以 (dpr = 2)
  const vpDoc = drawing([
    {
      uuid: 'cam-node', tag: 'Rect', position: [20, 20], width: 40, height: 30,
      style: { fillStyle: '#ef4444', shadowColor: '#000', shadowOffsetX: 12, shadowOffsetY: 6, shadowBlur: 6 }
    },
    {
      uuid: 'hud-node', tag: 'Rect', position: [10, 10], width: 30, height: 20, enableCamera: false,
      style: { fillStyle: '#3b82f6', shadowColor: '#222', shadowOffsetX: 12, shadowOffsetY: 6, shadowBlur: 6 }
    }
  ])
  const vp = await exportSvg(vpDoc, {
    viewport: { width: 1200, height: 800, viewportWidth: 600, viewportHeight: 400, dpr: 2, x: 0, y: 0, zoom: 1.5 }
  })
  assertWellFormedAndUniqueIds(vp.svg)
  assert.match(vp.svg, /<feDropShadow dx="4" dy="2" stdDeviation="1" flood-color="#000"\/>/)
  assert.match(vp.svg, /<feDropShadow dx="6" dy="3" stdDeviation="1\.5" flood-color="#222"\/>/)
})

test('DX-20261230-01: 颜色格式归一化、XML 严格转义、零模糊硬阴影、零偏移发光、非法/负值容错与跨 SVG <defs> ID 防冲突', async () => {
  const docA = drawing([
    // 零模糊硬阴影 + #rrggbbaa 颜色
    {
      uuid: 'hard-shadow', tag: 'Rect', position: [10, 10], width: 40, height: 30,
      style: { fillStyle: '#ffffff', strokeStyle: '#000', shadowColor: '#11223380', shadowBlur: 0, shadowOffsetX: 6, shadowOffsetY: -4 }
    },
    // 零偏移纯发光 + CSS Color 4 斜杠百分比透明度
    {
      uuid: 'glow-shadow', tag: 'Rect', position: [80, 10], width: 40, height: 30,
      style: { fillStyle: '#0ea5e9', shadowColor: 'rgb(14 165 233 / 40%)', shadowBlur: 8, shadowOffsetX: 0, shadowOffsetY: 0 }
    },
    // 含特殊引号与 & 的颜色名严格转义，防属性注入
    {
      uuid: 'escaped-shadow', tag: 'Rect', position: [150, 10], width: 40, height: 30,
      style: { fillStyle: '#333', shadowColor: '#000" data-evil="&\'', shadowBlur: 4, shadowOffsetX: 2, shadowOffsetY: 2 }
    },
    // 负模糊 + 零偏移、透明阴影色、none 阴影色：均不得生成冗余 <filter>
    {
      uuid: 'ignored-neg-blur', tag: 'Rect', position: [10, 70], width: 40, height: 30,
      style: { fillStyle: '#64748b', shadowColor: '#000000', shadowBlur: -12, shadowOffsetX: 0, shadowOffsetY: 0, globalAlpha: -0.5 }
    },
    {
      uuid: 'ignored-none-shadow', tag: 'Rect', position: [80, 70], width: 40, height: 30,
      style: { fillStyle: '#64748b', shadowColor: 'none', shadowBlur: 10, shadowOffsetX: 10, shadowOffsetY: 10, globalAlpha: 1.5 }
    },
    {
      uuid: 'ignored-zero-alpha-shadow', tag: 'Rect', position: [150, 70], width: 40, height: 30,
      style: { fillStyle: '#64748b', shadowColor: 'rgba(0, 0, 0, 0)', shadowBlur: 10, shadowOffsetX: 10, shadowOffsetY: 10 }
    },
    // 同尺寸同描边同阴影参数自动复用同一个 filter ID
    {
      uuid: 'dedup-1', tag: 'Rect', position: [10, 130], width: 40, height: 30,
      style: { fillStyle: '#22c55e', strokeStyle: '#000', shadowColor: '#11223380', shadowBlur: 0, shadowOffsetX: 6, shadowOffsetY: -4 }
    }
  ], { name: '工程甲' })

  const resA1 = await exportSvg(docA)
  const resA2 = await exportSvg(docA)
  assert.equal(resA1.svg, resA2.svg, '同一工程多次导出应保持确定性输出')
  const idsA = assertWellFormedAndUniqueIds(resA1.svg)

  // 只应注册 3 个有效阴影滤镜（hard-shadow 与 dedup-1 复用同一个；3 个无效阴影不注册）
  const filterCount = (resA1.svg.match(/<filter /g) ?? []).length
  assert.equal(filterCount, 3, `有效滤镜数量应为 3，实际 ${filterCount}`)
  assert.match(resA1.svg, /<feDropShadow dx="6" dy="-4" stdDeviation="0" flood-color="#112233" flood-opacity="0\.502"\/>/)
  assert.match(resA1.svg, /<feDropShadow dx="0" dy="0" stdDeviation="4" flood-color="rgb\(14, 165, 233\)" flood-opacity="0\.4"\/>/)
  assert.match(resA1.svg, /flood-color="#000&quot; data-evil=&quot;&amp;&apos;"/)
  assert.equal(resA1.svg.includes('data-evil="&'), false, '阴影颜色引号必须被转义，不得逃逸出属性')

  // 非法负值/超界 globalAlpha (-0.5, 1.5) 遵循 Canvas 2D 忽略语义，不得误输出 opacity="0" 或 opacity="1.5"
  assert.doesNotMatch(resA1.svg, /data-uuid="ignored-neg-blur"[^>]*opacity=/)
  assert.doesNotMatch(resA1.svg, /data-uuid="ignored-none-shadow"[^>]*opacity=/)

  // 另一张不同图纸导出的所有 <defs> ID 与工程甲零交集，支持多张 SVG 同页内联零串扰
  const docB = drawing([
    {
      uuid: 'other-rect', tag: 'Rect', position: [10, 10], width: 40, height: 30,
      style: { fillStyle: '#f97316', shadowColor: '#000', shadowBlur: 6, shadowOffsetX: 4, shadowOffsetY: 4 },
      userData: { table: { header: false, color: '#111827', fontSize: 12, cells: [['X']] } }
    }
  ], { name: '工程乙' })
  const resB = await exportSvg(docB)
  const idsB = assertWellFormedAndUniqueIds(resB.svg)
  assert.ok(idsA.size > 0 && idsB.size > 0)
  for (const id of idsB) {
    assert.equal(idsA.has(id), false, `跨工程导出的 <defs> ID 发生冲突: ${id}`)
  }

  // measureInkBounds 对非有限阴影参数容错，不产生 NaN/Infinity 边界
  const detached = buildExportNodes([
    {
      uuid: 'nan-inf-shadow', tag: 'Rect', position: [0, 0], width: 50, height: 30,
      style: { fillStyle: '#123456', shadowColor: '#000', shadowBlur: Infinity, shadowOffsetX: NaN, shadowOffsetY: -Infinity }
    }
  ], undefined, false, true, false)
  try {
    const measured = measureInkBounds(detached, makeCanvas().getContext('2d'))
    assert.equal(measured.shadows.length, 0)
    assert.equal(Number.isFinite(measured.drawing.minX), true)
  } finally {
    for (const n of detached) n.destroy()
  }
})
