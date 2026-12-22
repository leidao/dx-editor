import type { IObject } from '@/dxCanvas'
import { MAX_CURVE_KNOTS } from '../dxCanvas/objects/drawingPath'
import { TABLE_LIMITS } from '../dxCanvas/objects/drawingTable'
import { emptyProject, MAX_DRAWING_NUMBER, MAX_FILE_BYTES, newId, SCHEMA_VERSION, type Drawing, type Project } from './model'
import { assertBindings, assertProject, visitObjects } from './validation'

const MAX_DEPTH = 24
const MAX_OBJECTS = 10000

export function assertFileSize(snapshot: string) {
  // UTF-8 requires at most three bytes per UTF-16 code unit.
  if (snapshot.length * 3 <= MAX_FILE_BYTES) return
  check(new Blob([snapshot]).size <= MAX_FILE_BYTES, '工程文件超过 16 MB，请减少内嵌图片或图形数量')
}

export function assertObjectCount(children: IObject[], extra = 0) {
  let count = extra
  visitObjects(children, () => { count++ })
  check(count <= MAX_OBJECTS, `图形数量超过 ${MAX_OBJECTS} 个`)
}

/** Validate the resulting file before committing a batch of additions. */
export function assertAppend(drawing: Drawing, additions: IObject[]) {
  const children = drawing.children.concat(additions)
  assertObjectCount(children)
  const checked = new Set<string>()
  visitObjects(additions, item => checkGeometry({ ...item }, checked))
  assertBindings(additions, drawing.project)
  assertFileSize(JSON.stringify({ ...drawing, children }))
}

/** Check a committed canvas snapshot in a single pass. Existing image sources
 * were vetted on entry and need no second decode during pointer edits. */
export function assertEditGeometry(children: IObject[]) {
  let count = 0
  visitObjects(children, item => {
    check(++count <= MAX_OBJECTS, `图形数量超过 ${MAX_OBJECTS} 个`)
    checkCoordinates(item)
    for (const key of styles) if (key in item) checkStyle(item[key], item.tag === 'Img')
  })
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

function record(value: unknown, label: string): asserts value is IObject {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)), `${label}应为对象`)
}

function fields(value: unknown, allowed: string[], label: string): asserts value is IObject {
  record(value, label)
  for (const key of Object.keys(value)) {
    check(key !== '__proto__' && key !== 'constructor' && key !== 'prototype', `${label}包含不安全的保留字段「${key}」`)
    check(allowed.includes(key), `${label}包含不支持的字段「${key}」`)
  }
}

const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_DRAWING_NUMBER
const pair = (value: unknown) => Array.isArray(value) && value.length === 2 && finite(value[0]) && finite(value[1])
const validId = (id: unknown) => typeof id === 'string' && !!id.trim() && id.length <= 128 &&
  id !== 'prototype' && !Object.hasOwn(Object.prototype, id)

export function copyProject(input: unknown): Project {
  assertProject(input)
  fields(input, ['name', 'description', 'background', 'sources', 'entities', 'points', 'routing'], '工程')
  if (input.routing !== undefined) {
    fields(input.routing, ['separateParallelConnectors', 'parallelLaneSpacing', 'maxLaneEdges'], '连线路由配置')
  }
  for (const source of input.sources) fields(source, ['id', 'name', 'kind', 'url', 'intervalMs', 'staleMs'], '数据源')
  for (const entity of input.entities) fields(entity, ['id', 'name', 'code', 'kind', 'voltage', 'location'], '实体')
  for (const point of input.points) {
    fields(point, ['id', 'name', 'entityId', 'sourceId', 'key', 'type', 'unit', 'precision', 'low', 'high',
      'trueText', 'falseText', 'simulation'], '测点')
    fields(point.simulation, ['mode', 'value', 'amplitude', 'periodSec'], '模拟配置')
  }
  return JSON.parse(JSON.stringify(input))
}

