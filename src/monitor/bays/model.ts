import { createPoint, newId, type Entity, type Point, type Project } from '../model'
import { assertProject } from '../validation'

export type BayKind = 'feeder' | 'transformer' | 'tie'
export type BayInput = {
  kind: BayKind
  code: string
  name: string
  voltage: string
  location: string
  sourceId: string
  prefix: string
}

export const bayTitles: Record<BayKind, string> = {
  feeder: '馈线间隔', transformer: '变压器间隔', tie: '母联间隔'
}

const presets = {
  feeder: { series: 'QF', start: 201, device: '断路器', label: '馈线' },
  transformer: { series: 'T', start: 3, device: '变压器', label: '主变' },
  tie: { series: 'QF', start: 200, device: '母联', label: '母联' }
}

export function defaultBayName(kind: BayKind, code: string) {
  return (code.trim() + ' ' + presets[kind].label).trim()
}

export function suggestBay(project: Project, kind: BayKind): BayInput {
  const { series, start } = presets[kind]
  const source = project.sources.find(source => source.kind === 'sim') ?? project.sources[0]
  const codes = new Set(project.entities.map(entity => entity.code.trim().toUpperCase()))
  const names = new Set(project.entities.map(entity => entity.name.trim()))
  const paths = new Set<string>()
  if (source) {
    for (const point of project.points) {
      if (point.sourceId === source.id) paths.add(point.key)
    }
  }
  const fields = bayFields(kind)
  for (let index = start; ; index++) {
    const code = series + String(index).padStart(2, '0')
    const name = defaultBayName(kind, code)
    if (codes.has(code) || names.has(name)) continue
    const prefix = code.toLowerCase()
    if (fields.some(field => paths.has(prefix + '.' + field.suffix))) continue
    return { kind, code, name, voltage: '10 kV', location: '', sourceId: source?.id ?? '', prefix }
  }
}

type BayField = Partial<Point> & { suffix: string }

function bayFields(kind: BayKind): BayField[] {
  if (kind === 'transformer') {
    return [
      {
        suffix: 'voltage', name: '线电压', unit: 'kV', precision: 2, low: 9, high: 11,
        simulation: { mode: 'sine', value: 10.4, amplitude: 0.1, periodSec: 15 }
      },
      {
        suffix: 'temperature', name: '绕组温度', unit: '°C', high: 85,
        simulation: { mode: 'sine', value: 58, amplitude: 4, periodSec: 30 }
      }
    ]
  }
  const closed: BayField = {
    suffix: 'closed', name: '开关位置', type: 'boolean', precision: 0,
    simulation: { mode: 'constant', value: kind === 'feeder', amplitude: 0, periodSec: 30 }
  }
  if (kind === 'tie') return [closed]
  const current: BayField = {
    suffix: 'current', name: '电流', unit: 'A', high: 150,
    simulation: { mode: 'sine', value: 90, amplitude: 8, periodSec: 20 }
  }
  return [closed, current]
}

export function bayPoints(entityId: string, sourceId: string, prefix: string, kind: BayKind): Point[] {
  return bayFields(kind).map(({ suffix, ...field }) =>
    createPoint(entityId, sourceId, { ...field, key: prefix + '.' + suffix })
  )
}

export function planBay(project: Project, input: BayInput): { entity: Entity, points: Point[] } {
  if (!project.sources.length) throw new Error('工程中没有数据源，请先新建数据源')
  if (!input.sourceId.trim()) throw new Error('请选择数据源')
  const prefix = input.prefix.trim()
  if (!prefix) throw new Error('请填写字段前缀')
  const entity: Entity = {
    id: newId('ent'), kind: presets[input.kind].device, code: input.code.trim(), name: input.name.trim(),
    voltage: input.voltage.trim(), location: input.location.trim()
  }
  if (!entity.code) throw new Error('请填写设备编码')
  if (!entity.name) throw new Error('请填写设备名称')
  const points = bayPoints(entity.id, input.sourceId, prefix, input.kind)
  assertProject({ ...project, entities: [...project.entities, entity], points: [...project.points, ...points] })
  if (project.entities.some(existing => existing.name.trim() === entity.name)) {
    throw new Error(`设备名称「${entity.name}」已存在`)
  }
  for (const point of points) {
    if (project.points.some(existing => existing.sourceId === point.sourceId && existing.key === point.key)) {
      throw new Error(`同一数据源的字段路径「${point.key}」已存在，请修改字段前缀`)
    }
  }
  return { entity, points }
}
