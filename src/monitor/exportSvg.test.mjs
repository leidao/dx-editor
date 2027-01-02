import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'

let vite, exportSvg, exportPng, emptyProject, chengjiangStation, stationExample

function makeCanvas() {
  const context = {
    save() {}, restore() {}, beginPath() {}, rotate() {},
    scale() {}, translate() {}, moveTo() {}, lineTo() {}, closePath() {},
    arcTo() {}, stroke() {}, fill() {}, strokeRect() {}, fillRect() {},
    ellipse() {}, fillText() {}, drawImage() {},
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
    getContext: () => context,
    toBlob(done, type) {
      done(new Blob(['png'], { type }))
    }
  }
}

const drawnImages = []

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
        this.naturalWidth = 12
        drawnImages.push(value)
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
  ;({ exportPng } = await vite.ssrLoadModule('/src/monitor/exportPng.ts'))
  ;({ chengjiangStation } = await vite.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ stationExample } = await vite.ssrLoadModule('/src/monitor/example.ts'))
})

beforeEach(() => {
  drawnImages.length = 0
  document.fonts = { ready: Promise.resolve(), check: () => true }
})

after(() => vite?.close())

const drawing = (children, projectOverrides = {}) => ({
  schemaVersion: 2,
  project: { ...emptyProject('SVG 导出测试'), ...projectOverrides },
  children
})

const JUNCTION_SRC = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="#254F82"/></svg>'
)

const CLIPPED_ICON = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
  '<defs><clipPath id="master_svg0_31_678"><rect width="40" height="40"/></clipPath></defs>' +
  '<g clip-path="url(#master_svg0_31_678)"><rect width="40" height="40" fill="#254F82"/></g></svg>'
)

/** 轻量 XML 结构完整性检查（验证无未转义特殊字符、无非法控制字符、标签成对闭合）。 */
function assertWellFormedXml(xml) {
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'))
  // eslint-disable-next-line no-control-regex
  assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(xml), false, '不应包含 XML 1.0 非法控制字符')
  // 检查所有未转义的孤立 &
  const stripped = xml.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, '')
  assert.equal(stripped.includes('&'), false, '存在未转义的 & 字符')
  // 校验标签栈匹配
  const stack = []
  const tagRe = /<(\/?)([a-zA-Z_][\w:.-]*)([^>]*?)(\/?)>/g
  let match
  while ((match = tagRe.exec(xml)) !== null) {
    const [, closing, name, , selfClosing] = match
    if (closing) {
      assert.equal(stack.pop(), name, `标签闭合不匹配: </${name}>`)
    } else if (!selfClosing) {
      stack.push(name)
    }
  }
  assert.deepEqual(stack, [], `存在未闭合标签: ${stack.join(', ')}`)
}

test('空图纸导出给出安全默认 640x360 显式尺寸与合法 viewBox，支持三种背景模式', async () => {
  const full = await exportSvg(drawing([], { background: '#e0edf8' }))
  assertWellFormedXml(full.svg)
  assert.equal(full.width, 640)
  assert.equal(full.height, 360)
  assert.equal(full.viewBox, '0 0 640 360')
  assert.match(full.svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="640" height="360" viewBox="0 0 640 360">/)
  assert.match(full.svg, /data-role="background"[^>]*fill="#e0edf8"/)

  const white = await exportSvg(drawing([]), { background: 'white' })
  assert.match(white.svg, /data-role="background"[^>]*fill="#ffffff"/)

  const transparent = await exportSvg(drawing([]), { background: 'transparent' })
  assert.doesNotMatch(transparent.svg, /data-role="background"/)
})

