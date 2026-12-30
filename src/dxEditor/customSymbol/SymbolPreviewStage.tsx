import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { resolveCanvasThemeProfile, rewriteSvgDataUri } from '@/dxEditor/canvasThemeAdapter'
import { getWorkbenchTheme, subscribeWorkbenchTheme } from '@/dxEditor/theme'
import {
  MAX_SYMBOL_PORTS,
  MIN_PORT_DISTANCE_PX,
  type CustomSymbolPort,
  type PortDir
} from './schema'
import {
  SNAP_GUIDE_FRACTIONS,
  allocateNextPortName,
  hasPortCollision,
  snapPortWithGuides,
  type SnapGuideFraction
} from './portOps'

export type HoverGhostState = {
  rx: number
  ry: number
  autoDir: PortDir
  snappedEdge?: PortDir
  snappedFraction?: SnapGuideFraction
}

export type SymbolPreviewStageProps = {
  svgSrc: string
  baseSize: [number, number]
  ports: CustomSymbolPort[]
  selectedIndices: number[]
  hoverDirOverride: PortDir | null
  canUndo: boolean
  canRedo: boolean
  onHoverGhostChange?: (ghost: HoverGhostState | null) => void
  onSelectIndices: (indices: number[]) => void
  onPreviewPorts: (ports: CustomSymbolPort[]) => void
  onCommitPorts: (
    nextPorts: CustomSymbolPort[],
    nextSelectedIndices?: number[]
  ) => void
  onWarning: (msg: string | null) => void
  onUndo: () => void
  onRedo: () => void
  onDuplicateSelected: () => void
  onDistribute: (axis: 'horizontal' | 'vertical') => void
  onClearPorts: () => void
}

