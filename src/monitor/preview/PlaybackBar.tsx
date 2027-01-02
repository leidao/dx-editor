import {
  CaretRightOutlined,
  CloseOutlined,
  PauseOutlined,
  StepBackwardOutlined,
  StepForwardOutlined,
  UnorderedListOutlined
} from '@ant-design/icons'
import { Select } from 'antd'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getSharedAnimationScheduler } from '@dx/canvas'
import type { Drawing } from '../model'
import { getActiveDrawingPage } from '../pages'
import {
  buildAutoSwitchDemoScript,
  buildDefaultPlaybackScript,
  evaluatePlaybackAt,
  type PlaybackEvaluatedState,
  type PlaybackScript
} from '../playback'
import { buildTopologyGraph } from '#core/topology/topologyEnergize'
import './playbackBar.scss'

export type PlaybackSpeed = 0.5 | 1 | 2
const SPEED_STEPS: readonly PlaybackSpeed[] = [0.5, 1, 2]
let nextPlaybackTrackSeq = 0

function scriptContainsSwitchControl(script: PlaybackScript): boolean {
  if (Object.keys(script.initialSwitches).length > 0) return true
  return script.events.some(ev => ev.actions.some(act => act.kind === 'switch'))
}

function formatSecFixed(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0
  return safe.toFixed(1).padStart(4, '0')
}

export type PlaybackBarProps = {
  drawing: Drawing
  isRecording: boolean
  recordedScripts: readonly PlaybackScript[]
  latestRecordedId?: string
  onApplyFrame: (state: PlaybackEvaluatedState, requiresTopologySim: boolean) => void
  onTimeChange: (sec: number) => void
  onStartRecording: () => void
  onStopRecording: () => void
  onClose: () => void
}

