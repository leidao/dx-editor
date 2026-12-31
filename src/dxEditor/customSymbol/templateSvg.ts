import { checkImage } from '@/monitor/document'
import {
  encodeSvgDataUri,
  formatSvgNumber,
  sanitizeSvgText,
  stripIllegalControlChars
} from './bakeSvg'
import {
  allocateNextPortName,
  clamp01,
  findNearestOpenPortSlot,
  hasPortCollision,
  round6
} from './portOps'
import {
  DEFAULT_TEMPLATE_SURFACE_COLOR,
  HEX6_COLOR_RE,
  MAX_SYMBOL_PORTS,
  MAX_TEMPLATE_LABEL_LENGTH,
  isPortDir,
  isTemplateKind,
  type CustomSymbolPort,
  type PortDir,
  type SymbolTemplateSpec,
  type TemplateKind
} from './schema'

export { DEFAULT_TEMPLATE_SURFACE_COLOR }
export const MIN_TEMPLATE_SIZE = 24
export const MAX_TEMPLATE_SIZE = 1024

export type SymbolSizePresetId = 'compact' | 'standard' | 'wide'

export type SymbolSizePreset = {
  id: SymbolSizePresetId
  label: string
  width: number
  height: number
}

export type SymbolColorPreset = {
  id: 'celadon' | 'cinnabar' | 'amber' | 'azurite' | 'ink'
  label: string
  strokeColor: string
  fillColor: string
}

export type PortLayoutPresetId =
  | 'lr2'
  | 'tb2'
  | 't3'
  | 'cross4'
  | 'lrSymmetric'
  | 'singleRow'

export type SymbolTemplateKindMeta = {
  kind: TemplateKind
  label: string
  description: string
  defaultSize: SymbolSizePresetId
  defaultPortLayout: PortLayoutPresetId
}

export type PortLayoutPresetMeta = {
  id: PortLayoutPresetId
  label: string
  description: string
}

export type PortLayoutPresetParams = {
  leftCount?: number
  rightCount?: number
  side?: PortDir
  count?: number
  prefix?: string
}

/**
 * 8 个工业标准底板（单一事实源供 T2 UI 复用）。
 */
export const SYMBOL_TEMPLATE_KINDS: readonly SymbolTemplateKindMeta[] = [
  {
    kind: 'rect',
    label: '方框设备',
    description: '微圆角矩形，适控制柜 / PLC / 逆变器',
    defaultSize: 'standard',
    defaultPortLayout: 'lr2'
  },
  {
    kind: 'circle',
    label: '圆形设备',
    description: '电机 / 测点圆框',
    defaultSize: 'standard',
    defaultPortLayout: 'lr2'
  },
  {
    kind: 'meter',
    label: '仪表表盘',
    description: '表盘外框 + 刻度与指针指示线',
    defaultSize: 'compact',
    defaultPortLayout: 'tb2'
  },
  {
    kind: 'busblock',
    label: '母线/端子排',
    description: '细长多口端子块 + 内部母线横杠',
    defaultSize: 'wide',
    defaultPortLayout: 'singleRow'
  },
  {
    kind: 'breaker',
    label: '断路器',
    description: '电力通断框 + 触头与灭弧符号',
    defaultSize: 'standard',
    defaultPortLayout: 'tb2'
  },
  {
    kind: 'transformer',
    label: '双绕组变压器',
    description: '工业标准相交双圆轮廓',
    defaultSize: 'standard',
    defaultPortLayout: 'tb2'
  },
  {
    kind: 'valve',
    label: '工业阀门',
    description: '对顶双三角阀体 + 阀杆顶横杠',
    defaultSize: 'standard',
    defaultPortLayout: 'lr2'
  },
  {
    kind: 'pump',
    label: '离心泵体',
    description: '圆形泵壳 + 切线出口短管 + 流向三角',
    defaultSize: 'standard',
    defaultPortLayout: 'lr2'
  }
] as const

/**
 * 5 个宋韵双主题合标主色调预设：
 * 在宣纸白日（#FBF9F4 卡面 / #F3EFE6 画布底）与深黛玄墨（#182927 卡面 / #0E1716 画布底）两态下 WCAG 对比度均严格 >= 4.5:1。
 */
