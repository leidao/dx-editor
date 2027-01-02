import type { IObject } from '@dx/canvas'
import {
  buildFormulaExecutionPlan,
  MAX_FORMULA_LENGTH,
  parseFormula,
  type CompiledFormula
} from '#core/formula/formulaEngine'
import { DiagnosticCollector, joinPath } from './importDiagnostics'
import { CONDITIONS, EFFECTS, type Binding, type Point, type Project, type SourceConfig } from './model'

const forbidden = new Set(['__proto__', 'prototype', 'constructor', ...Object.getOwnPropertyNames(Object.prototype)])
const color = /^#[\da-f]{6}$/i
const identifier = /^[\w:.-]{1,128}$/

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown, length = 100, empty = false): value is string {
  return typeof value === 'string' && (empty || !!value.trim()) && value.length <= length
}

function inRange(value: number, min: number, max: number) {
  return Number.isFinite(value) && min <= value && value <= max
}

function indexRows(
  rows: unknown,
  label: string,
  limit: number,
  path: string,
  collector: DiagnosticCollector
) {
  const ids = new Set<string>()
  if (!Array.isArray(rows) || rows.length > limit) {
    collector.add(path, 'INVALID_LIST', `${label}列表无效或超过 ${limit} 条`)
    return ids
  }
  for (let i = 0; i < rows.length; i++) {
    if (collector.full) break
    const row = rows[i]
    const rowPath = joinPath(path, i)
    if (!record(row)) {
      collector.add(rowPath, 'INVALID_ROW', `${label} ID 无效`)
      continue
    }
    if (typeof row.id !== 'string' || !identifier.test(row.id) || forbidden.has(row.id)) {
      collector.add(joinPath(rowPath, 'id'), 'INVALID_ID', `${label} ID 无效`)
    } else if (ids.has(row.id)) {
      collector.add(joinPath(rowPath, 'id'), 'DUPLICATE_ID', `${label} ID 重复 · ${row.id}`)
    } else {
      ids.add(row.id)
    }
    if (!text(row.name)) {
      collector.add(joinPath(rowPath, 'name'), 'INVALID_NAME', `${label}名称必填，最长 100 字`)
    }
  }
  return ids
}

function validateSource(source: SourceConfig, path: string, collector: DiagnosticCollector) {
  const label = `数据源「${source.name || source.id || '未命名'}」`
  if (!['sim', 'http', 'ws'].includes(source.kind)) {
    collector.add(joinPath(path, 'kind'), 'INVALID_SOURCE_KIND', `${label}协议无效`)
  }
  if (!Number.isInteger(source.intervalMs) || !inRange(source.intervalMs, 500, 60000)) {
    collector.add(joinPath(path, 'intervalMs'), 'INVALID_INTERVAL', '采样间隔应为 500 至 60000 毫秒的整数')
  }
  if (!Number.isInteger(source.staleMs) || !inRange(source.staleMs, 1000, 300000) || !(source.staleMs > source.intervalMs)) {
    collector.add(joinPath(path, 'staleMs'), 'INVALID_STALE', '过期时间应大于采样间隔，范围为 1000 至 300000 毫秒')
  }
  if (source.kind === 'sim') {
    if (source.url !== '') {
      collector.add(joinPath(path, 'url'), 'INVALID_SIM_URL', '模拟数据源无需填写地址')
    }
    return
  }
  if (source.kind !== 'http' && source.kind !== 'ws') return
  const urlPath = joinPath(path, 'url')
  if (!text(source.url, 2048) || /\s/.test(source.url)) {
    collector.add(urlPath, 'INVALID_URL', `${label}需要完整的服务地址`)
    return
  }
  let url: URL
  try {
    url = new URL(source.url)
  } catch {
    collector.add(urlPath, 'INVALID_URL', `${label}地址无效`)
    return
  }
  const schemes = source.kind === 'http' ? ['http:', 'https:'] : ['ws:', 'wss:']
  if (!schemes.includes(url.protocol) || !url.host || url.hash) {
    collector.add(urlPath, 'INVALID_URL_SCHEME', `${label}地址应使用 ${schemes.join(' 或 ')} 协议，不应包含锚点`)
  }
  if (
    url.username ||
    url.password ||
    [...url.searchParams.keys()].some(k => /token|secret|passw|api[-_]?key|authorization|signature/i.test(k))
  ) {
    collector.add(urlPath, 'URL_SECRET', '工程会导出数据源地址，请移除用户名、密码和访问密钥')
  }
}

