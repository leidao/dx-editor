import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let Group, Vector2
let resolveCanvasThemeProfile, rewriteSvgForTheme, rewriteSvgDataUri
let checkImage, normalizeDocument, emptyProject, ImportDiagnosticError
let getPortWorldDirection, getPortWorldPoint
let extractSvgSymbolData, legacyMods, legacyImgGroups
let customSymbolMod

const MODS_DIR = path.resolve('src/dxEditor/components/leftPanel/metafile/imgs/mods')

function createMemoryStorage() {
  const map = new Map()
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    }
  }
}

/** 独立实现的轻量 XML 读取器（仅用于解析磁盘既有 mods/*.svg 提取基准端口真值） */
function parseLegacySvgXml(xml) {
  const root = { tag: '#document', attrs: new Map(), children: [], parentElement: null }
  const stack = [root]
  const tagPattern = /<(\/?)([a-zA-Z0-9:_-]+)([^>]*?)(\/?)>/g
  let match
  while ((match = tagPattern.exec(xml)) !== null) {
    const [, closing, tag, attrText, selfClose] = match
    if (closing) {
      if (stack.length > 1) stack.pop()
      continue
    }
    const attrs = new Map()
    const attrPattern = /([a-zA-Z0-9:_-]+)="([^"]*)"/g
    let attrMatch
    while ((attrMatch = attrPattern.exec(attrText)) !== null) {
      attrs.set(attrMatch[1], attrMatch[2])
    }
    const parent = stack[stack.length - 1]
    const node = {
      tag,
      attrs,
      children: [],
      parentElement: parent === root ? null : parent,
      getAttribute(name) {
        return this.attrs.has(name) ? this.attrs.get(name) : null
      },
      setAttribute(name, value) {
        this.attrs.set(name, String(value))
      }
    }
    parent.children.push(node)
    if (!selfClose) stack.push(node)
  }

  function collect(node, predicate, out) {
    for (const child of node.children) {
      if (predicate(child)) out.push(child)
      collect(child, predicate, out)
    }
  }

  return {
    root,
    querySelectorAll(selector) {
      const results = []
      if (selector === 'svg') {
        collect(root, n => n.tag === 'svg', results)
      } else if (selector.includes('ellipse')) {
        collect(
          root,
          n => n.tag === 'ellipse' && /^#4f4f4f$/i.test(n.getAttribute('fill') || ''),
          results
        )
      }
      return results
    }
  }
}

function serializeLegacySvgXml(doc) {
  function write(node) {
    const attrs = [...node.attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('')
    if (node.children.length === 0) return `<${node.tag}${attrs}/>`
    return `<${node.tag}${attrs}>${node.children.map(write).join('')}</${node.tag}>`
  }
  return doc.root.children.map(write).join('')
}

/** 独立实现的 WCAG 2.1 对比度计算器（不复用被测模块内部函数，杜绝同源假阳性） */
function parseTestColor(raw) {
  const text = String(raw).trim()
  if (/^#[0-9a-fA-F]{6}$/.test(text)) {
    return {
      r: Number.parseInt(text.slice(1, 3), 16),
      g: Number.parseInt(text.slice(3, 5), 16),
      b: Number.parseInt(text.slice(5, 7), 16)
    }
  }
  if (/^#[0-9a-fA-F]{3}$/.test(text)) {
    return {
      r: Number.parseInt(text[1] + text[1], 16),
      g: Number.parseInt(text[2] + text[2], 16),
      b: Number.parseInt(text[3] + text[3], 16)
    }
  }
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(text)
  if (m) {
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) }
  }
  throw new Error(`测试颜色解析失败: ${raw}`)
}

function independentLuminance({ r, g, b }) {
  const lin = c => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function independentContrast(fg, bg) {
  const l1 = independentLuminance(parseTestColor(fg))
  const l2 = independentLuminance(parseTestColor(bg))
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

/** 提取 SVG 中全部前景绘制色与 surface 底面填充色并做双主题对比度断言 */
function assertDualThemeContrast(svgSrc, label, decodeSvgDataUri) {
  const rawSvg = decodeSvgDataUri(svgSrc)
  assert.ok(rawSvg, `${label} svgSrc 解码失败`)

  const profiles = [
    ['宣纸白日(浅源)', resolveCanvasThemeProfile('#F6F9FD', 'light', true), '#FBF9F4'],
    ['宣纸白日(深源)', resolveCanvasThemeProfile('#0C1D31', 'light', true), '#FBF9F4'],
    ['深黛玄墨(浅源)', resolveCanvasThemeProfile('#F6F9FD', 'dark', true), '#182927'],
    ['深黛玄墨(深源)', resolveCanvasThemeProfile('#0C1D31', 'dark', true), '#182927']
  ]

  for (const [modeLabel, profile, expectedSurface] of profiles) {
    const rewritten = rewriteSvgForTheme(rawSvg, profile)
    const tags = rewritten.match(/<[a-zA-Z][\w:-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>/g) ?? []
    const fgColors = []

    for (const tag of tags) {
      if (/^<\/|^<svg\b|^<defs\b|^<clipPath\b/i.test(tag)) continue
      const isSurface = /\bdata-fill-role\s*=\s*["']surface["']/i.test(tag)
      const strokeM = /\bstroke="([^"]+)"/i.exec(tag)
      if (strokeM && strokeM[1] !== 'none' && strokeM[1] !== 'transparent') {
        fgColors.push(strokeM[1])
      }
      const fillM = /\bfill="([^"]+)"/i.exec(tag)
      if (fillM && fillM[1] !== 'none' && fillM[1] !== 'transparent') {
        if (isSurface) {
          assert.equal(
            fillM[1].toUpperCase(),
            expectedSurface,
            `${label} 在 ${modeLabel} 下 surface 底面应映射为 ${expectedSurface}，实际为 ${fillM[1]}`
          )
        } else {
          fgColors.push(fillM[1])
        }
      }
    }

    assert.ok(fgColors.length >= 1, `${label} 在 ${modeLabel} 下应至少包含 1 个有效前景色`)
    for (const fg of fgColors) {
      const crSurface = independentContrast(fg, expectedSurface)
      const crCanvas = independentContrast(fg, profile.canvasBg)
      assert.ok(
        crSurface >= 4.5,
        `${label} 在 ${modeLabel} 下前景色 ${fg} vs 卡面 ${expectedSurface} 对比度 ${crSurface.toFixed(3)} < 4.5`
      )
      assert.ok(
        crCanvas >= 4.5,
        `${label} 在 ${modeLabel} 下前景色 ${fg} vs 画布底 ${profile.canvasBg} 对比度 ${crCanvas.toFixed(3)} < 4.5`
      )
    }

    const themedUri = rewriteSvgDataUri(svgSrc, profile)
    assert.doesNotThrow(() => checkImage(themedUri), `${label} 在 ${modeLabel} 改色后仍须通过 checkImage`)
  }
}

