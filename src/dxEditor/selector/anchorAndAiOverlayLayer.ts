import { getHostWorldReferencePoint, getLabelAnchor } from '#core/doc/anchor'
import { Object2D } from '@/dxCanvas'
import type { EditorView } from '..'
import { getEditingTextUuid, isVisibleInTree, visibleBounds } from '../visibility'

export interface AnchorTetherSnapshot {
  readonly labelUuid: string
  readonly hostUuid: string
  readonly hostWorld: readonly [number, number]
  readonly labelBounds: readonly [number, number, number, number]
}

export interface AiPreviewOverlayBox {
  readonly id: string
  readonly kind: 'added' | 'modified' | 'removed'
  readonly label?: string
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

function closestRectEdgePoint(
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  tx: number,
  ty: number
): [number, number] {
  const cx = rx + rw / 2
  const cy = ry + rh / 2
  const dx = tx - cx
  const dy = ty - cy
  if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) return [cx, cy]
  const hw = Math.max(1, rw / 2)
  const hh = Math.max(1, rh / 2)
  const scaleX = Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity
  const scaleY = Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity
  const s = Math.min(1, scaleX, scaleY)
  return [cx + dx * s, cy + dy * s]
}

/**
 * 挂载于 sky 层的屏幕空间轻量覆盖层（绝不写入 DocStore 或导出文件）：
 * 1. 悬停或选中带 userData.anchor 的附属标签时，绘制标签轻虚线框与连回宿主参考点的淡虚线；
 * 2. AI 局部改图确认卡展示期间，对即将新增/修改/删除的图元位置绘制柔和虚线高亮提示框。
 */
export class AnchorAndAiOverlayLayer extends Object2D {
  name = '挂靠与局部改图预览层'
  enableCamera = false
  hittable = false
  editable = false
  index = 504

  private aiBoxes: AiPreviewOverlayBox[] = []
  private editor: EditorView

  constructor(editor: EditorView) {
    super()
    this.editor = editor
  }

  setAiPreviewBoxes(boxes: readonly AiPreviewOverlayBox[] | null): void {
    const next = Array.isArray(boxes) ? boxes.filter(b => Number.isFinite(b.minX) && Number.isFinite(b.maxX)) : []
    const hadAny = this.aiBoxes.length > 0 || next.length > 0
    this.aiBoxes = [...next]
    if (hadAny) this.editor.sky?.render?.()
  }

  getAiPreviewBoxes(): readonly AiPreviewOverlayBox[] {
    if (this.editor.isSuspended?.()) return []
    const activeTool = this.editor.tool?.getActiveToolName?.()
    if (activeTool && activeTool !== 'operationGraph') return []
    return this.aiBoxes
  }

  clearAll(): void {
    const hadBoxes = this.aiBoxes.length > 0
    this.aiBoxes = []
    if (hadBoxes) this.editor.sky?.render?.()
  }

  /** 读取当前激活态的附属标签虚线连接快照（供绘制与 E2E/单测零副作用读取） */
  getActiveTethers(): AnchorTetherSnapshot[] {
    if (this.editor.isSuspended?.()) return []
    const activeTool = this.editor.tool?.getActiveToolName?.()
    if (activeTool && activeTool !== 'operationGraph') return []

    const editingUuid = getEditingTextUuid(this.editor)
    const candidates = new Map<string, Object2D>()
    const hover = this.editor.selector?.hoverTarget
    if (hover && getLabelAnchor(hover)) {
      candidates.set(hover.uuid, hover)
    }
    for (const sel of this.editor.selector?.list ?? []) {
      if (sel && getLabelAnchor(sel)) {
        candidates.set(sel.uuid, sel)
      }
    }
    if (candidates.size === 0) return []

    const store = this.editor.getDocStoreIfInitialized?.()
    const out: AnchorTetherSnapshot[] = []

    for (const labelNode of candidates.values()) {
      if (!labelNode.parent || !isVisibleInTree(labelNode, this.editor.tree, editingUuid)) continue
      const anchor = getLabelAnchor(labelNode)
      if (!anchor) continue
      const hostNode = this.editor.tree?.getObjectById?.(anchor.id)
      if (!hostNode || !hostNode.parent || !isVisibleInTree(hostNode, this.editor.tree, editingUuid)) continue

      const lBounds = visibleBounds(labelNode, this.editor.tree, editingUuid)
      if (
        !lBounds ||
        !Number.isFinite(lBounds.minX) ||
        !Number.isFinite(lBounds.minY) ||
        !Number.isFinite(lBounds.maxX) ||
        !Number.isFinite(lBounds.maxY)
      ) {
        continue
      }

      let hostWorld: [number, number] | null = null
      if (store) {
        hostWorld = getHostWorldReferencePoint(store.index, anchor.id)
      }
      if (!hostWorld) {
        const hBounds = visibleBounds(hostNode, this.editor.tree, editingUuid)
        if (!hBounds || !Number.isFinite(hBounds.minX)) continue
        hostWorld = [(hBounds.minX + hBounds.maxX) / 2, (hBounds.minY + hBounds.maxY) / 2]
      }

      out.push({
        labelUuid: labelNode.uuid,
        hostUuid: anchor.id,
        hostWorld,
        labelBounds: [lBounds.minX, lBounds.minY, lBounds.maxX, lBounds.maxY]
      })
    }
    return out
  }

