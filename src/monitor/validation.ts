import type { IObject } from '@/dxCanvas'
import { CONDITIONS, EFFECTS, type Binding, type Point, type Project, type SourceConfig } from './model'

const forbidden = new Set(['__proto__', 'prototype', 'constructor', ...Object.getOwnPropertyNames(Object.prototype)])
const color = /^#[\da-f]{6}$/i
const identifier = /^[\w:.-]{1,128}$/

function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown, length = 100, empty = false): value is string {
  return typeof value === 'string' && (empty || !!value.trim()) && value.length <= length
}

function inRange(value: number, min: number, max: number) {
  return Number.isFinite(value) && min <= value && value <= max
}

function indexRows(rows: unknown, label: string, limit: number) {
  ensure(Array.isArray(rows) && rows.length <= limit, `${label}列表无效或超过 ${limit} 条`)
  const ids = new Set<string>()
  for (const row of rows) {
    ensure(record(row) && typeof row.id === 'string' && identifier.test(row.id) && !forbidden.has(row.id), `${label} ID 无效`)
    ensure(!ids.has(row.id), `${label} ID 重复 · ${row.id}`)
    ensure(text(row.name), `${label}名称必填，最长 100 字`)
    ids.add(row.id)
  }
  return ids
}

export function assertSource(source: SourceConfig) {
  const label = `数据源「${source.name}」`
  ensure(['sim', 'http', 'ws'].includes(source.kind), `${label}协议无效`)
  ensure(Number.isInteger(source.intervalMs) && inRange(source.intervalMs, 500, 60000), '采样间隔应为 500 至 60000 毫秒的整数')
  ensure(Number.isInteger(source.staleMs) && inRange(source.staleMs, 1000, 300000) && source.staleMs > source.intervalMs,
    '过期时间应大于采样间隔，范围为 1000 至 300000 毫秒')
  if (source.kind === 'sim') {
    ensure(source.url === '', '模拟数据源无需填写地址')
    return
  }
  ensure(text(source.url, 2048) && !/\s/.test(source.url), `${label}需要完整的服务地址`)
  let url: URL
  try { url = new URL(source.url) } catch { throw new Error(`${label}地址无效`) }
  const schemes = source.kind === 'http' ? ['http:', 'https:'] : ['ws:', 'wss:']
  ensure(schemes.includes(url.protocol) && url.host && !url.hash, `${label}地址应使用 ${schemes.join(' 或 ')} 协议，不应包含锚点`)
  ensure(!url.username && !url.password && ![...url.searchParams.keys()].some(k => /token|secret|passw|api[-_]?key|authorization|signature/i.test(k)),
    '工程会导出数据源地址，请移除用户名、密码和访问密钥')
}

function assertPoint(point: Point) {
  const label = `测点「${point.name}」`
  ensure(text(point.key, 256) && point.key.split('.').every(key => key.length && !forbidden.has(key) && key.trim() === key),
    `${label}字段路径无效，请使用如 bay1.amps 的路径`)
  ensure(text(point.unit, 24, true) && text(point.trueText, 50, true) && text(point.falseText, 50, true), `${label}单位或状态文字无效`)
  ensure(['number', 'boolean', 'string'].includes(point.type), `${label}类型无效`)
  ensure(Number.isInteger(point.precision) && inRange(point.precision, 0, 6), `${label}小数位应为 0 至 6`)
  const { low, high, simulation: sim } = point
  ensure((low === undefined || Number.isFinite(low)) && (high === undefined || Number.isFinite(high)), `${label}的限值必须为数字`)
  ensure(low === undefined || high === undefined || low < high, `${label}下限必须小于上限`)
  ensure(sim && ['sine', 'toggle', 'constant', 'ramp'].includes(sim.mode) && typeof sim.value === point.type, `${label}模拟值的类型不匹配`)
  ensure(sim.mode === 'constant' || (point.type === 'number' && ['sine', 'ramp'].includes(sim.mode)) ||
    (point.type === 'boolean' && sim.mode === 'toggle'), `${label}的波形与数据类型不匹配`)
  ensure(inRange(sim.amplitude, 0, 1e12) && inRange(sim.periodSec, 1, 86400), `${label}模拟幅度需为非负数，周期应在 1 至 86400 秒内`)
  ensure((typeof sim.value !== 'number' || Number.isFinite(sim.value)) && (typeof sim.value !== 'string' || sim.value.length <= 256), `${label}模拟值无效`)
}

