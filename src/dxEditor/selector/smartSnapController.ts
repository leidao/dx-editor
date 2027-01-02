import {
  Bounds,
  Line,
  loadSmartSnapOverlay,
  Vector2,
  type Object2D,
  type SmartSnapOverlay,
  type SnapDistanceBadge,
  type SnapGuideLine,
  type WorldRect
} from '@dx/canvas'
import { getWorkbenchTheme } from '@/shared/themeStore'
import type { EditorRuntimeHost } from '../editorTypes'
import { getSmartSnapEnabled } from '../smartSnapPrefs'
import { visibleBounds } from '../visibility'
import type { ResizeGesture } from './resize'

interface MoveSnapSession {
  readonly initialBounds: WorldRect
  readonly excludeSet: Set<Object2D | string>
  appliedDx: number
  appliedDy: number
  lastBaseDx: number
  lastBaseDy: number
}

function isMobileCompactSnap(): boolean {
  return typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 768
}

/**
 * 编辑态智能对齐参考线按需懒加载控制器：
 * - 首屏 0 拉取；仅在编辑态开启智能对齐且实际发生拖拽/缩放时动态 `import()` 加载 `SmartSnapOverlay`；
 * - 参考线绘制在 `editor.sky` 屏幕层，不写入场景图元树或工程 JSON。
 */
export class EditorSmartSnapController {
  private overlay: SmartSnapOverlay | null = null
  private loadingPromise: Promise<SmartSnapOverlay | null> | null = null
  private moveSession: MoveSnapSession | null = null
  private disposed = false

  constructor(private readonly host: EditorRuntimeHost) {}

  private ensureOverlay(): SmartSnapOverlay | null {
    if (this.disposed || !getSmartSnapEnabled()) return null
    if (this.overlay) {
      this.overlay.setEnabled(true)
      this.overlay.setCompactMode(isMobileCompactSnap())
      this.overlay.theme = getWorkbenchTheme()
      return this.overlay
    }
    if (!this.loadingPromise) {
      this.loadingPromise = loadSmartSnapOverlay()
        .then(({ SmartSnapOverlay: Ctor }) => {
          if (this.disposed) return null
          const inst = new Ctor({
            enabled: getSmartSnapEnabled(),
            compactMode: isMobileCompactSnap(),
            thresholdPx: 5,
            theme: getWorkbenchTheme(),
            mountDomCanvas: false
          })
          this.overlay = inst
          this.host.sky?.render?.()
          return inst
        })
        .catch(() => null)
        .finally(() => {
          this.loadingPromise = null
        })
    }
    return null
  }

  /** 预热当前手势（在拖拽/缩放按下瞬间按需触发异步加载） */
  warmupForGesture(): void {
    void this.ensureOverlay()
  }

  hasActiveGuides(): boolean {
    return Boolean(this.overlay?.hasActiveGuides)
  }

  getActiveGuides(): readonly SnapGuideLine[] {
    return this.overlay?.guides ?? []
  }

  getActiveBadges(): readonly SnapDistanceBadge[] {
    return this.overlay?.badges ?? []
  }

  beginMoveSession(targets: readonly Object2D[]): void {
    this.warmupForGesture()
    const union = new Bounds()
    const excludeSet = new Set<Object2D | string>()
    for (const item of targets) {
      excludeSet.add(item)
      if (item.uuid) excludeSet.add(item.uuid)
      const b = visibleBounds(item, this.host.tree)
      if (b) union.include(b)
    }
    if (!Number.isFinite(union.minX) || !Number.isFinite(union.maxX) || union.minX > union.maxX) {
      this.moveSession = null
      return
    }
    this.moveSession = {
      initialBounds: { minX: union.minX, minY: union.minY, maxX: union.maxX, maxY: union.maxY },
      excludeSet,
      appliedDx: 0,
      appliedDy: 0,
      lastBaseDx: 0,
      lastBaseDy: 0
    }
  }