test('全图导出不受 8192px 栅格限制，显式输出 width/height/viewBox 并保留视口投影模式', async () => {
  const huge = drawing([
    { uuid: 'wide-rect', tag: 'Rect', position: [-100, 20], width: 12000, height: 40, style: { fillStyle: '#123456' } }
  ])
  const full = await exportSvg(huge)
  assertWellFormedXml(full.svg)
  assert.equal(full.width, 12032)
  assert.equal(full.height, 72)
  assert.equal(full.viewBox, '-116 4 12032 72')

  const viewport = { width: 1200, height: 800, viewportWidth: 600, viewportHeight: 400, dpr: 2, x: -50, y: 20, zoom: 1.5 }
  const fixedOverlay = { uuid: 'hud', tag: 'Rect', position: [10, 10], width: 30, height: 20, enableCamera: false, style: { fillStyle: '#999' } }
  const vpResult = await exportSvg(drawing([huge.children[0], fixedOverlay]), { viewport })
  assertWellFormedXml(vpResult.svg)
  assert.equal(vpResult.width, 600)
  assert.equal(vpResult.height, 400)
  assert.equal(vpResult.viewBox, '0 0 600 400')
  assert.match(vpResult.svg, /<g transform="translate\(50 -20\) scale\(1\.5\)"><rect[^>]*data-uuid="wide-rect"/)
  // enableCamera=false 的固定层不包裹相机平移缩放
  assert.match(vpResult.svg, /<\/g><rect[^>]*data-uuid="hud"/)
})