export function assertSource(source: SourceConfig) {
  const collector = new DiagnosticCollector()
  validateSource(source, 'source', collector)
  collector.throwIfAny('schema')
}

function validatePoint(point: Point, path: string, collector: DiagnosticCollector) {
  const label = `测点「${point.name || point.id || '未命名'}」`
  if (!text(point.key, 256) || !point.key.split('.').every(key => key.length && !forbidden.has(key) && key.trim() === key)) {
    collector.add(joinPath(path, 'key'), 'INVALID_POINT_KEY', `${label}字段路径无效，请使用如 bay1.amps 的路径`)
  }
  if (!text(point.unit, 24, true) || !text(point.trueText, 50, true) || !text(point.falseText, 50, true)) {
    collector.add(joinPath(path, 'unit'), 'INVALID_POINT_TEXT', `${label}单位或状态文字无效`)
  }
  const validType = ['number', 'boolean', 'string'].includes(point.type)
  if (!validType) {
    collector.add(joinPath(path, 'type'), 'INVALID_POINT_TYPE', `${label}类型无效`)
  }
  if (!Number.isInteger(point.precision) || !inRange(point.precision, 0, 6)) {
    collector.add(joinPath(path, 'precision'), 'INVALID_PRECISION', `${label}小数位应为 0 至 6`)
  }
  const { low, high, simulation: sim } = point
  if ((low !== undefined && !Number.isFinite(low)) || (high !== undefined && !Number.isFinite(high))) {
    collector.add(joinPath(path, low !== undefined && !Number.isFinite(low) ? 'low' : 'high'), 'INVALID_LIMIT', `${label}的限值必须为数字`)
  } else if (low !== undefined && high !== undefined && !(low < high)) {
    collector.add(joinPath(path, 'low'), 'INVALID_LIMIT_RANGE', `${label}下限必须小于上限`)
  }
  const simPath = joinPath(path, 'simulation')
  if (!record(sim)) {
    collector.add(simPath, 'INVALID_SIMULATION', `${label}模拟值的类型不匹配`)
    return
  }
  if (!['sine', 'toggle', 'constant', 'ramp'].includes(sim.mode) || (validType && typeof sim.value !== point.type)) {
    collector.add(joinPath(simPath, 'value'), 'INVALID_SIM_VALUE', `${label}模拟值的类型不匹配`)
  }
  if (
    sim.mode !== 'constant' &&
    !(point.type === 'number' && ['sine', 'ramp'].includes(sim.mode)) &&
    !(point.type === 'boolean' && sim.mode === 'toggle')
  ) {
    collector.add(joinPath(simPath, 'mode'), 'INVALID_SIM_MODE', `${label}的波形与数据类型不匹配`)
  }
  if (!inRange(sim.amplitude, 0, 1e12) || !inRange(sim.periodSec, 1, 86400)) {
    const field = !inRange(sim.amplitude, 0, 1e12) ? 'amplitude' : 'periodSec'
    collector.add(joinPath(simPath, field), 'INVALID_SIM_PARAM', `${label}模拟幅度需为非负数，周期应在 1 至 86400 秒内`)
  }
  if ((typeof sim.value === 'number' && !Number.isFinite(sim.value)) || (typeof sim.value === 'string' && sim.value.length > 256)) {
    collector.add(joinPath(simPath, 'value'), 'INVALID_SIM_VALUE', `${label}模拟值无效`)
  }
  if ('zeroWhenDeenergized' in point && point.zeroWhenDeenergized !== undefined && typeof point.zeroWhenDeenergized !== 'boolean') {
    collector.add(joinPath(path, 'zeroWhenDeenergized'), 'INVALID_ZERO_WHEN_DEENERGIZED', `${label}失电归零配置应为布尔值`)
  }
  if ('formula' in point && point.formula !== undefined) {
    const formulaPath = joinPath(path, 'formula')
    if (typeof point.formula !== 'string') {
      collector.add(formulaPath, 'INVALID_FORMULA', `${label}计算公式应为文本`)
    } else if (point.formula.length > MAX_FORMULA_LENGTH) {
      collector.add(formulaPath, 'FORMULA_TOO_LONG', `${label}计算公式长度不能超过 ${MAX_FORMULA_LENGTH} 个字符`)
    } else if (point.formula.trim().length > 0) {
      const parsed = parseFormula(point.formula)
      if (!parsed.ok) {
        collector.add(formulaPath, parsed.code, `${label}计算公式无效：${parsed.message}`)
      }
    }
  }
}

