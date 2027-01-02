import { evaluateSwitchInterlock } from '#core/interlock/interlockEngine'
import {
  advanceSwitchingTicket,
  createSwitchingTicketState,
  resetSwitchingTicketState,
  resolveTicketSwitchMeta,
  type SwitchingTicketState
} from '#core/interlock/switchingTicket'
import { buildTopologyGraph } from '#core/topology/topologyEnergize'
import type { MessageInstance } from 'antd/es/message/interface'
import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Drawing, DrawingPage, RuntimeSnapshot } from '../model'
import type { RecordedSwitchStep } from '../playback'
import type { MonitorRuntime, OverrideSpec } from '../runtime'
import type { MonitorBoard, TopologySwitchClickPayload } from './board'
import {
  resolveApplicableOrFallbackTickets,
  resolveEffectiveSwitchClosed,
  type SwitchPopoverData
} from './previewHelpers'
import { usePreviewPlaybackDrill } from './usePreviewPlaybackDrill'
import { usePreviewTopologySim } from './usePreviewTopologySim'

export interface UsePreviewSimulationDrillParams {
  activeDrawing: Drawing
  pages: DrawingPage[]
  currentPageId: string
  currentPageName: string
  runtime: MonitorRuntime
  live: RuntimeSnapshot
  boardRef: MutableRefObject<MonitorBoard | undefined>
  topologySimSupported: boolean
  study: boolean
  message: MessageInstance
  clearHoverOnPopover: () => void
}