export default function PlaybackBar({
  drawing,
  isRecording,
  recordedScripts,
  latestRecordedId,
  onApplyFrame,
  onTimeChange,
  onStartRecording,
  onStopRecording,
  onClose
}: PlaybackBarProps) {
  const builtinScripts = useMemo(() => {
    const primary = buildDefaultPlaybackScript(drawing)
    const activePage = getActiveDrawingPage(drawing)
    const graph = buildTopologyGraph(activePage.children, drawing.project)
    const autoDemo = buildAutoSwitchDemoScript(graph, activePage.name || drawing.project.name)
    if (autoDemo.id !== primary.id && graph.switches.size > 0) {
      return [primary, autoDemo]
    }
    return [primary]
  }, [drawing])

  const allScripts = useMemo(
    () => [...builtinScripts, ...recordedScripts],
    [builtinScripts, recordedScripts]
  )

  const scriptOptions = useMemo(
    () => allScripts.map(s => ({ value: s.id, label: s.name })),
    [allScripts]
  )

  const [selectedScriptId, setSelectedScriptId] = useState<string>(() => builtinScripts[0].id)
  const [currentSec, setCurrentSec] = useState<number>(0)
  const currentSecRef = useRef<number>(0)
  const trackIdRef = useRef<string>('')
  if (!trackIdRef.current) trackIdRef.current = `playback-timeline-${++nextPlaybackTrackSeq}`
  const [isPlaying, setIsPlaying] = useState<boolean>(false)
  const [speed, setSpeed] = useState<PlaybackSpeed>(1)
  const speedRef = useRef<PlaybackSpeed>(1)
  speedRef.current = speed
  const [activeEventIndex, setActiveEventIndex] = useState<number>(0)
  const appliedEventIndexRef = useRef<number>(-999)
  const [logOpen, setLogOpen] = useState<boolean>(false)
  const [mobileMoreOpen, setMobileMoreOpen] = useState<boolean>(false)

  const activeScript = useMemo(
    () => allScripts.find(s => s.id === selectedScriptId) ?? allScripts[0],
    [allScripts, selectedScriptId]
  )

  const hasSwitchControl = useMemo(
    () => scriptContainsSwitchControl(activeScript),
    [activeScript]
  )

  const applyAtTime = useCallback(
    (script: PlaybackScript, targetSec: number) => {
      const clamped = Math.max(0, Math.min(script.durationSec, targetSec))
      currentSecRef.current = clamped
      setCurrentSec(clamped)
      onTimeChange(clamped)
      const evaluated = evaluatePlaybackAt(script, clamped)
      appliedEventIndexRef.current = evaluated.activeEventIndex
      setActiveEventIndex(evaluated.activeEventIndex)
      onApplyFrame(evaluated, scriptContainsSwitchControl(script))
    },
    [onApplyFrame, onTimeChange]
  )

  // 新录制完成时自动切到新录制剧本并归零到起点
  useEffect(() => {
    if (!latestRecordedId) return
    const target = recordedScripts.find(s => s.id === latestRecordedId)
    if (!target) return
    setIsPlaying(false)
    setSelectedScriptId(target.id)
    applyAtTime(target, 0)
  }, [latestRecordedId, recordedScripts, applyAtTime])

  // 首次挂载或切换工程时初始化应用 t=0 帧
  const initializedScriptIdRef = useRef<string>('')
  useEffect(() => {
    if (initializedScriptIdRef.current === activeScript.id) return
    initializedScriptIdRef.current = activeScript.id
    applyAtTime(activeScript, 0)
  }, [activeScript, applyAtTime])

  // 统一委托 AnimationScheduler 单 rAF 时钟：仅跨越事件节点时才执行 applyPlaybackFrame，空帧 0 刷新 runtime
  useEffect(() => {
    if (!isPlaying || isRecording) return
    const scheduler = getSharedAnimationScheduler()
    const remove = scheduler.addTrack({
      id: trackIdRef.current,
      targetFps: 60,
      layer: 'base',
      respectReducedMotion: false,
      tick: (_now, dtMs) => {
        const dtSec = Math.max(0, dtMs / 1000) * speedRef.current
        const nextSec = Math.min(activeScript.durationSec, currentSecRef.current + dtSec)
        currentSecRef.current = nextSec
        setCurrentSec(nextSec)
        onTimeChange(nextSec)

        let nextEvIdx = -1
        const cutoff = nextSec + 1e-6
        for (let i = 0; i < activeScript.events.length; i++) {
          if (activeScript.events[i].tSec <= cutoff) {
            nextEvIdx = i
          } else {
            break
          }
        }

        if (nextEvIdx !== appliedEventIndexRef.current) {
          const evaluated = evaluatePlaybackAt(activeScript, nextSec)
          appliedEventIndexRef.current = evaluated.activeEventIndex
          setActiveEventIndex(evaluated.activeEventIndex)
          onApplyFrame(evaluated, hasSwitchControl)
        }

        if (nextSec >= activeScript.durationSec - 1e-6) {
          setIsPlaying(false)
          return false
        }
        return true
      }
    })
    return () => {
      remove()
    }
  }, [isPlaying, isRecording, activeScript, hasSwitchControl, onApplyFrame, onTimeChange])

  const handleTogglePlay = () => {
    if (isRecording) return
    if (!isPlaying && currentSecRef.current >= activeScript.durationSec - 1e-4) {
      applyAtTime(activeScript, 0)
    }
    setIsPlaying(prev => !prev)
  }

  const handleStepPrev = () => {
    if (isRecording) return
    setIsPlaying(false)
    const cur = currentSecRef.current
    let target = 0
    for (let i = activeScript.events.length - 1; i >= 0; i--) {
      if (activeScript.events[i].tSec < cur - 0.05) {
        target = activeScript.events[i].tSec
        break
      }
    }
    applyAtTime(activeScript, target)
  }

  const handleStepNext = () => {
    if (isRecording) return
    setIsPlaying(false)
    const cur = currentSecRef.current
    let target = activeScript.durationSec
    for (let i = 0; i < activeScript.events.length; i++) {
      if (activeScript.events[i].tSec > cur + 0.05) {
        target = activeScript.events[i].tSec
        break
      }
    }
    applyAtTime(activeScript, target)
  }

  const handleCycleSpeed = () => {
    const idx = SPEED_STEPS.indexOf(speed)
    const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length]
    setSpeed(next)
  }

  const handleSelectScript = (nextId: string) => {
    const nextScript = allScripts.find(s => s.id === nextId)
    if (!nextScript) return
    setIsPlaying(false)
    setSelectedScriptId(nextScript.id)
    initializedScriptIdRef.current = nextScript.id
    applyAtTime(nextScript, 0)
  }

  const handleToggleRecord = () => {
    if (isRecording) {
      onStopRecording()
    } else {
      setIsPlaying(false)
      setLogOpen(false)
      onStartRecording()
    }
  }

  const duration = Math.max(0.1, activeScript.durationSec)

  return (
    <div
      className="dx-playback-wrap"
      data-testid="playback-bar"
      role="region"
      aria-label="历史故障时间轴回放"
    >
      {logOpen && (
        <div
          className="dx-playback-log-drawer"
          data-testid="playback-log-drawer"
          role="dialog"
          aria-label="故障回放事件日志"
        >
          <div className="dx-playback-log-head">
            <strong title={activeScript.name}>{activeScript.name}</strong>
            <span>共 {activeScript.events.length} 步</span>
          </div>
          <div className="dx-playback-log-list">
            {activeScript.events.map((ev, idx) => {
              const active = idx === activeEventIndex
              return (
                <button
                  key={ev.id}
                  type="button"
                  data-testid={`playback-log-item-${idx}`}
                  aria-current={active ? 'step' : undefined}
                  className={`dx-playback-log-item${active ? ' is-active' : ''}`}
                  title={ev.detail ? `T+${ev.tSec}s · ${ev.title}：${ev.detail}` : `T+${ev.tSec}s · ${ev.title}`}
                  onClick={() => {
                    if (isRecording) return
                    setIsPlaying(false)
                    applyAtTime(activeScript, ev.tSec)
                  }}
                >
                  <span className="dx-pb-log-time">T+{ev.tSec}s</span>
                  <span className="dx-pb-log-title" title={ev.title}>
                    {ev.title}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {mobileMoreOpen && (
        <div
          className="dx-playback-mobile-popover"
          data-testid="playback-mobile-popover"
          role="group"
          aria-label="剧本与录制菜单"
        >
          <div className="dx-playback-mobile-field">
            <label htmlFor="dx-playback-mobile-script">回放剧本</label>
            <Select
              id="dx-playback-mobile-script"
              className="dx-playback-script-select"
              aria-label="移动端切换回放剧本"
              placement="topRight"
              popupMatchSelectWidth={false}
              disabled={isRecording}
              value={activeScript.id}
              options={scriptOptions}
              onChange={val => {
                handleSelectScript(val)
                setMobileMoreOpen(false)
              }}
            />
          </div>
          <button
            type="button"
            className={`dx-pb-btn is-record${isRecording ? ' is-recording' : ''}`}
            aria-pressed={isRecording}
            onClick={() => {
              handleToggleRecord()
              setMobileMoreOpen(false)
            }}
          >
            <span className="dx-pb-rec-dot" aria-hidden="true" />
            <span>{isRecording ? '停止录制' : '录制手操开关'}</span>
          </button>
        </div>
      )}

      <div className="dx-playback-bar">
        <div className="dx-playback-controls-left">
          <button
            type="button"
            className="dx-pb-btn"
            data-testid="playback-prev-btn"
            aria-label="上一步"
            title="跳至上一故障事件节点"
            disabled={isRecording}
            onClick={handleStepPrev}
          >
            <StepBackwardOutlined aria-hidden />
          </button>
          <button
            type="button"
            className="dx-pb-btn is-primary"
            data-testid="playback-play-btn"
            aria-label={isPlaying ? '暂停回放' : '播放回放'}
            title={isPlaying ? '暂停回放' : '自动播放故障时间轴'}
            disabled={isRecording}
            onClick={handleTogglePlay}
          >
            {isPlaying ? <PauseOutlined aria-hidden /> : <CaretRightOutlined aria-hidden />}
          </button>
          <button
            type="button"
            className="dx-pb-btn"
            data-testid="playback-next-btn"
            aria-label="下一步"
            title="跳至下一故障事件节点"
            disabled={isRecording}
            onClick={handleStepNext}
          >
            <StepForwardOutlined aria-hidden />
          </button>
          <button
            type="button"
            className="dx-pb-btn is-speed"
            data-testid="playback-speed-btn"
            aria-label="切换回放倍速"
            title={`当前回放倍速 ${speed}×（点击循环切换 0.5× / 1× / 2×）`}
            disabled={isRecording}
            onClick={handleCycleSpeed}
          >
            {speed}×
          </button>
        </div>

        <div className="dx-playback-timeline">
          <div className="dx-playback-track-box">
            <input
              type="range"
              className="dx-playback-range"
              data-testid="playback-slider"
              aria-label="回放时间轴"
              min={0}
              max={duration}
              step={0.1}
              disabled={isRecording}
              value={Math.min(duration, currentSec)}
              onChange={e => {
                setIsPlaying(false)
                applyAtTime(activeScript, Number(e.target.value))
              }}
            />
            <div className="dx-playback-milestones">
              {activeScript.events.map((ev, idx) => {
                const pct = Math.max(0, Math.min(100, (ev.tSec / duration) * 100))
                const active = idx === activeEventIndex
                return (
                  <button
                    key={ev.id}
                    type="button"
                    data-testid={`playback-milestone-${idx}`}
                    aria-label={`跳至 T+${ev.tSec}s ${ev.title}`}
                    title={`T+${ev.tSec}s · ${ev.title}`}
                    disabled={isRecording}
                    className={`dx-playback-dot is-${ev.category}${active ? ' is-active' : ''}`}
                    style={{ left: `${pct}%` }}
                    onClick={() => {
                      setIsPlaying(false)
                      applyAtTime(activeScript, ev.tSec)
                    }}
                  />
                )
              })}
            </div>
          </div>
          <output className="dx-playback-time" data-testid="playback-time-readout">
            {formatSecFixed(currentSec)} / {formatSecFixed(duration)}s
          </output>
        </div>

        <div className="dx-playback-controls-right">
          <Select
            className="dx-playback-script-select"
            data-testid="playback-script-select"
            data-value={activeScript.id}
            aria-label="切换回放剧本"
            title={activeScript.name}
            placement="topRight"
            popupMatchSelectWidth={false}
            disabled={isRecording}
            value={activeScript.id}
            options={scriptOptions}
            onChange={val => handleSelectScript(val)}
          />

          <button
            type="button"
            className={`dx-pb-btn is-record${isRecording ? ' is-recording' : ''}`}
            data-testid="playback-record-btn"
            aria-pressed={isRecording}
            aria-label={isRecording ? '停止录制' : '录制开关操作'}
            title={
              isRecording
                ? '正在录制画布开关手操序列，点击停止并生成回放剧本'
                : '录制画布手操开关序列为可重放剧本'
            }
            onClick={handleToggleRecord}
          >
            <span className="dx-pb-rec-dot" aria-hidden="true" />
            <span>{isRecording ? '停止' : '录制'}</span>
          </button>

          <button
            type="button"
            className={`dx-pb-btn is-log${logOpen ? ' is-open' : ''}`}
            data-testid="playback-log-toggle"
            aria-expanded={logOpen}
            aria-label="事件日志"
            title={logOpen ? '收起故障事件日志' : '展开故障事件日志'}
            onClick={() => setLogOpen(prev => !prev)}
          >
            <UnorderedListOutlined aria-hidden />
            <span>日志 {activeScript.events.length}</span>
          </button>

          <button
            type="button"
            className="dx-pb-btn is-close"
            data-testid="playback-close-btn"
            aria-label="关闭回放"
            title="退出回放并还原进入前运行态"
            onClick={onClose}
          >
            <CloseOutlined aria-hidden />
          </button>
        </div>

        <div className="dx-playback-mobile-actions">
          <button
            type="button"
            className={`dx-pb-btn is-record${isRecording ? ' is-recording' : ''}`}
            data-testid="playback-mobile-more-btn"
            aria-expanded={mobileMoreOpen}
            aria-label="剧本与录制"
            onClick={() => {
              setLogOpen(false)
              setMobileMoreOpen(prev => !prev)
            }}
          >
            {isRecording ? <span className="dx-pb-rec-dot" aria-hidden="true" /> : null}
            <span>{isRecording ? '录制中' : '剧本'}</span>
          </button>
          <button
            type="button"
            className={`dx-pb-btn is-log${logOpen ? ' is-open' : ''}`}
            data-testid="playback-mobile-log-btn"
            aria-expanded={logOpen}
            aria-label="移动端事件日志"
            onClick={() => {
              setMobileMoreOpen(false)
              setLogOpen(prev => !prev)
            }}
          >
            <span>日志 {activeScript.events.length}</span>
          </button>
          <button
            type="button"
            className="dx-pb-btn is-close"
            aria-label="关闭回放"
            onClick={onClose}
          >
            <CloseOutlined aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}
