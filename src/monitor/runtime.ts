import {
  buildFormulaExecutionPlan,
  evaluateCompiledFormula,
  type CompiledFormula
} from '#core/formula/formulaEngine'
import type { Alarm, Point, Project, Quality, RuntimeSnapshot, Sample, Scalar, SourceConfig, SourceStatus } from './model'
import { ALARM_HISTORY_LIMIT, alarmState } from './rules'
import { assertSource } from './validation'
import { listen, poll, type RuntimeIO, type Timer } from './adapters/network'

const HISTORY_LIMIT = 120

// The local model resolves setpoints as a single frame. Missing keys use the
// default simulation, null means offline. Explicit quality faults always win.
export type LocalSampler = (elapsed: number, overrides: RuntimeSnapshot['overrides']) => Record<string, Scalar | null>

export type OverrideSpec = {
  value: Scalar | null
  quality?: Quality
}

function initial(project: Project): RuntimeSnapshot {
  return {
    sources: Object.fromEntries(project.sources.map(s => [s.id, { state: 'idle', message: s.kind === 'sim' ? '待启动' : '未连接' }])),
    samples: Object.fromEntries(project.points.map(p => [p.id, { value: null, quality: 'offline', ts: 0 }])),
    history: Object.fromEntries(project.points.map(p => [p.id, []])),
    alarms: [], overrides: {}
  }
}

function sample(point: Point, raw: unknown, ts: number, quality: unknown = 'good'): Sample {
  if (quality !== 'good') {
    return { value: null, quality: quality === 'stale' || quality === 'offline' ? quality : 'bad', ts }
  }
  let value: Scalar | null = null
  if (point.type === 'number') {
    const n = typeof raw === 'string' && raw.trim() ? Number(raw) : raw
    if (typeof n === 'number' && Number.isFinite(n)) value = n
  } else if (point.type === 'boolean') {
    if (raw === true || raw === 1 || raw === '1' || raw === 'true') value = true
    if (raw === false || raw === 0 || raw === '0' || raw === 'false') value = false
  } else if (typeof raw === 'string') value = raw
  return { value, quality: value === null ? 'bad' : 'good', ts }
}

function field(data: unknown, key: string): unknown {
  if (data && typeof data === 'object' && Object.hasOwn(data, key)) return (data as Record<string, unknown>)[key]
}

function pathFor(point: Point) {
  const path = point.key.split('.')
  if (path.every(key => key && key !== 'prototype' && !Object.hasOwn(Object.prototype, key))) return path
}

// Missing or replayed fields are ignored. Malformed envelopes invalidate the
// displayed value without advancing the device clock used to reject replays.
function decode(point: Point, path: string[], data: unknown, now: number, previous: number): Sample | undefined | null {
  for (const key of path) {
    data = field(data, key)
    if (data === undefined) return
  }
  if (!data || typeof data !== 'object') return sample(point, data, now)
  const ts = field(data, 'ts')
  if (ts !== undefined) {
    if (typeof ts !== 'number' || !Number.isSafeInteger(ts) || ts < 0 || ts > now) return null
    if (ts <= previous) return
  }
  const value = field(data, 'value')
  if (Array.isArray(data) || value === undefined || (value !== null && typeof value === 'object')) return null
  return sample(point, value, ts ?? now, field(data, 'quality'))
}

function simulatedValue(point: Point, elapsed: number): Scalar {
  const { mode, value, amplitude, periodSec } = point.simulation
  const phase = (elapsed / (1000 * periodSec)) % 1
  if (mode === 'toggle') return phase < 0.5 ? value : !value
  if (typeof value === 'number') {
    if (mode === 'sine') return value + amplitude * Math.sin(phase * 2 * Math.PI)
    if (mode === 'ramp') return value + amplitude * (2 * phase - 1)
  }
  return value
}

