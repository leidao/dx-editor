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

  it('R1 [Major-5]：无 stop-opacity 的写实金属插画零改色、暗色主题 <pattern> 底色与斜线高对比、浅底深墨前景渐变不隐身', () => {
    const darkFromLight = resolveCanvasThemeProfilePure('#F6F9FD', 'dark', true)
    const lightFromDark = resolveCanvasThemeProfilePure('#0C1D31', 'light', true)

    // 1. 仅含 stroke-opacity / CSS var stop-color 的写实金属插画（对标 PIPE_FLANGE_H / CONTROL_VALVE_2D / DIRT_STRAINER_2D / heatstation.svg）
    const flangeSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 24" fill="none">' +
      '<defs><linearGradient id="flh" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#1E293B"/><stop offset="0.32" stop-color="#94A8BF"/><stop offset="1" stop-color="#0F172A"/>' +
      '</linearGradient></defs>' +
      '<rect x="1" y="1" width="3.5" height="22" rx="1" fill="url(#flh)" stroke="#CBD5E1" stroke-opacity="0.55" stroke-width="0.8"/>' +
      '</svg>'
    const coverSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 196" fill="none">' +
      '<defs><linearGradient id="hsLiq" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0" stop-color="#0B4F6C"/><stop offset="0.4" stop-color="#38BDF8"/><stop offset="1" stop-color="#083B52"/>' +
      '</linearGradient></defs>' +
      '<rect width="384" height="196" fill="url(#hsLiq)" stroke="var(--dx-cover-border)"/>' +
      '</svg>'

    for (const art of [flangeSvg, coverSvg]) {
      assert.equal(rewriteSvgForTheme(art, darkFromLight), art)
      assert.equal(rewriteSvgForTheme(art, lightFromDark), art)
      assert.equal(adaptSvgForWhitePaperPrint(art, '#0C1D31'), art)
    }

    // 2. 浅底工程切暗色主题：<pattern> 内背景 <rect> 走 surface (#182927)，前景斜线走 svgStroke (#EFECE4)，绝不塌缩为 1:1
    const patternDrawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200">' +
      '<defs>' +
      '<pattern id="dx-pattern-1" patternUnits="userSpaceOnUse" width="12" height="12" patternTransform="rotate(-45)">' +
      '<rect width="12" height="12" fill="#FBF9F4" stroke="none"/>' +
      '<path d="M0 6 L12 6" fill="none" stroke="#183452" stroke-width="1.5"/>' +
      '</pattern>' +
      '<linearGradient id="dx-grad-ink" x1="0" y1="0" x2="100" y2="0">' +
      '<stop offset="0" stop-color="#183452"/><stop offset="1" stop-color="#0F172A"/>' +
      '</linearGradient>' +
      '</defs>' +
      '<rect data-role="background" width="300" height="200" fill="#F6F9FD"/>' +
      '<path data-uuid="p-pat" d="M20 20 H120 V100 H20 Z" fill="url(#dx-pattern-1)" stroke="#183452"/>' +
      '<path data-uuid="p-ink" d="M150 20 H250 V100 H150 Z" fill="url(#dx-grad-ink)" stroke="none"/>' +
      '</svg>'

    const darkRewritten = rewriteSvgForTheme(patternDrawing, darkFromLight)
    const patBlock = darkRewritten.match(/<pattern\b[^>]*>([\s\S]*?)<\/pattern>/)?.[1] ?? ''
    const patBg = patBlock.match(/<rect\b[^>]*\bfill="([^"]+)"/)?.[1]
    const patFg = patBlock.match(/<path\b[^>]*\bstroke="([^"]+)"/)?.[1]
    assert.ok(patBg && patFg)
    assert.ok(
      contrastRatio(patFg, patBg) >= 4.5,
      `<pattern> 暗色主题下前景 ${patFg} 与底色 ${patBg} 对比度不足 4.5`
    )

    // 3. 浅底工程中的深墨前景渐变 (#183452 -> #0F172A) 切暗色主题必须提亮至高对比（绝不塌缩至 1.14:1）
    const inkGradBlock = darkRewritten.match(/<linearGradient id="dx-grad-ink"[^>]*>([\s\S]*?)<\/linearGradient>/)?.[1] ?? ''
    const inkStops = [...inkGradBlock.matchAll(/stop-color="([^"]+)"/g)].map(m => m[1])
    assert.equal(inkStops.length, 2)
    for (const sc of inkStops) {
      assert.ok(
        contrastRatio(sc, darkFromLight.canvasBg) >= 4.5,
        `浅底深墨前景渐变色标 ${sc} 在暗色底 ${darkFromLight.canvasBg} 上对比度不足 4.5`
      )
    }
  })
})
