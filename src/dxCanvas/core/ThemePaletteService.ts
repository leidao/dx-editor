import type { Object2D } from '../objects/Object2D'
import type { BasicStyle } from '../style/BasicStyle'
import type { StandStyle } from '../style/StandStyle'
import type { TextStyle } from '../style/TextStyle'

export type ThemeColorRole =
  | 'text'
  | 'stroke'
  | 'ink'
  | 'svgStroke'
  | 'surface'
  | 'barFill'
  | 'border'
  | 'shadow'
  | 'accent'

export interface ThemeColorResolver {
  readonly enabled: boolean
  readonly theme: 'light' | 'dark'
  readonly cacheKey: string
  mapColor(color: string, role: ThemeColorRole): string
  rewriteSvgUri?(src: string): string
}

const VALID_ROLES = new Set<ThemeColorRole>([
  'text',
  'stroke',
  'ink',
  'svgStroke',
  'surface',
  'barFill',
  'border',
  'shadow',
  'accent'
])

function asColorRole(raw: unknown): ThemeColorRole | undefined {
  return typeof raw === 'string' && VALID_ROLES.has(raw as ThemeColorRole)
    ? (raw as ThemeColorRole)
    : undefined
}

function hasVisiblePaint(val: unknown): boolean {
  if (!val) return false
  if (typeof val !== 'string') return true
  const s = val.trim().toLowerCase()
  return Boolean(s && s !== 'none' && s !== 'transparent')
}

export interface ResolvedNodeRoles {
  fillRole: ThemeColorRole
  strokeRole: ThemeColorRole
}

/**
 * 基于图元类型、显式语义属性与确定性几何边界推导填充/描边色槽（0 ctx Proxy）：
 * - 支持 userData.colorRole / userData.fillColorRole / userData.strokeColorRole 显式覆盖；
 * - 无显式角色/组件的 Rect：小实心块走 ink、细长槽条走 barFill、大卡片走 surface；
 * - 表格网格线（ud.table）、进度条外框（bar）与小尺寸非卡片矩形描边走高对比 stroke，绝不写回图元持久化字段。
 */
export function resolveNodeColorRoles(
  node: Pick<Object2D, 'tag' | 'userData'> & { width?: number; height?: number },
  paintStyle: { fillStyle?: unknown; fillGradient?: unknown; fillPattern?: unknown; lineWidth?: number }
): ResolvedNodeRoles {
  const ud = node.userData ?? {}
  const explicit = asColorRole(ud.colorRole)
  const explicitFill = asColorRole(ud.fillColorRole) ?? explicit
  const explicitStroke = asColorRole(ud.strokeColorRole) ?? explicit
  const hasAnyFill =
    hasVisiblePaint(paintStyle.fillStyle) ||
    Boolean(paintStyle.fillGradient) ||
    Boolean(paintStyle.fillPattern)

  let fillRole: ThemeColorRole = 'ink'
  let strokeRole: ThemeColorRole = 'stroke'

  switch (node.tag) {
    case 'Text':
      fillRole = 'text'
      strokeRole = 'text'
      break
    case 'Line':
      fillRole = 'surface'
      strokeRole = 'stroke'
      break
    case 'Box':
      fillRole = 'surface'
      strokeRole = hasAnyFill ? 'border' : 'stroke'
      break
    case 'Rect': {
      const isBar =
        ud.widget === 'bar' ||
        (Array.isArray(ud.bindings) && ud.bindings.some((b: { effect?: unknown }) => b?.effect === 'bar'))
      const aw = Math.abs(Number(node.width ?? 0))
      const ah = Math.abs(Number(node.height ?? 0))
      const minSide = Math.min(aw, ah)
      const maxSide = Math.max(aw, ah)
      const lw = Number(paintStyle.lineWidth ?? 1) || 1

      if (isBar) {
        fillRole = 'barFill'
      } else if (!ud.widget) {
        if (minSide <= 22 && maxSide >= 36) fillRole = 'barFill'
        else if (minSide <= 22) fillRole = 'ink'
        else fillRole = 'surface'
      } else {
        fillRole = 'surface'
      }

      const isLargeCard =
        aw > 22 &&
        ah > 22 &&
        lw <= 2.6 &&
        !ud.table &&
        !isBar &&
        (hasAnyFill || ud.widget === 'trend')
      strokeRole = isLargeCard ? 'border' : 'stroke'
      break
    }
    case 'Ellipse': {
      const isIndicator = Boolean(ud.junction) || ud.widget === 'lamp'
      fillRole = isIndicator ? 'ink' : 'surface'
      strokeRole = 'stroke'
      break
    }
    default:
      fillRole = 'surface'
      strokeRole = 'stroke'
      break
  }

  return {
    fillRole: explicitFill ?? fillRole,
    strokeRole: explicitStroke ?? strokeRole
  }
}

interface NodeThemePaintCache {
  palette: ThemePaletteService
  version: number
  fillRole: ThemeColorRole
  strokeRole: ThemeColorRole
  width: number
  height: number
  rawFill: unknown
  rawStroke: unknown
  rawShadow: string | undefined
  resolvedFill: unknown
  resolvedStroke: unknown
  resolvedShadow: string | undefined
}

const nodePaintCache = new WeakMap<object, NodeThemePaintCache>()
const MAX_PALETTE_ENTRIES = 2048

