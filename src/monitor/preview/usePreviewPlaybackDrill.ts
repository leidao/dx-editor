import { buildTopologyGraph, type TopologyGraph } from '#core/topology/topologyEnergize'
import type { MessageInstance } from 'antd/es/message/interface'
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useMemo,
  useRef,
  useState
} from 'react'
import type { Drawing, DrawingPage } from '../model'
import {
  createRecordedScript,
  type PlaybackEvaluatedState,
  type PlaybackScript,
  type RecordedSwitchStep
} from '../playback'
import type { MonitorRuntime, OverrideSpec } from '../runtime'
import { resolveEffectiveSwitchClosed, type SwitchPopoverData } from './previewHelpers'

export interface UsePreviewPlaybackDrillParams {
  activeDrawing: Drawing
  pages: DrawingPage[]
  currentPageId: string
  runtime: MonitorRuntime
  topologySimSupported: boolean
  message: MessageInstance
  topologyGraphRef: MutableRefObject<TopologyGraph | null>
  topologySimEnabledRef: MutableRefObject<boolean>
  setTopologySimEnabled: Dispatch<SetStateAction<boolean>>
  switchOverridesRef: MutableRefObject<Record<string, boolean>>
  setSwitchOverrides: Dispatch<SetStateAction<Record<string, boolean>>>
  syncedSwitchPointIdsRef: MutableRefObject<Set<string>>
  setSwitchPopover: Dispatch<SetStateAction<SwitchPopoverData | null>>
  clearInterlockBanners: () => void
  ticketOpenRef: MutableRefObject<boolean>
  handleCloseTicket: () => void
  playbackRecordingRef: MutableRefObject<boolean>
  recordingStartMsRef: MutableRefObject<number>
  recordedStepsRef: MutableRefObject<RecordedSwitchStep[]>
}