export function validateProject(
  input: unknown,
  collector: DiagnosticCollector,
  basePath = 'project'
): input is Project {
  if (!record(input)) {
    collector.add(basePath, 'MISSING_PROJECT', '工程配置缺失')
    return false
  }
  const project = input as Project
  if (!text(project.name)) {
    collector.add(joinPath(basePath, 'name'), 'INVALID_PROJECT_NAME', '工程名称必填，最长 100 字')
  }
  if (!text(project.description, 2000, true)) {
    collector.add(joinPath(basePath, 'description'), 'INVALID_PROJECT_DESC', '工程说明不能超过 2000 字')
  }
  if (typeof project.background !== 'string' || !color.test(project.background)) {
    collector.add(joinPath(basePath, 'background'), 'INVALID_BACKGROUND', '画布底色需为六位十六进制颜色')
  }
  if (project.routing !== undefined) {
    const routingPath = joinPath(basePath, 'routing')
    if (!record(project.routing)) {
      collector.add(routingPath, 'INVALID_ROUTING', '连线路由配置应为对象')
    } else {
      const { separateParallelConnectors, parallelLaneSpacing, maxLaneEdges } = project.routing
      if (separateParallelConnectors !== undefined && typeof separateParallelConnectors !== 'boolean') {
        collector.add(joinPath(routingPath, 'separateParallelConnectors'), 'INVALID_ROUTING_SWITCH', '平行连线分离开关应为布尔值')
      }
      if (parallelLaneSpacing !== undefined && (typeof parallelLaneSpacing !== 'number' || !inRange(parallelLaneSpacing, 4, 40))) {
        collector.add(joinPath(routingPath, 'parallelLaneSpacing'), 'INVALID_ROUTING_SPACING', '平行连线车道间距应在 4 至 40 px 内')
      }
      if (maxLaneEdges !== undefined && (typeof maxLaneEdges !== 'number' || !Number.isInteger(maxLaneEdges) || !inRange(maxLaneEdges, 2, 16))) {
        collector.add(joinPath(routingPath, 'maxLaneEdges'), 'INVALID_ROUTING_MAX_EDGES', '单通道最大车道上限应为 2 至 16 的整数')
      }
    }
  }
  const sourcesPath = joinPath(basePath, 'sources')
  const entitiesPath = joinPath(basePath, 'entities')
  const pointsPath = joinPath(basePath, 'points')
  const sources = indexRows(project.sources, '数据源', 100, sourcesPath, collector)
  const entities = indexRows(project.entities, '实体', 5000, entitiesPath, collector)
  const pointIds = indexRows(project.points, '测点', 20000, pointsPath, collector)

  if (Array.isArray(project.sources)) {
    for (let i = 0; i < project.sources.length; i++) {
      if (collector.full) break
      const source = project.sources[i]
      if (record(source)) validateSource(source as unknown as SourceConfig, joinPath(sourcesPath, i), collector)
    }
  }

  const codes = new Set<string>()
  if (Array.isArray(project.entities)) {
    for (let i = 0; i < project.entities.length; i++) {
      if (collector.full) break
      const entity = project.entities[i]
      if (!record(entity)) continue
      const entityPath = joinPath(entitiesPath, i)
      if (!text(entity.code, 64) || !text(entity.kind, 64) || !text(entity.voltage, 48, true) || !text(entity.location, 128, true)) {
        collector.add(joinPath(entityPath, 'code'), 'INVALID_ENTITY_FIELDS', `请填写「${entity.name || entity.id || '未命名'}」的设备编码和类型，检查电压和位置`)
        continue
      }
      const code = (entity.code as string).trim().toUpperCase()
      if (codes.has(code)) {
        collector.add(joinPath(entityPath, 'code'), 'DUPLICATE_ENTITY_CODE', `设备编码「${entity.code}」已存在`)
      } else {
        codes.add(code)
      }
    }
  }

  if (Array.isArray(project.points)) {
    const parsedFormulas: Array<{ index: number; point: Point; compiled: CompiledFormula }> = []
    const validFormulaPoints: Point[] = []

    for (let i = 0; i < project.points.length; i++) {
      if (collector.full) break
      const point = project.points[i]
      if (!record(point)) continue
      const pointPath = joinPath(pointsPath, i)
      const typed = point as unknown as Point
      if (!entities.has(typed.entityId)) {
        collector.add(joinPath(pointPath, 'entityId'), 'MISSING_POINT_ENTITY', `测点「${typed.name || typed.id || '未命名'}」引用的实体不存在，请先处理关联测点`)
      }
      if (!sources.has(typed.sourceId)) {
        collector.add(joinPath(pointPath, 'sourceId'), 'MISSING_POINT_SOURCE', `测点「${typed.name || typed.id || '未命名'}」引用的数据源不存在，请先更换数据源`)
      }
      validatePoint(typed, pointPath, collector)

      if (typeof typed.id === 'string' && pointIds.has(typed.id)) {
        validFormulaPoints.push(typed)
        if (typeof typed.formula === 'string' && typed.formula.trim().length > 0 && typed.formula.length <= MAX_FORMULA_LENGTH) {
          const parsed = parseFormula(typed.formula)
          if (parsed.ok) {
            parsedFormulas.push({ index: i, point: typed, compiled: parsed })
          }
        }
      }
    }

    // 校验公式引用的测点存在性，并用 Kahn 拓扑排序拦截自引用与循环依赖
    let hasMissingFormulaRef = false
    for (const { index, point, compiled } of parsedFormulas) {
      if (collector.full) break
      const formulaPath = joinPath(joinPath(pointsPath, index), 'formula')
      const label = `测点「${point.name || point.id || '未命名'}」`
      for (const refId of compiled.dependencies) {
        if (!pointIds.has(refId)) {
          hasMissingFormulaRef = true
          collector.add(
            formulaPath,
            'MISSING_FORMULA_POINT',
            `${label}计算公式引用的测点「${refId}」不存在`
          )
        }
      }
    }

    if (!collector.full && parsedFormulas.length > 0 && !hasMissingFormulaRef) {
      const plan = buildFormulaExecutionPlan(validFormulaPoints)
      if (plan.cyclePointIds.length > 0) {
        const indexById = new Map(parsedFormulas.map(item => [item.point.id, item.index]))
        const pointById = new Map(validFormulaPoints.map(pt => [pt.id, pt]))
        const cycleLabels = plan.cyclePointIds.map(id => {
          const pt = pointById.get(id)
          return pt?.name ? `${pt.name}(${id})` : id
        })
        const firstCycleIdx = indexById.get(plan.cyclePointIds[0]) ?? 0
        const cyclePath = joinPath(joinPath(pointsPath, firstCycleIdx), 'formula')
        collector.add(
          cyclePath,
          'FORMULA_CYCLE',
          `计算点公式存在循环依赖：${cycleLabels.join(' -> ')}`
        )
      }
    }
  }

  return !collector.hasErrors
}

