import type { Object2D } from '../objects/Object2D'
import type { Scene } from './Scene'

export interface SceneRenderDecorator {
  readonly id?: string
  /** 确定性优先级：数值越小越在外层优先执行；相同 priority 按 id 或挂载次序稳定排序（默认 0） */
  readonly priority?: number
  /** 标记是否需要整帧重绘（默认：定义了 afterFrame 时视为 true，显式设为 false 可豁免局部脏矩形回退） */
  readonly fullFrame?: boolean
  onAttach?(scene: Scene): void
  onDetach?(scene: Scene): void
  beforeFrame?(scene: Scene, ctx: CanvasRenderingContext2D): void
  beforeNode?(node: Object2D, scene: Scene, ctx: CanvasRenderingContext2D): void
  paintNode?(
    node: Object2D,
    scene: Scene,
    ctx: CanvasRenderingContext2D,
    defaultPaint: () => void
  ): void
  afterNode?(node: Object2D, scene: Scene, ctx: CanvasRenderingContext2D): void
  afterFrame?(scene: Scene, ctx: CanvasRenderingContext2D): void
}

export type DetachedNodePainter = (
  ctx: CanvasRenderingContext2D,
  defaultPaint: () => void
) => void

const detachedPainters = new WeakMap<Object2D, DetachedNodePainter>()

/** 为脱离 Scene 的独立预览节点（如离屏动效试播）绑定非侵入绘制器（WeakMap 存储，0 实例属性覆写） */
export function bindDetachedNodePainter(node: Object2D, painter: DetachedNodePainter): void {
  detachedPainters.set(node, painter)
}

export function unbindDetachedNodePainter(node: Object2D): void {
  detachedPainters.delete(node)
}

export function runDetachedNodePainter(
  node: Object2D,
  ctx: CanvasRenderingContext2D,
  defaultPaint: () => void
): boolean {
  const painter = detachedPainters.get(node)
  if (!painter) return false
  painter(ctx, defaultPaint)
  return true
}

interface DecoratorSlot {
  decorator: SceneRenderDecorator
  seq: number
}

export class RenderDecoratorPipeline {
  private _slots: DecoratorSlot[] = []
  private _ordered: SceneRenderDecorator[] = []
  private _beforeFrameList: SceneRenderDecorator[] = []
  private _beforeNodeList: SceneRenderDecorator[] = []
  private _paintNodeList: SceneRenderDecorator[] = []
  private _afterNodeList: SceneRenderDecorator[] = []
  private _afterFrameList: SceneRenderDecorator[] = []
  private _seq = 0
  hasNodeHooks = false
  hasFullFrameHooks = false

  get list(): readonly SceneRenderDecorator[] {
    return this._ordered
  }

  add(decorator: SceneRenderDecorator, scene: Scene): () => void {
    const existingIdx = this._slots.findIndex(s => s.decorator === decorator)
    if (existingIdx !== -1) return () => this.remove(decorator, scene)
    this._slots.push({ decorator, seq: ++this._seq })
    this.rebuild()
    decorator.onAttach?.(scene)
    return () => this.remove(decorator, scene)
  }

  remove(decorator: SceneRenderDecorator, scene: Scene): boolean {
    const idx = this._slots.findIndex(s => s.decorator === decorator)
    if (idx === -1) return false
    this._slots.splice(idx, 1)
    this.rebuild()
    decorator.onDetach?.(scene)
    return true
  }

  clear(scene: Scene): void {
    if (this._slots.length === 0) return
    const snapshot = this._ordered.slice()
    this._slots = []
    this.rebuild()
    for (const d of snapshot) d.onDetach?.(scene)
  }

  private rebuild(): void {
    const sorted = this._slots.slice().sort((a, b) => {
      const pa = Number(a.decorator.priority ?? 0) || 0
      const pb = Number(b.decorator.priority ?? 0) || 0
      if (pa !== pb) return pa - pb
      const ida = a.decorator.id ?? ''
      const idb = b.decorator.id ?? ''
      const hasA = ida.length > 0
      const hasB = idb.length > 0
      if (hasA !== hasB) return hasA ? -1 : 1
      if (hasA && ida !== idb) return ida < idb ? -1 : 1
      return a.seq - b.seq
    })
    this._ordered = sorted.map(s => s.decorator)
    this._beforeFrameList = this._ordered.filter(d => typeof d.beforeFrame === 'function')
    this._beforeNodeList = this._ordered.filter(d => typeof d.beforeNode === 'function')
    this._paintNodeList = this._ordered.filter(d => typeof d.paintNode === 'function')
    this._afterNodeList = this._ordered.filter(d => typeof d.afterNode === 'function')
    this._afterFrameList = this._ordered.filter(d => typeof d.afterFrame === 'function')
    this.hasNodeHooks =
      this._beforeNodeList.length > 0 ||
      this._paintNodeList.length > 0 ||
      this._afterNodeList.length > 0
    this.hasFullFrameHooks = this._ordered.some(
      d => d.fullFrame === true || (typeof d.afterFrame === 'function' && d.fullFrame !== false)
    )
  }

  runBeforeFrame(scene: Scene, ctx: CanvasRenderingContext2D): void {
    for (let i = 0; i < this._beforeFrameList.length; i++) {
      this._beforeFrameList[i].beforeFrame!(scene, ctx)
    }
  }

  runAfterFrame(scene: Scene, ctx: CanvasRenderingContext2D): void {
    for (let i = 0; i < this._afterFrameList.length; i++) {
      ctx.save()
      try {
        this._afterFrameList[i].afterFrame!(scene, ctx)
      } finally {
        ctx.restore()
      }
    }
  }

  drawNode(node: Object2D, scene: Scene, ctx: CanvasRenderingContext2D): void {
    for (let i = 0; i < this._beforeNodeList.length; i++) {
      this._beforeNodeList[i].beforeNode!(node, scene, ctx)
    }

    const painters = this._paintNodeList
    if (painters.length === 0) {
      node.drawShape(ctx)
    } else if (painters.length === 1) {
      painters[0].paintNode!(node, scene, ctx, () => node.drawShape(ctx))
    } else {
      const dispatch = (idx: number): void => {
        if (idx >= painters.length) {
          node.drawShape(ctx)
          return
        }
        painters[idx].paintNode!(node, scene, ctx, () => dispatch(idx + 1))
      }
      dispatch(0)
    }

    for (let i = 0; i < this._afterNodeList.length; i++) {
      this._afterNodeList[i].afterNode!(node, scene, ctx)
    }
  }
}
