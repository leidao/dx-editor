import { Bounds } from '../math/Bounds'
import { Group } from '../objects/Group'
import type { Object2D } from '../objects/Object2D'
import { Camera } from './Camera'
import type { RenderPassState } from './LodPolicy'
import { createRenderSurface, type RenderSurface, type RenderSurfaceOptions } from './RenderSurface'
import type { Scene } from './Scene'

export interface ExportProgress {
  readonly completed: number
  readonly total: number
  readonly ratio: number
}

export interface ExportFrameBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface ExportViewportSpec {
  readonly width: number
  readonly height: number
  readonly dpr?: number
  readonly x: number
  readonly y: number
  readonly zoom: number
}

export interface ExportOverlayPaintContext {
  readonly width: number
  readonly height: number
  readonly scale: number
  readonly left: number
  readonly top: number
  readonly camera: Camera
}

export interface ExportAsyncOptions {
  chunkSize?: number
  scale?: number
  dpr?: number
  background?: string | null
  padding?: number
  frame?: ExportFrameBox
  viewport?: ExportViewportSpec
  type?: string
  quality?: number
  surfaceOptions?: RenderSurfaceOptions
  onProgress?: (progress: ExportProgress) => void
  signal?: AbortSignal
  overlayPainter?: (ctx: CanvasRenderingContext2D, info: ExportOverlayPaintContext) => void
  onChunkYield?: (completedChunks: number) => void
}

export interface ExportAsyncResult {
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly total: number
  readonly chunks: number
}

export interface ExportableSceneLike {
  readonly children: readonly Object2D[]
  readonly camera?: Camera
  readonly dpr?: number
  readonly cullBounds?: Bounds
  readonly bounds?: Bounds
  readonly renderPassState?: RenderPassState
}

interface DrawItem {
  readonly ancestors: readonly Group[]
  readonly node: Object2D
}

function createAbortError(): Error {
  if (typeof DOMException === 'function') return new DOMException('The export operation was aborted.', 'AbortError')
  const err = new Error('The export operation was aborted.')
  err.name = 'AbortError'
  return err
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError()
}

function yieldToMainThread(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError())
  return new Promise<void>((resolve, reject) => {
    let settled = false
    let rafId: number | null = null
    let timerId: ReturnType<typeof setTimeout> | null = null
    const onAbort = () => {
      if (settled) return
      settled = true
      if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
      if (timerId !== null) clearTimeout(timerId)
      reject(createAbortError())
    }
    const finish = () => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) reject(createAbortError())
      else resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    if (typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(() => finish())
    else timerId = setTimeout(finish, 0)
  })
}

function isPlainContainerGroup(node: Object2D): node is Group {
  if (!(node instanceof Group) || node.tag !== 'Group' || node.clipShape) return false
  const st = node.style
  if (!st) return true
  return (
    (st.globalAlpha === undefined || st.globalAlpha === 1) &&
    (!st.globalCompositeOperation || st.globalCompositeOperation === 'source-over') &&
    !st.shadowBlur &&
    !st.shadowColor
  )
}

function collectDrawItems(children: readonly Object2D[], ancestors: readonly Group[] = [], out: DrawItem[] = []): DrawItem[] {
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    if (!child.visible || child.style?.globalAlpha === 0) continue
    if (isPlainContainerGroup(child)) collectDrawItems(child.children, [...ancestors, child], out)
    else out.push({ ancestors, node: child })
  }
  return out
}

function resolveAutoFrame(items: readonly DrawItem[], padding: number, factor: number): ExportFrameBox {
  const box = new Bounds()
  for (let i = 0; i < items.length; i++) {
    const b = items[i].node.bounds
    if (Number.isFinite(b.minX) && Number.isFinite(b.maxX) && b.minX <= b.maxX) box.include(b)
  }
  if (box.minX === Infinity || box.minY === Infinity) {
    const side = Math.max(1, Math.ceil(Math.max(1, padding * 2) * factor))
    return { left: 0, top: 0, width: side, height: side }
  }
  const left = box.minX - padding
  const top = box.minY - padding
  const worldW = Math.max(1, box.maxX - box.minX + padding * 2)
  const worldH = Math.max(1, box.maxY - box.minY + padding * 2)
  return {
    left,
    top,
    width: Math.max(1, Math.ceil(worldW * factor - 1e-8)),
    height: Math.max(1, Math.ceil(worldH * factor - 1e-8))
  }
}

