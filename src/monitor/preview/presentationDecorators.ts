import {
  Img,
  Line,
  type Object2D,
  Rect,
  type SceneRenderDecorator,
  type StandStyleType
} from '@dx/canvas'
import type { Presentation } from './presentation'
import {
  getActiveTopologyPaintOverride,
  mapRole,
  presentationNodes,
  setActiveTopologyPaintOverride,
  type TopologyNodeOverride
} from './presentationWidgets'

export const TOPOLOGY_DECORATOR_PRIORITY = -20
export const PRESENTATION_DECORATOR_PRIORITY = 0
export const TREND_FRAME_DECORATOR_PRIORITY = 20

/** 创建测点绑定 SceneRenderDecorator（priority 默认为 0，卸载时自动恢复节点原始设计样式零残留） */
export function createPresentationDecorator(
  views: Iterable<Presentation>,
  priority = PRESENTATION_DECORATOR_PRIORITY,
  options?: { splitOverlay?: () => boolean }
): SceneRenderDecorator {
  const byNode = new Map<Object2D, Presentation>()
  for (const v of views) byNode.set(v.node, v)
  return {
    id: 'monitor:presentation',
    priority,
    paintNode(node, scene, ctx, defaultPaint) {
      const view = byNode.get(node)
      if (!view) {
        defaultPaint()
        return
      }
      const split = Boolean(options?.splitOverlay?.())
      view.paint(ctx, defaultPaint, scene.themePalette, scene.renderPassState.lod, split)
    },
    onDetach() {
      for (const view of byNode.values()) view.restoreDesignState()
    }
  }
}

export interface TopologyDeEnergizeDecoratorHandle extends SceneRenderDecorator {
  setDeEnergizedNodes(entries: ReadonlyMap<string, TopologyNodeOverride>): void
  clear(): void
}

/**
 * 创建高优先级拓扑失电染色 SceneRenderDecorator（priority 默认为 -20）：
 * - 不修改任何图元持久化 style、不覆写 node.drawShape；
 * - 若节点同时拥有内层 Presentation 装饰器，通过栈帧瞬态上下文协同变灰停流；
 * - 若节点为纯静态图元（Line/Rect/Ellipse/Img），在 paintNode 内非破坏性失电绘制；
 * - 任意顺序挂载/卸载后图元 100% 零残留。
 */