export const SYMBOL_COLOR_PRESETS: readonly SymbolColorPreset[] = [
  {
    id: 'celadon',
    label: '青绿',
    strokeColor: '#2A6B62',
    fillColor: DEFAULT_TEMPLATE_SURFACE_COLOR
  },
  {
    id: 'cinnabar',
    label: '朱砂红',
    strokeColor: '#B83B2E',
    fillColor: DEFAULT_TEMPLATE_SURFACE_COLOR
  },
  {
    id: 'amber',
    label: '琥珀黄',
    strokeColor: '#965E0F',
    fillColor: DEFAULT_TEMPLATE_SURFACE_COLOR
  },
  {
    id: 'azurite',
    label: '石青蓝',
    strokeColor: '#255E8A',
    fillColor: DEFAULT_TEMPLATE_SURFACE_COLOR
  },
  {
    id: 'ink',
    label: '中性墨灰',
    strokeColor: '#3F5250',
    fillColor: DEFAULT_TEMPLATE_SURFACE_COLOR
  }
] as const

/**
 * 3 档尺寸预设（standard 96×96 为默认）。
 */
export const SYMBOL_SIZE_PRESETS: readonly SymbolSizePreset[] = [
  { id: 'compact', label: '紧凑 64×64', width: 64, height: 64 },
  { id: 'standard', label: '标准 96×96', width: 96, height: 96 },
  { id: 'wide', label: '宽体 140×80', width: 140, height: 80 }
] as const

/**
 * 6 种端口布局预设元数据。
 */
export const PORT_LAYOUT_PRESETS: readonly PortLayoutPresetMeta[] = [
  { id: 'lr2', label: '左右双口', description: '左 1 右 1，各 50%' },
  { id: 'tb2', label: '上下双口', description: '上 1 下 1，各 50%' },
  { id: 't3', label: 'T 型三口', description: '左 1 右 1 下 1' },
  { id: 'cross4', label: '四向十字', description: '上 / 右 / 下 / 左各 1' },
  { id: 'lrSymmetric', label: '左右对称排口', description: '左右可调数量等分排口' },
  { id: 'singleRow', label: '单排排口', description: '上侧或下侧多口等分排布' }
] as const

const SAFE_TEMPLATE_FONT = 'PingFang SC, Microsoft YaHei, sans-serif'

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.round(value)))
}

export function clampTemplateDimension(value: number): number {
  if (!Number.isFinite(value)) return 96
  return Math.max(MIN_TEMPLATE_SIZE, Math.min(MAX_TEMPLATE_SIZE, Math.round(value)))
}

/**
 * 清洗并截断模板标题（剥离控制字符与换行，最多 16 字，复用 bakeSvg 单一清洗管线）。
 */
export function normalizeTemplateLabel(raw: string | undefined): string {
  if (typeof raw !== 'string') return ''
  const singleLine = stripIllegalControlChars(raw)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
  if (!singleLine) return ''
  const capped = Array.from(singleLine).slice(0, MAX_TEMPLATE_LABEL_LENGTH).join('').slice(0, MAX_TEMPLATE_LABEL_LENGTH)
  return sanitizeSvgText(capped)
}

function computeAdaptiveFontSize(
  safeText: string,
  availableWidth: number,
  maxFontSize: number,
  minFontSize = 7.5
): number {
  const glyphs = Array.from(safeText)
  if (glyphs.length === 0) return maxFontSize
  const emUnits = glyphs.reduce(
    (sum, ch) => sum + (ch.charCodeAt(0) > 255 ? 1.02 : 0.64),
    0
  )
  const fitted = availableWidth / Math.max(1, emUnits)
  return Math.max(minFontSize, Math.min(maxFontSize, fitted))
}

function surfaceFillAttrs(fillColor: string): string {
  if (fillColor === 'none') {
    return ' fill="none"'
  }
  return ` data-fill-role="surface" fill="${fillColor}"`
}

function renderLabelNode(
  safeLabel: string,
  cx: number,
  cy: number,
  availableWidth: number,
  maxFontSize: number,
  strokeColor: string
): string {
  if (!safeLabel) return ''
  const fontSize = computeAdaptiveFontSize(safeLabel, Math.max(16, availableWidth), maxFontSize)
  return (
    `<text x="${formatSvgNumber(cx)}" y="${formatSvgNumber(cy)}"` +
    ` fill="${strokeColor}" stroke="none"` +
    ` font-size="${formatSvgNumber(fontSize)}" font-weight="600"` +
    ` font-family="${SAFE_TEMPLATE_FONT}"` +
    ` text-anchor="middle" dominant-baseline="central">${safeLabel}</text>`
  )
}