export function assertProject(input: unknown): asserts input is Project {
  ensure(record(input), '工程配置缺失')
  const project = input as Project
  ensure(text(project.name), '工程名称必填，最长 100 字')
  ensure(text(project.description, 2000, true), '工程说明不能超过 2000 字')
  ensure(typeof project.background === 'string' && color.test(project.background), '画布底色需为六位十六进制颜色')
  if (project.routing !== undefined) {
    ensure(record(project.routing), '连线路由配置应为对象')
    const { separateParallelConnectors, parallelLaneSpacing, maxLaneEdges } = project.routing
    ensure(
      separateParallelConnectors === undefined || typeof separateParallelConnectors === 'boolean',
      '平行连线分离开关应为布尔值'
    )
    ensure(
      parallelLaneSpacing === undefined || inRange(parallelLaneSpacing, 4, 40),
      '平行连线车道间距应在 4 至 40 px 内'
    )
    ensure(
      maxLaneEdges === undefined || (Number.isInteger(maxLaneEdges) && inRange(maxLaneEdges, 2, 16)),
      '单通道最大车道上限应为 2 至 16 的整数'
    )
  }
  const sources = indexRows(project.sources, '数据源', 100)
  const entities = indexRows(project.entities, '实体', 5000)
  indexRows(project.points, '测点', 20000)
  const codes = new Set<string>()
  for (const source of project.sources) assertSource(source)
  for (const entity of project.entities) {
    ensure(text(entity.code, 64) && text(entity.kind, 64) && text(entity.voltage, 48, true) && text(entity.location, 128, true),
      `请填写「${entity.name}」的设备编码和类型，检查电压和位置`)
    const code = entity.code.trim().toUpperCase()
    ensure(!codes.has(code), `设备编码「${entity.code}」已存在`)
    codes.add(code)
  }
  for (const point of project.points) {
    ensure(entities.has(point.entityId), `测点「${point.name}」引用的实体不存在，请先处理关联测点`)
    ensure(sources.has(point.sourceId), `测点「${point.name}」引用的数据源不存在，请先更换数据源`)
    assertPoint(point)
  }
}

export function visitObjects(children: IObject[], visit: (object: IObject) => void) {
  for (const object of children) {
    visit(object)
    if (Array.isArray(object.children)) visitObjects(object.children, visit)
  }
}

const widgetTags: Record<string, string> = {
  readout: 'Text', trend: 'Rect', bar: 'Rect', lamp: 'Ellipse', breaker: 'Img', tie: 'Img'
}

export function assertBindings(children: IObject[], project: Project) {
  const entities = new Set(project.entities.map(entity => entity.id))
  const points = new Map(project.points.map(point => [point.id, point]))
  visitObjects(children, item => {
    const data = item.userData || {}
    const title = `图形「${item.name || item.tag}」`
    if (data.entityId !== undefined) ensure(entities.has(data.entityId), `${title}仍关联该实体，请先解除关联`)
    if (data.widget !== undefined) {
      ensure(typeof data.widget === 'string' && Object.hasOwn(widgetTags, data.widget) &&
        widgetTags[data.widget] === item.tag, `${title}的监控组件类型与图形不匹配`)
    }
    if (data.bindings === undefined) return
    ensure(Array.isArray(data.bindings) && data.bindings.length <= Object.keys(EFFECTS).length, `${title}绑定规则无效`)
    const effects = new Set<string>()
    for (const binding of data.bindings as Binding[]) {
      ensure(binding && typeof binding === 'object' && points.has(binding.pointId), `${title}绑定的测点不存在，请先解除绑定`)
      ensure(typeof binding.effect === 'string' && Object.hasOwn(EFFECTS, binding.effect) &&
        typeof binding.when === 'string' && Object.hasOwn(CONDITIONS, binding.when), `${title}效果或条件无效`)
      ensure(!effects.has(binding.effect), `${title}同一种动效只能设置一次`)
      effects.add(binding.effect)
      ensure(binding.effect !== 'flow' || (item.tag === 'Line' && data.role !== 'drawing'), `${title}只有线路可以设置流动`)
      if (binding.variant !== undefined) {
        const allowed = binding.effect === 'flow' ? ['arrows', 'particles'] :
          binding.effect === 'blink' ? ['breathe', 'ripple'] : binding.effect === 'rotate' ? ['swing'] : []
        ensure(allowed.includes(binding.variant), `${title}的动效样式与规则不匹配`)
      }
      if (binding.followSign !== undefined) ensure(binding.effect === 'flow' && typeof binding.followSign === 'boolean' &&
        (!binding.followSign || points.get(binding.pointId)?.type === 'number'), `${title}按正负切换流向需要数值测点`)
      if (binding.closedPointId !== undefined) ensure(binding.effect === 'flow' &&
        points.get(binding.pointId)?.type === 'number' && points.get(binding.closedPointId)?.type === 'boolean',
        `${title}的合位条件需要数值驱动测点和有效的开关测点`)
      if (binding.effect === 'bar') {
        ensure(item.tag === 'Rect' && data.widget !== 'trend' && !data.table, `${title}进度条只适用于非趋势矩形，不能覆盖表格`)
        ensure(points.get(binding.pointId)?.type === 'number', `${title}进度条需要数值测点`)
      }
      if (binding.effect === 'value' && data.widget === 'trend') {
        ensure(points.get(binding.pointId)?.type === 'number', `${title}趋势需要数值测点`)
      }
      ensure(Number.isFinite(binding.threshold) && inRange(binding.speed, 0.1, 10) && text(binding.prefix, 50, true) &&
        typeof binding.reverse === 'boolean' && typeof binding.activeColor === 'string' && color.test(binding.activeColor) &&
        typeof binding.inactiveColor === 'string' && color.test(binding.inactiveColor), `${title}的动效参数无效，请检查颜色和速度`)
    }
  })
}
