export type AnimationTargetFps = 24 | 30 | 60
export type AnimationLayer = 'overlay' | 'base'

export interface AnimationTrack {
  readonly id: string
  readonly targetFps?: AnimationTargetFps
  /** 默认 true：在 prefers-reduced-motion: reduce 激活时自动冻结该连续流动或闪烁通道 */
  readonly respectReducedMotion?: boolean
  readonly layer: AnimationLayer
  /** 返回 false 时自动卸载该通道 */
  tick(nowMs: number, dtMs: number): boolean
  onError?(error: unknown): void
}

export interface AnimationFrameSummary {
  readonly nowMs: number
  readonly baseTicked: boolean
  readonly overlayTicked: boolean
}

export interface AnimationSchedulerOptions {
  afterFrame?: (summary: AnimationFrameSummary) => void
}

interface TrackSlot {
  track: AnimationTrack
  lastTimestampMs: number | null
  lastFireMs: number
}

function readNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function readDocumentHidden(): boolean {
  return typeof document !== 'undefined' && Boolean(document.hidden)
}

function queryReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  try {
    return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches)
  } catch {
    return false
  }
}

/** 留出 VSync 抖动与帧内耗时余量，确保 60Hz/120Hz 下 30fps 稳定命中 30 帧/秒不掉至 20fps */
function minIntervalForFps(targetFps?: AnimationTargetFps): number {
  return targetFps === 24 ? 38 : targetFps === 30 ? 30 : 0
}

/**
 * 统一单 rAF 同帧合批动画调度器：
 * - 单 requestAnimationFrame 驱动全部活跃通道，支持 24/30/60 FPS 节流与返回 false 自动卸载；
 * - 单通道 tick 抛错 try/catch 隔离，绝不拖垮同帧其余通道；
 * - 自动监听 document.visibilitychange（页签切后台立即断 rAF 归零，回前台无跳变恢复）；
 * - 自动识别 prefers-reduced-motion: reduce 冻结 respectReducedMotion !== false 的通道。
 */
export class AnimationScheduler {
  private readonly slots = new Map<string, TrackSlot>()
  private readonly afterFrameHooks = new Set<(summary: AnimationFrameSummary) => void>()
  private rafId: number | null = null
  private paused = false
  private disposed = false
  private mediaQuery: MediaQueryList | null = null
  private listenersBound = false

  constructor(options: AnimationSchedulerOptions = {}) {
    if (options.afterFrame) this.afterFrameHooks.add(options.afterFrame)
    this.bindEnvironmentListeners()
  }

  get activeTrackCount(): number { return this.slots.size }
  get isPaused(): boolean { return this.paused }
  get isDisposed(): boolean { return this.disposed }
  get isReducedMotion(): boolean { return queryReducedMotion() }
  get isDocumentHidden(): boolean { return readDocumentHidden() }
  hasTrack(id: string): boolean { return this.slots.has(id) }

  onAfterFrame(hook: (summary: AnimationFrameSummary) => void): () => void {
    if (this.disposed) return () => {}
    this.afterFrameHooks.add(hook)
    return () => { this.afterFrameHooks.delete(hook) }
  }

  addTrack(track: AnimationTrack): () => void {
    if (this.disposed) return () => {}
    const now = readNowMs()
    const canRunNow = !this.paused && !readDocumentHidden() && !this.isTrackFrozen(track)
    const existing = this.slots.get(track.id)
    if (existing) {
      existing.track = track
      if (canRunNow && existing.lastTimestampMs === null) {
        existing.lastTimestampMs = now
        existing.lastFireMs = -Infinity
      } else if (!canRunNow) {
        existing.lastTimestampMs = null
      }
    } else {
      this.slots.set(track.id, {
        track,
        lastTimestampMs: canRunNow ? now : null,
        lastFireMs: -Infinity
      })
    }
    this.syncLoop()
    return () => { this.removeTrack(track.id) }
  }

  removeTrack(id: string): boolean {
    const deleted = this.slots.delete(id)
    if (deleted) this.syncLoop()
    return deleted
  }

  pause(): void {
    if (this.disposed || this.paused) return
    this.paused = true
    this.cancelPendingRaf()
    this.resetTimestamps()
  }

  resume(): void {
    if (this.disposed || !this.paused) return
    this.paused = false
    this.primeRunnableTracks()
    this.syncLoop()
  }

  destroy(): void {
    if (this.disposed) return
    this.disposed = true
    this.cancelPendingRaf()
    this.unbindEnvironmentListeners()
    this.slots.clear()
    this.afterFrameHooks.clear()
  }

  private isTrackFrozen(track: AnimationTrack, reduced = queryReducedMotion()): boolean {
    return reduced && track.respectReducedMotion !== false
  }

