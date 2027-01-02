import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isSafeEmbeddedImageSrc } from '#core/symbol/imageSafety'
import {
  decodeSvgDataUri,
  encodeSvgDataUri,
  escapeXmlText,
  formatSvgNumber,
  formatSymbolSvgAttr,
  formatXmlAttr,
  isSafeSvgPaintColor,
  mapSvgDominantBaseline,
  mapSvgTextAnchor,
  parseEmbeddedSvgNaturalSize,
  roundSvg3,
  roundSvg6,
  sanitizeSvgPaintColor,
  sanitizeSymbolSvgAttrValue,
  sanitizeSymbolSvgText,
  stripXmlIllegalControlChars
} from '#core/svg/svgSafe'

describe('src/core/svg/svgSafe 共享 SVG 安全辅助函数', () => {
  it('formatSvgNumber / roundSvg3 / roundSvg6 正确处理 -0、极小值与非有限数', () => {
    assert.equal(formatSvgNumber(-0), '0')
    assert.equal(formatSvgNumber(1e-8), '0')
    assert.equal(formatSvgNumber(Number.NaN), '0')
    assert.equal(formatSvgNumber(Number.POSITIVE_INFINITY), '0')
    assert.equal(formatSvgNumber(12.3456), '12.346')
    assert.equal(roundSvg3(-0.0001), 0)
    assert.equal(roundSvg6(0.1234567), 0.123457)
  })

  it('isSafeSvgPaintColor 严格放行白名单颜色并拦截 url/expression/引号/实体注入', () => {
    assert.equal(isSafeSvgPaintColor('none'), true)
    assert.equal(isSafeSvgPaintColor('none', { allowNone: false }), false)
    assert.equal(isSafeSvgPaintColor('#254F82'), true)
    assert.equal(isSafeSvgPaintColor('#fff'), true)
    assert.equal(isSafeSvgPaintColor('#11223380'), true)
    assert.equal(isSafeSvgPaintColor('rgba(67, 133, 216, 0.12)'), true)
    assert.equal(isSafeSvgPaintColor('hsl(210, 50%, 40%)'), true)
    assert.equal(isSafeSvgPaintColor('transparent'), true)

    assert.equal(isSafeSvgPaintColor('url(https://evil.example/a.svg#x)'), false)
    assert.equal(isSafeSvgPaintColor('url(#grad)'), false)
    assert.equal(isSafeSvgPaintColor('expression(alert(1))'), false)
    assert.equal(isSafeSvgPaintColor('#fff" onload="alert(1)'), false)
    assert.equal(isSafeSvgPaintColor('red; stroke: url(javascript:1)'), false)
    assert.equal(sanitizeSvgPaintColor('url(#x)', '#000000'), '#000000')
    // bakeTable 表格文字颜色（默认 #1E293B）与网格线描边（默认 none）白名单回退校验
    assert.equal(sanitizeSvgPaintColor('url(#evil-table)', '#1E293B'), '#1E293B')
    assert.equal(sanitizeSvgPaintColor('', '#1E293B'), '#1E293B')
    assert.equal(sanitizeSvgPaintColor('expression(alert(1))', 'none'), 'none')
    assert.equal(sanitizeSvgPaintColor('#334155', 'none'), '#334155')
  })

  it('严格隔离双安全边界：exportSvg 输出标准 XML 实体，bakeSvg 输出零 & / 零 @ / 零 url( 安全文本且必过 checkImage 同级校验', () => {
    const payload = 'A&B <script> "quote" \'single\' @import url(https://x.test) javascript:alert(1) onload=x\u0000\u0007'

    // 边界 1：exportSvg 标准 XML 实体转义
    const xmlEscaped = escapeXmlText(payload)
    assert.ok(xmlEscaped.includes('&amp;'))
    assert.ok(xmlEscaped.includes('&lt;script&gt;'))
    assert.ok(xmlEscaped.includes('&quot;quote&quot;'))
    assert.ok(xmlEscaped.includes('&apos;single&apos;'))
    assert.equal(xmlEscaped.includes('\u0000'), false)
    assert.equal(xmlEscaped.includes('\u0007'), false)
    assert.equal(formatXmlAttr('data-name', '1&2"3'), ' data-name="1&amp;2&quot;3"')

    // 边界 2：bakeSvg 内嵌图元严禁含 &、@、\、url(、javascript:、on*=
    const symbolText = sanitizeSymbolSvgText(payload)
    const symbolAttr = sanitizeSymbolSvgAttrValue(payload)
    assert.equal(symbolText.includes('&'), false)
    assert.equal(symbolText.includes('<'), false)
    assert.equal(symbolText.includes('>'), false)
    assert.equal(symbolText.includes('@'), false)
    assert.equal(/url\s*\(/i.test(symbolText), false)
    assert.equal(/javascript\s*:/i.test(symbolText), false)
    assert.equal(/onload\s*=/i.test(symbolText), false)
    assert.equal(symbolAttr.includes('"'), false)
    assert.equal(symbolAttr.includes("'"), false)

    const bakedSvg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">` +
      `<text x="20" y="20"${formatSymbolSvgAttr('font-family', payload)}>${symbolText}</text></svg>`
    const uri = encodeSvgDataUri(bakedSvg)
    assert.equal(isSafeEmbeddedImageSrc(uri), true)
    assert.equal(decodeSvgDataUri(uri), bakedSvg)
    assert.deepEqual(parseEmbeddedSvgNaturalSize(uri), { width: 40, height: 40 })
  })

  it('stripXmlIllegalControlChars 保留换行与制表符并剔除非法控制字符，文本对齐映射准确', () => {
    assert.equal(stripXmlIllegalControlChars('a\tb\nc\r\u0001\u007f\ufffe'), 'a\tb\nc\r')
    assert.equal(mapSvgTextAnchor('center'), 'middle')
    assert.equal(mapSvgTextAnchor('right'), 'end')
    assert.equal(mapSvgTextAnchor('left'), 'start')
    assert.equal(mapSvgDominantBaseline('middle'), 'central')
    assert.equal(mapSvgDominantBaseline('top'), 'text-before-edge')
    assert.equal(mapSvgDominantBaseline('bottom'), 'text-after-edge')
  })
})
