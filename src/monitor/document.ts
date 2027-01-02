import { isSafeSvgPaintColor } from '#core/svg/svgSafe'
import {
  GRADIENT_UNITS,
  isFillPatternKind,
  isFillRule,
  MAX_CURVE_KNOTS,
  parseSvgPathD,
  TABLE_LIMITS,
  VECTOR_LIMITS,
  type IObject
} from '@dx/canvas/schema'
import { DiagnosticCollector, ImportDiagnosticError, joinPath } from './importDiagnostics'
import {
  emptyProject,
  MAX_DRAWING_NUMBER,
  MAX_FILE_BYTES,
  MAX_PAGE_NAME_LENGTH,
  MAX_PAGES,
  newId,
  SCHEMA_VERSION,
  type Drawing,
  type DrawingPage,
  type Project
} from './model'
import { DEFAULT_MAIN_PAGE_ID, DEFAULT_MAIN_PAGE_NAME, isValidPageId, normalizePageName } from './pages'
import { assertBindings, validateBindings, validateProject, visitObjects } from './validation'

const MAX_DEPTH = 24
const MAX_OBJECTS = 10000

export function assertFileSize(snapshot: string) {
  // UTF-8 requires at most three bytes per UTF-16 code unit.
  if (snapshot.length * 3 <= MAX_FILE_BYTES) return
  if (new Blob([snapshot]).size > MAX_FILE_BYTES) {
    const message = '工程文件超过 16 MB，请减少内嵌图片或图形数量'
    throw new ImportDiagnosticError(message, [{ code: 'FILE_TOO_LARGE', path: '$', message }], 'size')
  }
}

export function assertObjectCount(children: IObject[], extra = 0) {
  let count = extra
  visitObjects(children, () => { count++ })
  if (count > MAX_OBJECTS) {
    const message = `图形数量超过 ${MAX_OBJECTS} 个`
    throw new ImportDiagnosticError(message, [{ code: 'TOO_MANY_OBJECTS', path: 'children', message }], 'schema')
  }
}

/** Validate the resulting file before committing a batch of additions. */
export function assertAppend(drawing: Drawing, additions: IObject[]) {
  const children = drawing.children.concat(additions)
  let inactiveCount = 0
  if (Array.isArray(drawing.pages) && drawing.pages.length > 0) {
    const activeId = drawing.activePageId ?? drawing.pages[0].id
    for (const page of drawing.pages) {
      if (page.id === activeId) continue
      visitObjects(page.children, () => { inactiveCount++ })
    }
  }
  assertObjectCount(children, inactiveCount)
  const checked = new Set<string>()
  const collector = new DiagnosticCollector()
  visitObjects(additions, item => {
    if (!collector.full) checkGeometry({ ...item }, checked, 'children', collector)
  })
  collector.throwIfAny('schema')
  assertBindings(additions, drawing.project)
  if (Array.isArray(drawing.pages) && drawing.pages.length > 0) {
    const activeId = drawing.activePageId ?? drawing.pages[0].id
    const pages = drawing.pages.map(page => (page.id === activeId ? { ...page, children } : page))
    assertFileSize(JSON.stringify({ ...drawing, children, pages }))
  } else {
    assertFileSize(JSON.stringify({ ...drawing, children }))
  }
}

/** Check a committed canvas snapshot in a single pass. Existing image sources
 * were vetted on entry and need no second decode during pointer edits. */
export function assertEditGeometry(children: IObject[], extraCount = 0) {
  let count = extraCount
  const collector = new DiagnosticCollector()
  visitObjects(children, item => {
    if (collector.full) return
    if (++count > MAX_OBJECTS) {
      collector.add('children', 'TOO_MANY_OBJECTS', `图形数量超过 ${MAX_OBJECTS} 个`)
      return
    }
    const itemPath = item.uuid ? `children[uuid=${item.uuid}]` : 'children'
    checkCoordinates(item, itemPath, collector)
    for (const key of styles) {
      if (key in item) checkStyle(item[key], item.tag === 'Img', joinPath(itemPath, key), collector)
    }
  })
  collector.throwIfAny('schema')
}

function isPlainRecord(value: unknown): value is IObject {
  return Boolean(
    value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
}

function checkRecord(value: unknown, label: string, path: string, collector: DiagnosticCollector): value is IObject {
  if (isPlainRecord(value)) return true
  collector.add(path, 'EXPECTED_OBJECT', `${label}应为对象`)
  return false
}

function checkFields(
  value: unknown,
  allowed: string[],
  label: string,
  path: string,
  collector: DiagnosticCollector
): value is IObject {
  if (!checkRecord(value, label, path, collector)) return false
  let ok = true
  for (const key of Object.keys(value)) {
    if (collector.full) break
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      collector.add(joinPath(path, key), 'UNSAFE_KEY', `${label}包含不安全的保留字段「${key}」`)
      ok = false
    } else if (!allowed.includes(key)) {
      collector.add(joinPath(path, key), 'UNKNOWN_FIELD', `${label}包含不支持的字段「${key}」`)
      ok = false
    }
  }
  return ok
}

const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_DRAWING_NUMBER
const pair = (value: unknown) => Array.isArray(value) && value.length === 2 && finite(value[0]) && finite(value[1])
const validId = (id: unknown) => typeof id === 'string' && !!id.trim() && id.length <= 128 &&
  id !== 'prototype' && !Object.hasOwn(Object.prototype, id)