export function usePreviewPlaybackDrill({
  activeDrawing,
  pages,
  currentPageId,
  runtime,
  topologySimSupported,
  message,
  topologyGraphRef,
  topologySimEnabledRef,
  setTopologySimEnabled,
  switchOverridesRef,
  setSwitchOverrides,
  syncedSwitchPointIdsRef,
  setSwitchPopover,
  clearInterlockBanners,
  ticketOpenRef,
  handleCloseTicket,
  playbackRecordingRef,
  recordingStartMsRef,
  recordedStepsRef
}: UsePreviewPlaybackDrillParams) {
  const { project } = activeDrawing
  const [playbackOpen, setPlaybackOpen] = useState(false)
  const playbackOpenRef = useRef(false)
  playbackOpenRef.current = playbackOpen
  const [playbackSec, setPlaybackSec] = useState(0)
  const [playbackRecording, setPlaybackRecording] = useState(false)
  playbackRecordingRef.current = playbackRecording
  const [recordedScriptsByPage, setRecordedScriptsByPage] = useState<Record<string, PlaybackScript[]>>({})
  const [latestRecordedId, setLatestRecordedId] = useState<string | undefined>()
  const recordedSeqRef = useRef(0)
  const recordingInitialSwitchesRef = useRef<Record<string, boolean>>({})
  const playbackEntrySnapshotRef = useRef<{
    prevTopologyEnabled: boolean
    prevSwitchOverrides: Record<string, boolean>
    prevSyncedSwitchPointIds: Set<string>
    prevRuntimeOverrides: Record<string, OverrideSpec>
  } | null>(null)

  const playbackSwitchPointMap = useMemo(() => {
    if (!playbackOpen) return new Map<string, string>()
    const validPtIds = new Set(project.points.map(p => p.id))
    const map = new Map<string, string>()
    for (const p of pages) {
      const g = buildTopologyGraph(p.children, project)
      for (const sw of g.switches.values()) {
        if (sw.closedPointId && validPtIds.has(sw.closedPointId)) map.set(sw.uuid, sw.closedPointId)
      }
    }
    return map
  }, [playbackOpen, pages, project])

  const clearRecordingBuffers = useCallback(() => {
    playbackRecordingRef.current = false
    setPlaybackRecording(false)
    recordingStartMsRef.current = 0
    recordingInitialSwitchesRef.current = {}
    recordedStepsRef.current = []
  }, [playbackRecordingRef, recordingStartMsRef, recordedStepsRef])

  const restorePlaybackEntrySnapshot = useCallback(() => {
    clearRecordingBuffers()
    setLatestRecordedId(undefined)
    const snap = playbackEntrySnapshotRef.current
    if (!snap) return
    playbackEntrySnapshotRef.current = null
    setPlaybackSec(0)
    topologySimEnabledRef.current = snap.prevTopologyEnabled
    setTopologySimEnabled(snap.prevTopologyEnabled)
    switchOverridesRef.current = { ...snap.prevSwitchOverrides }
    setSwitchOverrides({ ...snap.prevSwitchOverrides })
    syncedSwitchPointIdsRef.current = new Set(snap.prevSyncedSwitchPointIds)
    runtime.setBatchOverrides(snap.prevRuntimeOverrides)
  }, [
    clearRecordingBuffers,
    runtime,
    setSwitchOverrides,
    setTopologySimEnabled,
    switchOverridesRef,
    syncedSwitchPointIdsRef,
    topologySimEnabledRef
  ])

  const handleClosePlayback = useCallback(() => {
    if (!playbackOpenRef.current) {
      if (playbackRecordingRef.current) clearRecordingBuffers()
      return
    }
    playbackOpenRef.current = false
    setPlaybackOpen(false)
    restorePlaybackEntrySnapshot()
  }, [playbackRecordingRef, clearRecordingBuffers, restorePlaybackEntrySnapshot])

  const settlePlaybackBeforePageSwitch = useCallback(() => {
    clearInterlockBanners()
    if (ticketOpenRef.current) handleCloseTicket()
    if (playbackOpenRef.current) handleClosePlayback()
    else if (playbackRecordingRef.current) clearRecordingBuffers()
    setLatestRecordedId(undefined)
  }, [
    clearInterlockBanners,
    ticketOpenRef,
    handleCloseTicket,
    handleClosePlayback,
    playbackRecordingRef,
    clearRecordingBuffers
  ])

  const handleTogglePlayback = useCallback(() => {
    setSwitchPopover(null)
    clearInterlockBanners()
    if (playbackOpenRef.current) {
      handleClosePlayback()
      return
    }
    if (ticketOpenRef.current) handleCloseTicket()
    const currentRuntimeOverrides = runtime.getSnapshot().overrides
    const prevRuntimeOverrides: Record<string, OverrideSpec> = {}
    for (const [k, sampleVal] of Object.entries(currentRuntimeOverrides)) {
      prevRuntimeOverrides[k] = { value: sampleVal.value, quality: sampleVal.quality }
    }
    playbackEntrySnapshotRef.current = {
      prevTopologyEnabled: topologySimEnabledRef.current,
      prevSwitchOverrides: { ...switchOverridesRef.current },
      prevSyncedSwitchPointIds: new Set(syncedSwitchPointIdsRef.current),
      prevRuntimeOverrides
    }
    setPlaybackSec(0)
    playbackOpenRef.current = true
    setPlaybackOpen(true)
  }, [
    setSwitchPopover,
    clearInterlockBanners,
    handleClosePlayback,
    ticketOpenRef,
    handleCloseTicket,
    runtime,
    topologySimEnabledRef,
    switchOverridesRef,
    syncedSwitchPointIdsRef
  ])

  const handleApplyPlaybackFrame = useCallback(
    (evaluated: PlaybackEvaluatedState, requiresTopologySim: boolean) => {
      if (requiresTopologySim && !topologySimEnabledRef.current) {
        topologySimEnabledRef.current = true
        setTopologySimEnabled(true)
      }
      const nextSwitches = { ...evaluated.switches }
      switchOverridesRef.current = nextSwitches
      setSwitchOverrides(nextSwitches)
      const nextPoints: Record<string, OverrideSpec> = { ...evaluated.points }
      for (const [swId, closed] of Object.entries(nextSwitches)) {
        const ptId = playbackSwitchPointMap.get(swId)
        if (ptId && !Object.hasOwn(nextPoints, ptId)) {
          nextPoints[ptId] = { value: closed, quality: 'good' }
        }
      }
      runtime.setBatchOverrides(nextPoints)
    },
    [
      playbackSwitchPointMap,
      runtime,
      setSwitchOverrides,
      setTopologySimEnabled,
      switchOverridesRef,
      topologySimEnabledRef
    ]
  )

  const handleStartPlaybackRecording = useCallback(() => {
    setSwitchPopover(null)
    if (!topologySimEnabledRef.current) {
      topologySimEnabledRef.current = true
      setTopologySimEnabled(true)
    }
    const currentGraph =
      topologyGraphRef.current ?? buildTopologyGraph(activeDrawing.children, project)
    const currentSamples = runtime.getSnapshot().samples
    const initSwitches: Record<string, boolean> = {}
    for (const sw of currentGraph.switches.values()) {
      initSwitches[sw.uuid] = resolveEffectiveSwitchClosed(
        sw,
        currentSamples,
        switchOverridesRef.current
      )
    }
    recordingInitialSwitchesRef.current = initSwitches
    recordedStepsRef.current = []
    recordingStartMsRef.current = performance.now()
    playbackRecordingRef.current = true
    setPlaybackRecording(true)
    message.info({
      key: 'dx-pb-rec',
      content: '已开始录制，请在画布上点击开关执行分合操作',
      duration: 1.8
    })
  }, [
    setSwitchPopover,
    topologySimEnabledRef,
    setTopologySimEnabled,
    topologyGraphRef,
    activeDrawing.children,
    project,
    runtime,
    switchOverridesRef,
    recordedStepsRef,
    recordingStartMsRef,
    playbackRecordingRef,
    message
  ])

  const handleStopPlaybackRecording = useCallback(() => {
    playbackRecordingRef.current = false
    setPlaybackRecording(false)
    const seqNum = recordedSeqRef.current + 1
    const result = createRecordedScript(
      `手操录制剧本 #${seqNum}`,
      recordingInitialSwitchesRef.current,
      recordedStepsRef.current
    )
    recordedStepsRef.current = []
    if (!result.ok) {
      message.info({ key: 'dx-pb-rec', content: '未记录到开关操作', duration: 2 })
      return
    }
    recordedSeqRef.current = seqNum
    const customId = `recorded-switch-playback-${seqNum}`
    const createdScript: PlaybackScript = { ...result.script, id: customId }
    setRecordedScriptsByPage(prev => ({
      ...prev,
      [currentPageId]: [...(prev[currentPageId] ?? []), createdScript]
    }))
    setLatestRecordedId(customId)
    message.success({
      key: 'dx-pb-rec',
      content: `已生成录制剧本（${result.stepCount} 步开关操作）`,
      duration: 2
    })
  }, [playbackRecordingRef, recordedStepsRef, currentPageId, message])

  const currentRecordedScripts = useMemo(
    () => recordedScriptsByPage[currentPageId] ?? [],
    [recordedScriptsByPage, currentPageId]
  )

  return {
    playbackOpen,
    playbackOpenRef,
    playbackActive: topologySimSupported && playbackOpen,
    playbackSec,
    setPlaybackSec,
    playbackRecording,
    currentRecordedScripts,
    latestRecordedId,
    playbackEntrySnapshotRef,
    clearRecordingBuffers,
    restorePlaybackEntrySnapshot,
    handleClosePlayback,
    settlePlaybackBeforePageSwitch,
    handleTogglePlayback,
    handleApplyPlaybackFrame,
    handleStartPlaybackRecording,
    handleStopPlaybackRecording
  }
}