function alarmKind(point: Point, { value, quality }: Sample): Alarm['kind'] | undefined {
  if (quality !== 'good') return quality
  if (typeof value !== 'number') return
  if (point.high !== undefined && value > point.high) return 'high'
  if (point.low !== undefined && value < point.low) return 'low'
}

export class MonitorRuntime {
  private readonly io: RuntimeIO
  private readonly listeners = new Set<() => void>()
  private readonly sessions = new Map<string, () => void>()
  private readonly active = new Map<string, Alarm>()
  private readonly pointsById: ReadonlyMap<string, Point>
  private readonly orderedFormulaPoints: readonly { readonly point: Point; readonly compiled: CompiledFormula }[]
  private readonly invalidFormulaPoints: readonly Point[]
  private topologyEvaluator?: (id: string) => boolean
  private recovered: Alarm[] = []
  private stopped: Alarm[] = []
  private snapshot: RuntimeSnapshot
  private cancelFrame?: () => void
  private simulationTimer?: Timer
  private startedAt?: number
  private sequence = 0

  constructor(private readonly project: Project, io: Partial<RuntimeIO> = {}, private simulation?: LocalSampler) {
    this.io = {
      now: () => Date.now(),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: timer => clearTimeout(timer),
      frame: typeof requestAnimationFrame === 'function' ? fn => {
        const id = requestAnimationFrame(fn)
        return () => cancelAnimationFrame(id)
      } : undefined,
      fetch: (url, options) => fetch(url, options),
      socket: url => new WebSocket(url),
      ...io
    }
    this.pointsById = new Map(project.points.map(p => [p.id, p]))
    const formulaPlan = buildFormulaExecutionPlan(project.points)
    this.orderedFormulaPoints = formulaPlan.ordered
    this.invalidFormulaPoints = project.points.filter(p => formulaPlan.invalidPointIds.has(p.id))
    this.snapshot = initial(project)
    if (!this.localOnly()) this.simulation = undefined
  }

  /**
   * 注入实时拓扑带电查询函数（开启「⚡ 拓扑仿真」时传入，同时支持图元 uuid 与设备 entityId；未开启传 undefined 默认返回 true）。
   */
  setTopologyEvaluator(fn?: (id: string) => boolean) {
    this.topologyEvaluator = fn
    if (
      this.startedAt === undefined ||
      (this.orderedFormulaPoints.length === 0 && this.invalidFormulaPoints.length === 0)
    ) {
      return
    }
    const now = this.io.now()
    const overrides = this.snapshot.overrides
    const working: Record<string, Sample> = { ...this.snapshot.samples }
    const formulaChanges = new Map<Point, Sample>()
    const activeSources = new Map<string, SourceConfig>()

    this.applyFormulaPass(working, overrides, now, (pt, nextSample) => {
      const prev = this.snapshot.samples[pt.id]
      if (!prev || prev.quality !== nextSample.quality || prev.value !== nextSample.value) {
        formulaChanges.set(pt, nextSample)
        const src = this.project.sources.find(s => s.id === pt.sourceId)
        if (src) activeSources.set(src.id, src)
      }
    })

    if (formulaChanges.size === 0) return
    const batch = Array.from(activeSources.values())
    const firstSourceId = batch[0]?.id
    const currentStatus = firstSourceId
      ? this.snapshot.sources[firstSourceId]
      : { state: 'online' as const, message: '本地模拟', lastAt: now }
    this.update(batch, currentStatus, formulaChanges, overrides)
  }