// Img assigns src in its constructor and again on hover/selection. Inspect every source first.
export function checkImage(src: unknown, checked = new Set<string>()) {
  check(typeof src === 'string', '图片地址应为内嵌图片')
  if (checked.has(src)) return
  const header = /^data:image\/(svg\+xml|png|jpeg|gif|webp)(?:;charset=utf-8)?(;base64)?,/i.exec(src)
  check(header, '图片只允许内嵌 SVG、PNG、JPEG、GIF 或 WebP，不能使用外部地址')
  const body = src.slice(header[0].length)
  let content: string
  try { content = header[2] ? atob(body) : decodeURIComponent(body) }
  catch { throw new Error('内嵌图片编码无效') }
  const type = header[1].toLowerCase()
  if (type === 'svg+xml') {
    // Limit SVG to static drawing primitives. Local clipping and mask references occur in legacy symbols.
    const svg = content.trim()
      .replace(/url\(\s*#[\w:.-]+\s*\)/gi, '')
      .replace(/\sxmlns(?::xlink)?\s*=\s*["']http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)["']/g, '')
    check(/^<svg[\s/>]/.test(svg) && !/<(?!\/?(?:svg|defs|g|path|rect|circle|ellipse|line|polyline|polygon|clipPath|mask|linearGradient|radialGradient|stop|title|desc|text|tspan)[\s/>])/.test(svg) &&
      !/(?:[&\\\0@]|\/[*/]|\b(?:on[\w-]+|href|src|xml:base|formaction)\s*=|(?:url|image|image-set|expression)\s*\(|(?:javascript|vbscript|data|https?|file|blob)\s*:)/i.test(svg),
      'SVG 图片包含不支持的标签、脚本或外部资源')
  } else {
    const signatures: Record<string, string> = { png: '\x89PNG\r\n\x1a\n', jpeg: '\xff\xd8\xff', gif: 'GIF8', webp: 'RIFF' }
    check(header[2] && content.startsWith(signatures[type]) && (type !== 'webp' || content.slice(8, 12) === 'WEBP'),
      '内嵌图片格式与内容不符')
  }
  checked.add(src)
}

const styleNumbers = ['shadowBlur', 'shadowOffsetX', 'shadowOffsetY', 'globalAlpha', 'lineWidth', 'lineDashOffset',
  'miterLimit', 'fontSize', 'fontWeight', 'order']
const styleText = ['shadowColor', 'globalCompositeOperation', 'fillStyle', 'strokeStyle', 'lineCap', 'lineJoin',
  'fontStyle', 'fontFamily', 'textAlign', 'textBaseline']

function checkStyle(style: unknown, image: boolean, checked?: Set<string>) {
  record(style, '图形样式')
  for (const [key, value] of Object.entries(style)) {
    if (key === 'src' && image) {
      // Only external input and appended objects need to decode image data.
      if (checked) checkImage(value, checked)
      continue
    }
    const valid = styleNumbers.includes(key) ? finite(value)
      : styleText.includes(key) ? typeof value === 'string' && !/url\s*\(|[<>\\;]/i.test(value)
      : key === 'lineDash' ? Array.isArray(value) && value.every(n => finite(n) && n >= 0)
      : key === 'clip' && typeof value === 'boolean'
    check(valid, `图形样式「${key}」无效`)
  }
  if (style.textAlign !== undefined) check(['start', 'left', 'center', 'end', 'right'].includes(style.textAlign), '文字对齐方式无效')
  if (style.textBaseline !== undefined) check(['top', 'middle', 'bottom', 'hanging', 'alphabetic', 'ideographic'].includes(style.textBaseline), '文字基线无效')
}

const geometry: Record<string, string[]> = {
  Group: ['children', 'hitChildren'], Box: ['children', 'hitChildren', 'padding', 'cornerRadius'],
  Img: ['offset', 'size', 'src', 'view'], Text: ['offset', 'text'],
  Line: ['points'], Rect: ['width', 'height'], Ellipse: ['width', 'height', 'innerRadius', 'startAngle', 'endAngle']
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

function checkCoordinates(item: IObject) {
  const label = `图形「${item.name || item.tag}」`
  for (const key of ['rotate', 'index', 'width', 'height', 'innerRadius', 'startAngle', 'endAngle', 'cornerRadius']) {
    if (key in item) check(finite(item[key]), `${label}的 ${key} 应为有限数值`)
  }
  for (const key of ['position', 'scale', 'offset', 'size', 'padding']) {
    if (key in item) check(pair(item[key]), `${label}的 ${key} 应包含两个有限数值`)
  }
  if ('scale' in item) check(!item.scale.includes(0), `${label}缩放比例不能为零`)
  if ('cornerRadius' in item) check(item.cornerRadius >= 0, `${label}圆角不能为负数`)
  if (item.tag === 'Line') {
    check(Array.isArray(item.points) && item.points.length >= 2 && item.points.every(pair), `${label}至少需要两个有效顶点`)
    const data = item.userData ?? {}
    if (data.role === 'drawing') {
      check(!('connections' in data), '手绘线条不能有接线端点')
      if (data.pathKind === 'straight') check(item.points.length === 2, '直线应有两个端点')
      else if (data.pathKind === 'arc') check(item.points.length === 3, '圆弧应有三个控制点')
      else check(data.pathKind === 'curve' && item.points.length <= MAX_CURVE_KNOTS, '曲线类型或节点数无效')
    } else check(!('pathKind' in data), '导线和母线不能设置手绘线型')
  }
  if (item.tag === 'Rect' && item.userData && 'table' in item.userData) {
    const table = item.userData.table
    fields(table, ['cells', 'color', 'fontSize', 'header'], '表格')
    const { cells, header, color, fontSize } = table
    const limits = TABLE_LIMITS
    check(!item.userData.widget && item.width > 0 && item.height > 0, '表格的类型或尺寸无效')
    check(Array.isArray(cells) && cells.length >= 1 && cells.length <= limits.rows &&
      cells.every(row => Array.isArray(row) && row.length === cells[0].length && row.length >= 1 &&
        row.length <= limits.columns && row.every(text => typeof text === 'string' && text.length <= limits.text)),
    '表格的行列或内容无效')
    check(typeof header === 'boolean' && typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) &&
      Number.isInteger(fontSize) && fontSize >= limits.minFont && fontSize <= limits.maxFont, '表格样式无效')
  }
}

function checkGeometry(item: IObject, checked: Set<string>) {
  checkCoordinates(item)
  const label = `图形「${item.name || item.tag}」`
  for (const key of [...flags, 'hitChildren']) if (key in item) check(typeof item[key] === 'boolean', `${label}的 ${key} 应为布尔值`)
  for (const key of styles) if (key in item) checkStyle(item[key], item.tag === 'Img', checked)
  if ('text' in item) check(typeof item.text === 'string', `${label}文本内容无效`)
  if (item.tag === 'Img') {
    if ('src' in item) checkImage(item.src, checked)
    item.src = item.style?.src ?? item.src
    checkImage(item.src, checked)
    if (item.style?.src) {
      item.style = { ...item.style }
      delete item.style.src
    }
    if ('view' in item) {
      const keys = ['x', 'y', 'width', 'height']
      fields(item.view, keys, '图片裁剪范围')
      check(keys.every(k => finite(item.view[k])), '图片裁剪范围无效')
    }
  }
}

function checkMetadata(item: IObject) {
  const keys = ['entityId', 'bindings', 'widget']
  if (item.tag === 'Line') keys.push('role', 'pathKind', 'connections', '_points', '_movePoints')
  if (item.tag === 'Rect') keys.push('table')
  if (item.tag === 'Img') keys.push('ellipseData', 'portSize', 'junction')
  const data = item.userData
  fields(data, keys, '图形附加数据')
  if ('widget' in data) check(typeof data.widget === 'string', '监控组件类型无效')
  if (data.bindings !== undefined) {
    check(Array.isArray(data.bindings), '图形绑定应为数组')
    for (const rule of data.bindings) fields(rule, ['pointId', 'effect', 'when', 'threshold', 'activeColor',
      'inactiveColor', 'speed', 'prefix', 'reverse', 'variant', 'followSign', 'closedPointId'], '绑定规则')
  }
  for (const key of ['ellipseData', '_points', '_movePoints']) {
    if (!(key in data)) continue
    check(Array.isArray(data[key]), '图形端口或顶点应为数组')
    for (const point of data[key]) {
      fields(point, ['x', 'y'], '图形端口或顶点')
      check(finite(point.x) && finite(point.y), '图形端口或顶点坐标无效')
    }
  }
  if ('portSize' in data) check(pair(data.portSize) && data.portSize.every((n: number) => n > 0), '端口基准尺寸无效')
  if (item.tag === 'Img' && data.ellipseData?.length && !data.portSize && item.size?.every((n: number) => n > 0)) {
    data.portSize = [...item.size]
  }
  if ('junction' in data) {
    check(data.junction === true && data.ellipseData?.length === 1 && data.portSize &&
      item.size?.every((n: number) => n > 0) && data.ellipseData[0].x === data.portSize[0] / 2 &&
      data.ellipseData[0].y === data.portSize[1] / 2, '连接点需要一个位于中心的端口')
  }
  if (item.tag === 'Line') {
    delete data._points
    delete data._movePoints
    if (!('role' in data)) data.role = item.name === '母线' ? 'busbar' : 'wire'
    check(data.role === 'wire' || data.role === 'busbar' || data.role === 'drawing', '线路角色应为导线、母线或手绘线条')
  }
}

function checkConnections(objects: Map<string, IObject>) {
  for (const line of objects.values()) {
    const { connections, role } = line.userData
    if (connections === undefined) continue
    fields(connections, ['start', 'end'], '线路连接')
    for (const link of Object.values(connections)) {
      fields(link, ['targetId', 'portIndex', 'segmentIndex', 'ratio'], '导线端点')
      const target = objects.get(link.targetId)
      check(role === 'wire' && target && target !== line, `导线「${line.name || line.uuid}」连接目标无效`)
      if ('portIndex' in link) {
        check(!('segmentIndex' in link) && !('ratio' in link) && target.tag === 'Img' &&
          Number.isInteger(link.portIndex) && link.portIndex >= 0 && link.portIndex < target.userData.ellipseData?.length, '导线端口编号无效')
      } else {
        check(target.userData.role === 'busbar' && Number.isInteger(link.segmentIndex) && link.segmentIndex >= 0 &&
          link.segmentIndex < target.points.length - 1 && finite(link.ratio) && link.ratio >= 0 && link.ratio <= 1, '母线线段编号或连接比例无效')
      }
    }
  }
}

/** Validate the entire file before passing any of it to the canvas constructors. */
export function normalizeDocument(input: unknown): Drawing {
  record(input, '工程文件')
  const legacy = input.schemaVersion === undefined
  check(legacy || input.schemaVersion === SCHEMA_VERSION, '不支持此工程版本，请使用兼容的编辑器打开')
  if (legacy) {
    fields(input, [...common, 'children'], '旧版图纸')
    check(input.tag === undefined || input.tag === 'Scene', '旧版图纸应为 Scene 场景')
  } else fields(input, ['schemaVersion', 'project', 'children'], '工程文件')
  const project = legacy ? emptyProject() : copyProject(input.project)
  const objects = new Map<string, IObject>()
  const checked = new Set<string>()

  function load(items: unknown, depth: number): IObject[] {
    check(depth <= MAX_DEPTH, `图形嵌套超过 ${MAX_DEPTH} 层`)
    check(Array.isArray(items), '图纸或分组缺少 children 数组')
    return items.map(raw => {
      check(objects.size < MAX_OBJECTS, `图形数量超过 ${MAX_OBJECTS} 个`)
      record(raw, '图形')
      check(typeof raw.tag === 'string' && Object.hasOwn(geometry, raw.tag), '图纸包含不支持的图形类型')
      fields(raw, [...common, ...geometry[raw.tag]], raw.tag)
      if ('name' in raw) check(typeof raw.name === 'string', '图形名称应为文本')
      if ('userData' in raw) record(raw.userData, '图形附加数据')
      const item: IObject = { ...raw, userData: { ...raw.userData } }
      if (legacy && !('uuid' in item)) item.uuid = newId('shape')
      check(validId(item.uuid), '图形 ID 缺失或无效')
      check(!objects.has(item.uuid), `图形 ID 重复「${item.uuid}」`)
      objects.set(item.uuid, item)
      if (legacy) migrateNumericStyles(item)
      checkGeometry(item, checked)
      checkMetadata(item)
      if (item.tag === 'Box' || item.tag === 'Group') item.children = load(item.children, depth + 1)
      return item
    })
  }

  const children = load(input.children, 1)
  checkConnections(objects)
  assertBindings(children, project)
  return { schemaVersion: SCHEMA_VERSION, project, children: JSON.parse(JSON.stringify(children)) }
}
