import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodeSvgDataUri, encodeSvgDataUri, isSafeSvgPaintColor } from '#core/svg/svgSafe'
import { isSafeEmbeddedImageSrc } from '#core/symbol/imageSafety'
import { resolveCanvasThemeProfilePure } from '#core/theme/canvasPalette'
import { contrastRatio } from '#core/theme/colorMath'
import {
  adaptSvgForWhitePaperPrint,
  PRINT_DEEP_INK,
  PRINT_SUBTLE_CARD,
  PRINT_WHITE_PAPER
} from '#core/theme/printInk'
import { rewriteSvgDataUri, rewriteSvgForTheme } from '#core/theme/svgThemeRewrite'

describe('E-W3 渐变符号与图纸的双主题映射及白纸深墨打印', () => {
  it('svgSafe 与 imageSafety 红线保持零放宽：isSafeSvgPaintColor 继续拒收 url(#id)', () => {
    assert.equal(isSafeSvgPaintColor('url(#dxg_1)'), false)
    assert.equal(isSafeSvgPaintColor("url('#dxg_1')"), false)
    assert.equal(isSafeEmbeddedImageSrc(encodeSvgDataUri('<svg xmlns="http://www.w3.org/2000/svg"><pattern id="p"/></svg>')), false)
    assert.equal(isSafeEmbeddedImageSrc(encodeSvgDataUri('<svg xmlns="http://www.w3.org/2000/svg"><filter id="f"/></svg>')), false)
    assert.equal(isSafeEmbeddedImageSrc(encodeSvgDataUri('<svg xmlns="http://www.w3.org/2000/svg"><text><textPath>x</textPath></text></svg>')), false)
  })

  it('rewriteSvgForTheme 适配含渐变的烘焙矢量图元且保留 2.5D 光影插画与照片边界', () => {
    const bakedGradSymbol =
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80">' +
      '<defs><linearGradient id="dxg_1" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="120" y2="80">' +
      '<stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#F6F9FD"/>' +
      '</linearGradient></defs>' +
      '<rect x="2" y="2" width="116" height="76" data-fill-role="surface" fill="url(#dxg_1)" stroke="#183452" stroke-width="2"/>' +
      '<path d="M20 40 L100 40" fill="none" stroke="#183452" stroke-width="2.4"/>' +
      '<text x="60" y="26" fill="#183452" stroke="none" font-size="12">10kV</text>' +
      '</svg>'

    const darkProfile = resolveCanvasThemeProfilePure('#F6F9FD', 'dark', true)
    const darkSvg = rewriteSvgForTheme(bakedGradSymbol, darkProfile)

    const stops = [...darkSvg.matchAll(/stop-color="([^"]+)"/g)].map(m => m[1])
    assert.deepEqual(stops, ['#182927', '#182927'])
    const pathStroke = darkSvg.match(/<path[^>]*stroke="([^"]+)"/)?.[1]
    const textFill = darkSvg.match(/<text[^>]*fill="([^"]+)"/)?.[1]
    assert.ok(pathStroke && textFill)
    assert.ok(contrastRatio(pathStroke, '#182927') >= 4.5)
    assert.ok(contrastRatio(textFill, '#182927') >= 4.5)

    const uri = encodeSvgDataUri(bakedGradSymbol)
    const themedUri = rewriteSvgDataUri(uri, darkProfile)
    assert.equal(isSafeEmbeddedImageSrc(themedUri), true)

    // 2.5D 多层金属光影设备插画（无根 width、根 fill="none"、含 stop-opacity）保持原样不破坏立体高光
    const shaded25d =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 124 184" fill="none">' +
      '<defs><linearGradient id="hxFrame"><stop offset="0" stop-color="#1E2F47" stop-opacity="0.9"/><stop offset="1" stop-color="#6482A6"/></linearGradient></defs>' +
      '<rect x="10" y="10" width="80" height="120" fill="url(#hxFrame)" stroke="#93C5FD"/>' +
      '</svg>'
    assert.equal(rewriteSvgForTheme(shaded25d, darkProfile), shaded25d)

    // 内嵌位图照片封装 SVG 保持原样不篡改
    const photoWrapper =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">' +
      '<image href="data:image/png;base64,iVBORw0KGgo=" width="100" height="100"/>' +
      '</svg>'
    assert.equal(rewriteSvgForTheme(photoWrapper, darkProfile), photoWrapper)
  })

  it('adaptSvgForWhitePaperPrint 将深色工程中的渐变色标、外发光滤镜与内嵌渐变图元转为白底高对比深墨', () => {
    const embeddedSym = encodeSvgDataUri(
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60" viewBox="0 0 80 60">' +
      '<defs><radialGradient id="dxg_2" cx="40" cy="30" r="30">' +
      '<stop offset="0" stop-color="#102740"/><stop offset="1" stop-color="#0B1E33"/>' +
      '</radialGradient></defs>' +
      '<rect x="2" y="2" width="76" height="56" data-fill-role="surface" fill="url(#dxg_2)" stroke="#FFFFFF"/>' +
      '<text x="40" y="30" fill="#EFF7FF">QF1</text>' +
      '</svg>'
    )

    const darkExportedSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">' +
      '<defs>' +
      '<linearGradient id="dx-grad-card" x1="0" y1="0" x2="200" y2="100">' +
      '<stop offset="0" stop-color="#102740"/><stop offset="1" stop-color="#0F243B"/>' +
      '</linearGradient>' +
      '<linearGradient id="dx-grad-fg" x1="0" y1="0" x2="100" y2="0">' +
      '<stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#58CEFA"/>' +
      '</linearGradient>' +
      '<filter id="dx-glow-1"><feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="#FFFFFF"/></filter>' +
      '</defs>' +
      '<rect data-role="background" x="0" y="0" width="400" height="300" fill="#0C1D31" stroke="none"/>' +
      '<rect data-uuid="card-1" x="20" y="20" width="200" height="100" fill="url(#dx-grad-card)" stroke="#25415D"/>' +
      '<g filter="url(#dx-glow-1)"><path data-uuid="path-1" d="M30 50 L180 50" fill="url(#dx-grad-fg)" stroke="#FFFFFF"/></g>' +
      `<image data-uuid="sym-1" href="${embeddedSym}" x="240" y="30" width="80" height="60"/>` +
      '</svg>'

    const printed = adaptSvgForWhitePaperPrint(darkExportedSvg, '#0C1D31')
    assert.match(printed, new RegExp(`data-role="background"[^>]*fill="${PRINT_WHITE_PAPER}"`))
    assert.match(printed, new RegExp(`<linearGradient id="dx-grad-card"[^>]*><stop offset="0" stop-color="${PRINT_SUBTLE_CARD}"/><stop offset="1" stop-color="${PRINT_SUBTLE_CARD}"/>`))

    const fgStops = [...(printed.match(/<linearGradient id="dx-grad-fg"[^>]*>([\s\S]*?)<\/linearGradient>/)?.[1].matchAll(/stop-color="([^"]+)"/g) ?? [])].map(m => m[1])
    assert.equal(fgStops.length, 2)
    assert.equal(fgStops[0], PRINT_DEEP_INK)
    assert.ok(contrastRatio(fgStops[0], PRINT_WHITE_PAPER) >= 4.5)
    assert.ok(contrastRatio(fgStops[1], PRINT_WHITE_PAPER) >= 4.5)

    const innerUri = printed.match(/<image[^>]*href="([^"]+)"/)?.[1]
    assert.ok(innerUri)
    const innerDecoded = decodeSvgDataUri(innerUri)
    assert.ok(innerDecoded)
    assert.match(innerDecoded, new RegExp(`stroke="${PRINT_DEEP_INK}"`))
    assert.match(innerDecoded, new RegExp(`<text[^>]*fill="${PRINT_DEEP_INK}"`))
    assert.match(innerDecoded, new RegExp(`stop-color="${PRINT_SUBTLE_CARD}"`))
  })
})