  private applyFormulaPass(
    workingSamples: Record<string, Sample>,
    overrides: RuntimeSnapshot['overrides'],
    ts: number,
    onEvaluated: (point: Point, nextSample: Sample) => void
  ) {
    if (this.invalidFormulaPoints.length > 0) {
      for (const badPoint of this.invalidFormulaPoints) {
        const manual = overrides[badPoint.id]
        const next: Sample = manual ? { ...manual, ts } : { value: null, quality: 'bad', ts }
        workingSamples[badPoint.id] = next
        onEvaluated(badPoint, next)
      }
    }
    if (this.orderedFormulaPoints.length === 0) return

    const isEnergized = this.topologyEvaluator ?? (() => true)
    const getSample = (id: string) => workingSamples[id]
    const getPoint = (id: string) => this.pointsById.get(id)

    for (let i = 0; i < this.orderedFormulaPoints.length; i++) {
      const { point, compiled } = this.orderedFormulaPoints[i]
      const manual = overrides[point.id]
      const next: Sample = manual
        ? { ...manual, ts }
        : evaluateCompiledFormula(compiled, point.type, ts, {
            getSample,
            getPoint,
            zeroWhenDeenergized: Boolean(point.zeroWhenDeenergized),
            isEnergized
          })
      workingSamples[point.id] = next
      onEvaluated(point, next)
    }
  }

  getSnapshot = () => this.snapshot
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  private notify = () => {
    this.cancelFrame = undefined
    this.listeners.forEach(fn => fn())
  }

  private publish(snapshot: RuntimeSnapshot, batch = false) {
    this.snapshot = snapshot
    // Record every sample and transition. The preview only needs one repaint per frame.
    if (batch && this.io.frame && this.listeners.size) {
      this.cancelFrame ??= this.io.frame(this.notify)
    } else {
      this.cancelFrame?.()
      this.notify()
    }
  }

  private alarms() {
    return Array.from(this.active.values()).reverse().concat(this.recovered, this.stopped)
  }

  // Publish a source batch atomically. Existing snapshots must remain readable by subscribers.
  private update(
    batch: SourceConfig[], status: SourceStatus, changes = new Map<Point, Sample>(),
    overrides = this.snapshot.overrides, gaps?: Map<Point, number>
  ) {
    const hasSamples = changes.size || gaps?.size
    if (!hasSamples && batch.every(source => {
      const before = this.snapshot.sources[source.id]
      return before.state === status.state && before.lastAt === status.lastAt && before.message === status.message
    })) return
    const sources = { ...this.snapshot.sources }
    for (const source of batch) sources[source.id] = status
    if (!hasSamples) return this.publish({ ...this.snapshot, sources })
    const now = this.io.now()
    const samples = { ...this.snapshot.samples }
    const history = { ...this.snapshot.history }
    // A user's disconnect stops observation. It is not a recovery sample.
    const stopped = status.state === 'idle'

    // 单遍拓扑序重算公式计算点（在提交 record 前统一合并到 changes，避免单帧双次写入历史或级联漏算）
    if (!stopped && (this.orderedFormulaPoints.length > 0 || this.invalidFormulaPoints.length > 0)) {
      const workingSamples: Record<string, Sample> = { ...samples }
      if (gaps) {
        for (const [point] of gaps) {
          workingSamples[point.id] = { ts: samples[point.id].ts, value: null, quality: 'stale' }
        }
      }
      for (const [point, reading] of changes) {
        workingSamples[point.id] = reading
      }
      this.applyFormulaPass(workingSamples, overrides, now, (pt, nextSample) => {
        if (changes.has(pt)) {
          changes.set(pt, nextSample)
          return
        }
        const prev = samples[pt.id]
        if (!prev || prev.quality !== nextSample.quality || prev.value !== nextSample.value || prev.ts === 0) {
          changes.set(pt, nextSample)
        }
      })
    }

    const ended: Alarm[] = []
    let alarmsChanged = false
    const record = (point: Point, reading: Sample, at: number) => {
      const id = point.id
      samples[id] = reading
      const origin = overrides[id] ? { manual: true } : undefined
      // Keep one separator per outage, even if a device keeps reporting bad quality.
      const prior = history[id]
      if (reading.quality === 'good' || !prior.length || prior[prior.length - 1].quality === 'good') {
        history[id] = prior.slice(1 - HISTORY_LIMIT)
        // Most automatic samples are observed immediately and can share the
        // immutable reading. Device timestamps may differ from receipt or expiry.
        history[id].push(origin || reading.ts !== at ? { ...reading, recordedAt: at, ...origin } : reading)
      }
      const kind = stopped ? undefined : alarmKind(point, reading)
      const active = this.active.get(id)
      if (active?.kind === kind) return
      alarmsChanged = true
      if (active) {
        this.active.delete(id)
        ended.push(stopped ? { ...active, stoppedAt: at } : { ...active, clearedAt: at })
      }
      if (kind) {
        this.active.set(id, {
          id: 'alarm-' + ++this.sequence, pointId: id, kind, at, value: reading.value, acknowledged: false, ...origin
        })
      }
    }
    // A delayed timer and an incoming frame can share one render. Record the
    // actual expiry first so a later limit violation gets its own acknowledgement.
    if (gaps) {
      for (const [point, at] of gaps) {
        record(point, { ts: samples[point.id].ts, value: null, quality: 'stale' }, at)
      }
    }
    for (const [point, reading] of changes) record(point, reading, now)
    if (ended.length) {
      const records = stopped ? 'stopped' : 'recovered'
      this[records] = ended.reverse().concat(this[records]).slice(0, ALARM_HISTORY_LIMIT)
    }
    const alarms = alarmsChanged ? this.alarms() : this.snapshot.alarms
    const automatic = status.state === 'online' && overrides === this.snapshot.overrides
    this.publish({ samples, history, alarms, sources, overrides }, automatic)
  }

