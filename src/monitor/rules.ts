import type { Alarm, Binding, Point, Quality, Sample, Scalar, SourceConfig } from './model'

export const ALARM_TEXT: Record<Alarm['kind'], string> = {
  high: '超上限', low: '低于下限', bad: '数据无效', stale: '数据过期', offline: '通信中断'
}

export const SOURCE_METHOD = { sim: '本地模拟', http: 'HTTP', ws: 'WebSocket' }

export function sourceLabels(sources: SourceConfig[]) {
  const counts = new Map<string, number>()
  const labels = new Map<string, string>()
  for (const source of sources) {
    const method = SOURCE_METHOD[source.kind]
    const name = source.name.trim().replace(/\s+/g, ' ')
    const label = name === method ? method : method + ' · ' + name
    labels.set(source.id, label)
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  for (const [id, label] of labels) {
    if (counts.get(label) !== 1) labels.set(id, label + ' · ' + id)
  }
  return labels
}

export const ALARM_HISTORY_LIMIT = 200

export function alarmState(alarm: Alarm) {
  if (alarm.stoppedAt !== undefined) return 'stopped'
  return alarm.clearedAt !== undefined ? 'recovered' : 'active'
}

export const QUALITY_TEXT: Record<Quality, string> = {
  good: '正常', bad: '无效', stale: '已过期', offline: '离线'
}

export function sampleQuality(point: Point, sample?: Sample): Quality {
  if (!sample) return 'offline'
  if (sample.quality !== 'good') return sample.quality
  const { value } = sample
  if (typeof value !== point.type || (typeof value === 'number' && !Number.isFinite(value))) return 'bad'
  return 'good'
}

function formatNumber(point: Point, value: number, exact = false) {
  if (!Number.isFinite(value)) return '—'
  const fixed = value.toFixed(point.precision)
  let text = fixed
  if (Math.abs(value) >= 1e12 || (value !== 0 && Number(fixed) === 0)) {
    text = value.toExponential(exact ? undefined : point.precision)
    // For example, rounding MAX_VALUE to 1.80e+308 would parse as infinity.
    if (!Number.isFinite(Number(text))) text = value.toExponential()
  } else if (exact && Number(fixed) !== value) {
    text = String(value)
  }
  return text
}

function withUnit(text: string, unit: string) {
  return unit && text !== '—' ? text + ' ' + unit : text
}

export function formatValue(point: Point, value: Scalar | null) {
  if (value === null) return '—'
  if (typeof value === 'boolean') return (value ? point.trueText : point.falseText) || (value ? '真' : '假')
  if (typeof value === 'string') return value
  return withUnit(formatNumber(point, value), point.unit)
}

export function formatPair(point: Point, a: number, b: number, showUnit = true): [string, string] {
  let left = formatNumber(point, a)
  let right = formatNumber(point, b)
  // Values on opposite sides of a notation boundary can round to equal
  // numbers even though their decimal and exponential strings differ.
  if (a !== b && Number(left) === Number(right)) {
    left = formatNumber(point, a, true)
    right = formatNumber(point, b, true)
  }
  return showUnit ? [withUnit(left, point.unit), withUnit(right, point.unit)] : [left, right]
}

export function reading(point: Point, sample?: Sample) {
  return sample && sampleQuality(point, sample) === 'good' ? formatValue(point, sample.value) : '—'
}

export function exceeds(point: Point, value: Scalar | null) {
  return typeof value === 'number' && Number.isFinite(value) &&
    ((point.low !== undefined && value < point.low) || (point.high !== undefined && value > point.high))
}

export function matches(rule: Binding, point: Point, sample?: Sample) {
  if (!sample || sampleQuality(point, sample) !== 'good') return false
  const value = sample.value
  switch (rule.when) {
    case 'on': return value === true || value === 1 || value === '1' || value === 'true'
    case 'off': return value === false || value === 0 || value === '0' || value === 'false'
    case 'positive': return typeof value === 'number' && value > 0
    case 'above': return typeof value === 'number' && value > rule.threshold
    case 'below': return typeof value === 'number' && value < rule.threshold
    case 'alarm': return exceeds(point, value)
    case 'always': return true
  }
}

function rangeRatio(value: number, low: number, high: number) {
  if (value <= low) return 0
  if (value >= high) return 1
  const span = high - low
  // Halve only overflowing spans so adjacent and subnormal endpoints stay distinct.
  if (!Number.isFinite(span)) return (value / 2 - low / 2) / (high / 2 - low / 2)
  return (value - low) / span
}

// Point limits provide a scale for the read-out. Unbounded signals use 0 to 100.
export function barRatio(point: Point, value: Scalar | null) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  const low = point.low ?? (point.high !== undefined && point.high <= 0 ? point.high - 100 : 0)
  const high = point.high ?? Math.max(100, low + 100)
  if (high > low) return rangeRatio(value, low, high)
  // At extreme magnitudes the implicit 100-unit interval can round to zero.
  if (point.low === undefined) return value >= high ? 1 : 0
  if (point.high === undefined) return value > low ? 1 : 0
  return 0
}

export function seriesSegments(samples: Sample[], width: number, height: number) {
  const values = samples.map(({ quality, value }) =>
    quality === 'good' && typeof value === 'number' && Number.isFinite(value) ? value : null)
  const numbers = values.filter((value): value is number => value !== null)
  const min = Math.min(...numbers)
  const max = Math.max(...numbers)
  const segments: [number, number][][] = []
  let segment: [number, number][] | undefined
  values.forEach((value, index) => {
    if (value === null) {
      segment = undefined
      return
    }
    if (!segment) {
      segment = []
      segments.push(segment)
    }
    const x = index / Math.max(1, samples.length - 1) * width
    const y = min === max ? height / 2 : rangeRatio(-value, -max, -min) * height
    segment.push([x, y])
  })
  return segments
}