const hasControlChars = (text: string) => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function collectProject(input: unknown, collector: DiagnosticCollector, basePath = 'project'): Project | null {
  validateProject(input, collector, basePath)
  if (!checkFields(input, ['name', 'description', 'background', 'sources', 'entities', 'points', 'routing'], '工程', basePath, collector)) {
    if (!isPlainRecord(input)) return null
  }
  const obj = input as IObject
  if (obj.routing !== undefined) {
    checkFields(obj.routing, ['separateParallelConnectors', 'parallelLaneSpacing', 'maxLaneEdges'], '连线路由配置', joinPath(basePath, 'routing'), collector)
  }
  if (Array.isArray(obj.sources)) {
    for (let i = 0; i < obj.sources.length; i++) {
      if (collector.full) break
      checkFields(obj.sources[i], ['id', 'name', 'kind', 'url', 'intervalMs', 'staleMs'], '数据源', joinPath(joinPath(basePath, 'sources'), i), collector)
    }
  }
  if (Array.isArray(obj.entities)) {
    for (let i = 0; i < obj.entities.length; i++) {
      if (collector.full) break
      checkFields(obj.entities[i], ['id', 'name', 'code', 'kind', 'voltage', 'location'], '实体', joinPath(joinPath(basePath, 'entities'), i), collector)
    }
  }
  if (Array.isArray(obj.points)) {
    for (let i = 0; i < obj.points.length; i++) {
      if (collector.full) break
      const ptPath = joinPath(joinPath(basePath, 'points'), i)
      const pt = obj.points[i]
      checkFields(pt, ['id', 'name', 'entityId', 'sourceId', 'key', 'type', 'unit', 'precision', 'low', 'high',
        'trueText', 'falseText', 'simulation', 'formula', 'zeroWhenDeenergized'], '测点', ptPath, collector)
      if (isPlainRecord(pt)) {
        checkFields(pt.simulation, ['mode', 'value', 'amplitude', 'periodSec'], '模拟配置', joinPath(ptPath, 'simulation'), collector)
      }
    }
  }
  if (collector.hasErrors) return null
  const cloned: Project = JSON.parse(JSON.stringify(input))
  if (Array.isArray(cloned.points)) {
    for (const pt of cloned.points) {
      if (typeof pt.formula === 'string' && pt.formula.trim() === '') {
        delete pt.formula
      }
      if (pt.zeroWhenDeenergized === false) {
        delete pt.zeroWhenDeenergized
      }
    }
  }
  return cloned
}

export function copyProject(input: unknown): Project {
  const collector = new DiagnosticCollector()
  const project = collectProject(input, collector, 'project')
  collector.throwIfAny('schema')
  return project!
}