  start() {
    if (this.startedAt !== undefined) return
    this.startedAt = this.io.now()
    const local = new Map<string, { source: SourceConfig, points: Point[], due: number }>()
    for (const source of this.project.sources) {
      if (source.kind === 'sim') local.set(source.id, { source, points: [], due: this.startedAt })
    }
    if (!local.size) return
    for (const point of this.project.points) local.get(point.sourceId)?.points.push(point)

    // Sample every due source at one instant, without copying the whole project for each source.
    const tick = () => {
      const now = this.io.now()
      const batch: SourceConfig[] = []
      const points: Point[] = []
      let next = Infinity
      for (const item of local.values()) {
        if (item.due <= now) {
          batch.push(item.source)
          points.push(...item.points)
          // A suspended tab skips missed samples and rejoins the original schedule.
          const interval = item.source.intervalMs
          item.due = item.points.length ? item.due + (Math.floor((now - item.due) / interval) + 1) * interval : Infinity
        }
        next = Math.min(next, item.due)
      }
      if (Number.isFinite(next)) this.simulationTimer = this.io.setTimeout(tick, next - now)
      if (batch.length) this.simulate(batch, points, this.snapshot.overrides, now)
    }
    tick()
  }

  stop() {
    if (this.startedAt === undefined) return
    this.startedAt = undefined
    if (this.simulationTimer !== undefined) this.io.clearTimeout(this.simulationTimer)
    this.simulationTimer = undefined
    this.sessions.forEach(cancel => cancel())
    this.sessions.clear()
    this.active.clear()
    this.recovered = []
    this.stopped = []
    this.publish(initial(this.project))
    this.listeners.clear()
  }

  private localOnly() {
    return this.project.sources.length === 1 && this.project.sources[0].kind === 'sim'
  }

  setSimulation(simulation: LocalSampler, resetManual = false) {
    if (!this.localOnly() || this.startedAt === undefined) return
    this.simulation = simulation
    this.simulate(this.project.sources, this.project.points, resetManual ? {} : { ...this.snapshot.overrides }, this.io.now())
  }

