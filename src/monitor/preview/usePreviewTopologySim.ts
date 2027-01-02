import type { SwitchInterlockResult } from '#core/interlock/interlockEngine'
import {
  buildTopologyGraph,
  evaluateEnergization,
  isTopologyTargetEnergized,
  type TopologyGraph,
  type TopologySwitchMeta
} from '#core/topology/topologyEnergize'
import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Drawing, RuntimeSnapshot } from '../model'
import type { RecordedSwitchStep } from '../playback'
import type { MonitorRuntime, OverrideSpec } from '../runtime'
import type { InterlockLogEntry } from './Events'
import {
  INTERLOCK_BANNER_DURATION_MS,
  INTERLOCK_LOG_LIMIT,
  type InterlockBlockBannerData,
  type LoopConfirmBannerData,
  resolveEffectiveSwitchClosed
} from './previewHelpers'

export interface UsePreviewTopologySimParams {
  activeDrawing: Drawing
  runtime: MonitorRuntime
  live: RuntimeSnapshot
  topologySimSupported: boolean
  playbackRecordingRef: MutableRefObject<boolean>
  recordingStartMsRef: MutableRefObject<number>
  recordedStepsRef: MutableRefObject<RecordedSwitchStep[]>
}

export function usePreviewTopologySim({
  activeDrawing,
  runtime,
  live,
  topologySimSupported,
  playbackRecordingRef,
  recordingStartMsRef,
  recordedStepsRef
}: UsePreviewTopologySimParams) {
  const { project } = activeDrawing
  const [topologySimEnabled, setTopologySimEnabled] = useState(false)
  const topologySimEnabledRef = useRef(false)
  topologySimEnabledRef.current = topologySimEnabled
  const [fivePreventionEnabled, setFivePreventionEnabled] = useState(true)
  const fivePreventionEnabledRef = useRef(true)
  fivePreventionEnabledRef.current = fivePreventionEnabled
  const [switchOverrides, setSwitchOverrides] = useState<Record<string, boolean>>({})
  const switchOverridesRef = useRef(switchOverrides)
  switchOverridesRef.current = switchOverrides
  const syncedSwitchPointIdsRef = useRef<Set<string>>(new Set())
  const [interlockBanner, setInterlockBanner] = useState<InterlockBlockBannerData | null>(null)
  const interlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [loopConfirmBanner, setLoopConfirmBanner] = useState<LoopConfirmBannerData | null>(null)
  const [interlockLogs, setInterlockLogs] = useState<InterlockLogEntry[]>([])
  const interlockLogSeqRef = useRef(0)

  const topologySimActive = topologySimSupported && topologySimEnabled
  const topologyGraph = useMemo(
    () => (topologySimActive ? buildTopologyGraph(activeDrawing.children, project) : null),
    [topologySimActive, activeDrawing.children, project]
  )
  const topologyGraphRef = useRef(topologyGraph)
  topologyGraphRef.current = topologyGraph

  const topologySwitchSig = useMemo(() => {
    if (!topologyGraph) return ''
    const list = topologyGraph._csr.switchList
    let sig = ''
    for (let i = 0; i < list.length; i++) {
      sig += resolveEffectiveSwitchClosed(list[i], live.samples, switchOverrides) ? '1' : '0'
    }
    return sig
  }, [topologyGraph, live.samples, switchOverrides])

  const topologyResult = useMemo(() => {
    if (!topologyGraph) return null
    void topologySwitchSig
    const currentSamples = runtime.getSnapshot().samples
    const currentLocal = switchOverridesRef.current
    return evaluateEnergization(topologyGraph, sw =>
      resolveEffectiveSwitchClosed(sw, currentSamples, currentLocal)
    )
  }, [topologyGraph, topologySwitchSig, runtime])
  const topologyResultRef = useRef(topologyResult)
  topologyResultRef.current = topologyResult

  useEffect(() => {
    if (!topologySimActive || !topologyGraph || !topologyResult) {
      runtime.setTopologyEvaluator(undefined)
      return
    }
    runtime.setTopologyEvaluator(id => isTopologyTargetEnergized(topologyGraph, topologyResult, id))
  }, [topologySimActive, topologyGraph, topologyResult, runtime])

  const hasManualSwitchOps = useMemo(() => {
    if (!topologySimActive || !topologyGraph) return false
    if (Object.keys(switchOverrides).length > 0) return true
    for (const sw of topologyGraph.switches.values()) {
      if (sw.closedPointId && Object.hasOwn(live.overrides, sw.closedPointId)) return true
    }
    return false
  }, [topologySimActive, topologyGraph, switchOverrides, live.overrides])

  const clearSyncedSwitchPointOverrides = useCallback(
    (includeAllGraphSwitchOverrides: boolean) => {
      const toClear = new Set<string>(syncedSwitchPointIdsRef.current)
      if (includeAllGraphSwitchOverrides && topologyGraphRef.current) {
        const snapOverrides = runtime.getSnapshot().overrides
        for (const sw of topologyGraphRef.current.switches.values()) {
          if (sw.closedPointId && Object.hasOwn(snapOverrides, sw.closedPointId)) {
            toClear.add(sw.closedPointId)
          }
        }
      }
      syncedSwitchPointIdsRef.current.clear()
      for (const ptId of toClear) runtime.clearOverride(ptId)
    },
    [runtime]
  )

  const clearInterlockBanners = useCallback(() => {
    if (interlockTimerRef.current !== null) {
      clearTimeout(interlockTimerRef.current)
      interlockTimerRef.current = null
    }
    setInterlockBanner(null)
    setLoopConfirmBanner(null)
  }, [])

  const showInterlockBlockBanner = useCallback(
    (result: SwitchInterlockResult, sw: TopologySwitchMeta) => {
      if (interlockTimerRef.current !== null) clearTimeout(interlockTimerRef.current)
      setLoopConfirmBanner(null)
      setInterlockBanner({
        ruleName: result.ruleName ?? '电气五防闭锁',
        message: result.message ?? `触发电气五防闭锁，禁止操作「${sw.name}」！`,
        suggestion: result.suggestion ?? '请先核对关联断路器与接地刀闸状态后再操作。',
        switchUuid: sw.uuid,
        switchName: sw.name
      })
      interlockTimerRef.current = setTimeout(() => {
        interlockTimerRef.current = null
        setInterlockBanner(null)
      }, INTERLOCK_BANNER_DURATION_MS)
    },
    []
  )

  const appendInterlockLog = useCallback((entry: Omit<InterlockLogEntry, 'id' | 'at'>) => {
    const nextEntry: InterlockLogEntry = {
      ...entry,
      id: `ilog-${++interlockLogSeqRef.current}`,
      at: Date.now()
    }
    setInterlockLogs(prev => [nextEntry, ...prev].slice(0, INTERLOCK_LOG_LIMIT))
  }, [])

  const applyTicketSwitchStates = useCallback(
    (graph: TopologyGraph, nextStates: Readonly<Record<string, boolean>>) => {
      const nextLocal = { ...nextStates }
      switchOverridesRef.current = nextLocal
      setSwitchOverrides(nextLocal)
      const batchPointOverrides: Record<string, OverrideSpec | undefined> = {}
      let hasPointUpdates = false
      for (const sw of graph._csr.switchList) {
        if (sw.closedPointId && Object.hasOwn(nextStates, sw.uuid)) {
          syncedSwitchPointIdsRef.current.add(sw.closedPointId)
          batchPointOverrides[sw.closedPointId] = {
            value: Boolean(nextStates[sw.uuid]),
            quality: 'good'
          }
          hasPointUpdates = true
        }
      }
      if (hasPointUpdates) runtime.setBatchOverrides(batchPointOverrides, { merge: true })
    },
    [runtime]
  )

  const handleToggleFivePrevention = useCallback(() => {
    setFivePreventionEnabled(prev => {
      const next = !prev
      fivePreventionEnabledRef.current = next
      if (!next) clearInterlockBanners()
      return next
    })
  }, [clearInterlockBanners])

  const handleTempDisableFivePrevention = useCallback(() => {
    fivePreventionEnabledRef.current = false
    setFivePreventionEnabled(false)
    clearInterlockBanners()
  }, [clearInterlockBanners])

  const executeRawSwitchToggle = useCallback(
    (sw: TopologySwitchMeta, nextClosed: boolean) => {
      const nextLocal = { ...switchOverridesRef.current, [sw.uuid]: nextClosed }
      switchOverridesRef.current = nextLocal
      setSwitchOverrides(nextLocal)
      if (sw.closedPointId) {
        syncedSwitchPointIdsRef.current.add(sw.closedPointId)
        runtime.override(sw.closedPointId, nextClosed)
      }
      if (playbackRecordingRef.current) {
        const rawSec = Math.max(
          0.1,
          Math.round(((performance.now() - recordingStartMsRef.current) / 1000) * 10) / 10
        )
        const prevStep = recordedStepsRef.current[recordedStepsRef.current.length - 1]
        const monotonicSec = prevStep
          ? Math.max(rawSec, Math.round((prevStep.tSec + 0.2) * 10) / 10)
          : rawSec
        recordedStepsRef.current.push({
          tSec: monotonicSec,
          switchId: sw.uuid,
          closed: nextClosed,
          switchName: sw.name,
          pointId: sw.closedPointId
        })
      }
    },
    [runtime, playbackRecordingRef, recordingStartMsRef, recordedStepsRef]
  )

  return {
    topologySimEnabled,
    setTopologySimEnabled,
    topologySimEnabledRef,
    topologySimActive,
    topologyGraph,
    topologyGraphRef,
    topologyResult,
    topologyResultRef,
    fivePreventionEnabled,
    setFivePreventionEnabled,
    fivePreventionEnabledRef,
    switchOverrides,
    setSwitchOverrides,
    switchOverridesRef,
    syncedSwitchPointIdsRef,
    hasManualSwitchOps,
    interlockBanner,
    setInterlockBanner,
    interlockTimerRef,
    loopConfirmBanner,
    setLoopConfirmBanner,
    interlockLogs,
    setInterlockLogs,
    clearSyncedSwitchPointOverrides,
    clearInterlockBanners,
    showInterlockBlockBanner,
    appendInterlockLog,
    applyTicketSwitchStates,
    handleToggleFivePrevention,
    handleTempDisableFivePrevention,
    executeRawSwitchToggle
  }
}