function renderDirectionArrow(dir?: PortDir) {
  if (!dir) return null
  const pathByDir: Record<PortDir, string> = {
    up: 'M16 12 L16 2 M12.5 5.5 L16 2 L19.5 5.5',
    right: 'M20 16 L30 16 M26.5 12.5 L30 16 L26.5 19.5',
    down: 'M16 20 L16 30 M12.5 26.5 L16 30 L19.5 26.5',
    left: 'M12 16 L2 16 M5.5 12.5 L2 16 L5.5 19.5'
  }
  return (
    <svg className="dx-sym-port-arrow" viewBox="0 0 32 32" aria-hidden="true">
      <path
        d={pathByDir[dir]}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export default function SymbolPreviewStage({
  svgSrc,
  baseSize,
  ports,
  selectedIndices,
  hoverDirOverride,
  canUndo,
  canRedo,
  onHoverGhostChange,
  onSelectIndices,
  onPreviewPorts,
  onCommitPorts,
  onWarning,
  onUndo,
  onRedo,
  onDuplicateSelected,
  onDistribute,
  onClearPorts
}: SymbolPreviewStageProps) {
  const theme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  const stageRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  const [hoverGhost, setHoverGhost] = useState<HoverGhostState | null>(null)
  const [activeSnapEdge, setActiveSnapEdge] = useState<PortDir | undefined>(undefined)
  const [activeSnapFraction, setActiveSnapFraction] = useState<SnapGuideFraction | undefined>(undefined)
  const [marquee, setMarquee] = useState<{
    x0: number
    y0: number
    x1: number
    y1: number
  } | null>(null)

  const portDragRef = useRef<{
    pointerId: number
    portIndex: number
    originPorts: CustomSymbolPort[]
    latestPorts: CustomSymbolPort[]
    moved: boolean
  } | null>(null)

  const stageGestureRef = useRef<{
    pointerId: number
    startClientX: number
    startClientY: number
    shiftKey: boolean
    altKey: boolean
    isMarquee: boolean
  } | null>(null)

  const suppressNextClickRef = useRef(false)

  const selectedSet = useMemo(() => new Set(selectedIndices), [selectedIndices])

  const displaySize = useMemo<[number, number]>(() => {
    const [bw, bh] = baseSize
    const maxW = 264
    const maxH = 224
    const scale = Math.min(maxW / Math.max(1, bw), maxH / Math.max(1, bh), 3.0)
    return [Math.max(32, Math.round(bw * scale)), Math.max(32, Math.round(bh * scale))]
  }, [baseSize])

  const themedSvgSrc = useMemo(() => {
    const profile = resolveCanvasThemeProfile(undefined, theme, true)
    return rewriteSvgDataUri(svgSrc, profile)
  }, [svgSrc, theme])

  const updateGhost = (next: HoverGhostState | null) => {
    setHoverGhost(next)
    onHoverGhostChange?.(next)
  }

  // 交互中断终态清理：blur / 组件卸载无条件复位拖拽与框选预览态
  useEffect(() => {
    const resetInteractiveState = () => {
      if (portDragRef.current?.moved) {
        onPreviewPorts(portDragRef.current.originPorts)
      }
      portDragRef.current = null
      stageGestureRef.current = null
      setMarquee(null)
      setActiveSnapEdge(undefined)
      setActiveSnapFraction(undefined)
      setHoverGhost(null)
    }
    window.addEventListener('blur', resetInteractiveState)
    return () => {
      window.removeEventListener('blur', resetInteractiveState)
    }
  }, [onPreviewPorts])

  const computeBoxSnapFromClient = (clientX: number, clientY: number, altKey: boolean) => {
    const box = boxRef.current
    if (!box) return null
    const rect = box.getBoundingClientRect()
    const margin = 16
    if (
      clientX < rect.left - margin ||
      clientX > rect.right + margin ||
      clientY < rect.top - margin ||
      clientY > rect.bottom + margin
    ) {
      return null
    }
    const rxRaw = (clientX - rect.left) / Math.max(1, rect.width)
    const ryRaw = (clientY - rect.top) / Math.max(1, rect.height)
    return snapPortWithGuides(rxRaw, ryRaw, baseSize, { allowInterior: altKey })
  }

  const placePortAtClient = (clientX: number, clientY: number, altKey: boolean, isDouble = false) => {
    const snapped = computeBoxSnapFromClient(clientX, clientY, altKey)
    if (!snapped) {
      onSelectIndices([])
      return
    }

    // 原生双击的第二击（event.detail >= 2）保持首击已添加端口选中，不误报碰撞
    if (isDouble && ports.length > 0 && hasPortCollision(ports, snapped, baseSize)) {
      return
    }

    if (ports.length >= MAX_SYMBOL_PORTS) {
      onWarning(`单个自定义图元最多添加 ${MAX_SYMBOL_PORTS} 个端口`)
      return
    }

    if (hasPortCollision(ports, snapped, baseSize)) {
      onWarning(`两端口间距不能小于 ${MIN_PORT_DISTANCE_PX} px，请换个位置或微调已有端口`)
      return
    }

    const effectiveDir = hoverDirOverride ?? snapped.dir
    const nextPort: CustomSymbolPort = {
      rx: snapped.rx,
      ry: snapped.ry,
      name: allocateNextPortName(ports),
      dir: effectiveDir
    }
    const nextPorts = [...ports, nextPort]
    const addedIdx = nextPorts.length - 1
    onWarning(null)
    onCommitPorts(nextPorts, [addedIdx])
  }

  const handleStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    if ((event.target as HTMLElement).closest('.dx-sym-port-pin')) return
    stageRef.current?.focus({ preventScroll: true })
    stageGestureRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      isMarquee: false
    }
  }

  const handleStagePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (portDragRef.current) return
    const gesture = stageGestureRef.current
    const stageEl = stageRef.current
    if (gesture && gesture.pointerId === event.pointerId && stageEl) {
      const dist = Math.hypot(
        event.clientX - gesture.startClientX,
        event.clientY - gesture.startClientY
      )
      if (!gesture.isMarquee && dist > 6) {
        gesture.isMarquee = true
        stageEl.setPointerCapture?.(event.pointerId)
        updateGhost(null)
        setActiveSnapEdge(undefined)
        setActiveSnapFraction(undefined)
      }
      if (gesture.isMarquee) {
        const sRect = stageEl.getBoundingClientRect()
        setMarquee({
          x0: gesture.startClientX - sRect.left,
          y0: gesture.startClientY - sRect.top,
          x1: event.clientX - sRect.left,
          y1: event.clientY - sRect.top
        })
        return
      }
    }

    const snapped = computeBoxSnapFromClient(event.clientX, event.clientY, event.altKey)
    if (!snapped) {
      updateGhost(null)
      setActiveSnapEdge(undefined)
      setActiveSnapFraction(undefined)
      return
    }
    setActiveSnapEdge(snapped.snappedEdge)
    setActiveSnapFraction(snapped.snappedFraction)
    updateGhost({
      rx: snapped.rx,
      ry: snapped.ry,
      autoDir: snapped.dir,
      snappedEdge: snapped.snappedEdge,
      snappedFraction: snapped.snappedFraction
    })
  }

  const finishStagePointer = (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const gesture = stageGestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    stageGestureRef.current = null

    if (cancelled) {
      setMarquee(null)
      return
    }

    if (gesture.isMarquee) {
      suppressNextClickRef.current = true
      const box = boxRef.current
      const stageEl = stageRef.current
      setMarquee(null)
      if (!box || !stageEl) return
      const bRect = box.getBoundingClientRect()
      const minX = Math.min(gesture.startClientX, event.clientX)
      const maxX = Math.max(gesture.startClientX, event.clientX)
      const minY = Math.min(gesture.startClientY, event.clientY)
      const maxY = Math.max(gesture.startClientY, event.clientY)
      const hitIndices: number[] = []
      ports.forEach((port, idx) => {
        const px = bRect.left + port.rx * bRect.width
        const py = bRect.top + port.ry * bRect.height
        if (px >= minX && px <= maxX && py >= minY && py <= maxY) {
          hitIndices.push(idx)
        }
      })
      if (gesture.shiftKey) {
        const merged = Array.from(new Set([...selectedIndices, ...hitIndices]))
        onSelectIndices(merged)
      } else {
        onSelectIndices(hitIndices)
      }
    }
  }

  const handlePortPointerDown = (index: number, event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (event.button !== 0) return
    stageRef.current?.focus({ preventScroll: true })
    updateGhost(null)
    onWarning(null)

    if (event.shiftKey) {
      const next = selectedSet.has(index)
        ? selectedIndices.filter(i => i !== index)
        : [...selectedIndices, index]
      onSelectIndices(next)
      return
    }

    if (!selectedSet.has(index)) {
      onSelectIndices([index])
    }

    event.currentTarget.setPointerCapture?.(event.pointerId)
    const cloned = ports.map(p => ({ ...p }))
    portDragRef.current = {
      pointerId: event.pointerId,
      portIndex: index,
      originPorts: cloned,
      latestPorts: cloned,
      moved: false
    }
  }

  const handlePortPointerMove = (index: number, event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = portDragRef.current
    if (!drag || drag.pointerId !== event.pointerId || drag.portIndex !== index) return
    const box = boxRef.current
    if (!box) return
    const rect = box.getBoundingClientRect()
    const rxRaw = (event.clientX - rect.left) / Math.max(1, rect.width)
    const ryRaw = (event.clientY - rect.top) / Math.max(1, rect.height)
    const snapped = snapPortWithGuides(rxRaw, ryRaw, baseSize, {
      allowInterior: event.altKey
    })
    setActiveSnapEdge(snapped.snappedEdge)
    setActiveSnapFraction(snapped.snappedFraction)

    if (hasPortCollision(drag.originPorts, snapped, baseSize, index)) {
      onWarning(`两端口间距不能小于 ${MIN_PORT_DISTANCE_PX} px`)
      return
    }

    drag.moved = true
    onWarning(null)
    const updated = drag.originPorts.map((item, idx) => {
      if (idx !== index) return item
      return {
        ...item,
        rx: snapped.rx,
        ry: snapped.ry,
        dir: snapped.snappedEdge ?? (event.altKey ? item.dir ?? snapped.dir : snapped.dir)
      }
    })
    drag.latestPorts = updated
    onPreviewPorts(updated)
  }

  const finishPortPointer = (event: React.PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const drag = portDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    portDragRef.current = null
    setActiveSnapEdge(undefined)
    setActiveSnapFraction(undefined)

    if (cancelled) {
      if (drag.moved) {
        onPreviewPorts(drag.originPorts)
      }
      return
    }
    if (drag.moved) {
      onCommitPorts(drag.latestPorts, [drag.portIndex])
    }
  }

  const marqueeRect = marquee
    ? {
        left: Math.min(marquee.x0, marquee.x1),
        top: Math.min(marquee.y0, marquee.y1),
        width: Math.abs(marquee.x1 - marquee.x0),
        height: Math.abs(marquee.y1 - marquee.y0)
      }
    : null

  const activeFractionPct =
    activeSnapFraction !== undefined ? Math.round(activeSnapFraction * 100) : null
  const snapIsHorizontalLine = activeSnapEdge === 'left' || activeSnapEdge === 'right'

  return (
    <div className="dx-sym-preview-wrap">
      <div className="dx-sym-stage-toolbar" role="toolbar" aria-label="端口几何与历史操作">
        <button
          type="button"
          className="dx-sym-tool-chip"
          aria-label="水平均分端口"
          title="将选中的 3 个及以上端口按水平间距均分"
          disabled={selectedIndices.length < 3}
          onClick={() => onDistribute('horizontal')}
        >
          水平均分
        </button>
        <button
          type="button"
          className="dx-sym-tool-chip"
          aria-label="垂直均分端口"
          title="将选中的 3 个及以上端口按垂直间距均分"
          disabled={selectedIndices.length < 3}
          onClick={() => onDistribute('vertical')}
        >
          垂直均分
        </button>
        <button
          type="button"
          className="dx-sym-tool-chip"
          aria-label="同侧复制端口"
          title="沿同侧等距复制选中端口 (⌘D / Ctrl+D)"
          disabled={selectedIndices.length === 0 || ports.length >= MAX_SYMBOL_PORTS}
          onClick={onDuplicateSelected}
        >
          同侧复制 <kbd>⌘D</kbd>
        </button>
        <span className="dx-sym-tool-sep" aria-hidden="true" />
        <button
          type="button"
          className="dx-sym-tool-chip"
          aria-label="撤销端口操作"
          title="撤销上一步端口操作 (⌘Z / Ctrl+Z)"
          disabled={!canUndo}
          onClick={onUndo}
        >
          撤销
        </button>
        <button
          type="button"
          className="dx-sym-tool-chip"
          aria-label="重做端口操作"
          title="重做端口操作 (⇧⌘Z / Ctrl+Y)"
          disabled={!canRedo}
          onClick={onRedo}
        >
          重做
        </button>
        <button
          type="button"
          className="dx-sym-tool-chip is-danger"
          aria-label="清空端口"
          title="清空全部接线端口"
          disabled={ports.length === 0}
          onClick={onClearPorts}
        >
          清空端口
        </button>
      </div>

      <div
        ref={stageRef}
        tabIndex={0}
        role="region"
        aria-label="图元端口预览画布"
        data-testid="symbol-maker-stage"
        className="dx-sym-stage"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={e => finishStagePointer(e, false)}
        onPointerCancel={e => finishStagePointer(e, true)}
        onPointerLeave={() => {
          if (!portDragRef.current && !stageGestureRef.current) {
            updateGhost(null)
            setActiveSnapEdge(undefined)
            setActiveSnapFraction(undefined)
          }
        }}
        onClick={e => {
          if ((e.target as HTMLElement).closest('.dx-sym-port-pin')) return
          if (suppressNextClickRef.current) {
            suppressNextClickRef.current = false
            return
          }
          placePortAtClient(e.clientX, e.clientY, e.altKey, e.detail >= 2)
        }}
      >
        <div
          ref={boxRef}
          data-testid="symbol-maker-box"
          className={`dx-sym-box${activeSnapEdge ? ` is-snap-${activeSnapEdge}` : ''}`}
          style={{ width: displaySize[0], height: displaySize[1] }}
        >
          <span className="dx-sym-guide-h" aria-hidden="true" />
          <span className="dx-sym-guide-v" aria-hidden="true" />

          {/* 四边 0% / 25% / 50% / 75% / 100% 微刻度标线 */}
          {SNAP_GUIDE_FRACTIONS.map(frac => {
            const pct = `${frac * 100}%`
            return (
              <span key={frac} aria-hidden="true">
                <i className="dx-sym-tick is-top" style={{ left: pct }} />
                <i className="dx-sym-tick is-bottom" style={{ left: pct }} />
                <i className="dx-sym-tick is-left" style={{ top: pct }} />
                <i className="dx-sym-tick is-right" style={{ top: pct }} />
              </span>
            )
          })}

          {/* 磁吸命中高亮刻度线与百分比浮签 */}
          {activeFractionPct !== null && activeSnapEdge && (
            <div
              data-testid="symbol-snap-guide"
              aria-hidden="true"
              className={`dx-sym-snap-line ${snapIsHorizontalLine ? 'is-h' : 'is-v'}`}
              style={
                snapIsHorizontalLine
                  ? { top: `${activeFractionPct}%` }
                  : { left: `${activeFractionPct}%` }
              }
            >
              <span className="dx-sym-snap-badge">{activeFractionPct}%</span>
            </div>
          )}

          <img
            src={themedSvgSrc}
            alt="自定义图元预览"
            draggable={false}
            className="dx-sym-svg-img"
          />

          {/* 落点前悬停幽灵预览（支持 Space 轮切方向） */}
          {hoverGhost && !portDragRef.current && !marquee && (
            <span
              aria-hidden="true"
              data-testid="symbol-ghost-port"
              className="dx-sym-port-ghost"
              style={{
                left: `${hoverGhost.rx * 100}%`,
                top: `${hoverGhost.ry * 100}%`
              }}
            >
              {renderDirectionArrow(hoverDirOverride ?? hoverGhost.autoDir)}
              <span className="dx-sym-port-dot" />
            </span>
          )}

          {ports.map((port, idx) => {
            const isSelected = selectedSet.has(idx)
            const tagText = port.name ? `${idx + 1}·${port.name}` : `P${idx + 1}`
            return (
              <button
                key={idx}
                type="button"
                data-port-index={idx}
                aria-label={`预览端口 ${idx + 1}${port.name ? ` ${port.name}` : ''}`}
                aria-pressed={isSelected}
                title={`端口 ${idx + 1}${port.name ? ` (${port.name})` : ''} · (${port.rx}, ${port.ry})`}
                className={`dx-sym-port-pin${isSelected ? ' is-selected' : ''}`}
                style={{ left: `${port.rx * 100}%`, top: `${port.ry * 100}%` }}
                onClick={e => {
                  e.stopPropagation()
                }}
                onPointerDown={e => handlePortPointerDown(idx, e)}
                onPointerMove={e => handlePortPointerMove(idx, e)}
                onPointerUp={e => finishPortPointer(e, false)}
                onPointerCancel={e => finishPortPointer(e, true)}
              >
                {renderDirectionArrow(port.dir)}
                <span className="dx-sym-port-dot" />
                <span className="dx-sym-port-tag" title={tagText}>
                  {tagText}
                </span>
              </button>
            )
          })}
        </div>

        {marqueeRect && (
          <div
            aria-hidden="true"
            className="dx-sym-marquee"
            style={marqueeRect}
          />
        )}
      </div>

      <p className="dx-sym-preview-hint">
        点击或双击边缘加点（磁吸 0/25/50/75/100% 刻度），悬停按 <kbd>Space</kbd> 换向，按住 <kbd>Alt</kbd> 内部打点；支持框选 / <kbd>Shift</kbd> 多选、方向键微调。
      </p>
    </div>
  )
}