  hasActiveContent(): boolean {
    if (this.editor.isSuspended?.()) return false
    return this.aiBoxes.length > 0 || this.getActiveTethers().length > 0
  }

  drawShape(ctx: CanvasRenderingContext2D): void {
    const { sky } = this.editor
    if (!sky || this.editor.isSuspended?.()) return

    const tethers = this.getActiveTethers()
    if (tethers.length > 0) {
      ctx.save()
      for (const item of tethers) {
        const [minX, minY, maxX, maxY] = item.labelBounds
        const tl = sky.getPageByWorld(minX, minY)
        const br = sky.getPageByWorld(maxX, maxY)
        const pad = 4
        const rx = Math.min(tl.x, br.x) - pad
        const ry = Math.min(tl.y, br.y) - pad
        const rw = Math.max(12, Math.abs(br.x - tl.x)) + pad * 2
        const rh = Math.max(10, Math.abs(br.y - tl.y)) + pad * 2
        const hp = sky.getPageByWorld(item.hostWorld[0], item.hostWorld[1])
        const [ex, ey] = closestRectEdgePoint(rx, ry, rw, rh, hp.x, hp.y)

        // 双层柔和反差衬线，兼容宣纸浅底与深黛暗底
        ctx.setLineDash([4, 3])
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)'
        ctx.lineWidth = 2.4
        ctx.strokeRect(rx, ry, rw, rh)
        ctx.beginPath()
        ctx.moveTo(ex, ey)
        ctx.lineTo(hp.x, hp.y)
        ctx.stroke()

        ctx.strokeStyle = 'rgba(37, 99, 235, 0.78)'
        ctx.lineWidth = 1.35
        ctx.strokeRect(rx, ry, rw, rh)
        ctx.beginPath()
        ctx.moveTo(ex, ey)
        ctx.lineTo(hp.x, hp.y)
        ctx.stroke()

        ctx.setLineDash([])
        ctx.fillStyle = 'rgba(37, 99, 235, 0.88)'
        ctx.beginPath()
        ctx.arc(hp.x, hp.y, 3.2, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }

    const visibleAiBoxes = this.getAiPreviewBoxes()
    if (visibleAiBoxes.length > 0) {
      ctx.save()
      for (const box of visibleAiBoxes) {
        const tl = sky.getPageByWorld(box.minX, box.minY)
        const br = sky.getPageByWorld(box.maxX, box.maxY)
        const pad = 5
        const rx = Math.min(tl.x, br.x) - pad
        const ry = Math.min(tl.y, br.y) - pad
        const rw = Math.max(18, Math.abs(br.x - tl.x)) + pad * 2
        const rh = Math.max(16, Math.abs(br.y - tl.y)) + pad * 2

        const palette =
          box.kind === 'removed'
            ? { stroke: '#C93B2B', fill: 'rgba(201, 59, 43, 0.10)', tag: '-' }
            : box.kind === 'modified'
              ? { stroke: '#2563EB', fill: 'rgba(37, 99, 235, 0.09)', tag: '~' }
              : { stroke: '#1F8A70', fill: 'rgba(31, 138, 112, 0.10)', tag: '+' }

        ctx.setLineDash([])
        ctx.fillStyle = palette.fill
        ctx.fillRect(rx, ry, rw, rh)

        ctx.setLineDash([6, 4])
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)'
        ctx.lineWidth = 2.8
        ctx.strokeRect(rx, ry, rw, rh)

        ctx.strokeStyle = palette.stroke
        ctx.lineWidth = 1.65
        ctx.strokeRect(rx, ry, rw, rh)

        if (box.label) {
          ctx.setLineDash([])
          ctx.font = '600 11px Arial, PingFang SC, sans-serif'
          const badgeText = `${palette.tag} ${box.label.slice(0, 14)}`
          const tw = Math.ceil(ctx.measureText(badgeText).width) + 10
          const th = 17
          const bx = Math.max(4, Math.round(rx + rw / 2 - tw / 2))
          const by = ry >= th + 4 ? ry - th - 2 : ry + 2
          ctx.fillStyle = palette.stroke
          ctx.fillRect(bx, by, tw, th)
          ctx.fillStyle = '#FFFFFF'
          ctx.textBaseline = 'middle'
          ctx.fillText(badgeText, bx + 5, by + th / 2)
        }
      }
      ctx.restore()
    }
  }

  destroy(): void {
    this.aiBoxes = []
    super.destroy()
  }
}