before(async () => {
  const defaultStorage = createMemoryStorage()
  globalThis.localStorage = defaultStorage
  globalThis.window = { localStorage: defaultStorage }
  globalThis.document = {
    documentElement: { dataset: {}, style: {} },
    createElement: () => ({
      getContext: () => ({
        font: '',
        textAlign: 'start',
        textBaseline: 'alphabetic',
        save() {},
        restore() {},
        measureText(str) {
          const width = Array.from(String(str)).length * 8
          return {
            width,
            actualBoundingBoxLeft: 0,
            actualBoundingBoxRight: width,
            actualBoundingBoxAscent: 9,
            actualBoundingBoxDescent: 3
          }
        }
      })
    })
  }
  globalThis.Image = class {
    src = ''
    complete = true
    naturalWidth = 96
    naturalHeight = 96
    onload = null
    onerror = null
    removeAttribute(name) {
      if (name === 'src') this.src = ''
    }
  }
  globalThis.HTMLInputElement = class {}
  globalThis.HTMLTextAreaElement = class {}

  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [
      {
        name: 'ignore-scss-and-mock-svg-in-v21-test',
        enforce: 'pre',
        resolveId(id, importer) {
          if (id.endsWith('.scss')) return `\0test-style:${id}.js`
          if (id.endsWith('.svg') && importer) {
            return `\0svg-asset:${path.resolve(path.dirname(importer), id)}`
          }
        },
        load(id) {
          if (id.startsWith('\0test-style:')) return 'export default ""'
          if (id.startsWith('\0svg-asset:')) {
            return `export default ${JSON.stringify(id.slice('\0svg-asset:'.length))}`
          }
        }
      }
    ],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({ Group, Vector2 } = await vite.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({
    resolveCanvasThemeProfile,
    rewriteSvgForTheme,
    rewriteSvgDataUri
  } = await vite.ssrLoadModule('/src/dxEditor/canvasThemeAdapter.ts'))
  ;({ checkImage, normalizeDocument } = await vite.ssrLoadModule('/src/monitor/document.ts'))
  ;({ emptyProject } = await vite.ssrLoadModule('/src/monitor/model.ts'))
  ;({ ImportDiagnosticError } = await vite.ssrLoadModule('/src/monitor/importDiagnostics.ts'))
  ;({
    getPortWorldDirection,
    getPortWorldPoint
  } = await vite.ssrLoadModule('/src/dxEditor/wireConnections.ts'))
  ;({ extractSvgSymbolData } = await vite.ssrLoadModule('/src/dxEditor/symbol.ts'))
  ;({ default: legacyMods } = await vite.ssrLoadModule(
    '/src/dxEditor/components/leftPanel/metafile/imgs/mods/index.ts'
  ))
  ;({ default: legacyImgGroups } = await vite.ssrLoadModule(
    '/src/dxEditor/components/leftPanel/metafile/imgs/index.ts'
  ))
  customSymbolMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/index.ts')
})

after(async () => {
  await vite?.close()
})

test('V2.1-1: 外部 SVG 净化器全量攻防测试（XSS/实体炸弹/外链/style拍平/渐变降级/currentColor归一/非零viewBox归零/旧端口圆提取/容量节点深度熔断）', () => {
  const {
    sanitizeExternalSvg,
    decodeSvgDataUri,
    instantiateCustomSymbol,
    validateCustomSymbolDef,
    MAX_EXTERNAL_SVG_RAW_BYTES,
    MAX_EXTERNAL_SVG_ELEMENTS,
    MAX_EXTERNAL_SVG_DEPTH
  } = customSymbolMod

  // 1) 混合恶意载荷 + 渐变降级 + style 拍平 + currentColor + 非零 viewBox + XML 实体 + 大面积浅色底框
  const dirtyExternalSvg = `<?xml version="1.0" encoding="UTF-8"?>
    <!-- 外部设计稿导出备注 // comment /* star */ -->
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
         viewBox="-50 -40 100 80" width="500" height="400" onload="alert(1)" class="ext-icon">
      <title>外部导入开关柜 &amp; 测控</title>
      <metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>
      <script type="text/javascript">alert("xss")</script>
      <style>.ext-icon { fill: url(https://evil.example/bg.svg); }</style>
      <foreignObject x="-20" y="-20" width="40" height="40">
        <div xmlns="http://www.w3.org/1999/xhtml" onclick="evil()">HTML</div>
      </foreignObject>
      <image href="https://evil.example/spy.png" xlink:href="https://evil.example/spy2.png" width="20" height="20"/>
      <use xlink:href="#loop" href="#loop"/>
      <filter id="blur"><feGaussianBlur stdDeviation="3"/></filter>
      <defs>
        <linearGradient id="cabGrad">
          <stop offset="0%" stop-color="#1D56B8"/>
          <stop offset="100%" stop-color="#001122"/>
        </linearGradient>
        <radialGradient id="accentGrad">
          <stop offset="0%" style="stop-color: #2A6B62; stop-opacity: 1"/>
        </radialGradient>
        <clipPath id="origClip_1">
          <rect x="-48" y="-38" width="96" height="76"/>
        </clipPath>
      </defs>
      <g clip-path="url(#origClip_1)" filter="url(#blur)" onclick="hack()">
        <rect x="-44" y="-34" width="88" height="68" rx="4"
              style="fill: #F8FAFC; stroke: currentColor; stroke-width: 2.2; background: url(javascript:alert(1))"/>
        <path d="M-30 0 L30 0 M0 -20 L0 20" fill="none" stroke="url(#cabGrad)" stroke-width="2.4"/>
        <circle cx="0" cy="0" r="10" style="fill:none; stroke:url(#accentGrad); stroke-width:2"/>
        <text x="0" y="24" text-anchor="middle" font-size="11" fill="#000000">QF&amp;1 &quot;10kV&quot; &#65;&#x42; @bus \\ //a /*b*/ data:1</text>
        <ellipse cx="0" cy="-38" rx="3" ry="3" fill="#4F4F4F"/>
        <circle cx="0" cy="38" r="3" style="fill:#4f4f4f"/>
      </g>
    </svg>`

  const res = sanitizeExternalSvg(dirtyExternalSvg)

  // 非零 viewBox="-50 -40 100 80" 必须归零为 [0, 0, 100, 80] 且外包 translate(50 40)
  assert.deepEqual(res.viewBox, [0, 0, 100, 80])
  // 宽 500×400 (5:4) 等比归一到长边 [48, 160] 的偶数尺寸 -> [160, 128] 或按 viewBox 100×80 -> [100, 80]
  assert.equal(res.baseSize[0] % 2, 0)
  assert.equal(res.baseSize[1] % 2, 0)
  assert.ok(Math.max(res.baseSize[0], res.baseSize[1]) >= 48)
  assert.ok(Math.max(res.baseSize[0], res.baseSize[1]) <= 160)
  assert.ok(res.svg.includes('viewBox="0 0 100 80"'))
  assert.ok(res.svg.includes('transform="translate(50 40)"'))

  // 危险标签与属性必须 100% 净除（剥除根标准 xmlns="http://www.w3.org/2000/svg" 后验证 0 个 //、http: 等）
  assert.ok(res.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" '))
  const svgWithoutRootNs = res.svg.replace(' xmlns="http://www.w3.org/2000/svg"', '')
  for (const forbidden of [
    '<script',
    '<style',
    '<foreignObject',
    '<image',
    '<use',
    '<filter',
    '<metadata',
    '<title',
    'Gradient',
    'onload=',
    'onclick=',
    'href=',
    'style=',
    'class=',
    'javascript:',
    'http:',
    'https:',
    'data:',
    '&',
    '\\',
    '@',
    '/*',
    '//',
    '#4F4F4F',
    '#4f4f4f',
    'currentColor',
    '＆amp;',
    '＆quot;'
  ]) {
    assert.equal(
      svgWithoutRootNs.includes(forbidden),
      false,
      `净化后的 SVG 严禁残留 "${forbidden}"，实际内容: ${svgWithoutRootNs}`
    )
  }
  // 验证 XML 实体 (&amp; &quot; &#65; &#x42;) 已先解码再经 sanitizeSvgText 安全转义
  assert.ok(res.svg.includes('QF＆1 "10kV" AB'))

  // 验证 warnings 明确记录了关键剥离项
  const joinedWarnings = res.warnings.join(' | ')
  assert.match(joinedWarnings, /<script>/)
  assert.match(joinedWarnings, /<foreignObject>/)
  assert.match(joinedWarnings, /<image>/)
  assert.match(joinedWarnings, /<use>/)
  assert.match(joinedWarnings, /<filter>/)
  assert.match(joinedWarnings, /渐变/)

  // 渐变必须已降级为首 stop 纯色 (#1D56B8 / #2A6B62)，currentColor 与纯黑文字必须归一为 #254F82
  assert.ok(res.svg.includes('stroke="#1D56B8"'))
  assert.ok(res.svg.includes('stroke="#2A6B62"'))
  assert.ok(res.svg.includes('stroke="#254F82"'))
  assert.ok(res.svg.includes('fill="#254F82"'))

  // 面积 (88*68)/(100*80) = 74.8% >= 20% 的浅色底框 #F8FAFC 必须自动打标 data-fill-role="surface"
  assert.match(res.svg, /<rect\b[^>]*data-fill-role="surface"[^>]*fill="#F8FAFC"/i)
  // 本地 clipPath ID 重写为安全 dx_c1
  assert.ok(res.svg.includes('id="dx_c1"'))
  assert.ok(res.svg.includes('clip-path="url(#dx_c1)"'))

  // 两个 #4F4F4F 旧端口标记圆 (0, -38) 和 (0, 38) 在 viewBox(-50,-40,100,80) 中应精确映射为 (0.5, 0.025) 与 (0.5, 0.975)
  assert.equal(res.extractedPorts.length, 2)
  assert.ok(Math.abs(res.extractedPorts[0].rx - 0.5) < 1e-4)
  assert.ok(Math.abs(res.extractedPorts[0].ry - 0.025) < 1e-4)
  assert.equal(res.extractedPorts[0].dir, 'up')
  assert.ok(Math.abs(res.extractedPorts[1].rx - 0.5) < 1e-4)
  assert.ok(Math.abs(res.extractedPorts[1].ry - 0.975) < 1e-4)
  assert.equal(res.extractedPorts[1].dir, 'down')

  // 产物 100% 通过 checkImage、validateCustomSymbolDef、normalizeDocument 与双主题 WCAG >= 4.5:1
  assert.doesNotThrow(() => checkImage(res.svgSrc))
  const importedDef = validateCustomSymbolDef({
    id: 'sym-ext-sanitized-1',
    name: '净化导入开关柜',
    category: '外部导入',
    keywords: ['ext'],
    baseSize: res.baseSize,
    svgSrc: res.svgSrc,
    ports: res.extractedPorts,
    updatedAt: 1735560000000
  })
  const inst = instantiateCustomSymbol(importedDef, [100, 120])
  const doc = normalizeDocument({
    schemaVersion: 2,
    project: emptyProject('外部SVG净化验收'),
    children: [inst.toJSON()]
  })
  assert.equal(doc.children.length, 1)
  assertDualThemeContrast(res.svgSrc, '净化外部复合SVG', decodeSvgDataUri)

  // 2) style="fill:red; background:url(javascript:alert(1))" 专项验证与无色默认纯黑图标归一
  const redStyleSvg = sanitizeExternalSvg(
    '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M2 2H22V22H2Z" style="fill:red; background:url(javascript:alert(1))"/></svg>'
  )
  assert.deepEqual(redStyleSvg.baseSize, [48, 48], '小于 48 的图标长边应等比放大到 48 偶数尺寸')
  assert.ok(redStyleSvg.svg.includes('fill="#FF0000"'))
  assert.equal(redStyleSvg.svg.includes('javascript'), false)
  assert.doesNotThrow(() => checkImage(redStyleSvg.svgSrc))

  const uncoloredIcon = sanitizeExternalSvg(
    '<svg viewBox="0 0 1024 512"><path d="M100 100 L900 100 L500 450 Z"/></svg>'
  )
  assert.deepEqual(uncoloredIcon.baseSize, [160, 80], '大于 160 的图标长边应等比缩放到 160 偶数尺寸')
  assert.ok(uncoloredIcon.svg.includes('fill="#254F82"'), '无色默认纯黑图标应自动归一为 #254F82')
  assertDualThemeContrast(uncoloredIcon.svgSrc, '无色默认图标归一', decodeSvgDataUri)

  // adaptDualTheme: false 时保留纯黑原色且不强打自动 surface，仍保证 checkImage 安全通过
  const rawThemeIcon = sanitizeExternalSvg(
    '<svg><rect x="2" y="2" width="76" height="76" fill="#FFFFFF" stroke="#000000"/></svg>',
    { adaptDualTheme: false }
  )
  assert.deepEqual(rawThemeIcon.baseSize, [80, 80], '缺失 viewBox 与宽高时默认回退 80×80')
  assert.ok(rawThemeIcon.svg.includes('stroke="#000000"'))
  assert.equal(rawThemeIcon.svg.includes('data-fill-role="surface"'), false)
  assert.doesNotThrow(() => checkImage(rawThemeIcon.svgSrc))

  // 3) 兼容真实磁盘旧版带 matrix(-1,0,0,1,180,0) 镜像变换的 三卷变.svg 端口提取
  const rawThreeWinding = fs.readFileSync(path.join(MODS_DIR, '三卷变.svg'), 'utf8')
  const sanitizedThree = sanitizeExternalSvg(rawThreeWinding)
  assert.equal(sanitizedThree.extractedPorts.length, 3)
  assert.ok(Math.abs(sanitizedThree.extractedPorts[0].rx - 60 / 90) < 1e-4)
  assert.ok(Math.abs(sanitizedThree.extractedPorts[0].ry - 5 / 90) < 1e-4)
  assert.ok(Math.abs(sanitizedThree.extractedPorts[1].rx - 10 / 90) < 1e-4)
  assert.ok(Math.abs(sanitizedThree.extractedPorts[1].ry - 45 / 90) < 1e-4)
  assert.ok(Math.abs(sanitizedThree.extractedPorts[2].rx - 60 / 90) < 1e-4)
  assert.ok(Math.abs(sanitizedThree.extractedPorts[2].ry - 86 / 90) < 1e-4)
  assert.doesNotThrow(() => checkImage(sanitizedThree.svgSrc))

  // 4) 安全熔断测试：DOCTYPE / ENTITY / >256KB / >500 节点 / >16 层嵌套 / 空壳无可见图元 / >64KB 输出
  const rejectCases = [
    [
      'DOCTYPE 声明拦截',
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg><rect width="10" height="10"/></svg>',
      'SVG_UNSAFE_DECLARATION'
    ],
    [
      'XML ENTITY 实体炸弹拦截',
      '<?xml version="1.0"?><!dOcTyPe svg [<!EnTiTy lol "lol">]><svg><text>&lol;</text></svg>',
      'SVG_UNSAFE_DECLARATION'
    ],
    [
      '超 256KB 原始体积拒绝',
      `<svg viewBox="0 0 100 100"><path d="M0 0 ${'L10 10 '.repeat(38000)}"/></svg>`,
      'SVG_RAW_TOO_LARGE'
    ],
    [
      `超 ${MAX_EXTERNAL_SVG_ELEMENTS} 个元素节点熔断`,
      `<svg viewBox="0 0 100 100">${'<rect x="1" y="1" width="5" height="5"/>'.repeat(MAX_EXTERNAL_SVG_ELEMENTS)}</svg>`,
      'SVG_TOO_MANY_ELEMENTS'
    ],
    [
      `超 ${MAX_EXTERNAL_SVG_DEPTH} 层嵌套深度熔断`,
      `<svg viewBox="0 0 100 100">${'<g>'.repeat(MAX_EXTERNAL_SVG_DEPTH)}<rect width="10" height="10"/>${'</g>'.repeat(MAX_EXTERNAL_SVG_DEPTH)}</svg>`,
      'SVG_MAX_DEPTH_EXCEEDED'
    ],
    [
      '剥离后空壳无任何可见几何图元拒绝',
      '<svg viewBox="0 0 80 80"><script>alert(1)</script><defs><clipPath id="c"><rect width="10" height="10"/></clipPath></defs><g opacity="0"><rect width="20" height="20"/></g></svg>',
      'SVG_EMPTY_GEOMETRY'
    ],
    [
      '仅含旧端口标记圆但无可见主体几何图元拒绝',
      '<svg viewBox="0 0 80 80"><ellipse cx="40" cy="5" rx="3" ry="3" fill="#4F4F4F"/></svg>',
      'SVG_EMPTY_GEOMETRY'
    ],
    [
      '输入 < 256KB 但编码后 Data URI > 64KB 提示简化路径',
      `<svg viewBox="0 0 200 200"><path d="M1 1 ${Array.from({ length: 8000 }, (_, i) => `L${(i % 190) + 1} ${((i * 7) % 190) + 1}`).join(' ')}"/></svg>`,
      'SVG_TOO_LARGE'
    ]
  ]

  assert.equal(MAX_EXTERNAL_SVG_RAW_BYTES, 262144)
  for (const [caseLabel, badRaw, expectedCode] of rejectCases) {
    assert.throws(
      () => sanitizeExternalSvg(badRaw),
      err =>
        err instanceof ImportDiagnosticError &&
        err.issues.some(issue => issue.code === expectedCode),
      `${caseLabel} 必须拒绝并抛出 ${expectedCode}`
    )
  }
})

test('V2.1-2: 62 个内置纯矢量图元 + 6 个示例包图元全量审计（33+29 分组计数、与 mods/index.ts 坐标误差 < 1e-4、搜索 QF/新能源 零波动、68 图元全过双主题 WCAG >= 4.5:1）', () => {
  const {
    getBuiltinSymbolGroups,
    listBuiltinSymbols,
    getBuiltinSymbolById,
    isBuiltinSymbolId,
    isLegacyCoreBuiltinSymbolId,
    searchBuiltinSymbols,
    buildStarterCustomSymbolPack,
    validateCustomSymbolDef,
    parseCustomSymbolPack,
    serializeCustomSymbolPack,
    importCustomSymbolPack,
    instantiateCustomSymbol,
    decodeSvgDataUri,
    isPortDir
  } = customSymbolMod

  // 还原 DOMParser/XMLSerializer 供 extractSvgSymbolData 解析原始磁盘 33 个 SVG 真值
  const prevParser = globalThis.DOMParser
  const prevSerializer = globalThis.XMLSerializer
  globalThis.DOMParser = class {
    parseFromString(text) {
      return parseLegacySvgXml(text)
    }
  }
  globalThis.XMLSerializer = class {
    serializeToString(doc) {
      return serializeLegacySvgXml(doc)
    }
  }

  try {
    const groups = getBuiltinSymbolGroups()
    const allBuiltins = listBuiltinSymbols()

    // 1) 缓存引用稳定性、只读保护与分组精确计数（前 6 展开组 33 + 后 3 折叠组 29 = 62）
    assert.equal(groups, getBuiltinSymbolGroups())
    assert.equal(allBuiltins, listBuiltinSymbols())
    assert.equal(Object.isFrozen(groups), true)
    assert.equal(Object.isFrozen(allBuiltins), true)
    assert.equal(groups.length, 9)
    assert.equal(allBuiltins.length, 62)

    const expandedGroups = groups.filter(g => g.defaultCollapsed === false)
    const collapsedGroups = groups.filter(g => g.defaultCollapsed === true)
    assert.equal(expandedGroups.length, 6)
    assert.equal(collapsedGroups.length, 3)

    const expandedSymbols = expandedGroups.flatMap(g => g.symbols)
    const collapsedSymbols = collapsedGroups.flatMap(g => g.symbols)
    assert.equal(expandedSymbols.length, 33)
    assert.equal(collapsedSymbols.length, 29)
    assert.deepEqual(
      collapsedGroups.map(g => [g.name, g.symbols.length]),
      [
        ['扩展电力与配电', 14],
        ['水务与暖通过程', 9],
        ['自动化与仪表控制', 6]
      ]
    )

    // 2) 第 1 个图元必须是 断路器1，前 33 个 id/name/分组顺序/keywords/baseSize/端口像素坐标与 mods/index.ts 100% 兼容
    assert.equal(allBuiltins[0].id, '断路器1')
    assert.equal(allBuiltins[0].name, '断路器1')

    const legacyOrderedItems = legacyImgGroups.flatMap(g => g.children)
    assert.equal(legacyOrderedItems.length, 33)
    assert.equal(legacyMods.length, 33)

    for (let i = 0; i < 6; i++) {
      assert.equal(expandedGroups[i].key, legacyImgGroups[i].key)
      assert.equal(expandedGroups[i].name, legacyImgGroups[i].name)
      assert.deepEqual(
        expandedGroups[i].symbols.map(s => s.id),
        legacyImgGroups[i].children.map(c => c.id)
      )
    }

    for (let idx = 0; idx < 33; idx++) {
      const legacyItem = legacyOrderedItems[idx]
      const pureDef = expandedSymbols[idx]
      assert.equal(pureDef.id, legacyItem.id)
      assert.equal(pureDef.name, legacyItem.name)
      assert.equal(isLegacyCoreBuiltinSymbolId(pureDef.id), true)
      assert.deepEqual(pureDef.keywords, legacyItem.keywords.split(/\s+/).filter(Boolean))

      const diskXml = fs.readFileSync(path.join(MODS_DIR, `${legacyItem.id}.svg`), 'utf8')
      const diskTruth = extractSvgSymbolData(parseLegacySvgXml(diskXml))

      // baseSize 误差 <= 1e-3（round3 精度），端口反算像素坐标误差严格 < 1e-4
      assert.ok(
        Math.abs(pureDef.baseSize[0] - diskTruth.portSize[0]) < 1e-3,
        `${pureDef.id} baseSize[0] 不兼容: ${pureDef.baseSize[0]} vs ${diskTruth.portSize[0]}`
      )
      assert.ok(
        Math.abs(pureDef.baseSize[1] - diskTruth.portSize[1]) < 1e-3,
        `${pureDef.id} baseSize[1] 不兼容: ${pureDef.baseSize[1]} vs ${diskTruth.portSize[1]}`
      )
      assert.equal(
        pureDef.ports.length,
        diskTruth.ellipseData.length,
        `${pureDef.id} 端口数量不兼容`
      )

      for (let pIdx = 0; pIdx < pureDef.ports.length; pIdx++) {
        const port = pureDef.ports[pIdx]
        const expectedPx = diskTruth.ellipseData[pIdx]
        const actualX = port.rx * pureDef.baseSize[0]
        const actualY = port.ry * pureDef.baseSize[1]
        assert.ok(
          Math.abs(actualX - expectedPx.x) < 1e-4,
          `${pureDef.id} port[${pIdx}].x 误差超限: actual=${actualX}, expected=${expectedPx.x}`
        )
        assert.ok(
          Math.abs(actualY - expectedPx.y) < 1e-4,
          `${pureDef.id} port[${pIdx}].y 误差超限: actual=${actualY}, expected=${expectedPx.y}`
        )
      }
    }

    for (const extSym of collapsedSymbols) {
      assert.equal(isLegacyCoreBuiltinSymbolId(extSym.id), false)
    }

    // 3) 搜索关键词红线断言：全库 62 图元中搜 '新能源' 精确命中 7 个，搜 'QF' 精确命中 断路器1/2/3
    const newEnergyHits = searchBuiltinSymbols('新能源').map(s => s.id)
    assert.equal(newEnergyHits.length, 7, `'新能源' 必须精确命中 7 个，实际命中: ${newEnergyHits.join(',')}`)
    assert.deepEqual(
      newEnergyHits,
      ['光伏电源', '光伏阵列', '并网逆变器', '风电机组', '储能变流器', '储能电池簇', '充电桩']
    )

    const qfHits = searchBuiltinSymbols('QF').map(s => s.id)
    assert.deepEqual(qfHits, ['断路器1', '断路器2', '断路器3'])

    // 验证新增扩展图元可按各自工程代号检索命中
    assert.ok(searchBuiltinSymbols('PLC').some(s => s.id === 'PLC 控制器'))
    assert.ok(searchBuiltinSymbols('VFD').some(s => s.id === '变频器'))
    assert.ok(searchBuiltinSymbols('ATS').some(s => s.id === '双电源切换开关'))
    assert.ok(searchBuiltinSymbols('HEX').some(s => s.id === '换热器'))

    // 4) 一键示例图元包 buildStarterCustomSymbolPack（6 个多行业复合图元）校验
    const starterPack = buildStarterCustomSymbolPack()
    assert.equal(starterPack.format, 'dx-custom-symbols')
    assert.equal(starterPack.version, 1)
    assert.equal(starterPack.symbols.length, 6)
    assert.deepEqual(
      starterPack.symbols.map(s => [s.name, s.ports.length]),
      [
        ['光储一体柜', 6],
        ['三通电动调节阀', 3],
        ['双泵联动机组', 4],
        ['8路IO采集模块', 8],
        ['双母线分段单元', 4],
        ['带液位反应釜', 4]
      ]
    )
    for (const sym of starterPack.symbols) {
      assert.ok(sym.category.includes('/'), `示例图元 ${sym.name} 分类 ${sym.category} 必须包含 / 分级`)
      assert.ok(sym.ports.every(p => Boolean(p.name) && isPortDir(p.dir)))
    }
    const serializedStarter = serializeCustomSymbolPack(starterPack.symbols)
    assert.equal(parseCustomSymbolPack(serializedStarter).symbols.length, 6)
    const packStorage = createMemoryStorage()
    const importedStarter = importCustomSymbolPack(serializedStarter, 'keepBoth', packStorage)
    assert.equal(importedStarter.ok, true)
    assert.equal(importedStarter.imported, 6)

    // 5) 全量 62 + 6 = 68 个纯矢量图元逐一过 validateCustomSymbolDef、checkImage、normalizeDocument 与双主题对比度 >= 4.5:1
    const seenIds = new Set()
    const all68 = [...allBuiltins, ...starterPack.symbols]
    assert.equal(all68.length, 68)

    const placedChildren = []
    for (const sym of all68) {
      assert.equal(seenIds.has(sym.id), false, `图元 ID 不可重复: ${sym.id}`)
      seenIds.add(sym.id)
      if (allBuiltins.includes(sym)) {
        assert.equal(isBuiltinSymbolId(sym.id), true)
        assert.equal(getBuiltinSymbolById(sym.id), sym)
      }

      assert.doesNotThrow(() => validateCustomSymbolDef(sym), `${sym.id} validateCustomSymbolDef 未通过`)
      assert.doesNotThrow(() => checkImage(sym.svgSrc), `${sym.id} checkImage 未通过`)
      assert.ok(sym.ports.length >= 1, `${sym.id} 至少应包含 1 个端口`)
      assert.ok(
        sym.ports.every(p => isPortDir(p.dir)),
        `${sym.id} 所有端口均须具备显式合法 dir`
      )

      const rawSvg = decodeSvgDataUri(sym.svgSrc)
      assert.ok(rawSvg)
      assert.equal(/#A00100/i.test(rawSvg), false, `${sym.id} 严禁残留旧版 #A00100 暗红脏色`)
      assert.equal(/#4F4F4F/i.test(rawSvg), false, `${sym.id} 严禁残留旧版 #4F4F4F 端口标记圆`)
      assert.equal(/Gradient|<filter|<mask/i.test(rawSvg), false, `${sym.id} 必须为纯净无渐变无滤镜矢量`)

      assertDualThemeContrast(sym.svgSrc, sym.id, decodeSvgDataUri)

      const img = instantiateCustomSymbol(sym, [placedChildren.length * 20, 40])
      placedChildren.push(img.toJSON())
    }

    const fullDoc = normalizeDocument({
      schemaVersion: 2,
      project: emptyProject('68纯矢量图元全量入图校验'),
      children: placedChildren
    })
    assert.equal(fullDoc.children.length, 68)
  } finally {
    globalThis.DOMParser = prevParser
    globalThis.XMLSerializer = prevSerializer
  }
})

test('V2.1-3: restylePureVectorSvg 恶意位号清洗/幂等改色、rotateNormalizedPort 4象限与主画布数学等价、rewriteSvgDataUri 512条定长缓存一致性', () => {
  const {
    getBuiltinSymbolById,
    restylePureVectorSvg,
    rotateNormalizedPort,
    rotateSize,
    instantiateCustomSymbol,
    decodeSvgDataUri,
    SYMBOL_COLOR_PRESETS
  } = customSymbolMod

  // 1) restylePureVectorSvg：改色、改尺寸、恶意字符位号清洗、幂等二次定制不重影
  const breaker = getBuiltinSymbolById('断路器1')
  assert.ok(breaker)

  const evilBadge = 'QF&01<"10kV">\\@/*x*///y data:1 onload=2超长截断尾部'
  const restyled1 = restylePureVectorSvg(breaker.svgSrc, {
    strokeColor: SYMBOL_COLOR_PRESETS[1].strokeColor, // 朱砂红 #B83B2E
    surfaceFillColor: '#FBF9F4',
    badgeLabel: evilBadge,
    baseSize: { width: 120, height: 56 }
  })
  assert.doesNotThrow(() => checkImage(restyled1))
  const decoded1 = decodeSvgDataUri(restyled1)
  assert.ok(decoded1.includes('width="120" height="56"'))
  assert.ok(decoded1.includes(`stroke="${SYMBOL_COLOR_PRESETS[1].strokeColor}"`))
  assert.equal((decoded1.match(/data-dx-badge="1"/g) ?? []).length, 1)
  const decoded1WithoutNs = decoded1.replace(' xmlns="http://www.w3.org/2000/svg"', '')
  assert.equal(decoded1WithoutNs.includes('&'), false)
  assert.equal(decoded1WithoutNs.includes('\\'), false)
  assert.equal(decoded1WithoutNs.includes('@'), false)
  assert.equal(decoded1WithoutNs.includes('/*'), false)
  assert.equal(decoded1WithoutNs.includes('//'), false)
  assert.equal(decoded1WithoutNs.includes('data:'), false)
  assert.equal(decoded1WithoutNs.includes('onload='), false)
  assertDualThemeContrast(restyled1, '定制改色断路器1', decodeSvgDataUri)

  // 二次改色与更换短位号：应替换原位号组而非叠出两个 data-dx-badge
  const restyled2 = restylePureVectorSvg(restyled1, {
    strokeColor: SYMBOL_COLOR_PRESETS[0].strokeColor, // 青绿 #2A6B62
    badgeLabel: '10kV-QF2'
  })
  assert.doesNotThrow(() => checkImage(restyled2))
  const decoded2 = decodeSvgDataUri(restyled2)
  assert.equal((decoded2.match(/data-dx-badge="1"/g) ?? []).length, 1)
  assert.ok(decoded2.includes('>10kV-QF2</text>'))
  assertDualThemeContrast(restyled2, '二次定制断路器1', decodeSvgDataUri)

  // 清空位号 + 非法颜色报错拦截
  const clearedBadge = restylePureVectorSvg(restyled2, { badgeLabel: '   ' })
  assert.equal(decodeSvgDataUri(clearedBadge).includes('data-dx-badge="1"'), false)
  assert.throws(
    () => restylePureVectorSvg(breaker.svgSrc, { strokeColor: 'url(#evil)' }),
    err => err instanceof ImportDiagnosticError
  )

  // 2) rotateNormalizedPort & rotateSize：在非等宽高 [120, 80] 下与主画布 Img 旋转 0°/90°/180°/270° 数学恒等，循环 4 次精准归位
  const testDef = {
    id: 'sym-rot-check',
    name: '旋转等价校验器',
    category: '测试',
    keywords: [],
    baseSize: [120, 80],
    svgSrc: restyled2,
    ports: [
      { rx: 0.5, ry: 0, name: 'TOP', dir: 'up' },
      { rx: 1, ry: 0.25, name: 'RIGHT_UPPER', dir: 'right' },
      { rx: 0.75, ry: 1, name: 'BOT_RIGHT', dir: 'down' },
      { rx: 0, ry: 0.6, name: 'LEFT_LOWER', dir: 'left' },
      { rx: 0.3, ry: 0.4, name: 'INNER_NO_DIR' }
    ],
    updatedAt: 1735560000000
  }

  const stage = new Group()
  const img = instantiateCustomSymbol(testDef, [200, 160])
  stage.add(img)

  for (const turns of [0, 1, 2, 3]) {
    img.rotate = turns * (Math.PI / 2)
    const rotatedDims = rotateSize(testDef.baseSize, turns)
    if (turns % 2 === 1) {
      assert.deepEqual(rotatedDims, [80, 120])
    } else {
      assert.deepEqual(rotatedDims, [120, 80])
    }

    // 计算主画布旋转后 Img 四角的世界外接框 [minX..maxX, minY..maxY]
    const corners = [
      new Vector2(0, 0),
      new Vector2(img.size.x, 0),
      new Vector2(img.size.x, img.size.y),
      new Vector2(0, img.size.y)
    ].map(pt => pt.applyMatrix3(img.moMatrix))
    const minX = Math.min(...corners.map(c => c.x))
    const maxX = Math.max(...corners.map(c => c.x))
    const minY = Math.min(...corners.map(c => c.y))
    const maxY = Math.max(...corners.map(c => c.y))
    assert.ok(Math.abs(maxX - minX - rotatedDims[0]) < 1e-6)
    assert.ok(Math.abs(maxY - minY - rotatedDims[1]) < 1e-6)

    testDef.ports.forEach((origPort, pIdx) => {
      const rp = rotateNormalizedPort(origPort, turns)
      const worldPt = getPortWorldPoint(img, pIdx)
      const expectedRx = (worldPt.x - minX) / rotatedDims[0]
      const expectedRy = (worldPt.y - minY) / rotatedDims[1]
      assert.ok(
        Math.abs(rp.rx - expectedRx) < 1e-5,
        `quarterTurns=${turns} port[${pIdx}] rx=${rp.rx} vs world=${expectedRx}`
      )
      assert.ok(
        Math.abs(rp.ry - expectedRy) < 1e-5,
        `quarterTurns=${turns} port[${pIdx}] ry=${rp.ry} vs world=${expectedRy}`
      )
      assert.equal(
        rp.dir,
        getPortWorldDirection(img, pIdx),
        `quarterTurns=${turns} port[${pIdx}] dir 不一致`
      )
      assert.equal(rp.name, origPort.name)
    })
  }

  // 连续顺时针单步旋转 4 次必须精准归位
  for (const origPort of testDef.ports) {
    let cur = origPort
    for (let step = 0; step < 4; step++) {
      cur = rotateNormalizedPort(cur, 1)
    }
    assert.deepEqual(cur, origPort)
  }

  // 3) rewriteSvgDataUri 512 条定长缓存命中一致性、跨主题隔离与满额清空重建验证
  const lightProf = resolveCanvasThemeProfile('#F6F9FD', 'light', true)
  const darkProf = resolveCanvasThemeProfile('#F6F9FD', 'dark', true)
  const rawProf = resolveCanvasThemeProfile('#F6F9FD', 'dark', false)

  const sampleUri = breaker.svgSrc
  const rawSvg = decodeSvgDataUri(sampleUri)
  const expectedDarkUri =
    'data:image/svg+xml,' + encodeURIComponent(rewriteSvgForTheme(rawSvg, darkProf))

  const darkFirst = rewriteSvgDataUri(sampleUri, darkProf)
  const darkSecond = rewriteSvgDataUri(sampleUri, darkProf)
  assert.equal(darkFirst, expectedDarkUri)
  assert.equal(darkSecond, darkFirst)
  assert.notEqual(rewriteSvgDataUri(sampleUri, lightProf), darkFirst, '不同主题 cacheKey 严禁串缓存')
  assert.equal(rewriteSvgDataUri(sampleUri, rawProf), sampleUri, 'followTheme=false 必须原样透传')

  // 灌入 530 条不同 SVG Data URI 跨过 512 上限触发清空后，输出依然与实时计算 100% 一致
  for (let i = 0; i < 530; i++) {
    const uri =
      'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><rect x="${i % 20}" y="2" width="20" height="20" stroke="#254F82" fill="none"/></svg>`
      )
    const cachedOut = rewriteSvgDataUri(uri, darkProf)
    const freshExpected =
      'data:image/svg+xml,' +
      encodeURIComponent(rewriteSvgForTheme(decodeSvgDataUri(uri), darkProf))
    assert.equal(cachedOut, freshExpected)
  }
  assert.equal(rewriteSvgDataUri(sampleUri, darkProf), expectedDarkUri)
})