/**
 * 生成模板原始 SVG 标签文本（供测试或预览检查，不含渐变/滤镜/XML头/实体字符）。
 */
export function buildTemplateSvgMarkup(
  spec: SymbolTemplateSpec,
  size: { width: number; height: number }
): string {
  if (!spec || typeof spec !== 'object' || !isTemplateKind(spec.kind)) {
    throw new Error('无效的工业模板类型')
  }
  if (typeof spec.strokeColor !== 'string' || !HEX6_COLOR_RE.test(spec.strokeColor)) {
    throw new Error('模板主色调必须为 6 位十六进制颜色')
  }
  if (
    typeof spec.fillColor !== 'string' ||
    (spec.fillColor !== 'none' && !HEX6_COLOR_RE.test(spec.fillColor))
  ) {
    throw new Error('模板底面填充色必须为 none 或 6 位十六进制颜色')
  }

  const W = clampTemplateDimension(size.width)
  const H = clampTemplateDimension(size.height)
  const stroke = spec.strokeColor
  const fill = spec.fillColor
  const surfAttrs = surfaceFillAttrs(fill)
  const safeLabel = normalizeTemplateLabel(spec.label)
  const minSide = Math.min(W, H)
  const sw = formatSvgNumber(minSide <= 48 ? 1.6 : 2)
  const f = formatSvgNumber

  const parts: string[] = []

  switch (spec.kind) {
    case 'rect': {
      const pad = 3
      const rw = W - pad * 2
      const rh = H - pad * 2
      const radius = Math.min(6, Math.max(3, Math.round(minSide * 0.06)))
      const railY = pad + Math.max(7, Math.round(rh * 0.16))
      parts.push(
        `<rect x="${f(pad)}" y="${f(pad)}" width="${f(rw)}" height="${f(rh)}" rx="${f(radius)}" ry="${f(radius)}"${surfAttrs} stroke="${stroke}" stroke-width="${sw}"/>`,
        `<line x1="${f(pad + 5)}" y1="${f(railY)}" x2="${f(W - pad - 5)}" y2="${f(railY)}" stroke="${stroke}" stroke-width="1.3" stroke-linecap="round"/>`
      )
      if (safeLabel) {
        parts.push(
          renderLabelNode(safeLabel, W / 2, (railY + H - pad) / 2, rw - 10, Math.min(14, rh * 0.24), stroke)
        )
      }
      break
    }

    case 'circle': {
      const cx = W / 2
      const cy = H / 2
      const r = Math.max(8, minSide / 2 - 3)
      parts.push(
        `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}"${surfAttrs} stroke="${stroke}" stroke-width="${sw}"/>`
      )
      if (safeLabel) {
        parts.push(
          renderLabelNode(safeLabel, cx, cy, r * 1.68, Math.min(14, r * 0.52), stroke)
        )
      }
      break
    }

    case 'meter': {
      const cx = W / 2
      const cy = H / 2
      const r = Math.max(9, minSide / 2 - 3)
      parts.push(
        `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}"${surfAttrs} stroke="${stroke}" stroke-width="${sw}"/>`
      )
      const tickAngles = [-145, -118, -90, -62, -35]
      const tickSegs: string[] = []
      const rOuter = r * 0.84
      const rInner = r * 0.68
      for (const deg of tickAngles) {
        const rad = (deg * Math.PI) / 180
        const x1 = cx + Math.cos(rad) * rInner
        const y1 = cy + Math.sin(rad) * rInner
        const x2 = cx + Math.cos(rad) * rOuter
        const y2 = cy + Math.sin(rad) * rOuter
        tickSegs.push(`M${f(x1)} ${f(y1)} L${f(x2)} ${f(y2)}`)
      }
      const needleRad = (-52 * Math.PI) / 180
      const pivotY = cy + (safeLabel ? -r * 0.04 : r * 0.12)
      const tipX = cx + Math.cos(needleRad) * (r * 0.62)
      const tipY = pivotY + Math.sin(needleRad) * (r * 0.62)
      parts.push(
        `<path d="${tickSegs.join(' ')}" fill="none" stroke="${stroke}" stroke-width="1.3" stroke-linecap="round"/>`,
        `<line x1="${f(cx)}" y1="${f(pivotY)}" x2="${f(tipX)}" y2="${f(tipY)}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`,
        `<circle cx="${f(cx)}" cy="${f(pivotY)}" r="2" fill="${stroke}" stroke="none"/>`
      )
      if (safeLabel) {
        parts.push(
          renderLabelNode(safeLabel, cx, cy + r * 0.42, r * 1.5, Math.min(12.5, r * 0.42), stroke)
        )
      }
      break
    }

    case 'busblock': {
      const padX = 3
      const bh = Math.max(18, Math.min(H - 6, Math.round(H * 0.66)))
      const y0 = (H - bh) / 2
      const rw = W - padX * 2
      const barY = safeLabel ? y0 + bh * 0.28 : H / 2
      parts.push(
        `<rect x="${f(padX)}" y="${f(y0)}" width="${f(rw)}" height="${f(bh)}" rx="3" ry="3"${surfAttrs} stroke="${stroke}" stroke-width="${sw}"/>`,
        `<line x1="${f(padX + 7)}" y1="${f(barY)}" x2="${f(W - padX - 7)}" y2="${f(barY)}" stroke="${stroke}" stroke-width="2.6" stroke-linecap="round"/>`
      )
      const slots = Math.max(3, Math.min(6, Math.floor(rw / 22)))
      const ticks: string[] = []
      for (let i = 1; i <= slots; i++) {
        const tx = padX + (rw * i) / (slots + 1)
        ticks.push(`M${f(tx)} ${f(y0)} L${f(tx)} ${f(y0 + 5)}`)
        ticks.push(`M${f(tx)} ${f(y0 + bh - 5)} L${f(tx)} ${f(y0 + bh)}`)
      }
      parts.push(
        `<path d="${ticks.join(' ')}" fill="none" stroke="${stroke}" stroke-width="1.3"/>`
      )
      if (safeLabel) {
        parts.push(
          renderLabelNode(safeLabel, W / 2, y0 + bh * 0.66, rw - 12, Math.min(12.5, bh * 0.34), stroke)
        )
      }
      break
    }

    case 'breaker': {
      const cx = W / 2
      const bw = Math.max(16, Math.min(W - 10, Math.round(W * 0.56)))
      const bh = Math.max(18, Math.round(H * 0.66))
      const bx = (W - bw) / 2
      const by = (H - bh) / 2
      const topStubEnd = by
      const botStubStart = by + bh
      const symTop = by + bh * 0.2
      const symBot = by + (safeLabel ? bh * 0.64 : bh * 0.8)
      const symMid = (symTop + symBot) / 2
      const bladeX = cx - bw * 0.18
      const crossSize = Math.max(3, Math.min(5, bw * 0.12))
      parts.push(
        `<rect x="${f(bx)}" y="${f(by)}" width="${f(bw)}" height="${f(bh)}" rx="3" ry="3"${surfAttrs} stroke="${stroke}" stroke-width="${sw}"/>`,
        `<line x1="${f(cx)}" y1="1.5" x2="${f(cx)}" y2="${f(topStubEnd)}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`,
        `<line x1="${f(cx)}" y1="${f(botStubStart)}" x2="${f(cx)}" y2="${f(H - 1.5)}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`,
        `<path d="M${f(cx - crossSize)} ${f(symTop - crossSize)} L${f(cx + crossSize)} ${f(symTop + crossSize)} M${f(cx + crossSize)} ${f(symTop - crossSize)} L${f(cx - crossSize)} ${f(symTop + crossSize)}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round"/>`,
        `<path d="M${f(cx)} ${f(symBot)} L${f(bladeX)} ${f(symMid - 2)} M${f(cx)} ${f(symBot)} L${f(cx)} ${f(symBot + 3)}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`
      )
      if (safeLabel) {
        parts.push(
          renderLabelNode(safeLabel, cx, by + bh * 0.83, bw - 6, Math.min(11.5, bh * 0.22), stroke)
        )
      }
      break
    }

    case 'transformer': {
      const horizontal = W > H * 1.18
      const cx = W / 2
      const cy = H / 2
      if (horizontal) {
        const r = Math.max(7, Math.min(H * 0.34, W * 0.22))
        const offset = r * 0.68
        const c1x = cx - offset
        const c2x = cx + offset
        const ringCy = safeLabel ? cy - H * 0.08 : cy
        if (fill !== 'none') {
          parts.push(
            `<circle cx="${f(c1x)}" cy="${f(ringCy)}" r="${f(r)}"${surfAttrs} stroke="none"/>`,
            `<circle cx="${f(c2x)}" cy="${f(ringCy)}" r="${f(r)}"${surfAttrs} stroke="none"/>`
          )
        }
        parts.push(
          `<line x1="1.5" y1="${f(ringCy)}" x2="${f(c1x - r)}" y2="${f(ringCy)}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`,
          `<line x1="${f(c2x + r)}" y1="${f(ringCy)}" x2="${f(W - 1.5)}" y2="${f(ringCy)}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`,
          `<circle cx="${f(c1x)}" cy="${f(ringCy)}" r="${f(r)}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`,
          `<circle cx="${f(c2x)}" cy="${f(ringCy)}" r="${f(r)}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`
        )
        if (safeLabel) {
          const pillW = Math.min(W - 10, Math.max(32, r * 2.8))
          const pillH = Math.max(12, Math.min(16, H * 0.22))
          const pillY = H - pillH - 2.5
          if (fill !== 'none') {
            parts.push(
              `<rect x="${f(cx - pillW / 2)}" y="${f(pillY)}" width="${f(pillW)}" height="${f(pillH)}" rx="3" ry="3"${surfAttrs} stroke="none"/>`
            )
          }
          parts.push(
            renderLabelNode(safeLabel, cx, pillY + pillH / 2, pillW - 4, Math.min(11, pillH * 0.78), stroke)
          )
        }
      } else {
        const r = Math.max(7, Math.min(W * 0.33, H * 0.23))
        const offset = r * 0.68
        const c1y = cy - offset
        const c2y = cy + offset
        if (fill !== 'none') {
          parts.push(
            `<circle cx="${f(cx)}" cy="${f(c1y)}" r="${f(r)}"${surfAttrs} stroke="none"/>`,
            `<circle cx="${f(cx)}" cy="${f(c2y)}" r="${f(r)}"${surfAttrs} stroke="none"/>`
          )
        }
        parts.push(
          `<line x1="${f(cx)}" y1="1.5" x2="${f(cx)}" y2="${f(c1y - r)}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`,
          `<line x1="${f(cx)}" y1="${f(c2y + r)}" x2="${f(cx)}" y2="${f(H - 1.5)}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`,
          `<circle cx="${f(cx)}" cy="${f(c1y)}" r="${f(r)}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`,
          `<circle cx="${f(cx)}" cy="${f(c2y)}" r="${f(r)}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`
        )
        if (safeLabel) {
          const pillW = Math.min(W - 8, Math.max(28, r * 2.1))
          const pillH = Math.max(11, Math.min(15, r * 0.64))
          if (fill !== 'none') {
            parts.push(
              `<rect x="${f(cx - pillW / 2)}" y="${f(cy - pillH / 2)}" width="${f(pillW)}" height="${f(pillH)}" rx="3" ry="3"${surfAttrs} stroke="none"/>`
            )
          }
          parts.push(
            renderLabelNode(safeLabel, cx, cy, pillW - 4, Math.min(11, pillH * 0.78), stroke)
          )
        }
      }
      break
    }

    case 'valve': {
      const padX = 4
      const cx = W / 2
      const bodyCy = safeLabel ? H * 0.5 : H * 0.56
      const halfH = Math.max(7, Math.min(H * 0.26, minSide * 0.28))
      const topY = bodyCy - halfH
      const botY = bodyCy + halfH
      const stemTopY = Math.max(5, topY - H * 0.18)
      const capHalfW = Math.max(7, W * 0.16)
      const leftTri = `${f(padX)},${f(topY)} ${f(cx)},${f(bodyCy)} ${f(padX)},${f(botY)}`
      const rightTri = `${f(W - padX)},${f(topY)} ${f(cx)},${f(bodyCy)} ${f(W - padX)},${f(botY)}`
      parts.push(
        `<polygon points="${leftTri}"${surfAttrs} stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`,
        `<polygon points="${rightTri}"${surfAttrs} stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`,
        `<line x1="${f(cx)}" y1="${f(bodyCy)}" x2="${f(cx)}" y2="${f(stemTopY)}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`,
        `<line x1="${f(cx - capHalfW)}" y1="${f(stemTopY)}" x2="${f(cx + capHalfW)}" y2="${f(stemTopY)}" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round"/>`
      )
      if (safeLabel) {
        const pillW = W - 10
        const pillH = Math.max(11, Math.min(16, H - botY - 4))
        const pillY = H - pillH - 2
        if (fill !== 'none') {
          parts.push(
            `<rect x="${f(cx - pillW / 2)}" y="${f(pillY)}" width="${f(pillW)}" height="${f(pillH)}" rx="3" ry="3"${surfAttrs} stroke="none"/>`
          )
        }
        parts.push(
          renderLabelNode(safeLabel, cx, pillY + pillH / 2, pillW - 4, Math.min(11.5, pillH * 0.8), stroke)
        )
      }
      break
    }

    case 'pump': {
      const cx = W * 0.48
      const cy = H * 0.52
      const r = Math.max(8, minSide * 0.36)
      const nozTop = cy - r
      const nozH = Math.max(6, r * 0.48)
      const nozRight = Math.min(W - 3, cx + r + Math.max(6, W * 0.12))
      const footY = Math.min(H - 3, cy + r + 3)
      parts.push(
        `<path d="M${f(cx - r * 0.72)} ${f(footY)} L${f(cx - r * 0.38)} ${f(cy + r * 0.82)} M${f(cx + r * 0.72)} ${f(footY)} L${f(cx + r * 0.38)} ${f(cy + r * 0.82)} M${f(cx - r * 0.88)} ${f(footY)} L${f(cx + r * 0.88)} ${f(footY)}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`,
        `<rect x="${f(cx)}" y="${f(nozTop)}" width="${f(nozRight - cx)}" height="${f(nozH)}"${surfAttrs} stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`,
        `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}"${surfAttrs} stroke="${stroke}" stroke-width="${sw}"/>`
      )
      const triCy = safeLabel ? cy - r * 0.24 : cy
      const triR = safeLabel ? r * 0.34 : r * 0.48
      const p1 = `${f(cx - triR * 0.7)},${f(triCy - triR * 0.78)}`
      const p2 = `${f(cx + triR * 0.95)},${f(triCy)}`
      const p3 = `${f(cx - triR * 0.7)},${f(triCy + triR * 0.78)}`
      parts.push(
        `<polygon points="${p1} ${p2} ${p3}" fill="none" stroke="${stroke}" stroke-width="1.7" stroke-linejoin="round"/>`
      )
      if (safeLabel) {
        parts.push(
          renderLabelNode(safeLabel, cx, cy + r * 0.38, r * 1.5, Math.min(11.5, r * 0.42), stroke)
        )
      }
      break
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(W)}" height="${f(H)}" viewBox="0 0 ${f(W)} ${f(H)}">` +
    `${parts.join('')}</svg>`
  )
}