// Img assigns src in its constructor and again on hover/selection. Inspect every source first.
function validateImage(src: unknown, checked: Set<string>, path: string, collector: DiagnosticCollector) {
  if (typeof src !== 'string') {
    collector.add(path, 'INVALID_IMAGE_SRC', '图片地址应为内嵌图片')
    return
  }
  if (checked.has(src)) return
  const header = /^data:image\/(svg\+xml|png|jpeg|gif|webp)(?:;charset=utf-8)?(;base64)?,/i.exec(src)
  if (!header) {
    collector.add(path, 'UNSUPPORTED_IMAGE_SRC', '图片只允许内嵌 SVG、PNG、JPEG、GIF 或 WebP，不能使用外部地址')
    return
  }
  const body = src.slice(header[0].length)
  let content: string
  try {
    content = header[2] ? atob(body) : decodeURIComponent(body)
  } catch {
    collector.add(path, 'INVALID_IMAGE_ENCODING', '内嵌图片编码无效')
    return
  }
  const type = header[1].toLowerCase()
  if (type === 'svg+xml') {
    // Limit SVG to static drawing primitives. Local clipping and mask references occur in legacy symbols.
    const svg = content.trim()
      .replace(/url\(\s*#[\w:.-]+\s*\)/gi, '')
      .replace(/\sxmlns(?::xlink)?\s*=\s*["']http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)["']/g, '')
    const safeSvg = /^<svg[\s/>]/.test(svg) &&
      !/<(?!\/?(?:svg|defs|g|path|rect|circle|ellipse|line|polyline|polygon|clipPath|mask|linearGradient|radialGradient|stop|title|desc|text|tspan)[\s/>])/.test(svg) &&
      !/(?:[&\\\0@]|\/[*/]|\b(?:on[\w-]+|href|src|xml:base|formaction)\s*=|(?:url|image|image-set|expression)\s*\(|(?:javascript|vbscript|data|https?|file|blob)\s*:)/i.test(svg)
    if (!safeSvg) {
      collector.add(path, 'UNSAFE_SVG', 'SVG 图片包含不支持的标签、脚本或外部资源')
      return
    }
  } else {
    const signatures: Record<string, string> = { png: '\x89PNG\r\n\x1a\n', jpeg: '\xff\xd8\xff', gif: 'GIF8', webp: 'RIFF' }
    if (!header[2] || !content.startsWith(signatures[type]) || (type === 'webp' && content.slice(8, 12) !== 'WEBP')) {
      collector.add(path, 'INVALID_IMAGE_SIGNATURE', '内嵌图片格式与内容不符')
      return
    }
  }
  checked.add(src)
}

export function checkImage(src: unknown, checked = new Set<string>()) {
  const collector = new DiagnosticCollector()
  validateImage(src, checked, 'src', collector)
  collector.throwIfAny('schema')
}

const styleNumbers = ['shadowBlur', 'shadowOffsetX', 'shadowOffsetY', 'globalAlpha', 'lineWidth', 'lineDashOffset',
  'miterLimit', 'fontSize', 'fontWeight', 'order']
const styleText = ['shadowColor', 'globalCompositeOperation', 'fillStyle', 'strokeStyle', 'lineCap', 'lineJoin',
  'fontStyle', 'fontFamily', 'textAlign', 'textBaseline']

function checkFillGradient(grad: unknown, path: string, collector: DiagnosticCollector) {
  if (!checkRecord(grad, '渐变填充', path, collector)) return
  if (grad.type === 'linear') {
    checkFields(grad, ['type', 'x0', 'y0', 'x1', 'y1', 'stops', 'units'], '线性渐变', path, collector)
    for (const k of ['x0', 'y0', 'x1', 'y1']) {
      if (!finite(grad[k])) collector.add(joinPath(path, k), 'INVALID_GRADIENT_COORD', `渐变坐标 ${k} 无效`)
    }
  } else if (grad.type === 'radial') {
    checkFields(grad, ['type', 'cx', 'cy', 'r', 'fx', 'fy', 'r0', 'stops', 'units'], '径向渐变', path, collector)
    if (!finite(grad.cx) || !finite(grad.cy) || !finite(grad.r) || grad.r <= 0) {
      collector.add(path, 'INVALID_GRADIENT_COORD', '径向渐变圆心或半径无效')
    }
    if (grad.fx !== undefined && !finite(grad.fx)) {
      collector.add(joinPath(path, 'fx'), 'INVALID_GRADIENT_COORD', '径向渐变焦点 fx 无效')
    }
    if (grad.fy !== undefined && !finite(grad.fy)) {
      collector.add(joinPath(path, 'fy'), 'INVALID_GRADIENT_COORD', '径向渐变焦点 fy 无效')
    }
    if (grad.r0 !== undefined && (!finite(grad.r0) || grad.r0 < 0 || (finite(grad.r) && grad.r0 > grad.r))) {
      collector.add(joinPath(path, 'r0'), 'INVALID_GRADIENT_COORD', '径向渐变内半径 r0 无效')
    }
  } else {
    collector.add(joinPath(path, 'type'), 'INVALID_GRADIENT_TYPE', '渐变类型应为 linear 或 radial')
  }
  if (grad.units !== undefined && !(GRADIENT_UNITS as readonly unknown[]).includes(grad.units)) {
    collector.add(joinPath(path, 'units'), 'INVALID_GRADIENT_UNITS', '渐变坐标单位无效')
  }
  if (
    !Array.isArray(grad.stops) ||
    grad.stops.length < VECTOR_LIMITS.minGradientStops ||
    grad.stops.length > VECTOR_LIMITS.maxGradientStops
  ) {
    collector.add(joinPath(path, 'stops'), 'INVALID_GRADIENT_STOPS', '渐变色标数量应在 2 到 8 个之间')
    return
  }
  for (let i = 0; i < grad.stops.length; i++) {
    if (collector.full) break
    const stopPath = joinPath(joinPath(path, 'stops'), i)
    const stop = grad.stops[i]
    if (checkFields(stop, ['offset', 'color'], '渐变色标', stopPath, collector) || isPlainRecord(stop)) {
      const s = stop as IObject
      if (!finite(s.offset) || s.offset < 0 || s.offset > 1) {
        collector.add(joinPath(stopPath, 'offset'), 'INVALID_GRADIENT_OFFSET', '渐变色标位置应在 0 到 1 之间')
      }
      if (!isSafeSvgPaintColor(s.color, { allowNone: false })) {
        collector.add(joinPath(stopPath, 'color'), 'INVALID_GRADIENT_COLOR', '渐变色标颜色无效')
      }
    }
  }
}

function checkFillPattern(pat: unknown, path: string, collector: DiagnosticCollector) {
  if (!checkFields(pat, ['type', 'color', 'background', 'spacing', 'strokeWidth', 'angle', 'radius'], '矢量图案填充', path, collector) && !isPlainRecord(pat)) {
    return
  }
  const p = pat as IObject
  if (!isFillPatternKind(p.type)) {
    collector.add(joinPath(path, 'type'), 'INVALID_PATTERN_TYPE', '矢量图案类型不受支持')
  }
  if (!isSafeSvgPaintColor(p.color, { allowNone: false })) {
    collector.add(joinPath(path, 'color'), 'INVALID_PATTERN_COLOR', '矢量图案颜色无效')
  }
  if (p.background !== undefined && !isSafeSvgPaintColor(p.background, { allowNone: true })) {
    collector.add(joinPath(path, 'background'), 'INVALID_PATTERN_BG', '矢量图案底色无效')
  }
  if (!finite(p.spacing) || p.spacing < VECTOR_LIMITS.minPatternSpacing || p.spacing > VECTOR_LIMITS.maxPatternSpacing) {
    collector.add(joinPath(path, 'spacing'), 'INVALID_PATTERN_SPACING', '矢量图案间距无效')
  }
  if (p.strokeWidth !== undefined && (!finite(p.strokeWidth) || p.strokeWidth <= 0 || p.strokeWidth > VECTOR_LIMITS.maxPatternStrokeWidth)) {
    collector.add(joinPath(path, 'strokeWidth'), 'INVALID_PATTERN_STROKE', '矢量图案线宽无效')
  }
  if (p.angle !== undefined && (!finite(p.angle) || Math.abs(p.angle) > VECTOR_LIMITS.maxPatternAngleAbs)) {
    collector.add(joinPath(path, 'angle'), 'INVALID_PATTERN_ANGLE', '矢量图案旋转角无效')
  }
  if (p.radius !== undefined && (!finite(p.radius) || p.radius <= 0 || p.radius > VECTOR_LIMITS.maxPatternRadius)) {
    collector.add(joinPath(path, 'radius'), 'INVALID_PATTERN_RADIUS', '矢量图案圆点半径无效')
  }
}

function checkGlow(glow: unknown, path: string, collector: DiagnosticCollector) {
  if (!checkFields(glow, ['color', 'blur'], '外发光样式', path, collector) && !isPlainRecord(glow)) return
  const g = glow as IObject
  if (!isSafeSvgPaintColor(g.color, { allowNone: false })) {
    collector.add(joinPath(path, 'color'), 'INVALID_GLOW_COLOR', '外发光颜色无效')
  }
  if (!finite(g.blur) || g.blur <= 0 || g.blur > VECTOR_LIMITS.maxGlowBlur) {
    collector.add(joinPath(path, 'blur'), 'INVALID_GLOW_BLUR', '外发光半径应在 (0, 64] 之间')
  }
}

function checkClipShape(clip: unknown, path: string, collector: DiagnosticCollector) {
  if (!checkRecord(clip, '裁剪区域', path, collector)) return
  if (clip.type === 'rect') {
    checkFields(clip, ['type', 'x', 'y', 'width', 'height', 'rx'], '矩形裁剪', path, collector)
    if (!finite(clip.x) || !finite(clip.y) || !finite(clip.width) || clip.width <= 0 || !finite(clip.height) || clip.height <= 0) {
      collector.add(path, 'INVALID_CLIP_RECT', '矩形裁剪坐标或宽高无效')
    }
    if (clip.rx !== undefined && (!finite(clip.rx) || clip.rx < 0)) {
      collector.add(joinPath(path, 'rx'), 'INVALID_CLIP_RADIUS', '矩形裁剪圆角不能为负数')
    }
  } else if (clip.type === 'ellipse') {
    checkFields(clip, ['type', 'cx', 'cy', 'rx', 'ry'], '椭圆裁剪', path, collector)
    if (!finite(clip.cx) || !finite(clip.cy) || !finite(clip.rx) || clip.rx <= 0 || !finite(clip.ry) || clip.ry <= 0) {
      collector.add(path, 'INVALID_CLIP_ELLIPSE', '椭圆裁剪圆心或半径无效')
    }
  } else if (clip.type === 'path') {
    checkFields(clip, ['type', 'd', 'fillRule'], '路径裁剪', path, collector)
    const parsed = parseSvgPathD(clip.d)
    if (!parsed.ok) {
      collector.add(joinPath(path, 'd'), 'INVALID_CLIP_PATH', parsed.message)
    }
    if (clip.fillRule !== undefined && !isFillRule(clip.fillRule)) {
      collector.add(joinPath(path, 'fillRule'), 'INVALID_FILL_RULE', '路径裁剪填充规则无效')
    }
  } else {
    collector.add(joinPath(path, 'type'), 'INVALID_CLIP_TYPE', '裁剪区域类型无效')
  }
}

function checkPathLabel(labelSpec: unknown, path: string, collector: DiagnosticCollector) {
  if (!checkFields(labelSpec, ['text', 'ratio', 'offset', 'upright', 'fontSize', 'color', 'letterSpacing'], '沿线文字', path, collector) && !isPlainRecord(labelSpec)) {
    return
  }
  const pl = labelSpec as IObject
  if (typeof pl.text !== 'string' || !pl.text.trim() || pl.text.length > VECTOR_LIMITS.maxPathLabelText || hasControlChars(pl.text)) {
    collector.add(joinPath(path, 'text'), 'INVALID_PATH_LABEL_TEXT', '沿线文字内容无效或超过长度限制')
  }
  if (pl.ratio !== undefined && (!finite(pl.ratio) || pl.ratio < 0 || pl.ratio > 1)) {
    collector.add(joinPath(path, 'ratio'), 'INVALID_PATH_LABEL_RATIO', '沿线文字位置比例应在 0 到 1 之间')
  }
  if (pl.offset !== undefined && (!finite(pl.offset) || Math.abs(pl.offset) > VECTOR_LIMITS.maxPathLabelOffset)) {
    collector.add(joinPath(path, 'offset'), 'INVALID_PATH_LABEL_OFFSET', '沿线文字法向偏移超出允许范围')
  }
  if (pl.upright !== undefined && typeof pl.upright !== 'boolean') {
    collector.add(joinPath(path, 'upright'), 'INVALID_PATH_LABEL_UPRIGHT', '沿线文字防倒字标志应为布尔值')
  }
  if (pl.fontSize !== undefined && (!finite(pl.fontSize) || pl.fontSize < VECTOR_LIMITS.minPathLabelFont || pl.fontSize > VECTOR_LIMITS.maxPathLabelFont)) {
    collector.add(joinPath(path, 'fontSize'), 'INVALID_PATH_LABEL_FONT', '沿线文字字号超出允许范围')
  }
  if (pl.color !== undefined && !isSafeSvgPaintColor(pl.color, { allowNone: false })) {
    collector.add(joinPath(path, 'color'), 'INVALID_PATH_LABEL_COLOR', '沿线文字颜色无效')
  }
  if (pl.letterSpacing !== undefined && (!finite(pl.letterSpacing) || Math.abs(pl.letterSpacing) > VECTOR_LIMITS.maxPathLabelSpacing)) {
    collector.add(joinPath(path, 'letterSpacing'), 'INVALID_PATH_LABEL_SPACING', '沿线文字字距超出允许范围')
  }
}

function checkStyle(
  style: unknown,
  image: boolean,
  path: string,
  collector: DiagnosticCollector,
  checked?: Set<string>
) {
  if (!checkRecord(style, '图形样式', path, collector)) return
  for (const [key, value] of Object.entries(style)) {
    if (collector.full) break
    const keyPath = joinPath(path, key)
    if (key === 'src' && image) {
      // Only external input and appended objects need to decode image data.
      if (checked) validateImage(value, checked, keyPath, collector)
      continue
    }
    if (key === 'fillGradient') {
      if (value !== undefined) checkFillGradient(value, keyPath, collector)
      continue
    }
    if (key === 'fillPattern') {
      if (value !== undefined) checkFillPattern(value, keyPath, collector)
      continue
    }
    if (key === 'glow') {
      if (value !== undefined) checkGlow(value, keyPath, collector)
      continue
    }
    const valid = styleNumbers.includes(key) ? finite(value)
      : styleText.includes(key) ? typeof value === 'string' && !/url\s*\(|[<>\\;]/i.test(value)
      : key === 'lineDash' ? Array.isArray(value) && value.every(n => finite(n) && n >= 0)
      : key === 'clip' && typeof value === 'boolean'
    if (!valid) {
      collector.add(keyPath, 'INVALID_STYLE', `图形样式「${key}」无效`)
    }
  }
  if (style.textAlign !== undefined && !['start', 'left', 'center', 'end', 'right'].includes(style.textAlign)) {
    collector.add(joinPath(path, 'textAlign'), 'INVALID_TEXT_ALIGN', '文字对齐方式无效')
  }
  if (style.textBaseline !== undefined && !['top', 'middle', 'bottom', 'hanging', 'alphabetic', 'ideographic'].includes(style.textBaseline)) {
    collector.add(joinPath(path, 'textBaseline'), 'INVALID_TEXT_BASELINE', '文字基线无效')
  }
}

const geometry: Record<string, string[]> = {
  Group: ['children', 'hitChildren', 'clipShape'],
  Box: ['children', 'hitChildren', 'padding', 'cornerRadius', 'clipShape'],
  Img: ['offset', 'size', 'src', 'view'],
  Text: ['offset', 'text'],
  Line: ['points', 'pathLabel'],
  Path: ['d', 'fillRule', 'pathLabel'],
  Rect: ['width', 'height'],
  Ellipse: ['width', 'height', 'innerRadius', 'startAngle', 'endAngle']
}
const flags = ['visible', 'locked', 'enableCamera', 'hittable', 'editable', 'enableBoundsBoxOptimize']
const styles = ['style', 'hoverStyle', 'selectStyle']
const common = ['tag', 'uuid', 'name', 'position', 'scale', 'rotate', 'index', 'userData', ...flags, ...styles]

// The legacy number inputs wrote line widths and corner radii as decimal strings.
export function migrateNumericStyles(item: IObject) {
  const decimal = (value: unknown) => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)
  if (decimal(item.cornerRadius)) item.cornerRadius = Number(item.cornerRadius)
  for (const key of styles) {
    if (decimal(item[key]?.lineWidth)) item[key] = { ...item[key], lineWidth: Number(item[key].lineWidth) }
  }
}

function checkCoordinates(item: IObject, path: string, collector: DiagnosticCollector) {
  const label = `图形「${item.name || item.tag}」`
  for (const key of ['rotate', 'index', 'width', 'height', 'innerRadius', 'startAngle', 'endAngle', 'cornerRadius']) {
    if (key in item && !finite(item[key])) {
      collector.add(joinPath(path, key), 'INVALID_NUMBER', `${label}的 ${key} 应为有限数值`)
    }
  }
  for (const key of ['position', 'scale', 'offset', 'size', 'padding']) {
    if (key in item && !pair(item[key])) {
      collector.add(joinPath(path, key), 'INVALID_PAIR', `${label}的 ${key} 应包含两个有限数值`)
    }
  }
  if ('scale' in item && pair(item.scale) && item.scale.includes(0)) {
    collector.add(joinPath(path, 'scale'), 'ZERO_SCALE', `${label}缩放比例不能为零`)
  }
  if ('cornerRadius' in item && finite(item.cornerRadius) && item.cornerRadius < 0) {
    collector.add(joinPath(path, 'cornerRadius'), 'NEGATIVE_RADIUS', `${label}圆角不能为负数`)
  }
  if (item.tag === 'Path') {
    const parsed = parseSvgPathD(item.d)
    if (!parsed.ok) {
      collector.add(joinPath(path, 'd'), 'INVALID_PATH_D', `${label}路径无效：${parsed.message}`)
    }
    if ('fillRule' in item) {
      if (item.fillRule === undefined) delete item.fillRule
      else if (!isFillRule(item.fillRule)) {
        collector.add(joinPath(path, 'fillRule'), 'INVALID_FILL_RULE', `${label}填充规则应为 nonzero 或 evenodd`)
      }
    }
  }
  if ('clipShape' in item) {
    if (item.clipShape === undefined) delete item.clipShape
    else checkClipShape(item.clipShape, joinPath(path, 'clipShape'), collector)
  }
  if ('pathLabel' in item) {
    if (item.pathLabel === undefined) delete item.pathLabel
    else checkPathLabel(item.pathLabel, joinPath(path, 'pathLabel'), collector)
  }
  if (item.tag === 'Line') {
    const validPoints = Array.isArray(item.points) && item.points.length >= 2 && item.points.every(pair)
    if (!validPoints) {
      collector.add(joinPath(path, 'points'), 'INVALID_LINE_POINTS', `${label}至少需要两个有效顶点`)
    }
    const data = isPlainRecord(item.userData) ? item.userData : {}
    const userDataPath = joinPath(path, 'userData')
    if (data.role === 'drawing') {
      if ('connections' in data) {
        collector.add(joinPath(userDataPath, 'connections'), 'INVALID_DRAWING_CONNECTIONS', '手绘线条不能有接线端点')
      }
      if (data.pathKind === undefined) {
        if (validPoints && item.points.length > MAX_CURVE_KNOTS) {
          collector.add(joinPath(path, 'points'), 'INVALID_CURVE', '曲线类型或节点数无效')
        }
      } else if (data.pathKind === 'straight') {
        if (validPoints && item.points.length !== 2) {
          collector.add(joinPath(path, 'points'), 'INVALID_STRAIGHT_POINTS', '直线应有两个端点')
        }
      } else if (data.pathKind === 'arc') {
        if (validPoints && item.points.length !== 3) {
          collector.add(joinPath(path, 'points'), 'INVALID_ARC_POINTS', '圆弧应有三个控制点')
        }
      } else if (data.pathKind !== 'curve' || (validPoints && item.points.length > MAX_CURVE_KNOTS)) {
        collector.add(joinPath(userDataPath, 'pathKind'), 'INVALID_CURVE', '曲线类型或节点数无效')
      }
    } else if ('pathKind' in data) {
      collector.add(joinPath(userDataPath, 'pathKind'), 'UNEXPECTED_PATH_KIND', '导线和母线不能设置手绘线型')
    }
  }
  if (item.tag === 'Rect' && isPlainRecord(item.userData) && 'table' in item.userData) {
    const tablePath = joinPath(joinPath(path, 'userData'), 'table')
    const table = item.userData.table
    if (checkFields(table, ['cells', 'color', 'fontSize', 'header'], '表格', tablePath, collector)) {
      const { cells, header, color, fontSize } = table
      const limits = TABLE_LIMITS
      if (item.userData.widget || !(item.width > 0) || !(item.height > 0)) {
        collector.add(tablePath, 'INVALID_TABLE_SIZE', '表格的类型或尺寸无效')
      }
      const validCells = Array.isArray(cells) && cells.length >= 1 && cells.length <= limits.rows &&
        cells.every(row => Array.isArray(row) && row.length === cells[0].length && row.length >= 1 &&
          row.length <= limits.columns && row.every(text => typeof text === 'string' && text.length <= limits.text))
      if (!validCells) {
        collector.add(joinPath(tablePath, 'cells'), 'INVALID_TABLE_CELLS', '表格的行列或内容无效')
      }
      const validStyle = typeof header === 'boolean' && typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) &&
        Number.isInteger(fontSize) && fontSize >= limits.minFont && fontSize <= limits.maxFont
      if (!validStyle) {
        collector.add(tablePath, 'INVALID_TABLE_STYLE', '表格样式无效')
      }
    }
  }
}

function checkGeometry(item: IObject, checked: Set<string>, path: string, collector: DiagnosticCollector) {
  checkCoordinates(item, path, collector)
  const label = `图形「${item.name || item.tag}」`
  for (const key of [...flags, 'hitChildren']) {
    if (key in item && typeof item[key] !== 'boolean') {
      collector.add(joinPath(path, key), 'INVALID_BOOLEAN', `${label}的 ${key} 应为布尔值`)
    }
  }
  for (const key of styles) {
    if (key in item) checkStyle(item[key], item.tag === 'Img', joinPath(path, key), collector, checked)
  }
  if ('text' in item && typeof item.text !== 'string') {
    collector.add(joinPath(path, 'text'), 'INVALID_TEXT', `${label}文本内容无效`)
  }
  if (item.tag === 'Img') {
    const hasStyleSrc = isPlainRecord(item.style) && item.style.src !== undefined
    if ('src' in item) {
      validateImage(item.src, checked, joinPath(path, 'src'), collector)
    } else if (!hasStyleSrc) {
      validateImage(undefined, checked, joinPath(path, 'src'), collector)
    }
    if (hasStyleSrc) {
      item.src = item.style.src
      item.style = { ...item.style }
      delete item.style.src
    }
    if ('view' in item) {
      const viewPath = joinPath(path, 'view')
      const keys = ['x', 'y', 'width', 'height']
      if (checkFields(item.view, keys, '图片裁剪范围', viewPath, collector)) {
        if (!keys.every(k => finite(item.view[k]))) {
          collector.add(viewPath, 'INVALID_IMAGE_VIEW', '图片裁剪范围无效')
        }
      }
    }
  }
}

function checkMetadata(item: IObject, path: string, collector: DiagnosticCollector) {
  const keys = ['entityId', 'bindings', 'widget', 'pageLink', 'topologyRole', 'anchor']
  if (item.tag === 'Line') keys.push('role', 'pathKind', 'connections', '_points', '_movePoints')
  if (item.tag === 'Rect') keys.push('table')
  if (item.tag === 'Img') keys.push('ellipseData', 'portSize', 'junction', 'symbolId')
  const userDataPath = joinPath(path, 'userData')
  const data = item.userData
  if (!checkFields(data, keys, '图形附加数据', userDataPath, collector) && !isPlainRecord(data)) return
  if ('symbolId' in data && !validId(data.symbolId)) {
    collector.add(joinPath(userDataPath, 'symbolId'), 'INVALID_SYMBOL_ID', '自定义图元 ID 无效')
  }
  if ('widget' in data && typeof data.widget !== 'string') {
    collector.add(joinPath(userDataPath, 'widget'), 'INVALID_WIDGET', '监控组件类型无效')
  }
  if ('anchor' in data) {
    if (data.anchor === undefined) {
      delete data.anchor
    } else {
      const anchorPath = joinPath(userDataPath, 'anchor')
      if (
        checkFields(data.anchor, ['id', 'dx', 'dy'], '标签挂靠配置', anchorPath, collector) ||
        isPlainRecord(data.anchor)
      ) {
        const rawAnchor = data.anchor as IObject
        let anchorOk = true
        if (!validId(rawAnchor.id)) {
          collector.add(joinPath(anchorPath, 'id'), 'INVALID_ANCHOR_ID', '标签挂靠目标 ID 无效')
          anchorOk = false
        } else if (rawAnchor.id === item.uuid) {
          collector.add(joinPath(anchorPath, 'id'), 'SELF_ANCHOR', '标签不能挂靠到自身')
          anchorOk = false
        }
        if (!finite(rawAnchor.dx)) {
          collector.add(joinPath(anchorPath, 'dx'), 'INVALID_ANCHOR_OFFSET', '标签挂靠水平偏移 dx 应为有限数值')
          anchorOk = false
        }
        if (!finite(rawAnchor.dy)) {
          collector.add(joinPath(anchorPath, 'dy'), 'INVALID_ANCHOR_OFFSET', '标签挂靠垂直偏移 dy 应为有限数值')
          anchorOk = false
        }
        if (anchorOk) {
          data.anchor = { id: rawAnchor.id, dx: rawAnchor.dx, dy: rawAnchor.dy }
        }
      }
    }
  }
  if ('pageLink' in data) {
    if (data.pageLink === undefined) {
      delete data.pageLink
    } else {
      const linkPath = joinPath(userDataPath, 'pageLink')
      if (checkFields(data.pageLink, ['targetPageId', 'focusEntityId'], '页面跳转配置', linkPath, collector) || isPlainRecord(data.pageLink)) {
        const link = data.pageLink as IObject
        if (!isValidPageId(link.targetPageId)) {
          collector.add(joinPath(linkPath, 'targetPageId'), 'INVALID_PAGE_LINK_TARGET', '跳转目标页面 ID 无效')
        }
        if ('focusEntityId' in link) {
          if (link.focusEntityId === undefined) {
            delete link.focusEntityId
          } else if (!isValidPageId(link.focusEntityId)) {
            collector.add(joinPath(linkPath, 'focusEntityId'), 'INVALID_PAGE_LINK_ENTITY', '跳转聚焦设备 ID 无效')
          }
        }
      }
    }
  }
  if ('topologyRole' in data) {
    if (data.topologyRole === undefined) {
      delete data.topologyRole
    } else {
      const rolePath = joinPath(userDataPath, 'topologyRole')
      if (
        checkFields(data.topologyRole, ['role', 'defaultClosed'], '拓扑角色配置', rolePath, collector) ||
        isPlainRecord(data.topologyRole)
      ) {
        const cfg = { ...(data.topologyRole as IObject) }
        data.topologyRole = cfg
        if (
          typeof cfg.role !== 'string' ||
          !['source', 'switch', 'passthrough', 'isolate'].includes(cfg.role)
        ) {
          collector.add(
            joinPath(rolePath, 'role'),
            'INVALID_TOPOLOGY_ROLE',
            '拓扑角色应为 source、switch、passthrough 或 isolate'
          )
        }
        if ('defaultClosed' in cfg) {
          if (cfg.defaultClosed === undefined) {
            delete cfg.defaultClosed
          } else if (typeof cfg.defaultClosed !== 'boolean') {
            collector.add(
              joinPath(rolePath, 'defaultClosed'),
              'INVALID_TOPOLOGY_DEFAULT_CLOSED',
              '拓扑开关默认分合态应为布尔值'
            )
          }
        }
      }
    }
  }
  if (data.bindings !== undefined) {
    const bindingsPath = joinPath(userDataPath, 'bindings')
    if (!Array.isArray(data.bindings)) {
      collector.add(bindingsPath, 'INVALID_BINDINGS_ARRAY', '图形绑定应为数组')
    } else {
      for (let i = 0; i < data.bindings.length; i++) {
        if (collector.full) break
        checkFields(
          data.bindings[i],
          ['pointId', 'effect', 'when', 'threshold', 'activeColor',
            'inactiveColor', 'speed', 'prefix', 'reverse', 'variant', 'followSign', 'closedPointId'],
          '绑定规则',
          joinPath(bindingsPath, i),
          collector
        )
      }
    }
  }
  for (const key of ['ellipseData', '_points', '_movePoints']) {
    if (!(key in data)) continue
    const arrPath = joinPath(userDataPath, key)
    if (!Array.isArray(data[key])) {
      collector.add(arrPath, 'INVALID_POINTS_ARRAY', '图形端口或顶点应为数组')
      continue
    }
    const allowedKeys = key === 'ellipseData' ? ['x', 'y', 'name', 'dir'] : ['x', 'y']
    for (let i = 0; i < data[key].length; i++) {
      if (collector.full) break
      const pointPath = joinPath(arrPath, i)
      const point = data[key][i]
      if (checkFields(point, allowedKeys, '图形端口或顶点', pointPath, collector)) {
        if (!finite(point.x) || !finite(point.y)) {
          collector.add(joinPath(pointPath, !finite(point.x) ? 'x' : 'y'), 'INVALID_POINT_COORD', '图形端口或顶点坐标无效')
        }
        if (key === 'ellipseData') {
          if ('name' in point && point.name !== undefined &&
            (typeof point.name !== 'string' || point.name.length > 32 || hasControlChars(point.name))) {
            collector.add(joinPath(pointPath, 'name'), 'INVALID_PORT_NAME', '图形端口名称无效')
          }
          if ('dir' in point && point.dir !== undefined && !['up', 'right', 'down', 'left'].includes(point.dir)) {
            collector.add(joinPath(pointPath, 'dir'), 'INVALID_PORT_DIR', '图形端口出线方向无效')
          }
        }
      }
    }
  }
  if ('portSize' in data) {
    if (!pair(data.portSize) || !data.portSize.every((n: number) => n > 0)) {
      collector.add(joinPath(userDataPath, 'portSize'), 'INVALID_PORT_SIZE', '端口基准尺寸无效')
    }
  }
  if (item.tag === 'Img' && Array.isArray(data.ellipseData) && data.ellipseData.length && !data.portSize &&
    Array.isArray(item.size) && item.size.every((n: number) => n > 0)) {
    data.portSize = [...item.size]
  }
  if ('junction' in data) {
    const validJunction = data.junction === true && Array.isArray(data.ellipseData) && data.ellipseData.length === 1 &&
      Array.isArray(data.portSize) && Array.isArray(item.size) && item.size.every((n: number) => n > 0) &&
      data.ellipseData[0]?.x === data.portSize[0] / 2 && data.ellipseData[0]?.y === data.portSize[1] / 2
    if (!validJunction) {
      collector.add(joinPath(userDataPath, 'junction'), 'INVALID_JUNCTION', '连接点需要一个位于中心的端口')
    }
  }
  if (item.tag === 'Line') {
    delete data._points
    delete data._movePoints
    if (!('role' in data)) data.role = item.name === '母线' ? 'busbar' : 'wire'
    if (data.role !== 'wire' && data.role !== 'busbar' && data.role !== 'drawing') {
      collector.add(joinPath(userDataPath, 'role'), 'INVALID_LINE_ROLE', '线路角色应为导线、母线或手绘线条')
    }
  }
}

function checkConnections(
  objects: Map<string, IObject>,
  paths: Map<string, string>,
  collector: DiagnosticCollector
) {
  for (const line of objects.values()) {
    if (collector.full) break
    const { connections, role } = line.userData ?? {}
    if (connections === undefined) continue
    const linePath = paths.get(line.uuid) ?? 'children'
    const connPath = joinPath(joinPath(linePath, 'userData'), 'connections')
    if (!checkFields(connections, ['start', 'end'], '线路连接', connPath, collector) && !isPlainRecord(connections)) {
      continue
    }
    for (const [side, link] of Object.entries(connections)) {
      if (collector.full) break
      if (side !== 'start' && side !== 'end') continue
      const linkPath = joinPath(connPath, side)
      if (!checkFields(link, ['targetId', 'portIndex', 'segmentIndex', 'ratio'], '导线端点', linkPath, collector) && !isPlainRecord(link)) {
        continue
      }
      const typedLink = link as IObject
      const target = typeof typedLink.targetId === 'string' ? objects.get(typedLink.targetId) : undefined
      if (role !== 'wire' || !target || target === line) {
        collector.add(joinPath(linkPath, 'targetId'), 'INVALID_WIRE_TARGET', `导线「${line.name || line.uuid}」连接目标无效`)
        continue
      }
      if ('portIndex' in typedLink) {
        const validPort = !('segmentIndex' in typedLink) && !('ratio' in typedLink) && target.tag === 'Img' &&
          Number.isInteger(typedLink.portIndex) && typedLink.portIndex >= 0 &&
          typedLink.portIndex < (Array.isArray(target.userData?.ellipseData) ? target.userData.ellipseData.length : 0)
        if (!validPort) {
          collector.add(joinPath(linkPath, 'portIndex'), 'INVALID_PORT_INDEX', '导线端口编号无效')
        }
      } else {
        const validBus = target.userData?.role === 'busbar' && Number.isInteger(typedLink.segmentIndex) && typedLink.segmentIndex >= 0 &&
          Array.isArray(target.points) && typedLink.segmentIndex < target.points.length - 1 &&
          finite(typedLink.ratio) && typedLink.ratio >= 0 && typedLink.ratio <= 1
        if (!validBus) {
          const field = !Number.isInteger(typedLink.segmentIndex) || typedLink.segmentIndex < 0 ? 'segmentIndex' : 'ratio'
          collector.add(joinPath(linkPath, field), 'INVALID_BUSBAR_LINK', '母线线段编号或连接比例无效')
        }
      }
    }
  }
}

/** Validate the entire file before passing any of it to the canvas constructors. */
export function normalizeDocument(input: unknown): Drawing {
  const collector = new DiagnosticCollector()
  if (!checkRecord(input, '工程文件', '$', collector)) {
    collector.throwIfAny('schema')
  }
  const root = input as IObject
  const legacy = root.schemaVersion === undefined
  if (!legacy && root.schemaVersion !== SCHEMA_VERSION) {
    collector.add('schemaVersion', 'UNSUPPORTED_SCHEMA', '不支持此工程版本，请使用兼容的编辑器打开')
  }
  if (legacy) {
    checkFields(root, [...common, 'children'], '旧版图纸', '$', collector)
    if (root.tag !== undefined && root.tag !== 'Scene') {
      collector.add('tag', 'INVALID_LEGACY_TAG', '旧版图纸应为 Scene 场景')
    }
  } else {
    checkFields(root, ['schemaVersion', 'project', 'children', 'pages', 'activePageId'], '工程文件', '$', collector)
  }

  const project = legacy ? emptyProject() : (collectProject(root.project, collector, 'project') ?? emptyProject())
  const allUuids = new Set<string>()
  const checked = new Set<string>()
  let totalCount = 0

  function load(
    items: unknown,
    depth: number,
    basePath: string,
    pageObjects: Map<string, IObject>,
    pagePaths: Map<string, string>
  ): IObject[] {
    if (collector.full) return []
    if (depth > MAX_DEPTH) {
      collector.add(basePath, 'MAX_DEPTH_EXCEEDED', `图形嵌套超过 ${MAX_DEPTH} 层`)
      return []
    }
    if (!Array.isArray(items)) {
      collector.add(basePath, 'MISSING_CHILDREN', '图纸或分组缺少 children 数组')
      return []
    }
    const loaded: IObject[] = []
    for (let i = 0; i < items.length; i++) {
      if (collector.full) break
      const itemPath = joinPath(basePath, i)
      const raw = items[i]
      if (++totalCount > MAX_OBJECTS) {
        collector.add(itemPath, 'TOO_MANY_OBJECTS', `图形数量超过 ${MAX_OBJECTS} 个`)
        break
      }
      if (!checkRecord(raw, '图形', itemPath, collector)) continue
      if (typeof raw.tag !== 'string' || !Object.hasOwn(geometry, raw.tag)) {
        collector.add(joinPath(itemPath, 'tag'), 'UNSUPPORTED_TAG', '图纸包含不支持的图形类型')
        continue
      }
      checkFields(raw, [...common, ...geometry[raw.tag]], raw.tag, itemPath, collector)
      if ('name' in raw && typeof raw.name !== 'string') {
        collector.add(joinPath(itemPath, 'name'), 'INVALID_NAME', '图形名称应为文本')
      }
      const hasValidUserData = !('userData' in raw) || checkRecord(raw.userData, '图形附加数据', joinPath(itemPath, 'userData'), collector)
      const item: IObject = {
        ...raw,
        userData: hasValidUserData && isPlainRecord(raw.userData) ? { ...raw.userData } : {}
      }
      if (legacy && !('uuid' in item)) item.uuid = newId('shape')
      if (!validId(item.uuid)) {
        collector.add(joinPath(itemPath, 'uuid'), 'INVALID_UUID', '图形 ID 缺失或无效')
      } else if (allUuids.has(item.uuid)) {
        collector.add(joinPath(itemPath, 'uuid'), 'DUPLICATE_UUID', `图形 ID 重复「${item.uuid}」`)
      } else {
        allUuids.add(item.uuid)
        pageObjects.set(item.uuid, item)
        pagePaths.set(item.uuid, itemPath)
      }
      if (legacy) migrateNumericStyles(item)
      checkGeometry(item, checked, itemPath, collector)
      if (hasValidUserData) checkMetadata(item, itemPath, collector)
      if (item.tag === 'Box' || item.tag === 'Group') {
        item.children = load(item.children, depth + 1, joinPath(itemPath, 'children'), pageObjects, pagePaths)
      }
      loaded.push(item)
    }
    return loaded
  }

  // 单页路径：输入未提供 pages 时严格保持三键输出（若存在孤立 activePageId 则报错拦截）
  if (legacy || root.pages === undefined) {
    if (!legacy && root.activePageId !== undefined) {
      collector.add('activePageId', 'INVALID_ACTIVE_PAGE', '单页工程不能单独设置 activePageId，请同时提供 pages 数组')
    }
    const objects = new Map<string, IObject>()
    const objectPaths = new Map<string, string>()
    const children = load(root.children, 1, 'children', objects, objectPaths)
    if (!collector.full) checkConnections(objects, objectPaths, collector)
    if (!collector.full && (legacy || isPlainRecord(root.project))) {
      const bindingProject = (legacy ? project : root.project) as Project
      validateBindings(children, bindingProject, collector, 'children')
    }

    collector.throwIfAny('schema')
    return { schemaVersion: SCHEMA_VERSION, project, children: JSON.parse(JSON.stringify(children)) }
  }

  // 多页单一数据源路径：顶层镜像 root.children 不重复计入 totalCount，仅在传入非数组脏值时报错
  if (root.children !== undefined && !Array.isArray(root.children)) {
    collector.add('children', 'MISSING_CHILDREN', '图纸或分组缺少 children 数组')
  }
  if (!Array.isArray(root.pages)) {
    collector.add('pages', 'INVALID_PAGES', '工程页面列表应为数组')
    collector.throwIfAny('schema')
  }
  const rawPages = root.pages as unknown[]
  if (rawPages.length < 1) {
    collector.add('pages', 'EMPTY_PAGES', '多页工程至少需要 1 个页面')
  } else if (rawPages.length > MAX_PAGES) {
    collector.add('pages', 'TOO_MANY_PAGES', `工程页面数量不能超过 ${MAX_PAGES} 页`)
  }

  const seenPageIds = new Set<string>()
  const normalizedPages: DrawingPage[] = []
  const inspectCount = Math.min(rawPages.length, MAX_PAGES)
  for (let i = 0; i < inspectCount; i++) {
    if (collector.full) break
    const pagePath = joinPath('pages', i)
    const rawPage = rawPages[i]
    checkFields(rawPage, ['id', 'name', 'children'], '页面', pagePath, collector)
    if (!isPlainRecord(rawPage)) continue

    let pageId = ''
    if (!isValidPageId(rawPage.id)) {
      collector.add(joinPath(pagePath, 'id'), 'INVALID_PAGE_ID', '页面 ID 缺失或无效')
    } else if (seenPageIds.has(rawPage.id)) {
      collector.add(joinPath(pagePath, 'id'), 'DUPLICATE_PAGE_ID', `页面 ID 重复「${rawPage.id}」`)
    } else {
      pageId = rawPage.id
      seenPageIds.add(pageId)
    }

    const pageName = normalizePageName(rawPage.name)
    if (!pageName) {
      collector.add(
        joinPath(pagePath, 'name'),
        'INVALID_PAGE_NAME',
        `页面名称必填，最长 ${MAX_PAGE_NAME_LENGTH} 字且不能包含控制字符`
      )
    }

    const pageObjects = new Map<string, IObject>()
    const pagePaths = new Map<string, string>()
    const childrenPath = joinPath(pagePath, 'children')
    const pageChildren = load(rawPage.children, 1, childrenPath, pageObjects, pagePaths)
    if (!collector.full) checkConnections(pageObjects, pagePaths, collector)
    if (!collector.full && isPlainRecord(root.project)) {
      validateBindings(
        pageChildren,
        root.project as Project,
        collector,
        childrenPath,
        rawPages.length > 1 ? (pageName ?? undefined) : undefined
      )
    }

    normalizedPages.push({
      id: pageId,
      name: pageName ?? '',
      children: pageChildren
    })
  }

  let activePageId = normalizedPages[0]?.id ?? DEFAULT_MAIN_PAGE_ID
  if (root.activePageId !== undefined) {
    if (typeof root.activePageId !== 'string' || !isValidPageId(root.activePageId) || !seenPageIds.has(root.activePageId)) {
      collector.add('activePageId', 'INVALID_ACTIVE_PAGE', '当前激活页 ID 无效或不存在')
    } else {
      activePageId = root.activePageId
    }
  }

  collector.throwIfAny('schema')

  const activePage = normalizedPages.find(page => page.id === activePageId) ?? normalizedPages[0]
  const clonedPages: DrawingPage[] = JSON.parse(JSON.stringify(normalizedPages))
  const clonedActiveChildren: IObject[] = JSON.parse(JSON.stringify(activePage.children))

  if (
    clonedPages.length === 1 &&
    clonedPages[0].id === DEFAULT_MAIN_PAGE_ID &&
    clonedPages[0].name === DEFAULT_MAIN_PAGE_NAME
  ) {
    return { schemaVersion: SCHEMA_VERSION, project, children: clonedActiveChildren }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    project,
    children: clonedActiveChildren,
    pages: clonedPages,
    activePageId
  }
}