  /**
   * 为本地仿真大屏预热历史趋势序列，使首屏打开或切换工况时实时曲线即呈现完整连续的工业波形，
   * 不产生虚假历史告警，也不影响实时采样周期。
   */
  prewarmHistory(samplesCount = 36, stepMs = 900) {
    if (!this.localOnly() || this.startedAt === undefined || !this.simulation || samplesCount <= 1) return
    const now = this.io.now()
    const overrides = this.snapshot.overrides
    const history: RuntimeSnapshot['history'] = { ...this.snapshot.history }
    const numPoints = this.project.points.filter(p => p.type === 'number')
    if (!numPoints.length) return

    for (const pt of numPoints) {
      history[pt.id] = []
    }
    for (let i = samplesCount; i >= 1; i--) {
      const elapsed = now - this.startedAt - i * stepMs
      const ts = Math.max(1, now - i * stepMs)
      const readings = this.simulation(elapsed, overrides)
      const frameSamples: Record<string, Sample> = {}
      for (const pt of this.project.points) {
        const forced = overrides[pt.id]
        if (forced && (forced.quality !== 'good' || readings[pt.id] === undefined)) {
          frameSamples[pt.id] = { ...forced, ts }
        } else {
          const raw = readings[pt.id]
          frameSamples[pt.id] =
            raw === undefined
              ? sample(pt, simulatedValue(pt, elapsed), ts)
              : sample(pt, raw, ts, raw === null ? 'offline' : 'good')
        }
      }
      if (this.orderedFormulaPoints.length > 0 || this.invalidFormulaPoints.length > 0) {
        this.applyFormulaPass(frameSamples, overrides, ts, () => {})
      }
      for (const pt of numPoints) {
        const evaluated = frameSamples[pt.id]
        if (evaluated && evaluated.quality === 'good' && typeof evaluated.value === 'number' && Number.isFinite(evaluated.value)) {
          history[pt.id].push({ value: evaluated.value, quality: 'good', ts })
        }
      }
    }
    for (const pt of numPoints) {
      const cur = this.snapshot.samples[pt.id]
      if (cur && cur.quality === 'good' && typeof cur.value === 'number') {
        history[pt.id].push(cur)
      }
      if (history[pt.id].length > HISTORY_LIMIT) {
        history[pt.id] = history[pt.id].slice(-HISTORY_LIMIT)
      }
    }
    this.publish({ ...this.snapshot, history })
  }

  private simulate(batch: SourceConfig[], points: Point[], overrides: RuntimeSnapshot['overrides'], now: number) {
    if (this.startedAt === undefined) return
    const elapsed = now - this.startedAt
    const readings = this.simulation?.(elapsed, overrides)
    const changes = new Map<Point, Sample>()
    for (const point of points) {
      const forced = overrides[point.id]
      const value = readings?.[point.id]
      if (forced && (forced.quality !== 'good' || value === undefined)) {
        changes.set(point, { ...forced, ts: now })
      } else if (value === undefined) {
        changes.set(point, sample(point, simulatedValue(point, elapsed), now))
      } else {
        changes.set(point, sample(point, value, now, value === null ? 'offline' : 'good'))
      }
    }
    this.update(batch, { state: 'online', message: '本地模拟', lastAt: now }, changes, overrides)
  }