/**
 * 生成标准工业模板 SVG Data URI（`data:image/svg+xml;charset=utf-8,...`），出口强制过 `checkImage()` 自检。
 */
export function generateTemplateSvg(
  spec: SymbolTemplateSpec,
  size: { width: number; height: number }
): string {
  const svg = buildTemplateSvgMarkup(spec, size)
  const svgSrc = encodeSvgDataUri(svg)
  checkImage(svgSrc)
  return svgSrc
}

/**
 * 生成 6 种端口布局预设的归一化端口数组（无碰撞、总端口 <= 32）。
 */
export function generatePortLayoutPreset(
  presetId: PortLayoutPresetId,
  params: PortLayoutPresetParams = {}
): CustomSymbolPort[] {
  const prefix = typeof params.prefix === 'string' && params.prefix.trim() ? params.prefix.trim() : 'P'
  const nameAt = (idx: number) => `${prefix}${idx}`

  switch (presetId) {
    case 'lr2':
      return [
        { rx: 0, ry: 0.5, name: nameAt(1), dir: 'left' },
        { rx: 1, ry: 0.5, name: nameAt(2), dir: 'right' }
      ]

    case 'tb2':
      return [
        { rx: 0.5, ry: 0, name: nameAt(1), dir: 'up' },
        { rx: 0.5, ry: 1, name: nameAt(2), dir: 'down' }
      ]

    case 't3':
      return [
        { rx: 0, ry: 0.5, name: nameAt(1), dir: 'left' },
        { rx: 1, ry: 0.5, name: nameAt(2), dir: 'right' },
        { rx: 0.5, ry: 1, name: nameAt(3), dir: 'down' }
      ]

    case 'cross4':
      return [
        { rx: 0.5, ry: 0, name: nameAt(1), dir: 'up' },
        { rx: 1, ry: 0.5, name: nameAt(2), dir: 'right' },
        { rx: 0.5, ry: 1, name: nameAt(3), dir: 'down' },
        { rx: 0, ry: 0.5, name: nameAt(4), dir: 'left' }
      ]

    case 'lrSymmetric': {
      const leftRaw = clampInt(params.leftCount, 0, 16, 2)
      const rightRaw = clampInt(params.rightCount, 0, 16, 2)
      const leftCount = Math.min(leftRaw, MAX_SYMBOL_PORTS)
      const rightCount = Math.min(rightRaw, MAX_SYMBOL_PORTS - leftCount)
      const ports: CustomSymbolPort[] = []
      const leftPref = params.prefix ? `${prefix}L` : 'IN'
      const rightPref = params.prefix ? `${prefix}R` : 'OUT'
      for (let i = 0; i < leftCount; i++) {
        ports.push({
          rx: 0,
          ry: round6((i + 1) / (leftCount + 1)),
          name: `${leftPref}${i + 1}`,
          dir: 'left'
        })
      }
      for (let i = 0; i < rightCount; i++) {
        ports.push({
          rx: 1,
          ry: round6((i + 1) / (rightCount + 1)),
          name: `${rightPref}${i + 1}`,
          dir: 'right'
        })
      }
      return ports
    }

    case 'singleRow': {
      const side: PortDir = isPortDir(params.side) ? params.side : 'up'
      const count = clampInt(params.count, 1, 16, 4)
      const ports: CustomSymbolPort[] = []
      for (let i = 0; i < count; i++) {
        const t = round6((i + 1) / (count + 1))
        if (side === 'up' || side === 'down') {
          ports.push({
            rx: t,
            ry: side === 'up' ? 0 : 1,
            name: nameAt(i + 1),
            dir: side
          })
        } else {
          ports.push({
            rx: side === 'left' ? 0 : 1,
            ry: t,
            name: nameAt(i + 1),
            dir: side
          })
        }
      }
      return ports
    }
  }
}