function withFullExportSceneState<T>(scene: ExportableSceneLike, scale: number, fn: () => T): T {
  const cull = scene.cullBounds
  const pass = scene.renderPassState
  const savedCull = cull ? { x0: cull.min.x, y0: cull.min.y, x1: cull.max.x, y1: cull.max.y } : null
  const savedPass = pass
    ? { zoom: pass.zoom, dpr: pass.dpr, interactive: pass.interactive, lod: pass.lod, dirtyWorldRects: pass.dirtyWorldRects }
    : null
  try {
    if (cull) { cull.min.set(-1e12, -1e12); cull.max.set(1e12, 1e12) }
    if (pass) { pass.zoom = scale; pass.dpr = 1; pass.interactive = false; pass.lod = 0; pass.dirtyWorldRects = null }
    return fn()
  } finally {
    if (cull && savedCull) { cull.min.set(savedCull.x0, savedCull.y0); cull.max.set(savedCull.x1, savedCull.y1) }
    if (pass && savedPass) {
      pass.zoom = savedPass.zoom; pass.dpr = savedPass.dpr; pass.interactive = savedPass.interactive
      pass.lod = savedPass.lod; pass.dirtyWorldRects = savedPass.dirtyWorldRects
    }
  }
}

export async function exportAsync(
  scene: Scene | ExportableSceneLike | readonly Object2D[],
  options: ExportAsyncOptions = {}
): Promise<ExportAsyncResult> {
  const { signal, onProgress, overlayPainter, onChunkYield } = options
  assertNotAborted(signal)

  const host: ExportableSceneLike = Array.isArray(scene) ? { children: scene as readonly Object2D[] } : (scene as ExportableSceneLike)
  const chunkSize = Math.max(1, Math.trunc(options.chunkSize ?? 500))
  const scale = Number.isFinite(options.scale) && (options.scale as number) > 0 ? (options.scale as number) : 1
  const dpr = Number.isFinite(options.dpr) && (options.dpr as number) > 0 ? (options.dpr as number) : 1
  const padding = Number.isFinite(options.padding) ? (options.padding as number) : 16
  const viewport = options.viewport
  const effectiveFactor = viewport ? (viewport.dpr ?? dpr) * scale : scale * dpr

  const items = collectDrawItems(host.children)
  const total = items.length
  const frame: ExportFrameBox = viewport
    ? { left: 0, top: 0, width: Math.max(1, Math.ceil(viewport.width * scale)), height: Math.max(1, Math.ceil(viewport.height * scale)) }
    : (options.frame ?? resolveAutoFrame(items, padding, effectiveFactor))

  let surface: RenderSurface | null = createRenderSurface(frame.width, frame.height, options.surfaceOptions)
  try {
    assertNotAborted(signal)
    const { ctx } = surface
    if (options.background && options.background !== 'transparent') {
      ctx.save()
      ctx.fillStyle = options.background
      ctx.fillRect(0, 0, frame.width, frame.height)
      ctx.restore()
    }

    const exportCamera = viewport
      ? new Camera(viewport.x * scale * (viewport.dpr ?? dpr), viewport.y * scale * (viewport.dpr ?? dpr), viewport.zoom * effectiveFactor)
      : new Camera(frame.left * effectiveFactor, frame.top * effectiveFactor, effectiveFactor)

    if (total === 0) onProgress?.({ completed: 0, total: 0, ratio: 1 })

    let chunks = 0
    for (let start = 0; start < total; start += chunkSize) {
      assertNotAborted(signal)
      const end = Math.min(total, start + chunkSize)

      withFullExportSceneState(host, effectiveFactor, () => {
        ctx.save()
        try {
          if (viewport) {
            const viewCam = new Camera(viewport.x, viewport.y, viewport.zoom)
            ctx.scale((viewport.dpr ?? dpr) * scale, (viewport.dpr ?? dpr) * scale)
            for (let i = start; i < end; i++) {
              const { ancestors, node } = items[i]
              ctx.save()
              try {
                const useCam = ancestors.length > 0 ? ancestors[0].enableCamera : node.enableCamera
                if (useCam) viewCam.transformInvert(ctx)
                for (let a = 0; a < ancestors.length; a++) ancestors[a].transform(ctx)
                node.draw(ctx)
              } finally { ctx.restore() }
            }
          } else {
            ctx.scale(effectiveFactor, effectiveFactor)
            ctx.translate(-frame.left, -frame.top)
            for (let i = start; i < end; i++) {
              const { ancestors, node } = items[i]
              ctx.save()
              try {
                for (let a = 0; a < ancestors.length; a++) ancestors[a].transform(ctx)
                node.draw(ctx)
              } finally { ctx.restore() }
            }
          }
        } finally { ctx.restore() }
      })

      chunks++
      onProgress?.({ completed: end, total, ratio: total > 0 ? end / total : 1 })
      if (end < total) {
        onChunkYield?.(chunks)
        await yieldToMainThread(signal)
      }
    }

    assertNotAborted(signal)
    if (overlayPainter) {
      ctx.save()
      try {
        overlayPainter(ctx, { width: frame.width, height: frame.height, scale: effectiveFactor, left: frame.left, top: frame.top, camera: exportCamera })
      } finally { ctx.restore() }
    }

    assertNotAborted(signal)
    const blob = await surface.toBlob(options.type ?? 'image/png', options.quality)
    assertNotAborted(signal)
    return { blob, width: frame.width, height: frame.height, total, chunks }
  } finally {
    surface?.dispose()
    surface = null
  }
}