  connect(sourceId: string) {
    if (this.startedAt === undefined || this.sessions.has(sourceId)) return
    const source = this.project.sources.find(s => s.id === sourceId)
    if (!source || source.kind === 'sim') return
    try { assertSource(source) } catch (error) {
      this.update([source], { state: 'error', message: error instanceof Error ? error.message : '地址无效' })
      return
    }

    const points = this.project.points.filter(p => p.sourceId === sourceId).map(point => ({ point, path: pathFor(point) }))
    const deadlines = new Map<Point, number>()
    let since = this.io.now(), latest: number | undefined
    let expiry: Timer
    // Only a sample accepted in this connection establishes freshness. Keep prior
    // device timestamps on the samples so a replay cannot revive a disconnected point.
    const reset = () => {
      this.io.clearTimeout(expiry)
      since = this.io.now()
      latest = undefined
      deadlines.clear()
    }
    const refresh = (data?: unknown) => {
      const now = this.io.now()
      const changes = new Map<Point, Sample>()
      let gaps: Map<Point, number> | undefined
      let accepted = false
      let next = Infinity
      for (const { point, path } of points) {
        const previous = this.snapshot.samples[point.id]
        const reading = path && data !== undefined ? decode(point, path, data, now, previous.ts) : undefined
        const priorDeadline = deadlines.get(point)
        let deadline = priorDeadline ?? since + source.staleMs
        if (deadline <= now && previous.quality !== 'stale' && (priorDeadline !== undefined || !reading)) {
          gaps ??= new Map()
          gaps.set(point, deadline)
        }
        if (reading) {
          deadline = reading.ts + source.staleMs
          latest = Math.max(latest ?? 0, reading.ts)
          deadlines.set(point, deadline)
        }
        if (deadline <= now) {
          if (reading) changes.set(point, { ts: reading.ts, value: null, quality: 'stale' })
          continue
        }
        next = Math.min(next, deadline)
        if (reading) {
          accepted = true
          changes.set(point, reading)
        } else if (reading === null && previous.quality !== 'bad' && previous.quality !== 'stale') {
          changes.set(point, { ts: previous.ts, value: null, quality: 'bad' })
        }
      }
      const deadline = (latest ?? since) + source.staleMs
      const stale = deadline <= now
      if (!stale) next = Math.min(next, deadline)
      this.io.clearTimeout(expiry)
      if (Number.isFinite(next)) expiry = this.io.setTimeout(refresh, next - now)
      const lastAt = latest ?? this.snapshot.sources[sourceId].lastAt
      this.update([source], {
        state: stale ? 'stale' : latest === undefined ? 'connecting' : 'online', lastAt,
        message: stale ? '数据已过期' : latest === undefined ? '等待数据' : '采集中'
      }, changes, this.snapshot.overrides, gaps)
      return accepted && !stale
    }

    // A subscriber may synchronously close the preview when the status changes.
    let cancel: (() => void) | undefined
    const close = () => {
      this.io.clearTimeout(expiry)
      cancel?.()
    }
    this.sessions.set(sourceId, close)
    this.update([source], { state: 'connecting', message: '连接中' })
    if (this.sessions.get(sourceId) !== close) return
    const start = source.kind === 'http' ? poll : listen
    cancel = start(source, this.io, {
      open: () => { reset(); refresh() },
      receive: refresh,
      fail: (message, quality) => {
        const lastAt = this.snapshot.sources[sourceId].lastAt
        reset()
        this.invalidate(source, { state: 'error', message, lastAt }, quality)
      }
    })
    if (this.sessions.get(sourceId) !== close) cancel()
  }

  private invalidate(source: SourceConfig, status: SourceStatus, quality: 'offline' | 'bad') {
    const changes = new Map<Point, Sample>()
    const kind = status.state === 'idle' ? undefined : quality
    for (const point of this.project.points) {
      if (point.sourceId !== source.id) continue
      const previous = this.snapshot.samples[point.id]
      if (previous.quality === quality && this.active.get(point.id)?.kind === kind) continue
      // Preserve the last device timestamp across transport failures and reconnects.
      changes.set(point, { value: null, quality, ts: previous.ts })
    }
    this.update([source], status, changes)
  }

  disconnect(sourceId: string) {
    const source = this.project.sources.find(s => s.id === sourceId)
    if (!source || source.kind === 'sim' || this.snapshot.sources[sourceId].state === 'idle') return
    if (!this.sessions.has(sourceId)) return this.update([source], { state: 'idle', message: '未连接' })
    this.sessions.get(sourceId)?.()
    this.sessions.delete(sourceId)
    this.invalidate(source, { state: 'idle', message: '已断开' }, 'offline')
  }

  override(pointId: string, value: Scalar | null, quality: Quality = 'good') {
    this.setOverride(pointId, value, quality)
  }