  /** 根据起始位置候选基础总位移计算本帧应施加的世界坐标增量（支持实时按住/松开 Alt 切换） */
  computeMoveStep(baseDx: number, baseDy: number, altKey: boolean): { stepX: number; stepY: number } {
    const session = this.moveSession
    if (!session) return { stepX: 0, stepY: 0 }
    session.lastBaseDx = baseDx
    session.lastBaseDy = baseDy

    let targetDx = baseDx
    let targetDy = baseDy
    const ov = this.ensureOverlay()

    if (ov && getSmartSnapEnabled() && !altKey) {
      const candidate: WorldRect = {
        minX: session.initialBounds.minX + baseDx,
        minY: session.initialBounds.minY + baseDy,
        maxX: session.initialBounds.maxX + baseDx,
        maxY: session.initialBounds.maxY + baseDy
      }
      const snap = ov.computeSnap(this.host.tree, candidate, {
        exclude: session.excludeSet,
        altKey,
        mode: 'move',
        filter: node => !(node instanceof Line)
      })
      if (snap.snappedX) targetDx += snap.dx
      if (snap.snappedY) targetDy += snap.dy
    } else {
      this.overlay?.clear()
    }

    const stepX = targetDx - session.appliedDx
    const stepY = targetDy - session.appliedDy
    session.appliedDx = targetDx
    session.appliedDy = targetDy
    return { stepX, stepY }
  }

  /** 拖拽中途按下或松开 Alt 键时立即切换吸附与参考线 */
  refreshAltModifier(altKey: boolean): { stepX: number; stepY: number } | null {
    if (!this.moveSession) return null
    return this.computeMoveStep(this.moveSession.lastBaseDx, this.moveSession.lastBaseDy, altKey)
  }

  /** 缩放手柄磁吸修正（仅对非旋转轴对齐图形的移动边执行 ~5px 边缘磁吸） */
  adjustResizeInput(
    pointerWorld: Vector2,
    gesture: ResizeGesture,
    altKey: boolean,
    defaultStep: number
  ): { point: Vector2; step: number } {
    const ov = this.ensureOverlay()
    if (!ov || !getSmartSnapEnabled() || altKey || Math.abs(gesture.shape.rotate % (Math.PI * 2)) > 1e-3) {
      this.overlay?.clear()
      return { point: pointerWorld, step: defaultStep }
    }
    const axes = gesture.getHandleAxes()
    const b = gesture.shape.bounds
    if (!Number.isFinite(b.minX) || b.minX > b.maxX) {
      return { point: pointerWorld, step: defaultStep }
    }
    const candidate: WorldRect = {
      minX: axes.xAxis < 0 ? pointerWorld.x : b.minX,
      maxX: axes.xAxis > 0 ? pointerWorld.x : b.maxX,
      minY: axes.yAxis < 0 ? pointerWorld.y : b.minY,
      maxY: axes.yAxis > 0 ? pointerWorld.y : b.maxY
    }
    if (candidate.minX > candidate.maxX || candidate.minY > candidate.maxY) {
      ov.clear()
      return { point: pointerWorld, step: defaultStep }
    }
    const snap = ov.computeSnap(this.host.tree, candidate, {
      exclude: new Set([gesture.shape, gesture.shape.uuid]),
      altKey,
      mode: 'resize',
      resizeAxes: { x: axes.xAxis, y: axes.yAxis },
      filter: node => !(node instanceof Line)
    })
    if (!snap.snappedX && !snap.snappedY) {
      return { point: pointerWorld, step: defaultStep }
    }
    return {
      point: new Vector2(
        pointerWorld.x + (snap.snappedX ? snap.dx : 0),
        pointerWorld.y + (snap.snappedY ? snap.dy : 0)
      ),
      step: 0
    }
  }

  endSession(): void {
    const hadGuides = this.hasActiveGuides()
    this.moveSession = null
    this.overlay?.endSession()
    if (hadGuides) this.host.sky?.render?.()
  }

  paint(ctx: CanvasRenderingContext2D): void {
    if (!this.overlay || !this.overlay.hasActiveGuides) return
    this.overlay.paintToContext(ctx, this.host.sky.camera)
  }

  destroy(): void {
    this.disposed = true
    this.moveSession = null
    this.overlay?.destroy()
    this.overlay = null
  }
}