  private hasRunnableTrack(reduced = queryReducedMotion()): boolean {
    if (this.disposed || this.paused || readDocumentHidden()) return false
    for (const slot of this.slots.values()) {
      if (!this.isTrackFrozen(slot.track, reduced)) return true
    }
    return false
  }

  private resetTimestamps(): void {
    for (const slot of this.slots.values()) {
      slot.lastTimestampMs = null
      slot.lastFireMs = -Infinity
    }
  }

  private primeRunnableTracks(): void {
    const now = readNowMs(), reduced = queryReducedMotion()
    for (const slot of this.slots.values()) {
      if (!this.isTrackFrozen(slot.track, reduced)) {
        slot.lastTimestampMs = now
        slot.lastFireMs = -Infinity
      }
    }
  }

  private cancelPendingRaf(): void {
    if (this.rafId !== null) {
      if (typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(this.rafId)
      }
      this.rafId = null
    }
  }

  private syncLoop(): void {
    if (!this.hasRunnableTrack()) {
      this.cancelPendingRaf()
      return
    }
    if (this.rafId === null && typeof globalThis.requestAnimationFrame === 'function') {
      this.rafId = globalThis.requestAnimationFrame(this.handleFrame)
    }
  }

  private readonly handleFrame = (rafTimestamp?: number): void => {
    this.rafId = null
    if (this.disposed || this.paused || readDocumentHidden()) {
      this.resetTimestamps()
      return
    }
    const reduced = queryReducedMotion()
    const frameNow = typeof rafTimestamp === 'number' && Number.isFinite(rafTimestamp) ? rafTimestamp : readNowMs()
    let baseTicked = false
    let overlayTicked = false
    const snapshot = [...this.slots.values()]

    for (let i = 0; i < snapshot.length; i++) {
      const slot = snapshot[i]
      if (this.slots.get(slot.track.id) !== slot) continue
      const { track } = slot
      if (this.isTrackFrozen(track, reduced)) {
        slot.lastTimestampMs = null
        slot.lastFireMs = -Infinity
        continue
      }
      const minInterval = minIntervalForFps(track.targetFps)
      if (minInterval > 0 && frameNow - slot.lastFireMs < minInterval) continue

      const dtMs = slot.lastTimestampMs === null ? 0 : Math.max(0, frameNow - slot.lastTimestampMs)
      slot.lastTimestampMs = frameNow
      slot.lastFireMs = frameNow

      let keepAlive = true
      try {
        keepAlive = track.tick(frameNow, dtMs)
      } catch (err) {
        try { track.onError?.(err) } catch { /* ignore */ }
      }

      if (track.layer === 'base') baseTicked = true
      else overlayTicked = true

      if (keepAlive === false && this.slots.get(track.id) === slot) {
        this.slots.delete(track.id)
      }
    }

    if ((baseTicked || overlayTicked) && this.afterFrameHooks.size > 0) {
      const summary: AnimationFrameSummary = { nowMs: frameNow, baseTicked, overlayTicked }
      for (const hook of [...this.afterFrameHooks]) {
        try { hook(summary) } catch { /* ignore */ }
      }
    }
    this.syncLoop()
  }

  private readonly handleVisibilityChange = (): void => {
    if (this.disposed) return
    if (readDocumentHidden()) {
      this.cancelPendingRaf()
      this.resetTimestamps()
      return
    }
    this.primeRunnableTracks()
    this.syncLoop()
  }

  private readonly handleReducedMotionChange = (): void => {
    if (this.disposed) return
    const reduced = queryReducedMotion(), now = readNowMs()
    for (const slot of this.slots.values()) {
      if (this.isTrackFrozen(slot.track, reduced)) {
        slot.lastTimestampMs = null
        slot.lastFireMs = -Infinity
      } else if (slot.lastTimestampMs === null && !this.paused && !readDocumentHidden()) {
        slot.lastTimestampMs = now
        slot.lastFireMs = -Infinity
      }
    }
    this.syncLoop()
  }

  private bindEnvironmentListeners(): void {
    if (this.listenersBound) return
    this.listenersBound = true
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange)
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        this.mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
        this.mediaQuery?.addEventListener?.('change', this.handleReducedMotionChange)
      } catch {
        this.mediaQuery = null
      }
    }
  }

  private unbindEnvironmentListeners(): void {
    if (!this.listenersBound) return
    this.listenersBound = false
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange)
    }
    if (this.mediaQuery) {
      try { this.mediaQuery.removeEventListener?.('change', this.handleReducedMotionChange) } catch { /* ignore */ }
      this.mediaQuery = null
    }
  }
}

let sharedScheduler: AnimationScheduler | null = null

export function getSharedAnimationScheduler(): AnimationScheduler {
  if (!sharedScheduler || sharedScheduler.isDisposed) sharedScheduler = new AnimationScheduler()
  return sharedScheduler
}