test('覆盖全部 7 类图元：平行车道、跨线跳弧、负尺寸矩形与表格、扇形、多行文本无双倍 offset、嵌套镜像 Group 与同名 clipPath 图片隔离', async () => {
  const doc = drawing([
    // 1. 平行共线导线（开启平行车道分离）+ 交叉导线（触发跳弧）
    { uuid: 'w-par-1', tag: 'Line', points: [[0, 100], [300, 100]], style: { strokeStyle: '#112233', lineWidth: 2 }, userData: { role: 'wire' } },
    { uuid: 'w-par-2', tag: 'Line', points: [[20, 100], [280, 100]], style: { strokeStyle: '#445566', lineWidth: 2, lineDash: [6, 3], lineDashOffset: 2 }, userData: { role: 'wire' } },
    { uuid: 'w-cross', tag: 'Line', points: [[150, 0], [150, 200]], style: { strokeStyle: '#778899', lineWidth: 2, lineCap: 'round', lineJoin: 'round' }, userData: { role: 'wire' } },
    // 2. 手绘圆弧
    { uuid: 'draw-arc', tag: 'Line', points: [[0, 0], [50, 20], [100, 0]], style: { strokeStyle: '#d52324', lineWidth: 3 }, userData: { role: 'drawing', pathKind: 'arc' } },
    // 3. 负尺寸 Rect + 带表格 Rect
    { uuid: 'neg-rect', tag: 'Rect', position: [100, 100], width: -40, height: -20, style: { fillStyle: '#abcdef', strokeStyle: '#111', order: 0 } },
    {
      uuid: 'tbl-rect', tag: 'Rect', position: [20, 220], width: 160, height: 60,
      style: { fillStyle: '#ffffff', strokeStyle: '#223344', lineWidth: 2 },
      userData: { table: { header: true, color: '#213654', fontSize: 14, cells: [['间隔', '状态'], ['101', '合闸']] } }
    },
    // 4. 整椭圆 + 扇形 Ellipse
    { uuid: 'ell-full', tag: 'Ellipse', position: [260, 40], width: 40, height: 24, style: { fillStyle: '#00a896' } },
    { uuid: 'ell-pie', tag: 'Ellipse', position: [320, 40], width: 40, height: 40, startAngle: 0, endAngle: 90, style: { fillStyle: '#f59e0b', strokeStyle: '#111' } },
    // 5. 多行文本（含非零 offset，绝不双倍叠加）
    {
      uuid: 'txt-multi', tag: 'Text', position: [50, 320], offset: [12, -8], text: '第一行\n第二行',
      style: { fillStyle: '#183452', fontSize: 16, fontWeight: 700, fontStyle: 'italic', textAlign: 'center', textBaseline: 'top' }
    },
    // 6. Box 圆角标签 + 嵌套负缩放镜像 Group + 隐藏图元跳过
    {
      uuid: 'box-tag', tag: 'Box', position: [180, 320], padding: [16, 8], cornerRadius: 6,
      style: { fillStyle: '#eef5ff', strokeStyle: '#1767dd' },
      children: [{ uuid: 'box-txt', tag: 'Text', text: '10kV', style: { fillStyle: '#1767dd', fontSize: 12 } }]
    },
    {
      uuid: 'grp-mirror', tag: 'Group', position: [400, 120], rotate: Math.PI / 2, scale: [-1, 1],
      children: [
        { uuid: 'img-a', tag: 'Img', size: [40, 40], offset: [-20, -20], src: CLIPPED_ICON, userData: { entityId: 'qf101', widget: 'breaker' } },
        { uuid: 'img-b', tag: 'Img', position: [50, 0], size: [40, 40], offset: [-20, -20], src: CLIPPED_ICON, userData: { entityId: 'qf102' } },
        { uuid: 'hidden-rect', tag: 'Rect', width: 20, height: 20, visible: false, style: { fillStyle: '#ff0000' } }
      ]
    }
  ], {
    entities: [
      { id: 'qf101', name: '1号断路器', code: 'QF-101', kind: 'breaker', voltage: '10kV', location: '开关室' },
      { id: 'qf102', name: '2号断路器', code: 'QF-102', kind: 'breaker', voltage: '10kV', location: '开关室' }
    ]
  })

  const { svg } = await exportSvg(doc)
  assertWellFormedXml(svg)

  // 平行车道偏移：两条共线导线 Y 坐标应分离到 95 与 105
  assert.match(svg, /data-uuid="w-par-1"[^>]*d="[^"]*95/)
  assert.match(svg, /data-uuid="w-par-2"[^>]*d="[^"]*105/)
  // 跨线跳弧：w-cross 穿越两平行线应包含离开 x=150 的拱弧折点
  const crossMatch = svg.match(/data-uuid="w-cross"[^>]*d="([^"]+)"/)
  assert.ok(crossMatch)
  assert.ok(crossMatch[1].split('L').length > 5, '跨线跳弧应写入 SVG 路径')

  // 负尺寸 Rect 归一化正宽高 + paint-order="stroke fill"
  assert.match(svg, /data-uuid="neg-rect"[^>]*x="-40" y="-20" width="40" height="20"[^>]*paint-order="stroke fill"/)
  // 表格裁切、表头底色、单元格文本
  assert.match(svg, /data-uuid="tbl-rect" data-role="table"/)
  assert.match(svg, /rgba\(67, 133, 216, 0\.12\)/)
  assert.match(svg, />101<\/text>/)
  assert.match(svg, />合闸<\/text>/)

  // 整椭圆与扇形路径
  assert.match(svg, /<ellipse[^>]*data-uuid="ell-full"[^>]*rx="20" ry="12"/)
  assert.match(svg, /<path[^>]*data-uuid="ell-pie"[^>]*d="M0 0 L20 0 A20 20 0 0 1 0 20 Z"/)

  // 多行文本：transform 仅含 position [50,320]，tspan 的 x 仅含 offset.x=12（未双倍叠加）
  assert.match(svg, /<text transform="translate\(50 320\)" data-uuid="txt-multi"[^>]*text-anchor="middle" dominant-baseline="text-before-edge"/)
  assert.match(svg, /<tspan x="12" y="-7">第一行<\/tspan><tspan x="12" y="9">第二行<\/tspan>/)

  // Box 圆角矩形
  assert.match(svg, /data-uuid="box-tag"[^>]*><rect[^>]*rx="6" ry="6"/)
  // 嵌套镜像 Group 与 <image href=...> 隔离，不直接解包同名 clipPath id
  assert.match(svg, /<g transform="translate\(400 120\) rotate\(90\) scale\(-1 1\)" data-uuid="grp-mirror">/)
  assert.match(svg, /<image[^>]*data-uuid="img-a" data-role="breaker" data-entity-id="qf101" href="data:image\/svg\+xml,/)
  assert.match(svg, /<image[^>]*data-uuid="img-b" data-entity-id="qf102" href="data:image\/svg\+xml,/)
  assert.equal(svg.includes('<clipPath id="master_svg0_31_678"'), false, '绝不应直接解包内嵌 SVG 导致全局 clipPath ID 冲突')
  // 隐藏图元被跳过
  assert.equal(svg.includes('hidden-rect'), false)
})

test('XML 实体与非法控制字符严格转义，防止注入与解析报错', async () => {
  const maliciousName = '变电站 <10kV> & "A\'B"\u0000\u0007\u001F'
  const maliciousText = '</text><script>alert("xss")</script> & \'quote\'\u0008'
  const doc = drawing([
    { uuid: 'xss-txt', tag: 'Text', text: maliciousText, style: { fillStyle: '#000' } }
  ], { name: maliciousName })

  const { svg } = await exportSvg(doc)
  assertWellFormedXml(svg)
  assert.equal(svg.includes('<script>'), false)
  assert.match(svg, /<title>变电站 &lt;10kV&gt; &amp; &quot;A&apos;B&quot;<\/title>/)
  assert.match(svg, /&lt;\/text&gt;&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt; &amp; &apos;quote&apos;/)
})