/**
 * 将端口布局模板应用至现有端口：
 * - `'replace'`：替换现有端口（自动校验 <6px 碰撞与 32 上限）；
 * - `'append'`：叠加追加，自动重名递增 + 防碰撞微移 + 32 上限钳制。
 */
export function applyPortLayoutPreset(
  existingPorts: readonly CustomSymbolPort[],
  presetPorts: readonly CustomSymbolPort[],
  mode: 'replace' | 'append',
  baseSize: readonly [number, number]
): CustomSymbolPort[] {
  const result: CustomSymbolPort[] =
    mode === 'replace' ? [] : existingPorts.slice(0, MAX_SYMBOL_PORTS).map(p => ({ ...p }))

  const takenUpper = new Set(
    result.map(p => (p.name ?? '').trim().toUpperCase()).filter(Boolean)
  )

  for (const raw of presetPorts) {
    if (result.length >= MAX_SYMBOL_PORTS) break
    const rx = round6(clamp01(raw.rx))
    const ry = round6(clamp01(raw.ry))
    const slot = findNearestOpenPortSlot(result, { rx, ry, dir: raw.dir }, baseSize, 32)
    if (!slot || hasPortCollision(result, slot, baseSize)) {
      continue
    }

    let portName = (raw.name ?? '').trim()
    if (!portName || takenUpper.has(portName.toUpperCase())) {
      portName = allocateNextPortName(result, portName || undefined)
    }
    takenUpper.add(portName.toUpperCase())

    result.push({
      rx: slot.rx,
      ry: slot.ry,
      name: portName,
      ...(isPortDir(raw.dir) ? { dir: raw.dir } : {})
    })
  }

  return result
}
