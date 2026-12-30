import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { resolveCanvasThemeProfile, rewriteSvgDataUri } from '@/dxEditor/canvasThemeAdapter'
import { getWorkbenchTheme, subscribeWorkbenchTheme } from '@/dxEditor/theme'
import { computeGuidedFirstWirePoints } from '@/dxEditor/tools/drawWire'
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
  rotateNormalizedPort,
  rotateSize,
  snapPortWithGuides,
  type QuarterTurns,
  type SnapGuideFraction
} from './portOps'

export type HoverGhostState = {
  rx: number
  ry: number
  autoDir: PortDir
  snappedEdge?: PortDir
  snappedFraction?: SnapGuideFraction
}

export type SandboxTestWire = {
  id: number
  startPortIndex: number
  endPortIndex: number | null
  points: Array<{ x: number; y: number }>
}

export type SymbolPreviewStageProps = {
  svgSrc: string
  baseSize: [number, number]
  ports: CustomSymbolPort[]
  selectedIndices: number[]
  hoverDirOverride: PortDir | null
  canUndo: boolean
  canRedo: boolean
  quarterTurns?: QuarterTurns
  wireTestMode?: boolean
  onRotateQuarter?: () => void
  onToggleWireTestMode?: () => void
  onResetSandbox?: () => void
  onSvgFileDrop?: (file: File) => void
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

const MAX_RETAINED_TEST_WIRES = 3
const SANDBOX_SNAP_RADIUS_PX = 10
const SANDBOX_GRID_STEP_PX = 10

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

function buildOrthogonalSandboxPoints(
  startPx: { x: number; y: number },
  endPx: { x: number; y: number },
  exitDir?: PortDir
): Array<{ x: number; y: number }> {
  if (exitDir) {
    const guided = computeGuidedFirstWirePoints(
      startPx,
      endPx,
      exitDir,
      SANDBOX_GRID_STEP_PX
    )
    if (guided && guided.length >= 2) {
      return guided
    }
  }
  const dx = endPx.x - startPx.x
  const dy = endPx.y - startPx.y
  const elbow =
    Math.abs(dx) >= Math.abs(dy)
      ? { x: endPx.x, y: startPx.y }
      : { x: startPx.x, y: endPx.y }
  const out = [{ x: startPx.x, y: startPx.y }]
  if (elbow.x !== startPx.x || elbow.y !== startPx.y) {
    out.push(elbow)
  }
  const last = out[out.length - 1]
  if (endPx.x !== last.x || endPx.y !== last.y) {
    out.push({ x: endPx.x, y: endPx.y })
  }
  return out
}

function formatPolylinePoints(points: ReadonlyArray<{ x: number; y: number }>): string {
  return points.map(pt => `${Math.round(pt.x * 10) / 10},${Math.round(pt.y * 10) / 10}`).join(' ')
}

export default function SymbolPreviewStage({
  svgSrc,
  baseSize,
  ports,
  selectedIndices,
  hoverDirOverride,
  canUndo,
  canRedo,
  quarterTurns = 0,
  wireTestMode = false,
  onRotateQuarter,
  onToggleWireTestMode,
  onResetSandbox,
  onSvgFileDrop,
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
  const wireIdSeqRef = useRef(0)

  const [hoverGhost, setHoverGhost] = useState<HoverGhostState | null>(null)
  const [activeSnapEdge, setActiveSnapEdge] = useState<PortDir | undefined>(undefined)
  const [activeSnapFraction, setActiveSnapFraction] = useState<SnapGuideFraction | undefined>(undefined)
  const [fileDragOver, setFileDragOver] = useState(false)
  const [marquee, setMarquee] = useState<{
    x0: number
    y0: number
    x1: number
    y1: number
  } | null>(null)

  const [testWires, setTestWires] = useState<SandboxTestWire[]>([])
  const [wireDraft, setWireDraft] = useState<{
    pointerId: number
    startPortIndex: number
    startPx: { x: number; y: number }
    exitDir?: PortDir
    points: Array<{ x: number; y: number }>
    snappedEndPortIndex: number | null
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

  const sandboxLocked = wireTestMode || quarterTurns !== 0
  const selectedSet = useMemo(() => new Set(selectedIndices), [selectedIndices])

  const rotatedBaseSize = useMemo<[number, number]>(
    () => rotateSize(baseSize, quarterTurns),
    [baseSize, quarterTurns]
  )

  const displayedPorts = useMemo<CustomSymbolPort[]>(
    () =>
      quarterTurns === 0
        ? ports
        : ports.map(port => rotateNormalizedPort(port, quarterTurns)),
    [ports, quarterTurns]
  )

  const displaySize = useMemo<[number, number]>(() => {
    const [bw, bh] = rotatedBaseSize
    const maxW = 252
    const maxH = 180
    const scale = Math.min(maxW / Math.max(1, bw), maxH / Math.max(1, bh), 3.0)
    return [Math.max(32, Math.round(bw * scale)), Math.max(32, Math.round(bh * scale))]
  }, [rotatedBaseSize])

  const unrotatedImgSize = useMemo<[number, number]>(
    () =>
      quarterTurns % 2 === 1
        ? [displaySize[1], displaySize[0]]
        : [displaySize[0], displaySize[1]],
    [displaySize, quarterTurns]
  )

  const themedSvgSrc = useMemo(() => {
    const profile = resolveCanvasThemeProfile(undefined, theme, true)
    return rewriteSvgDataUri(svgSrc, profile)
  }, [svgSrc, theme])

  const snappedPortSet = useMemo(() => {
    const set = new Set<number>()
    for (const w of testWires) {
      if (w.endPortIndex !== null) {
        set.add(w.startPortIndex)
        set.add(w.endPortIndex)
      }
    }
    if (wireDraft && wireDraft.snappedEndPortIndex !== null) {
      set.add(wireDraft.startPortIndex)
      set.add(wireDraft.snappedEndPortIndex)
    }
    return set
  }, [testWires, wireDraft])

  const updateGhost = (next: HoverGhostState | null) => {
    setHoverGhost(next)
    onHoverGhostChange?.(next)
  }

  // 切换角度、关闭试拉或更换底图时，自动清空瞬态测试线与未完成拖拽
  useEffect(() => {
    setWireDraft(null)
    setTestWires([])
  }, [quarterTurns, svgSrc])

  useEffect(() => {
    if (!wireTestMode) {
      setWireDraft(null)
      setTestWires([])
    }
  }, [wireTestMode])

  useEffect(() => {
    if (sandboxLocked) {
      setHoverGhost(null)
      setActiveSnapEdge(undefined)
      setActiveSnapFraction(undefined)
      setMarquee(null)
    }
  }, [sandboxLocked])

  // 交互中断终态清理：blur / 组件卸载无条件复位拖拽、框选与试拉连线草稿
  useEffect(() => {
    const resetInteractiveState = () => {
      if (portDragRef.current?.moved) {
        onPreviewPorts(portDragRef.current.originPorts)
      }
      portDragRef.current = null
      stageGestureRef.current = null
      setWireDraft(null)
      setMarquee(null)
      setFileDragOver(false)
      setActiveSnapEdge(undefined)
      setActiveSnapFraction(undefined)
      setHoverGhost(null)
    }
    window.addEventListener('blur', resetInteractiveState)
    return () => {
      window.removeEventListener('blur', resetInteractiveState)
    }
  }, [onPreviewPorts])

  const getPortStageCenters = (): Array<{ x: number; y: number }> | null => {
    const stageEl = stageRef.current
    const boxEl = boxRef.current
    if (!stageEl || !boxEl) return null
    const sRect = stageEl.getBoundingClientRect()
    const bRect = boxEl.getBoundingClientRect()
    const offsetX = bRect.left - sRect.left
    const offsetY = bRect.top - sRect.top
    return displayedPorts.map(p => ({
      x: offsetX + p.rx * bRect.width,
      y: offsetY + p.ry * bRect.height
    }))
  }

  const computeStageLocalCursor = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const stageEl = stageRef.current
    if (!stageEl) return null
    const sRect = stageEl.getBoundingClientRect()
    const x = Math.max(4, Math.min(sRect.width - 4, clientX - sRect.left))
    const y = Math.max(4, Math.min(sRect.height - 4, clientY - sRect.top))
    return { x, y }
  }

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
    if (sandboxLocked) return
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
    if (sandboxLocked) return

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
    if (wireDraft && wireDraft.pointerId === event.pointerId) {
      const cursorPx = computeStageLocalCursor(event.clientX, event.clientY)
      const centers = getPortStageCenters()
      if (!cursorPx || !centers) return
      let endPx = cursorPx
      let snappedIdx: number | null = null
      let bestDist = SANDBOX_SNAP_RADIUS_PX
      centers.forEach((pt, idx) => {
        if (idx === wireDraft.startPortIndex) return
        const d = Math.hypot(pt.x - cursorPx.x, pt.y - cursorPx.y)
        if (d <= bestDist) {
          bestDist = d
          endPx = pt
          snappedIdx = idx
        }
      })
      const nextPts = buildOrthogonalSandboxPoints(wireDraft.startPx, endPx, wireDraft.exitDir)
      setWireDraft(prev =>
        prev
          ? {
              ...prev,
              points: nextPts,
              snappedEndPortIndex: snappedIdx
            }
          : null
      )
      return
    }

    if (sandboxLocked || portDragRef.current) return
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

  const finishWireDraft = (cancelled: boolean) => {
    setWireDraft(prev => {
      if (!prev) return null
      if (!cancelled && prev.points.length >= 2) {
        const first = prev.points[0]
        const last = prev.points[prev.points.length - 1]
        if (Math.hypot(last.x - first.x, last.y - first.y) >= 8) {
          const committed: SandboxTestWire = {
            id: ++wireIdSeqRef.current,
            startPortIndex: prev.startPortIndex,
            endPortIndex: prev.snappedEndPortIndex,
            points: prev.points
          }
          setTestWires(existing => [
            ...existing.slice(-(MAX_RETAINED_TEST_WIRES - 1)),
            committed
          ])
        }
      }
      return null
    })
  }

  const finishStagePointer = (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (wireDraft && wireDraft.pointerId === event.pointerId) {
      suppressNextClickRef.current = true
      finishWireDraft(cancelled)
      return
    }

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

    // 试拉连线模式（或旋转预览态下拖拽端口）：启动瞬态正交测试线，绝不修改真实端口
    if (sandboxLocked) {
      const centers = getPortStageCenters()
      const stageEl = stageRef.current
      if (!centers || !centers[index] || !stageEl) return
      const startPx = centers[index]
      const rotatedPort = displayedPorts[index]
      stageEl.setPointerCapture?.(event.pointerId)
      setWireDraft({
        pointerId: event.pointerId,
        startPortIndex: index,
        startPx,
        exitDir: rotatedPort?.dir,
        points: [startPx, startPx],
        snappedEndPortIndex: null
      })
      return
    }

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
    if (sandboxLocked) return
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
    if (wireDraft && wireDraft.pointerId === event.pointerId) {
      finishWireDraft(cancelled)
      return
    }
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
  const angleDegrees = quarterTurns * 90

  return (
    <div className="dx-sym-preview-wrap">
      <div className="dx-sym-stage-toolbar" role="toolbar" aria-label="端口几何与历史操作">
        <button
          type="button"
          className="dx-sym-tool-chip"
          aria-label="水平均分端口"
          title="将选中的 3 个及以上端口按水平间距均分"
          disabled={sandboxLocked || selectedIndices.length < 3}
          onClick={() => onDistribute('horizontal')}
        >
          水平均分
        </button>
        <button
          type="button"
          className="dx-sym-tool-chip"
          aria-label="垂直均分端口"
          title="将选中的 3 个及以上端口按垂直间距均分"
          disabled={sandboxLocked || selectedIndices.length < 3}
          onClick={() => onDistribute('vertical')}
        >
          垂直均分
        </button>
        <button
          type="button"
          className="dx-sym-tool-chip"
          aria-label="同侧复制端口"
          title="沿同侧等距复制选中端口 (⌘D / Ctrl+D)"
          disabled={sandboxLocked || selectedIndices.length === 0 || ports.length >= MAX_SYMBOL_PORTS}
          onClick={onDuplicateSelected}
        >
          同侧复制
        </button>
        <button
          type="button"
          className="dx-sym-tool-chip"
          aria-label="撤销端口操作"
          title="撤销上一步端口操作 (⌘Z / Ctrl+Z)"
          disabled={sandboxLocked || !canUndo}
          onClick={onUndo}
        >
          撤销
        </button>
        <button
          type="button"
          className="dx-sym-tool-chip"
          aria-label="重做端口操作"
          title="重做端口操作 (⇧⌘Z / Ctrl+Y)"
          disabled={sandboxLocked || !canRedo}
          onClick={onRedo}
        >
          重做
        </button>
        <button
          type="button"
          className="dx-sym-tool-chip is-danger"
          aria-label="清空端口"
          title="清空全部接线端口"
          disabled={sandboxLocked || ports.length === 0}
          onClick={onClearPorts}
        >
          清空
        </button>

        <span className="dx-sym-tool-spacer" aria-hidden="true" />

        {onRotateQuarter && (
          <button
            type="button"
            data-testid="stage-rotate-90-btn"
            aria-label="旋转 90°"
            title={`顺时针旋转 90° 预览端口出线（当前 ${angleDegrees}°，保存自动保持 0° 基准）`}
            className={`dx-sym-tool-chip is-sandbox${quarterTurns !== 0 ? ' is-active' : ''}`}
            onClick={onRotateQuarter}
          >
            ↻ {angleDegrees}°
          </button>
        )}

        {onToggleWireTestMode && (
          <button
            type="button"
            data-testid="stage-wire-sandbox-toggle"
            aria-label="试拉连线"
            aria-pressed={wireTestMode}
            title="开启试拉连线沙箱：从任意端口拖出正交测试导线验看出线方向"
            className={`dx-sym-tool-chip is-sandbox${wireTestMode ? ' is-active' : ''}`}
            onClick={onToggleWireTestMode}
          >
            试拉连线
          </button>
        )}

        {testWires.length > 0 && (
          <button
            type="button"
            data-testid="stage-clear-test-wires"
            aria-label="清线"
            title="清除当前测试连线"
            className="dx-sym-tool-chip"
            onClick={() => {
              setWireDraft(null)
              setTestWires([])
            }}
          >
            清线
          </button>
        )}
      </div>

      <div
        ref={stageRef}
        tabIndex={0}
        role="region"
        aria-label="图元端口预览画布"
        data-testid="symbol-maker-stage"
        data-rotation-deg={angleDegrees}
        className={`dx-sym-stage${sandboxLocked ? ' is-sandbox-mode' : ''}${fileDragOver ? ' is-file-drop' : ''}`}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={e => finishStagePointer(e, false)}
        onPointerCancel={e => finishStagePointer(e, true)}
        onPointerLeave={() => {
          if (!portDragRef.current && !stageGestureRef.current && !wireDraft) {
            updateGhost(null)
            setActiveSnapEdge(undefined)
            setActiveSnapFraction(undefined)
          }
        }}
        onDragOver={e => {
          if (!onSvgFileDrop) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          if (!fileDragOver) setFileDragOver(true)
        }}
        onDragLeave={() => {
          if (fileDragOver) setFileDragOver(false)
        }}
        onDrop={e => {
          if (!onSvgFileDrop) return
          e.preventDefault()
          setFileDragOver(false)
          const dropped = e.dataTransfer.files?.[0]
          if (dropped) onSvgFileDrop(dropped)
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
          {!sandboxLocked && activeFractionPct !== null && activeSnapEdge && (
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
            className={`dx-sym-svg-img${quarterTurns !== 0 ? ' is-rotated' : ''}`}
            style={
              quarterTurns === 0
                ? undefined
                : {
                    width: unrotatedImgSize[0],
                    height: unrotatedImgSize[1],
                    transform: `translate(-50%, -50%) rotate(${angleDegrees}deg)`
                  }
            }
          />

          {/* 落点前悬停幽灵预览（支持 Space 轮切方向） */}
          {!sandboxLocked && hoverGhost && !portDragRef.current && !marquee && (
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

          {displayedPorts.map((port, idx) => {
            const isSelected = !sandboxLocked && selectedSet.has(idx)
            const isWireSnapped = snappedPortSet.has(idx)
            const isDraftOrigin = wireDraft?.startPortIndex === idx
            const tagText = port.name ? `${idx + 1}·${port.name}` : `P${idx + 1}`
            return (
              <button
                key={idx}
                type="button"
                data-port-index={idx}
                data-port-dir={port.dir ?? ''}
                aria-label={`预览端口 ${idx + 1}${port.name ? ` ${port.name}` : ''}`}
                aria-pressed={isSelected}
                title={
                  sandboxLocked
                    ? `按住拖出测试导线 · 端口 ${idx + 1}${port.name ? ` (${port.name})` : ''}`
                    : `端口 ${idx + 1}${port.name ? ` (${port.name})` : ''} · (${port.rx}, ${port.ry})`
                }
                className={
                  `dx-sym-port-pin` +
                  `${isSelected ? ' is-selected' : ''}` +
                  `${sandboxLocked ? ' is-wire-pin' : ''}` +
                  `${isWireSnapped || isDraftOrigin ? ' is-wire-snapped' : ''}`
                }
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

        {/* 试拉连线沙箱 SVG 正交测试导线叠加层 */}
        {(testWires.length > 0 || wireDraft) && (
          <svg
            className="dx-sym-wire-overlay"
            data-testid="sandbox-wire-overlay"
            aria-hidden="true"
          >
            {testWires.map(wire => {
              const first = wire.points[0]
              const last = wire.points[wire.points.length - 1]
              return (
                <g key={wire.id}>
                  <polyline
                    data-testid="sandbox-test-wire"
                    className="dx-sym-test-wire"
                    points={formatPolylinePoints(wire.points)}
                  />
                  <circle cx={first.x} cy={first.y} r="3.2" className="dx-sym-wire-node" />
                  <circle
                    cx={last.x}
                    cy={last.y}
                    r={wire.endPortIndex !== null ? '4.2' : '3'}
                    className={
                      wire.endPortIndex !== null
                        ? 'dx-sym-wire-node is-snapped'
                        : 'dx-sym-wire-node'
                    }
                  />
                </g>
              )
            })}
            {wireDraft && wireDraft.points.length >= 2 && (
              <g>
                <polyline
                  data-testid="sandbox-draft-wire"
                  className="dx-sym-test-wire is-draft"
                  points={formatPolylinePoints(wireDraft.points)}
                />
                <circle
                  cx={wireDraft.points[wireDraft.points.length - 1].x}
                  cy={wireDraft.points[wireDraft.points.length - 1].y}
                  r={wireDraft.snappedEndPortIndex !== null ? '4.5' : '3'}
                  className={
                    wireDraft.snappedEndPortIndex !== null
                      ? 'dx-sym-wire-node is-snapped'
                      : 'dx-sym-wire-node'
                  }
                />
              </g>
            )}
          </svg>
        )}

        {marqueeRect && (
          <div
            aria-hidden="true"
            className="dx-sym-marquee"
            style={marqueeRect}
          />
        )}
      </div>

      {sandboxLocked ? (
        <div
          className="dx-sym-sandbox-notice"
          data-testid="sandbox-lock-hint"
          role="status"
        >
          <span>
            {wireTestMode
              ? `试拉连线沙箱（${angleDegrees}°）：从任意端口按下拖出正交测试线，靠近另一端口 ≤10px 自动吸附（不改真实端口）`
              : `当前为 ${angleDegrees}° 旋转预览（端口增删已锁定，亦可直接按住端口试拉连线）`}
          </span>
          {onResetSandbox && (
            <button
              type="button"
              data-testid="sandbox-reset-edit-btn"
              className="dx-sym-sandbox-reset"
              onClick={onResetSandbox}
            >
              回 0° 编辑
            </button>
          )}
        </div>
      ) : (
        <p className="dx-sym-preview-hint">
          点击或双击边缘加点（磁吸 0/25/50/75/100% 刻度），悬停按 <kbd>Space</kbd> 换向，按住 <kbd>Alt</kbd> 内部打点；支持框选 / <kbd>Shift</kbd> 多选、方向键微调。
        </p>
      )}
    </div>
  )
}