export function assertProject(input: unknown): asserts input is Project {
  const collector = new DiagnosticCollector()
  validateProject(input, collector)
  collector.throwIfAny('schema')
}

export function visitObjects(children: IObject[], visit: (object: IObject) => void) {
  for (const object of children) {
    visit(object)
    if (Array.isArray(object.children)) visitObjects(object.children, visit)
  }
}

function visitObjectsWithPath(
  children: IObject[],
  basePath: string,
  visit: (object: IObject, path: string) => boolean | void
) {
  for (let i = 0; i < children.length; i++) {
    const object = children[i]
    const path = joinPath(basePath, i)
    if (visit(object, path) === false) return
    if (Array.isArray(object.children)) {
      visitObjectsWithPath(object.children, joinPath(path, 'children'), visit)
    }
  }
}

const widgetTags: Record<string, string> = {
  readout: 'Text', trend: 'Rect', bar: 'Rect', tank: 'Rect', tankIso: 'Rect',
  actionOn: 'Box', actionOff: 'Box', actionToggle: 'Box',
  lamp: 'Ellipse', breaker: 'Img', tie: 'Img'
}

export function validateBindings(
  children: IObject[],
  project: Project,
  collector: DiagnosticCollector,
  basePath = 'children',
  pageName?: string
) {
  const entities = new Set((Array.isArray(project.entities) ? project.entities : []).filter(record).map(entity => entity.id))
  const points = new Map((Array.isArray(project.points) ? project.points : []).filter(record).map(point => [point.id, point]))
  const pagePrefix = pageName ? `页面「${pageName}」中的` : ''

  visitObjectsWithPath(children, basePath, (item, itemPath) => {
    if (collector.full) return false
    const data = item.userData || {}
    const title = `${pagePrefix}图形「${item.name || item.tag}」`
    const userDataPath = joinPath(itemPath, 'userData')
    if (data.entityId !== undefined && !entities.has(data.entityId)) {
      collector.add(joinPath(userDataPath, 'entityId'), 'ORPHAN_ENTITY_REF', `${title}仍关联该实体，请先解除关联`)
    }
    if (data.widget !== undefined) {
      if (typeof data.widget !== 'string' || !Object.hasOwn(widgetTags, data.widget) || widgetTags[data.widget] !== item.tag) {
        collector.add(joinPath(userDataPath, 'widget'), 'INVALID_WIDGET_TAG', `${title}的监控组件类型与图形不匹配`)
      }
    }
    if (data.bindings === undefined) return
    const bindingsPath = joinPath(userDataPath, 'bindings')
    if (!Array.isArray(data.bindings) || data.bindings.length > Object.keys(EFFECTS).length) {
      collector.add(bindingsPath, 'INVALID_BINDINGS', `${title}绑定规则无效`)
      return
    }
    const effects = new Set<string>()
    for (let i = 0; i < data.bindings.length; i++) {
      if (collector.full) return false
      const binding = data.bindings[i] as Binding
      const bPath = joinPath(bindingsPath, i)
      if (!binding || typeof binding !== 'object' || !points.has(binding.pointId)) {
        collector.add(joinPath(bPath, 'pointId'), 'MISSING_BINDING_POINT', `${title}绑定的测点不存在，请先解除绑定`)
        continue
      }
      if (
        typeof binding.effect !== 'string' || !Object.hasOwn(EFFECTS, binding.effect) ||
        typeof binding.when !== 'string' || !Object.hasOwn(CONDITIONS, binding.when)
      ) {
        collector.add(joinPath(bPath, 'effect'), 'INVALID_BINDING_EFFECT', `${title}效果或条件无效`)
        continue
      }
      if (effects.has(binding.effect)) {
        collector.add(joinPath(bPath, 'effect'), 'DUPLICATE_BINDING_EFFECT', `${title}同一种动效只能设置一次`)
      } else {
        effects.add(binding.effect)
      }
      if (binding.effect === 'flow' && (item.tag !== 'Line' || data.role === 'drawing')) {
        collector.add(joinPath(bPath, 'effect'), 'INVALID_FLOW_TARGET', `${title}只有线路可以设置流动`)
      }
      if (binding.variant !== undefined) {
        const allowed = binding.effect === 'flow' ? ['arrows', 'particles'] :
          binding.effect === 'blink' ? ['breathe', 'ripple'] : binding.effect === 'rotate' ? ['swing'] : []
        if (!allowed.includes(binding.variant)) {
          collector.add(joinPath(bPath, 'variant'), 'INVALID_BINDING_VARIANT', `${title}的动效样式与规则不匹配`)
        }
      }
      if (binding.followSign !== undefined) {
        if (binding.effect !== 'flow' || typeof binding.followSign !== 'boolean' || (binding.followSign && points.get(binding.pointId)?.type !== 'number')) {
          collector.add(joinPath(bPath, 'followSign'), 'INVALID_FOLLOW_SIGN', `${title}按正负切换流向需要数值测点`)
        }
      }
      if (binding.closedPointId !== undefined) {
        if (binding.effect !== 'flow' || points.get(binding.pointId)?.type !== 'number' || points.get(binding.closedPointId)?.type !== 'boolean') {
          collector.add(joinPath(bPath, 'closedPointId'), 'INVALID_CLOSED_POINT', `${title}的合位条件需要数值驱动测点和有效的开关测点`)
        }
      }
      if (binding.effect === 'bar') {
        if (item.tag !== 'Rect' || data.widget === 'trend' || data.table) {
          collector.add(joinPath(bPath, 'effect'), 'INVALID_BAR_TARGET', `${title}进度条只适用于非趋势矩形，不能覆盖表格`)
        }
        if (points.get(binding.pointId)?.type !== 'number') {
          collector.add(joinPath(bPath, 'pointId'), 'INVALID_BAR_POINT', `${title}进度条需要数值测点`)
        }
      }
      if (binding.effect === 'value' && data.widget === 'trend' && points.get(binding.pointId)?.type !== 'number') {
        collector.add(joinPath(bPath, 'pointId'), 'INVALID_TREND_POINT', `${title}趋势需要数值测点`)
      }
      if (
        !Number.isFinite(binding.threshold) || !inRange(binding.speed, 0.1, 10) || !text(binding.prefix, 50, true) ||
        typeof binding.reverse !== 'boolean' || typeof binding.activeColor !== 'string' || !color.test(binding.activeColor) ||
        typeof binding.inactiveColor !== 'string' || !color.test(binding.inactiveColor)
      ) {
        collector.add(bPath, 'INVALID_BINDING_PARAMS', `${title}的动效参数无效，请检查颜色和速度`)
      }
    }
  })
}

export function assertBindings(children: IObject[], project: Project, pageName?: string) {
  const collector = new DiagnosticCollector()
  validateBindings(children, project, collector, 'children', pageName)
  collector.throwIfAny('schema')
}