  clearOverride(pointId: string) {
    if (this.snapshot.overrides[pointId]) this.setOverride(pointId)
  }

  /**
   * 原子批量更新模拟测点覆盖：单次只执行 1 次 simulate() 与 1 次 publish()，避免时间轴回放拖动时 N 次循环重算。
   * 默认全量替换当前 overrides（确保回放倒退 seek 不残留未来帧覆盖）；传 `{ merge: true }` 时在现有覆盖上增量合并。
   */
  setBatchOverrides(
    nextOverrides: Record<string, OverrideSpec | undefined>,
    options?: { merge?: boolean }
  ) {
    if (!nextOverrides || typeof nextOverrides !== 'object' || Array.isArray(nextOverrides)) return
    const simSourcesById = new Map<string, SourceConfig>()
    for (const src of this.project.sources) {
      if (src.kind === 'sim') simSourcesById.set(src.id, src)
    }
    if (simSourcesById.size === 0) return

    const pointsById = new Map<string, Point>(this.project.points.map(p => [p.id, p]))
    const merge = Boolean(options?.merge)
    const overrides: RuntimeSnapshot['overrides'] = merge ? { ...this.snapshot.overrides } : {}
    const affectedPoints = new Set<Point>()
    const affectedSources = new Map<string, SourceConfig>()
    const now = this.io.now()

    for (const pointId of Object.keys(nextOverrides)) {
      if (pointId === '__proto__' || pointId === 'prototype' || pointId === 'constructor') continue
      const point = pointsById.get(pointId)
      const source = point ? simSourcesById.get(point.sourceId) : undefined
      if (!point || !source) continue
      const spec = nextOverrides[pointId]
      if (spec === undefined) {
        if (overrides[pointId]) {
          delete overrides[pointId]
          affectedPoints.add(point)
          affectedSources.set(source.id, source)
        }
      } else if (spec && typeof spec === 'object' && !Array.isArray(spec)) {
        overrides[pointId] = sample(point, spec.value, now, spec.quality ?? 'good')
        affectedPoints.add(point)
        affectedSources.set(source.id, source)
      }
    }

    if (!merge) {
      for (const oldPointId of Object.keys(this.snapshot.overrides)) {
        if (!(oldPointId in overrides)) {
          const oldPoint = pointsById.get(oldPointId)
          const oldSource = oldPoint ? simSourcesById.get(oldPoint.sourceId) : undefined
          if (oldPoint && oldSource) {
            affectedPoints.add(oldPoint)
            affectedSources.set(oldSource.id, oldSource)
          }
        }
      }
    }

    if (affectedPoints.size === 0) return
    const batchSources = this.simulation
      ? Array.from(simSourcesById.values())
      : Array.from(affectedSources.values())
    const targetPoints = this.simulation ? this.project.points : Array.from(affectedPoints)
    this.simulate(batchSources, targetPoints, overrides, now)
  }

  private setOverride(pointId: string, value?: Scalar | null, quality?: Quality) {
    const point = this.project.points.find(p => p.id === pointId)
    const source = this.project.sources.find(s => s.id === point?.sourceId)
    if (!point || source?.kind !== 'sim') return
    const overrides = { ...this.snapshot.overrides }
    if (value === undefined) delete overrides[pointId]
    else overrides[pointId] = sample(point, value, this.io.now(), quality)
    this.simulate([source], this.simulation ? this.project.points : [point], overrides, this.io.now())
  }

  acknowledge(alarmId: string) {
    const alarm = this.snapshot.alarms.find(a => a.id === alarmId)
    if (!alarm || alarm.acknowledged || alarmState(alarm) !== 'active') return
    const acknowledged = { ...alarm, acknowledged: true, acknowledgedAt: this.io.now() }
    this.active.set(alarm.pointId, acknowledged)
    this.publish({ ...this.snapshot, alarms: this.alarms() })
  }
}
