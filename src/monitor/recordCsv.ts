import { encodeCsvCell } from '#core/delivery/csvSafe'
import type { Point, Project, Quality, RuntimeSnapshot, Scalar } from './model'
import { ALARM_HISTORY_LIMIT, ALARM_TEXT, alarmState, formatValue, QUALITY_TEXT, sampleQuality, SOURCE_METHOD } from './rules'

export type Recording = { at: number, live: RuntimeSnapshot }
export type RecordRange = 'samples' | 'alarms' | { pointId: string }

const common = '快照时间,设备编码,设备名称,测点ID,测点名称,字段路径,数据源名称,接入方式,单位,类型'
const tables = {
  samples: { name: '测点快照', columns: '采样时间,质量,原始值,显示值,下限,上限,状态' },
  alarms: { name: '告警记录', columns: '告警ID,告警类型,触发值,对应限值,触发时间,是否确认,确认时间,当前状态,恢复时间,停止采集时间' },
  trend: { name: '测点趋势', columns: '记录时间,采样时间,质量,原始值,断点' }
}
const types = { number: '数值', boolean: '开关', string: '文本' }

function iso(time?: number) {
  if (time === undefined || !Number.isFinite(time)) return
  const date = new Date(time)
  if (Number.isFinite(date.getTime())) return date.toISOString()
}

function filenamePart(text: string) {
  const safe = text.replace(/[\\/:*?"<>|\p{Cc}\p{Cs}]/gu, '_').replace(/^[.\s]+|[.\s]+$/gu, '') || '未命名'
  // Three variable parts plus the table name, UTC time and extension fit within 255 bytes.
  const { read } = new TextEncoder().encodeInto(safe, new Uint8Array(64))
  return safe.slice(0, read)
}

function status(point: Point, quality: Quality, value?: Scalar) {
  if (quality !== 'good') return ALARM_TEXT[quality]
  if (typeof value === 'number') {
    if (point.high !== undefined && value > point.high) return ALARM_TEXT.high
    if (point.low !== undefined && value < point.low) return ALARM_TEXT.low
  }
  return QUALITY_TEXT.good
}

function cell(value: Scalar | null | undefined) {
  if (value === null || (typeof value === 'number' && !Number.isFinite(value))) return ''
  return encodeCsvCell(value)
}

export function exportRuntimeCsv(project: Project, { at, live }: Recording, range: RecordRange) {
  const table = tables[typeof range === 'string' ? range : 'trend']
  const rows = [common + ',' + table.columns]
  const captured = iso(at)
  const name = [filenamePart(project.name), table.name]
  const entities = new Map(project.entities.map(e => [e.id, e]))
  const sources = new Map(project.sources.map(s => [s.id, s]))
  const points = new Map(project.points.map(p => [p.id, p]))

  function pointById(id: string) {
    const point = points.get(id)
    if (!point) throw new Error('找不到测点 ' + id)
    return point
  }

  function append(point: Point, manual: boolean | undefined, ...fields: (Scalar | null | undefined)[]) {
    const entity = entities.get(point.entityId)
    const source = sources.get(point.sourceId)
    const method = manual ? '手动模拟' : source && SOURCE_METHOD[source.kind]
    rows.push([captured, entity?.code, entity?.name, point.id, point.name, point.key,
      source?.name, method, point.unit, types[point.type], ...fields].map(cell).join(','))
  }

  if (range === 'samples') {
    for (const point of project.points) {
      const sample = live.samples[point.id]
      const quality = sampleQuality(point, sample)
      const value = quality === 'good' ? sample.value ?? undefined : undefined
      const display = value === undefined ? undefined : formatValue(point, value)
      // The runtime uses ts = 0 before the first device sample arrives.
      append(point, !!live.overrides[point.id], iso(sample?.ts || undefined), QUALITY_TEXT[quality],
        value, display, point.low, point.high, status(point, quality, value))
    }
  } else if (range === 'alarms') {
    const status = { active: '活动', recovered: '已恢复', stopped: '手动断开' }
    const counts = { recovered: 0, stopped: 0 }
    for (const alarm of live.alarms) {
      const state = alarmState(alarm)
      if (state !== 'active' && ++counts[state] > ALARM_HISTORY_LIMIT) continue
      const point = pointById(alarm.pointId)
      const limit = alarm.kind === 'high' ? point.high : alarm.kind === 'low' ? point.low : undefined
      append(point, alarm.manual, alarm.id, ALARM_TEXT[alarm.kind], alarm.value, limit, iso(alarm.at),
        alarm.acknowledged ? '是' : '否', iso(alarm.acknowledgedAt), status[state], iso(alarm.clearedAt), iso(alarm.stoppedAt))
    }
  } else {
    const point = pointById(range.pointId)
    if (point.type !== 'number') throw new Error('仅数值测点支持导出趋势')
    name.push(filenamePart(point.name), filenamePart(point.id))
    const series = (live.history[point.id] ?? [])
      .map(sample => ({ sample, time: sample.recordedAt ?? sample.ts, quality: sampleQuality(point, sample) }))
      .sort((a, b) => a.time - b.time)
      .filter(({ quality }, i, all) => quality === 'good' || i === 0 || all[i - 1].quality === 'good')
      .slice(-120)
    for (const { sample, time, quality } of series) {
      const gap = quality !== 'good'
      append(point, sample.manual, iso(time || undefined), iso(sample.ts || undefined), QUALITY_TEXT[quality],
        gap ? undefined : sample.value, gap ? '是' : '否')
    }
  }

  name.push(captured?.replaceAll(':', '-') ?? '时间未知')
  return { filename: name.join('-') + '.csv', text: '\uFEFF' + rows.join('\r\n') + '\r\n', rowCount: rows.length - 1 }
}
