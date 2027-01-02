import { Bounds } from '../math/Bounds'
import type { Object2D } from '../objects/Object2D'
import type { DirtyFrameContext } from './DirtyRectTracker'
import { resolveLodLevel, type WorldRect } from './LodPolicy'
import type { Scene } from './Scene'

const _queryBox = new Bounds()

function collectDirtyTopRoots(scene: Scene, worldRects: readonly WorldRect[], overflowPad: number): Object2D[] {
  if (!scene._spatialGrid || scene.children.length <= 24) return scene.children
  const roots = new Set<Object2D>()
  for (let i = 0; i < scene.children.length; i++) {
    const top = scene.children[i]
    if (!top.isEnableCamera || !top.isHitBounds) roots.add(top)
  }
  for (let i = 0; i < worldRects.length; i++) {
    const r = worldRects[i]
    _queryBox.min.set(r.minX - overflowPad, r.minY - overflowPad)
    _queryBox.max.set(r.maxX + overflowPad, r.maxY + overflowPad)
    const hits = scene._spatialGrid.queryBounds(_queryBox)
    for (let j = 0; j < hits.length; j++) {
      let cur: Object2D | undefined = hits[j]
      while (cur?.parent && cur.parent !== (scene as unknown as Object2D)) cur = cur.parent as Object2D
      if (cur && cur.parent === (scene as unknown as Object2D)) roots.add(cur)
    }
  }
  return scene.children.filter(ch => roots.has(ch))
}

export function isSceneBaseClean(scene: Scene): boolean {
  if (!scene.dirtyTracker) return false
  if (scene._overlaySurface?.mode === 'composite' && !scene._overlaySurface.baseCacheValid) {
    return false
  }
  const { width, height } = scene.viewPort
  return scene.dirtyTracker.isCleanForState({
    zoom: scene.camera.zoom,
    cameraX: scene.camera.position.x,
    cameraY: scene.camera.position.y,
    bitmapWidth: width,
    bitmapHeight: height,
    dpr: scene.dpr,
    themeVersion: scene.themeVersion
  })
}

export function executeSceneOverlayPass(scene: Scene): void {
  const mode = scene._overlaySurface.mode
  if (mode === true) {
    const octx = scene._overlaySurface.ctx
    const oCanvas = scene._overlaySurface.canvas
    if (!octx || !oCanvas) return
    scene.computeBoundsBox()
    octx.save()
    try {
      octx.clearRect(0, 0, oCanvas.width, oCanvas.height)
      scene.overlayRenderCount++
      scene.overlayRenderer?.(octx, scene)
    } finally {
      octx.restore()
    }
    return
  }
  if (mode === 'composite') {
    if (!isSceneBaseClean(scene)) {
      if (!scene._overlaySurface.baseCacheValid) scene.markFullRedraw()
      scene.drawFrame()
      return
    }
    const { width, height } = scene.viewPort
    scene.computeBoundsBox()
    scene.ctx.save()
    try {
      if (scene.autoClear) scene.ctx.clearRect(0, 0, width, height)
      scene._overlaySurface.blitBaseCacheTo(scene.ctx, width, height)
      scene.overlayRenderCount++
      scene.overlayRenderer?.(scene.ctx, scene)
    } finally {
      scene.ctx.restore()
    }
    return
  }
  scene.drawFrame()
}

export function executeSceneBaseAndOverlayPass(
  scene: Scene,
  setRecordingHook: (recording: boolean, ctx?: DirtyFrameContext) => void
): void {
  const composite =
    scene._overlaySurface.mode === 'composite' && Boolean(scene._overlaySurface.baseCacheCtx)
  const baseCtx = composite ? scene._overlaySurface.baseCacheCtx! : scene.ctx
  const { autoClear, camera } = scene
  const { width, height, viewportWidth, viewportHeight } = scene.viewPort

  if (scene.svgRasterService?.active) {
    scene.svgRasterService.notifyFrameStart(scene.dpr, camera.zoom, camera.position.x, camera.position.y)
  }
  scene._decorators?.runBeforeFrame(scene, baseCtx)
  scene._spatialGrid?.syncPaintOrder()
  scene.computeBoundsBox()

  const zoom = camera.zoom
  scene.renderPassState.zoom = zoom
  scene.renderPassState.dpr = scene.dpr
  scene.renderPassState.lod = resolveLodLevel(zoom, scene.renderPassState.interactive)
  const frameCtx: DirtyFrameContext = {
    zoom,
    cameraX: camera.position.x,
    cameraY: camera.position.y,
    viewportWidth,
    viewportHeight,
    bitmapWidth: width,
    bitmapHeight: height,
    dpr: scene.dpr,
    interactive: scene.renderPassState.interactive,
    themeVersion: scene.themeVersion,
    hasFullFrameDecorator: Boolean(scene._decorators?.hasFullFrameHooks)
  }
  if (typeof baseCtx.clip !== 'function' || (composite && !scene._overlaySurface.baseCacheValid)) {
    scene.dirtyTracker.markFullRedraw()
  }
  const plan = scene.dirtyTracker.beginFrame(frameCtx)
  scene.lastPassWasPartial = !plan.fullRedraw
  scene.renderPassState.dirtyWorldRects = plan.worldRects
  setRecordingHook(plan.fullRedraw, frameCtx)

  try {
    if (plan.fullRedraw || (plan.physicalRects && plan.physicalRects.length > 0)) {
      scene.baseRenderCount++
      const drawList = plan.worldRects
        ? collectDirtyTopRoots(scene, plan.worldRects, plan.maxOverflowWorld)
        : scene.children
      baseCtx.save()
      try {
        if (!plan.fullRedraw && plan.physicalRects) {
          baseCtx.beginPath()
          for (const r of plan.physicalRects) {
            baseCtx.rect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY)
          }
          baseCtx.clip()
          if (autoClear) {
            for (const r of plan.physicalRects) {
              baseCtx.clearRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY)
            }
          }
        } else if (autoClear) {
          baseCtx.clearRect(0, 0, width, height)
        }
        baseCtx.scale(scene.dpr, scene.dpr)
        for (const obj of drawList) {
          baseCtx.save()
          try {
            if (obj.enableCamera) camera.transformInvert(baseCtx)
            obj.draw(baseCtx)
          } finally {
            baseCtx.restore()
          }
        }
        scene._decorators?.runAfterFrame(scene, baseCtx)
        scene._plugins?.syncOverlays(scene)
      } finally {
        baseCtx.restore()
      }
      if (plan.fullRedraw) scene.dirtyTracker.endFullFrame()
    } else {
      // 视口外图元发生几何/样式修改时物理裁剪区为空，仍须通知覆盖层插件同步（如鹰眼 200ms 防抖刷新）
      scene._plugins?.syncOverlays(scene)
    }
  } finally {
    setRecordingHook(false, undefined)
    scene.renderPassState.dirtyWorldRects = null
  }

  if (composite) {
    scene._overlaySurface.markBaseCacheValid()
    scene.ctx.save()
    try {
      if (autoClear) scene.ctx.clearRect(0, 0, width, height)
      scene._overlaySurface.blitBaseCacheTo(scene.ctx, width, height)
      if (scene.overlayRenderer) {
        scene.overlayRenderCount++
        scene.overlayRenderer(scene.ctx, scene)
      }
    } finally {
      scene.ctx.restore()
    }
  } else if (scene._overlaySurface.mode === true && scene.overlayRenderer) {
    executeSceneOverlayPass(scene)
  }
}