export class ThemePaletteService {
  private _version = 0
  private _resolver: ThemeColorResolver | null = null
  private _signature = '0|light|raw'
  private readonly _cache = new Map<string, string>()

  get version(): number {
    return this._version
  }

  get enabled(): boolean {
    return Boolean(this._resolver?.enabled)
  }

  get theme(): 'light' | 'dark' {
    return this._resolver?.theme ?? 'light'
  }

  get cacheKey(): string {
    return this._resolver?.enabled ? this._resolver.cacheKey : 'raw'
  }

  get resolver(): ThemeColorResolver | null {
    return this._resolver
  }

  /** 同步主题解析器；仅当主题签名实际变化时递增 themeVersion 并清空帧缓存 */
  setResolver(next: ThemeColorResolver | null): boolean {
    const nextSig = next ? `${next.enabled ? 1 : 0}|${next.theme}|${next.cacheKey}` : '0|light|raw'
    this._resolver = next
    if (nextSig === this._signature) return false
    this._signature = nextSig
    this._version++
    this._cache.clear()
    return true
  }

  /** 强制递增 themeVersion 并失效全部已缓存的色彩解析结果 */
  bumpVersion(): number {
    this._version++
    this._cache.clear()
    return this._version
  }

  /** 解析指定语义色槽的主题颜色（同 themeVersion 内 O(1) 命中缓存，0 重复计算） */
  resolve(color: string, role: ThemeColorRole = 'ink'): string {
    if (!this._resolver?.enabled || typeof color !== 'string') return color
    const key = `${role}|${color}`
    const hit = this._cache.get(key)
    if (hit !== undefined) return hit
    const mapped = this._resolver.mapColor(color, role)
    if (this._cache.size >= MAX_PALETTE_ENTRIES) this._cache.clear()
    this._cache.set(key, mapped)
    return mapped
  }

  rewriteSvgUri(src: string): string {
    if (!this._resolver?.enabled || !this._resolver.rewriteSvgUri) return src
    return this._resolver.rewriteSvgUri(src)
  }
}

/**
 * 将图元样式按当前 Scene 的 ThemePaletteService 直接落入原生 CanvasRenderingContext2D：
 * - 通过 WeakMap 按 themeVersion 缓存单节点解析结果，100% 物理隔离 Object2D 实例键与 toJSON()；
 * - 同主题连续帧 0 字符串拼接、0 颜色重算、0 Proxy 拦截、0 save/restore 状态栈浅拷贝。
 */
export function applyThemedStyle(
  node: Object2D,
  paint: BasicStyle,
  ctx: CanvasRenderingContext2D,
  palette: ThemePaletteService
): void {
  const stand = paint as StandStyle
  const rawFill = stand.fillStyle
  const rawStroke = stand.strokeStyle
  const rawShadow = paint.shadowColor
  const { fillRole, strokeRole } = resolveNodeColorRoles(node, stand)
  const ver = palette.version
  const nodeW = Number((node as { width?: number }).width ?? 0)
  const nodeH = Number((node as { height?: number }).height ?? 0)

  let cached = nodePaintCache.get(node)
  if (
    !cached ||
    cached.palette !== palette ||
    cached.version !== ver ||
    cached.fillRole !== fillRole ||
    cached.strokeRole !== strokeRole ||
    cached.width !== nodeW ||
    cached.height !== nodeH ||
    cached.rawFill !== rawFill ||
    cached.rawStroke !== rawStroke ||
    cached.rawShadow !== rawShadow
  ) {
    cached = {
      palette,
      version: ver,
      fillRole,
      strokeRole,
      width: nodeW,
      height: nodeH,
      rawFill,
      rawStroke,
      rawShadow,
      resolvedFill: typeof rawFill === 'string' ? palette.resolve(rawFill, fillRole) : rawFill,
      resolvedStroke: typeof rawStroke === 'string' ? palette.resolve(rawStroke, strokeRole) : rawStroke,
      resolvedShadow: typeof rawShadow === 'string' && rawShadow ? palette.resolve(rawShadow, 'shadow') : rawShadow
    }
    nodePaintCache.set(node, cached)
  }

  if (cached.resolvedShadow) {
    ctx.shadowColor = cached.resolvedShadow
    ctx.shadowBlur = paint.shadowBlur
    ctx.shadowOffsetX = paint.shadowOffsetX
    ctx.shadowOffsetY = paint.shadowOffsetY
  }
  if (paint.globalCompositeOperation) ctx.globalCompositeOperation = paint.globalCompositeOperation
  if (paint.globalAlpha !== undefined) ctx.globalAlpha = paint.globalAlpha
  if (paint.clip) ctx.clip()

  if (cached.resolvedStroke) {
    ctx.strokeStyle = cached.resolvedStroke as string | CanvasGradient | CanvasPattern
    ctx.lineWidth = stand.lineWidth
    ctx.lineCap = stand.lineCap
    ctx.lineJoin = stand.lineJoin
    ctx.miterLimit = stand.miterLimit
    if (stand.lineDash) {
      ctx.setLineDash(stand.lineDash)
      ctx.lineDashOffset = stand.lineDashOffset
    }
  }
  if (cached.resolvedFill) {
    ctx.fillStyle = cached.resolvedFill as string | CanvasGradient | CanvasPattern
  }

  const txt = paint as TextStyle
  if (typeof txt.setFont === 'function') {
    txt.setFont(ctx)
    ctx.textAlign = txt.textAlign
    ctx.textBaseline = txt.textBaseline
  }
}