export function usePreviewSimulationDrill({
  activeDrawing,
  pages,
  currentPageId,
  currentPageName,
  runtime,
  live,
  boardRef,
  topologySimSupported,
  study,
  message,
  clearHoverOnPopover
}: UsePreviewSimulationDrillParams) {
  const { project } = activeDrawing
  const [ticketOpen, setTicketOpen] = useState(false)
  const ticketOpenRef = useRef(false)
  ticketOpenRef.current = ticketOpen
  const [ticketState, setTicketState] = useState<SwitchingTicketState | null>(null)
  const ticketStateRef = useRef<SwitchingTicketState | null>(null)
  ticketStateRef.current = ticketState
  const [ticketDesktopCollapsed, setTicketDesktopCollapsed] = useState(false)
  const [ticketMobileExpanded, setTicketMobileExpanded] = useState(false)
  const ticketEntrySnapshotRef = useRef<{
    prevTopologyEnabled: boolean
    prevFivePreventionEnabled: boolean
    prevSwitchOverrides: Record<string, boolean>
    prevSyncedSwitchPointIds: Set<string>
    prevRuntimeOverrides: Record<string, OverrideSpec>
  } | null>(null)
  const [switchPopover, setSwitchPopover] = useState<SwitchPopoverData | null>(null)
  const switchPopoverRef = useRef<HTMLDivElement>(null)

  const playbackRecordingRef = useRef(false)
  const recordingStartMsRef = useRef(0)
  const recordedStepsRef = useRef<RecordedSwitchStep[]>([])

  const topo = usePreviewTopologySim({
    activeDrawing,
    runtime,
    live,
    topologySimSupported,
    playbackRecordingRef,
    recordingStartMsRef,
    recordedStepsRef
  })

  const {
    setTopologySimEnabled, topologySimEnabledRef, topologyGraph, topologyGraphRef,
    setFivePreventionEnabled, fivePreventionEnabledRef, setSwitchOverrides, switchOverridesRef,
    syncedSwitchPointIdsRef, setInterlockBanner, interlockTimerRef, loopConfirmBanner,
    setLoopConfirmBanner, clearSyncedSwitchPointOverrides, clearInterlockBanners,
    showInterlockBlockBanner, appendInterlockLog, applyTicketSwitchStates, executeRawSwitchToggle
  } = topo

  const restoreTicketEntrySnapshot = useCallback(() => {
    clearInterlockBanners()
    ticketStateRef.current = null
    setTicketState(null)
    setTicketDesktopCollapsed(false)
    setTicketMobileExpanded(false)
    const snap = ticketEntrySnapshotRef.current
    if (!snap) return
    ticketEntrySnapshotRef.current = null
    topologySimEnabledRef.current = snap.prevTopologyEnabled
    setTopologySimEnabled(snap.prevTopologyEnabled)
    fivePreventionEnabledRef.current = snap.prevFivePreventionEnabled
    setFivePreventionEnabled(snap.prevFivePreventionEnabled)
    switchOverridesRef.current = { ...snap.prevSwitchOverrides }
    setSwitchOverrides({ ...snap.prevSwitchOverrides })
    syncedSwitchPointIdsRef.current = new Set(snap.prevSyncedSwitchPointIds)
    runtime.setBatchOverrides(snap.prevRuntimeOverrides)
  }, [clearInterlockBanners, runtime, setFivePreventionEnabled, setSwitchOverrides, setTopologySimEnabled, fivePreventionEnabledRef, switchOverridesRef, syncedSwitchPointIdsRef, topologySimEnabledRef])

  const handleCloseTicket = useCallback(() => {
    if (!ticketOpenRef.current) return
    ticketOpenRef.current = false
    setTicketOpen(false)
    restoreTicketEntrySnapshot()
  }, [restoreTicketEntrySnapshot])

  const pb = usePreviewPlaybackDrill({
    activeDrawing, pages, currentPageId, runtime, topologySimSupported, message,
    topologyGraphRef, topologySimEnabledRef, setTopologySimEnabled, switchOverridesRef,
    setSwitchOverrides, syncedSwitchPointIdsRef, setSwitchPopover, clearInterlockBanners,
    ticketOpenRef, handleCloseTicket, playbackRecordingRef, recordingStartMsRef, recordedStepsRef
  })

  const {
    playbackOpenRef, playbackEntrySnapshotRef,
    clearRecordingBuffers, restorePlaybackEntrySnapshot, handleClosePlayback
  } = pb

  const handleResetTopologySwitches = useCallback(() => {
    setSwitchPopover(null)
    clearInterlockBanners()
    if (ticketOpenRef.current && ticketStateRef.current) {
      const resetState = resetSwitchingTicketState(ticketStateRef.current)
      ticketStateRef.current = resetState
      setTicketState(resetState)
      applyTicketSwitchStates(resetState.graph, resetState.switchStates)
      return
    }
    switchOverridesRef.current = {}
    setSwitchOverrides({})
    clearSyncedSwitchPointOverrides(true)
  }, [clearInterlockBanners, applyTicketSwitchStates, clearSyncedSwitchPointOverrides, setSwitchOverrides, switchOverridesRef])

  const handleToggleTopologySim = useCallback(() => {
    setSwitchPopover(null)
    clearInterlockBanners()
    if (topologySimEnabledRef.current && ticketOpenRef.current) {
      ticketOpenRef.current = false
      setTicketOpen(false)
      ticketEntrySnapshotRef.current = null
      ticketStateRef.current = null
      setTicketState(null)
      setTicketDesktopCollapsed(false)
      setTicketMobileExpanded(false)
    }
    setTopologySimEnabled(prev => {
      const next = !prev
      if (next) {
        fivePreventionEnabledRef.current = true
        setFivePreventionEnabled(true)
      } else {
        switchOverridesRef.current = {}
        setSwitchOverrides({})
        clearSyncedSwitchPointOverrides(false)
      }
      return next
    })
  }, [clearInterlockBanners, clearSyncedSwitchPointOverrides, fivePreventionEnabledRef, setFivePreventionEnabled, setSwitchOverrides, setTopologySimEnabled, switchOverridesRef, topologySimEnabledRef])

  const toggleTopologySwitch = useCallback(
    (uuid: string) => {
      const graph = topologyGraphRef.current
      const sw = graph?.switches.get(uuid)
      if (!graph || !sw) return

      if (ticketOpenRef.current && ticketStateRef.current && !ticketStateRef.current.completed) {
        const curTicket = ticketStateRef.current
        const currentClosed = curTicket.switchStates[uuid] ?? sw.defaultClosed
        const nextClosed = !currentClosed
        const nextTicketState = advanceSwitchingTicket(curTicket, {
          switchId: uuid,
          nextClosed,
          confirmed: !fivePreventionEnabledRef.current,
          timestampMs: Date.now()
        })
        const outcome = nextTicketState.lastOutcome

        if (outcome?.status === 'interlock_blocked') {
          if (fivePreventionEnabledRef.current) {
            ticketStateRef.current = nextTicketState
            setTicketState(nextTicketState)
            if (outcome.interlock) {
              showInterlockBlockBanner(outcome.interlock, sw)
              appendInterlockLog({
                kind: 'block',
                ruleId: outcome.interlock.ruleId,
                ruleName: outcome.interlock.ruleName ?? '电气五防闭锁',
                switchUuid: sw.uuid,
                switchName: sw.name,
                message: outcome.interlock.message ?? outcome.message,
                suggestion: outcome.interlock.suggestion
              })
            }
            return
          }
        } else if (outcome?.status === 'order_mistake') {
          clearInterlockBanners()
          ticketStateRef.current = nextTicketState
          setTicketState(nextTicketState)
          appendInterlockLog({
            kind: 'order_mistake',
            ruleName: '操作票步序不符',
            switchUuid: sw.uuid,
            switchName: sw.name,
            message: outcome.message
          })
          return
        } else if (outcome?.status === 'confirm_required') {
          if (interlockTimerRef.current !== null) {
            clearTimeout(interlockTimerRef.current)
            interlockTimerRef.current = null
          }
          setInterlockBanner(null)
          ticketStateRef.current = nextTicketState
          setTicketState(nextTicketState)
          setLoopConfirmBanner({
            switchUuid: sw.uuid,
            switchName: sw.name,
            nextClosed,
            ruleName: outcome.interlock?.ruleName ?? '双电源合环风险确认',
            message: outcome.interlock?.message ?? outcome.message,
            suggestion:
              outcome.interlock?.suggestion ??
              '请确认两侧电源电压幅值、相角差与频率一致后再确认合环。',
            fromTicket: true
          })
          return
        } else if (outcome?.status === 'step_passed' || outcome?.status === 'ticket_completed') {
          clearInterlockBanners()
          ticketStateRef.current = nextTicketState
          setTicketState(nextTicketState)
          applyTicketSwitchStates(curTicket.graph, nextTicketState.switchStates)
          return
        }
      }

      const currentSamples = runtime.getSnapshot().samples
      const currentClosed = resolveEffectiveSwitchClosed(
        sw,
        currentSamples,
        switchOverridesRef.current
      )
      const nextClosed = !currentClosed

      if (fivePreventionEnabledRef.current) {
        const interlock = evaluateSwitchInterlock(graph, uuid, nextClosed, item =>
          resolveEffectiveSwitchClosed(item, currentSamples, switchOverridesRef.current)
        )
        if (interlock.verdict === 'block') {
          showInterlockBlockBanner(interlock, sw)
          appendInterlockLog({
            kind: 'block',
            ruleId: interlock.ruleId,
            ruleName: interlock.ruleName ?? '电气五防闭锁',
            switchUuid: sw.uuid,
            switchName: sw.name,
            message: interlock.message ?? `触发电气五防闭锁，禁止操作「${sw.name}」！`,
            suggestion: interlock.suggestion
          })
          return
        }
        if (interlock.verdict === 'confirm') {
          if (interlockTimerRef.current !== null) {
            clearTimeout(interlockTimerRef.current)
            interlockTimerRef.current = null
          }
          setInterlockBanner(null)
          setLoopConfirmBanner({
            switchUuid: sw.uuid,
            switchName: sw.name,
            nextClosed,
            ruleName: interlock.ruleName ?? '双电源合环风险确认',
            message:
              interlock.message ??
              `断路器「${sw.name}」两侧均独立带电，合闸将形成双电源合环运行。`,
            suggestion:
              interlock.suggestion ?? '请确认两侧电源满足同期合环条件后再执行合闸。',
            fromTicket: false
          })
          return
        }
      }

      clearInterlockBanners()
      executeRawSwitchToggle(sw, nextClosed)
    },
    [
      topologyGraphRef,
      fivePreventionEnabledRef,
      showInterlockBlockBanner,
      appendInterlockLog,
      clearInterlockBanners,
      interlockTimerRef,
      setInterlockBanner,
      setLoopConfirmBanner,
      applyTicketSwitchStates,
      runtime,
      switchOverridesRef,
      executeRawSwitchToggle
    ]
  )

  const handleConfirmLoopClose = useCallback(() => {
    const pending = loopConfirmBanner
    if (!pending) return
    setLoopConfirmBanner(null)
    appendInterlockLog({
      kind: 'confirm',
      ruleId: 'R4_LOOP_CLOSE',
      ruleName: pending.ruleName,
      switchUuid: pending.switchUuid,
      switchName: pending.switchName,
      message: `已核对同期条件并确认合环操作「${pending.switchName}」。`
    })
    if (
      pending.fromTicket &&
      ticketOpenRef.current &&
      ticketStateRef.current &&
      !ticketStateRef.current.completed
    ) {
      const nextTicketState = advanceSwitchingTicket(ticketStateRef.current, {
        switchId: pending.switchUuid,
        nextClosed: pending.nextClosed,
        confirmed: true,
        timestampMs: Date.now()
      })
      ticketStateRef.current = nextTicketState
      setTicketState(nextTicketState)
      applyTicketSwitchStates(nextTicketState.graph, nextTicketState.switchStates)
      return
    }
    const sw = topologyGraphRef.current?.switches.get(pending.switchUuid)
    if (sw) executeRawSwitchToggle(sw, pending.nextClosed)
  }, [
    loopConfirmBanner,
    setLoopConfirmBanner,
    appendInterlockLog,
    applyTicketSwitchStates,
    topologyGraphRef,
    executeRawSwitchToggle
  ])

  const handleCancelLoopClose = useCallback(() => {
    setLoopConfirmBanner(null)
    if (
      ticketOpenRef.current &&
      ticketStateRef.current?.lastOutcome?.status === 'confirm_required'
    ) {
      const cleaned: SwitchingTicketState = { ...ticketStateRef.current, lastOutcome: undefined }
      ticketStateRef.current = cleaned
      setTicketState(cleaned)
    }
  }, [setLoopConfirmBanner])

  const applicableTickets = useMemo(
    () =>
      ticketOpen && topologyGraph
        ? resolveApplicableOrFallbackTickets(topologyGraph, currentPageName || project.name)
        : [],
    [ticketOpen, topologyGraph, currentPageName, project.name]
  )

  const handleToggleTicket = useCallback(() => {
    setSwitchPopover(null)
    clearInterlockBanners()
    if (ticketOpenRef.current) {
      handleCloseTicket()
      return
    }
    if (playbackOpenRef.current) handleClosePlayback()
    const currentRuntimeOverrides = runtime.getSnapshot().overrides
    const prevRuntimeOverrides: Record<string, OverrideSpec> = {}
    for (const [k, sampleVal] of Object.entries(currentRuntimeOverrides)) {
      prevRuntimeOverrides[k] = { value: sampleVal.value, quality: sampleVal.quality }
    }
    ticketEntrySnapshotRef.current = {
      prevTopologyEnabled: topologySimEnabledRef.current,
      prevFivePreventionEnabled: fivePreventionEnabledRef.current,
      prevSwitchOverrides: { ...switchOverridesRef.current },
      prevSyncedSwitchPointIds: new Set(syncedSwitchPointIdsRef.current),
      prevRuntimeOverrides
    }
    topologySimEnabledRef.current = true
    setTopologySimEnabled(true)
    fivePreventionEnabledRef.current = true
    setFivePreventionEnabled(true)

    const graph = topologyGraphRef.current ?? buildTopologyGraph(activeDrawing.children, project)
    const candidateTickets = resolveApplicableOrFallbackTickets(graph, currentPageName || project.name)
    const currentSamples = runtime.getSnapshot().samples
    if (candidateTickets.length > 0) {
      const initState = createSwitchingTicketState(candidateTickets[0], graph, sw =>
        resolveEffectiveSwitchClosed(sw, currentSamples, switchOverridesRef.current)
      )
      ticketStateRef.current = initState
      setTicketState(initState)
      applyTicketSwitchStates(graph, initState.switchStates)
    } else {
      ticketStateRef.current = null
      setTicketState(null)
    }

    setTicketDesktopCollapsed(false)
    setTicketMobileExpanded(false)
    ticketOpenRef.current = true
    setTicketOpen(true)
  }, [clearInterlockBanners, handleCloseTicket, playbackOpenRef, handleClosePlayback, runtime, topologySimEnabledRef, fivePreventionEnabledRef, switchOverridesRef, syncedSwitchPointIdsRef, setTopologySimEnabled, setFivePreventionEnabled, topologyGraphRef, activeDrawing.children, project, currentPageName, applyTicketSwitchStates])

  const handleSelectTicket = useCallback(
    (nextTicketId: string) => {
      clearInterlockBanners()
      const graph = topologyGraphRef.current ?? buildTopologyGraph(activeDrawing.children, project)
      const candidates = resolveApplicableOrFallbackTickets(graph, currentPageName || project.name)
      const nextTicket = candidates.find(t => t.id === nextTicketId)
      if (!nextTicket) return
      fivePreventionEnabledRef.current = true
      setFivePreventionEnabled(true)
      const baseSnap = ticketEntrySnapshotRef.current?.prevSwitchOverrides ?? {}
      const currentSamples = runtime.getSnapshot().samples
      const nextState = createSwitchingTicketState(nextTicket, graph, sw =>
        resolveEffectiveSwitchClosed(sw, currentSamples, baseSnap)
      )
      ticketStateRef.current = nextState
      setTicketState(nextState)
      applyTicketSwitchStates(graph, nextState.switchStates)
    },
    [clearInterlockBanners, topologyGraphRef, activeDrawing.children, project, currentPageName, fivePreventionEnabledRef, setFivePreventionEnabled, runtime, applyTicketSwitchStates]
  )

  const handleRestartTicket = useCallback(() => {
    clearInterlockBanners()
    if (!ticketStateRef.current) return
    fivePreventionEnabledRef.current = true
    setFivePreventionEnabled(true)
    const reset = resetSwitchingTicketState(ticketStateRef.current)
    ticketStateRef.current = reset
    setTicketState(reset)
    applyTicketSwitchStates(reset.graph, reset.switchStates)
  }, [clearInterlockBanners, fivePreventionEnabledRef, setFivePreventionEnabled, applyTicketSwitchStates])

  const handleLocateTicketSwitch = useCallback(
    (targetRef: string) => {
      const graph =
        ticketStateRef.current?.graph ??
        topologyGraphRef.current ??
        buildTopologyGraph(activeDrawing.children, project)
      const sw = resolveTicketSwitchMeta(graph, targetRef) ?? graph.switches.get(targetRef)
      if (!sw) {
        message.info({ key: 'dx-ticket-locate', content: `未找到开关「${targetRef}」` })
        return
      }
      const res = boardRef.current?.focusObjectById(
        sw.uuid,
        undefined,
        sw.closedPointId,
        study ? 0.94 : 0.96,
        false
      )
      if (res && res !== 'ready') {
        message.info({ key: 'dx-ticket-locate', content: '目标开关当前不可见' })
      }
      setTicketMobileExpanded(false)
    },
    [topologyGraphRef, activeDrawing.children, project, study, message, boardRef]
  )

  const handleTopologySwitchClick = useCallback(
    (payload: TopologySwitchClickPayload) => {
      if (!payload.pageLink || payload.shiftKey) {
        setSwitchPopover(null)
        toggleTopologySwitch(payload.uuid)
        return
      }
      clearHoverOnPopover()
      setSwitchPopover({
        uuid: payload.uuid,
        name: payload.name,
        anchorLeft: payload.anchorLeft,
        anchorTop: payload.anchorTop,
        anchorRight: payload.anchorRight,
        anchorBottom: payload.anchorBottom,
        pageLink: payload.pageLink
      })
    },
    [toggleTopologySwitch, clearHoverOnPopover]
  )

  const handleStudyModeChange = useCallback(() => {
    clearInterlockBanners()
    if (ticketOpenRef.current) {
      ticketOpenRef.current = false
      setTicketOpen(false)
      ticketEntrySnapshotRef.current = null
      ticketStateRef.current = null
      setTicketState(null)
    }
    if (!topologySimEnabledRef.current) return
    setSwitchPopover(null)
    switchOverridesRef.current = {}
    setSwitchOverrides({})
    clearSyncedSwitchPointOverrides(false)
  }, [
    clearInterlockBanners,
    clearSyncedSwitchPointOverrides,
    setSwitchOverrides,
    switchOverridesRef,
    topologySimEnabledRef
  ])

  const dismissSwitchPopover = useCallback(() => {
    setSwitchPopover(prev => (prev ? null : prev))
  }, [])

  useEffect(() => {
    if (!topologySimSupported) {
      clearInterlockBanners()
      if (playbackOpenRef.current) handleClosePlayback()
      if (ticketOpenRef.current) handleCloseTicket()
    }
  }, [topologySimSupported, clearInterlockBanners, playbackOpenRef, handleClosePlayback, handleCloseTicket])

  useEffect(() => {
    if (!switchPopover) return
    const onPointerDown = (event: PointerEvent) => {
      if (!switchPopoverRef.current?.contains(event.target as Node | null)) setSwitchPopover(null)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [switchPopover])

  useEffect(() => {
    setSwitchPopover(null)
  }, [currentPageId, topologySimSupported])

  useEffect(
    () => () => {
      clearInterlockBanners()
      clearRecordingBuffers()
      if (ticketEntrySnapshotRef.current) restoreTicketEntrySnapshot()
      if (playbackEntrySnapshotRef.current) restorePlaybackEntrySnapshot()
    },
    [
      clearInterlockBanners,
      clearRecordingBuffers,
      playbackEntrySnapshotRef,
      restoreTicketEntrySnapshot,
      restorePlaybackEntrySnapshot
    ]
  )

  return {
    topologySimActive: topo.topologySimActive,
    topologyGraph,
    topologyGraphRef,
    topologyResult: topo.topologyResult,
    topologyResultRef: topo.topologyResultRef,
    fivePreventionEnabled: topo.fivePreventionEnabled,
    hasManualSwitchOps: topo.hasManualSwitchOps,
    interlockBanner: topo.interlockBanner,
    loopConfirmBanner,
    interlockLogs: topo.interlockLogs,
    setInterlockLogs: topo.setInterlockLogs,
    clearInterlockBanners,
    handleTempDisableFivePrevention: topo.handleTempDisableFivePrevention,
    ticketOpen,
    ticketActive: topologySimSupported && ticketOpen,
    ticketState,
    applicableTickets,
    ticketDesktopCollapsed,
    setTicketDesktopCollapsed,
    ticketMobileExpanded,
    setTicketMobileExpanded,
    switchPopover,
    setSwitchPopover,
    switchPopoverRef,
    dismissSwitchPopover,
    playbackOpen: pb.playbackOpen,
    playbackActive: pb.playbackActive,
    playbackSec: pb.playbackSec,
    setPlaybackSec: pb.setPlaybackSec,
    playbackRecording: pb.playbackRecording,
    currentRecordedScripts: pb.currentRecordedScripts,
    latestRecordedId: pb.latestRecordedId,
    settlePlaybackBeforePageSwitch: pb.settlePlaybackBeforePageSwitch,
    handleToggleTopologySim,
    handleToggleFivePrevention: topo.handleToggleFivePrevention,
    handleResetTopologySwitches,
    toggleTopologySwitch,
    handleConfirmLoopClose,
    handleCancelLoopClose,
    handleTogglePlayback: pb.handleTogglePlayback,
    handleClosePlayback,
    handleToggleTicket,
    handleCloseTicket,
    handleSelectTicket,
    handleRestartTicket,
    handleLocateTicketSwitch,
    handleApplyPlaybackFrame: pb.handleApplyPlaybackFrame,
    handleStartPlaybackRecording: pb.handleStartPlaybackRecording,
    handleStopPlaybackRecording: pb.handleStopPlaybackRecording,
    handleTopologySwitchClick,
    handleStudyModeChange
  }
}