test('0 度孤立连接点在 SVG 与 PNG 导出中均被过滤，已接线连接点正常保留并输出原生圆', async () => {
  const doc = drawing([
    // 0 度悬空孤立连接点
    {
      uuid: 'j-orphan', tag: 'Img', name: '连接点', position: [300, 300], size: [12, 12], offset: [-6, -6],
      src: JUNCTION_SRC, userData: { junction: true, ellipseData: [{ x: 6, y: 6 }], portSize: [12, 12] }
    },
    // 已接线连接点（连有 2 条导线）
    {
      uuid: 'j-used', tag: 'Img', name: '连接点', position: [100, 100], size: [12, 12], offset: [-6, -6],
      src: JUNCTION_SRC, userData: { junction: true, ellipseData: [{ x: 6, y: 6 }], portSize: [12, 12] }
    },
    {
      uuid: 'w-left', tag: 'Line', points: [[0, 100], [100, 100]], style: { strokeStyle: '#254F82', lineWidth: 2 },
      userData: { role: 'wire', connections: { end: { targetId: 'j-used', portIndex: 0 } } }
    },
    {
      uuid: 'w-right', tag: 'Line', points: [[100, 100], [200, 100]], style: { strokeStyle: '#254F82', lineWidth: 2 },
      userData: { role: 'wire', connections: { start: { targetId: 'j-used', portIndex: 0 } } }
    }
  ])

  const { svg, width } = await exportSvg(doc)
  assertWellFormedXml(svg)
  assert.equal(svg.includes('j-orphan'), false, '0 度孤立连接点不应出现在 SVG 中')
  assert.match(svg, /<circle[^>]*data-uuid="j-used" data-role="junction"[^>]*r="6" fill="#254F82"/)
  // 孤立连接点位于 (300, 300)，被过滤后全图宽度不应被拉到 300+
  assert.ok(width < 260, `孤立连接点不应撑大全图宽度，实际 width=${width}`)

  // PNG 导出同样隐藏 0 度孤立连接点（若仅有孤立连接点则直接视为无可见图元）
  const onlyOrphan = drawing([doc.children[0]])
  await assert.rejects(exportPng(onlyOrphan), /空|可见/)

  // 含已接线连接点与孤立连接点时，PNG 仅绘制已接线连接点
  const blob = await exportPng(doc, { scale: 1 })
  assert.equal(blob.type, 'image/png')
})

test('内置示例工程（澄江枢纽站、东港配电室）均能无错导出规范 SVG', async () => {
  for (const sample of [chengjiangStation(), stationExample()]) {
    const res = await exportSvg(sample)
    assertWellFormedXml(res.svg)
    assert.ok(res.width > 100 && res.height > 100)
    assert.match(res.svg, /data-role="wire"/)
  }
})

test('DX-20261224-01 (Minor #1 回归): 半透明表格 Rect 仅在外层 <g> 输出一次 opacity，内层底框不重复叠加', async () => {
  const doc = drawing([
    {
      uuid: 'alpha-table', tag: 'Rect', position: [10, 20], width: 120, height: 60,
      style: { fillStyle: '#ffffff', strokeStyle: '#223344', lineWidth: 2, globalAlpha: 0.5 },
      userData: { table: { header: true, color: '#213654', fontSize: 12, cells: [['A', 'B'], ['1', '2']] } }
    }
  ])
  const { svg } = await exportSvg(doc)
  assertWellFormedXml(svg)
  const groupMatch = svg.match(/<g[^>]*data-uuid="alpha-table"[^>]*>[\s\S]*?<\/g><\/g>/)
  assert.ok(groupMatch, '应输出带表格的外层 <g>')
  assert.match(groupMatch[0], /^<g[^>]*opacity="0\.5"/)
  const opacityCount = (groupMatch[0].match(/\bopacity=/g) ?? []).length
  assert.equal(opacityCount, 1, `半透明表格节点只应出现 1 次 opacity 属性，实际 ${opacityCount} 次`)
})