export function createTopologyDeEnergizeDecorator(
  delegatedNodes?: ReadonlySet<string>,
  priority = TOPOLOGY_DECORATOR_PRIORITY
): TopologyDeEnergizeDecoratorHandle {
  let overrides = new Map<string, TopologyNodeOverride>()
  const imgTintTiles = new Map<string, { color: string; bitmap: HTMLCanvasElement }>()

  const releaseTiles = () => {
    for (const tile of imgTintTiles.values()) {
      tile.bitmap.width = 0
      tile.bitmap.height = 0
    }
    imgTintTiles.clear()
  }

  return {
    id: 'monitor:topology-deenergize',
    priority,
    setDeEnergizedNodes(next: ReadonlyMap<string, TopologyNodeOverride>) {
      overrides = new Map(next)
      if (overrides.size === 0) releaseTiles()
    },
    clear() {
      overrides.clear()
      releaseTiles()
    },
    paintNode(node, scene, ctx, defaultPaint) {
      if (overrides.size === 0 || !node.uuid) {
        defaultPaint()
        return
      }
      const entry = overrides.get(node.uuid)
      if (!entry) {
        defaultPaint()
        return
      }
      // 已交由 Presentation 装饰器管理的绑定节点：通过瞬态栈帧注入失电覆盖（若未显式 setTopologyState）
      if (delegatedNodes?.has(node.uuid)) {
        defaultPaint()
        return
      }

      const prevOverride = getActiveTopologyPaintOverride()
      setActiveTopologyPaintOverride(entry)
      try {
        const hasInnerPresentation =
          presentationNodes.has(node) &&
          scene.getDecorators().some(d => d.id === 'monitor:presentation')
        if (hasInnerPresentation) {
          defaultPaint()
          return
        }

        if (node instanceof Img) {
          if (!node.loaded) return
          const effectiveColor = mapRole(entry.color, 'stroke', scene.themePalette)
          const { size, offset } = node
          const sx = Math.abs(size.x)
          const sy = Math.abs(size.y)
          if (sx < 1 || sy < 1 || typeof document === 'undefined') {
            ctx.save()
            ctx.globalAlpha *= entry.alpha
            defaultPaint()
            ctx.restore()
            return
          }
          let tile = imgTintTiles.get(node.uuid)
          if (!tile || tile.color !== effectiveColor) {
            const bitmap = tile?.bitmap || document.createElement('canvas')
            bitmap.width = Math.max(1, Math.min(512, Math.round(sx * 2)))
            bitmap.height = Math.max(1, Math.min(512, Math.round(sy * 2)))
            const bctx = bitmap.getContext('2d')
            if (!bctx) {
              defaultPaint()
              return
            }
            bctx.clearRect?.(0, 0, bitmap.width, bitmap.height)
            bctx.scale(bitmap.width / size.x, bitmap.height / size.y)
            bctx.translate(-offset.x, -offset.y)
            node.drawRaw(bctx)
            bctx.globalCompositeOperation = 'source-in'
            bctx.fillStyle = effectiveColor
            bctx.fillRect(offset.x, offset.y, size.x, size.y)
            tile = { color: effectiveColor, bitmap }
            imgTintTiles.set(node.uuid, tile)
          }
          ctx.save()
          node.applyStyle(ctx)
          ctx.globalAlpha *= entry.alpha
          ctx.drawImage(tile.bitmap, offset.x, offset.y, size.x, size.y)
          ctx.restore()
          return
        }

        const prevStyle = node.style as StandStyleType
        const baseAlpha = typeof prevStyle.globalAlpha === 'number' ? prevStyle.globalAlpha : 1
        const nextAlpha = Number((baseAlpha * entry.alpha).toFixed(3))
        const hasStroke = node instanceof Line || Boolean(prevStyle.strokeStyle)
        const dimmedStyle: StandStyleType = {
          ...prevStyle,
          ...(hasStroke ? { strokeStyle: entry.color } : {}),
          ...(prevStyle.fillStyle && !(node instanceof Line) ? { fillStyle: entry.color } : {}),
          globalAlpha: nextAlpha
        }
        node.style = dimmedStyle
        node._style.syncFrom(dimmedStyle)
        try {
          defaultPaint()
        } finally {
          node.style = prevStyle
          node._style.syncFrom(prevStyle)
        }
      } finally {
        setActiveTopologyPaintOverride(prevOverride)
      }
    },
    onDetach() {
      releaseTiles()
    }
  }
}

/** 创建运行态趋势槽 1px 青墨细外框 SceneRenderDecorator（自动享受 Object2D.draw 视口外剔除） */
export function createPreviewTrendFrameDecorator(
  getActiveTheme: () => 'light' | 'dark' | null,
  priority = TREND_FRAME_DECORATOR_PRIORITY
): SceneRenderDecorator {
  return {
    id: 'monitor:trend-frame',
    priority,
    afterNode(node, _scene, ctx) {
      if (!(node instanceof Rect) || node.userData?.widget !== 'trend' || node.style?.strokeStyle) return
      if (node.width < 16 || node.height < 16) return
      const theme = getActiveTheme()
      if (!theme) return
      ctx.save()
      ctx.shadowColor = 'transparent'
      ctx.shadowBlur = 0
      ctx.strokeStyle = theme === 'light' ? 'rgba(27, 46, 44, 0.24)' : 'rgba(142, 184, 174, 0.26)'
      ctx.lineWidth = 1
      ctx.setLineDash([])
      ctx.strokeRect(0.5, 0.5, node.width - 1, node.height - 1)
      ctx.restore()
    }
  }
}
