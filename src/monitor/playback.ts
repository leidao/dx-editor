import {
  feeders as chengjiangFeeders,
  frame as chengjiangFrame,
  isChengjiang
} from './chengjiang/plant'
import type { Drawing, Quality, Scalar } from './model'
import { getActiveDrawingPage, getAllDrawingPages } from './pages'
import type { OverrideSpec } from './runtime'
import {
  buildTopologyGraph,
  type TopologyGraph,
  type TopologySwitchMeta
} from '#core/topology/topologyEnergize'

export const PLAYBACK_SCRIPT_FORMAT = 'dx-playback-script' as const
export const PLAYBACK_SCRIPT_VERSION = 1 as const

export const MAX_PLAYBACK_EVENTS = 200
export const MAX_PLAYBACK_DURATION_SEC = 3600
export const MAX_PLAYBACK_TITLE_LENGTH = 80
export const MAX_PLAYBACK_DETAIL_LENGTH = 240
export const MAX_PLAYBACK_JSON_BYTES = 256 * 1024
export const MAX_ACTIONS_PER_EVENT = 128

export const PLAYBACK_CATEGORIES = [
  'normal',
  'fault',
  'trip',
  'bzt',
  'transfer',
  'recovery',
  'manual'
] as const

export type PlaybackCategory = (typeof PLAYBACK_CATEGORIES)[number]

/**
 * 确定性开关动作（严禁 toggle 相对翻转，确保任意顺序反复 seek 100% 幂等零漂移）。
 */
export type PlaybackSwitchAction = {
  kind: 'switch'
  switchId: string
  closed: boolean
}

export type PlaybackPointAction = {
  kind: 'point'
  pointId: string
  value: Scalar | null
  quality?: Quality
}

export type PlaybackAction = PlaybackSwitchAction | PlaybackPointAction

export type PlaybackEvent = {
  id: string
  /** 事件触发秒数（0 <= tSec <= 3600，剧本内单调不减） */
  tSec: number
  /** 事件简题（<= 80 字，无控制字符） */
  title: string
  category: PlaybackCategory
  detail?: string
  actions: PlaybackAction[]
}

export type PlaybackScript = {
  id: string
  name: string
  description?: string
  /** 剧本总时长（秒，0 < durationSec <= 3600） */
  durationSec: number
  initialSwitches: Record<string, boolean>
  initialPoints: Record<string, OverrideSpec>
  events: PlaybackEvent[]
}

export type PlaybackEvaluatedState = {
  tSec: number
  switches: Record<string, boolean>
  points: Record<string, OverrideSpec>
  activeEventIndex: number
  triggeredEvents: PlaybackEvent[]
}

export type RecordedSwitchStep = {
  tSec: number
  switchId: string
  closed: boolean
  switchName?: string
  pointId?: string
}

export type CreateRecordedScriptResult =
  | {
      ok: true
      script: PlaybackScript
      truncated: boolean
      stepCount: number
    }
  | {
      ok: false
      script: null
      message: string
    }

export type ParsePlaybackScriptErrorCode =
  | 'INVALID_INPUT'
  | 'SCRIPT_TOO_LARGE'
  | 'INVALID_JSON'
  | 'EXPECTED_OBJECT'
  | 'UNSAFE_KEY'
  | 'UNKNOWN_FIELD'
  | 'INVALID_SCRIPT_META'
  | 'EMPTY_EVENTS'
  | 'TOO_MANY_EVENTS'
  | 'INVALID_TIMESTAMP'
  | 'UNSORTED_TIMESTAMP'
  | 'INVALID_EVENT'
  | 'UNKNOWN_ACTION_KIND'
  | 'INVALID_ACTION'

export type ParsePlaybackScriptResult =
  | {
      ok: true
      script: PlaybackScript
    }
  | {
      ok: false
      code: ParsePlaybackScriptErrorCode
      error: string
    }

const textEncoder = new TextEncoder()

const VALID_QUALITIES = new Set<Quality>(['good', 'bad', 'stale', 'offline'])
const VALID_CATEGORIES = new Set<string>(PLAYBACK_CATEGORIES)

const FORBIDDEN_KEYS = new Set<string>([
  '__proto__',
  'prototype',
  'constructor',
  ...Object.getOwnPropertyNames(Object.prototype)
])

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function stripControlChars(raw: string, maxLen: number): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f)) {
      out += raw[i]
    } else {
      out += ' '
    }
  }
  const trimmed = out.replace(/\s+/g, ' ').trim()
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen).trim() : trimmed
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isValidIdentifier(id: unknown, maxLen = 128): id is string {
  return (
    typeof id === 'string' &&
    Boolean(id.trim()) &&
    id.length <= maxLen &&
    !FORBIDDEN_KEYS.has(id) &&
    !hasControlChars(id)
  )
}

function roundTime(t: number): number {
  const r = Math.round(t * 1000) / 1000
  return Object.is(r, -0) ? 0 : r
}

/**
 * 核心幂等折叠纯函数：
 * 从 initialSwitches / initialPoints 顺序折叠所有 `event.tSec <= tSec + 1e-6` 的事件。
 * 不依赖任何外部前序状态，任意顺序反复 seek 结果 100% 确定性零漂移。
 */
export function evaluatePlaybackAt(
  script: PlaybackScript,
  tSec: number
): PlaybackEvaluatedState {
  const clampedT = Number.isFinite(tSec)
    ? Math.max(0, Math.min(MAX_PLAYBACK_DURATION_SEC, tSec))
    : 0

  const switches: Record<string, boolean> = {}
  for (const [k, v] of Object.entries(script.initialSwitches)) {
    if (!FORBIDDEN_KEYS.has(k) && typeof v === 'boolean') {
      switches[k] = v
    }
  }

  const points: Record<string, OverrideSpec> = {}
  for (const [k, spec] of Object.entries(script.initialPoints)) {
    if (!FORBIDDEN_KEYS.has(k) && spec && typeof spec === 'object') {
      points[k] = spec.quality
        ? { value: spec.value, quality: spec.quality }
        : { value: spec.value }
    }
  }

  let activeEventIndex = -1
  const triggeredEvents: PlaybackEvent[] = []
  const cutoff = clampedT + 1e-6

  for (let i = 0; i < script.events.length; i++) {
    const ev = script.events[i]
    if (ev.tSec > cutoff) {
      break
    }
    activeEventIndex = i
    triggeredEvents.push(ev)

    for (let a = 0; a < ev.actions.length; a++) {
      const action = ev.actions[a]
      if (action.kind === 'switch') {
        if (!FORBIDDEN_KEYS.has(action.switchId)) {
          switches[action.switchId] = action.closed
        }
      } else if (action.kind === 'point') {
        if (!FORBIDDEN_KEYS.has(action.pointId)) {
          points[action.pointId] = action.quality
            ? { value: action.value, quality: action.quality }
            : { value: action.value }
        }
      }
    }
  }

  return {
    tSec: clampedT,
    switches,
    points,
    activeEventIndex,
    triggeredEvents
  }
}

/**
 * 将 PlaybackEvaluatedState 桥接到 Wave 4 `evaluateEnergization(graph, resolver)` 的开关状态解析辅助函数。
 */
export function resolvePlaybackSwitchClosed(
  sw: TopologySwitchMeta,
  state: PlaybackEvaluatedState
): boolean {
  if (Object.hasOwn(state.switches, sw.uuid)) {
    return state.switches[sw.uuid]
  }
  if (sw.closedPointId && Object.hasOwn(state.points, sw.closedPointId)) {
    const val = state.points[sw.closedPointId]?.value
    if (typeof val === 'boolean') return val
  }
  return sw.defaultClosed
}

function collectDrawingInitialSwitches(drawing: Drawing): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const page of getAllDrawingPages(drawing)) {
    const graph = buildTopologyGraph(page.children, drawing.project)
    for (const sw of graph.switches.values()) {
      out[sw.uuid] = sw.defaultClosed
    }
  }
  return out
}

function frameToPointActions(readings: Record<string, Scalar | null>): PlaybackPointAction[] {
  const actions: PlaybackPointAction[] = []
  for (const [pointId, value] of Object.entries(readings)) {
    actions.push({
      kind: 'point',
      pointId,
      value,
      quality: value === null ? 'offline' : 'good'
    })
  }
  return actions
}

/**
 * 澄江 110kV 枢纽站典型进线故障 + 110kV 备自投转供 + 恢复分列全流程剧本：
 * - t = 0s：正常分列双电源运行（QF101/QF102 合位，QF100/QF900 分位，Ⅰ/Ⅱ段全线带电）；
 * - t = 3s：110kV 江北线故障导致 QF101 保护跳闸分闸，110/35/10kV Ⅰ段全线失电停流；
 * - t = 8s：110kV 备自投动作合上 QF100 母联开关，南岭线经母联转供使 Ⅰ 段全线复电复流；
 * - t = 14s：江北线故障消除合回 QF101 并拉开 QF100，恢复正常双电源分列运行。
 */
export function buildChengjiangFaultPlaybackScript(drawing?: Drawing): PlaybackScript {
  const initialSwitches: Record<string, boolean> = drawing
    ? collectDrawingInitialSwitches(drawing)
    : {
        q101: true,
        q102: true,
        q100: false,
        q900: false,
        q111: true,
        q301: true,
        q901: true,
        q112: true,
        q302: true,
        q902: true,
        ...Object.fromEntries(chengjiangFeeders.map(f => [f.id, true]))
      }

  const splitReadings = chengjiangFrame('split', 0)
  const incomingTransferReadings = chengjiangFrame('incoming', 0)

  const initialPoints: Record<string, OverrideSpec> = {}
  for (const [pointId, value] of Object.entries(splitReadings)) {
    initialPoints[pointId] = {
      value,
      quality: value === null ? 'offline' : 'good'
    }
  }

  // t = 3s Ⅰ段全线失电停流态点表
  const blackoutSection1Readings: Record<string, Scalar | null> = { ...splitReadings }
  blackoutSection1Readings['q101-closed'] = false
  blackoutSection1Readings['q101-power'] = 0
  blackoutSection1Readings['q101-current'] = 0
  blackoutSection1Readings['q100-closed'] = false
  blackoutSection1Readings['q100-power'] = 0
  blackoutSection1Readings['b110-1-voltage'] = 0
  blackoutSection1Readings['b35-1-voltage'] = 0
  blackoutSection1Readings['b10-1-voltage'] = 0
  blackoutSection1Readings['t1-power'] = 0
  blackoutSection1Readings['t1-medium'] = 0
  blackoutSection1Readings['t1-low'] = 0
  blackoutSection1Readings['t1-load'] = 0

  let section2Demand = 0
  let section2Gen = 0
  let section2Storage = 0
  for (const feeder of chengjiangFeeders) {
    if (feeder.bank === 1) {
      blackoutSection1Readings[`${feeder.id}-power`] = 0
      blackoutSection1Readings[`${feeder.id}-current`] = 0
    } else {
      const p = Number(splitReadings[`${feeder.id}-power`] ?? 0)
      if (feeder.kind === 'storage') section2Storage += p
      else if (feeder.kind === 'pv' || feeder.kind === 'wind') section2Gen -= p
      else section2Demand += p
    }
  }
  blackoutSection1Readings['station-power'] = splitReadings['t2-power']
  blackoutSection1Readings['station-generation'] = Math.round(section2Gen * 10) / 10
  blackoutSection1Readings['station-demand'] = Math.round(section2Demand * 10) / 10
  blackoutSection1Readings['station-storage'] = Math.round(section2Storage * 10) / 10

  return {
    id: 'chengjiang-110kv-bzt-playback',
    name: '澄江 110kV 站 · 进线故障与母联备自投回放',
    description: '重现 110kV 江北线 QF101 故障跳闸导致 Ⅰ 段全线失电，备自投合上 QF100 母联转供复电及故障消除恢复分列全过程。',
    durationSec: 18,
    initialSwitches,
    initialPoints,
    events: [
      {
        id: 'cj-ev-0-normal',
        tSec: 0,
        title: '双电源正常分列运行',
        category: 'normal',
        detail: '江北线 QF101 与南岭线 QF102 各带一段母线运行，110kV 分段 QF100 处于热备用分闸态。',
        actions: [
          { kind: 'switch', switchId: 'q101', closed: true },
          { kind: 'switch', switchId: 'q102', closed: true },
          { kind: 'switch', switchId: 'q100', closed: false },
          { kind: 'switch', switchId: 'q900', closed: false },
          ...frameToPointActions(splitReadings)
        ]
      },
      {
        id: 'cj-ev-1-trip',
        tSec: 3,
        title: '江北线故障 · QF101 跳闸（Ⅰ段失电）',
        category: 'trip',
        detail: '110kV 江北线发生短路故障，进线断路器 QF101 保护动作跳闸，110/35/10kV Ⅰ段母线及 1 号主变全线失电停流。',
        actions: [
          { kind: 'switch', switchId: 'q101', closed: false },
          { kind: 'switch', switchId: 'q100', closed: false },
          ...frameToPointActions(blackoutSection1Readings)
        ]
      },
      {
        id: 'cj-ev-2-bzt',
        tSec: 8,
        title: '110kV 备自投动作 · 合 QF100 转供复电',
        category: 'bzt',
        detail: '确认Ⅰ段母线失压且 QF101 已分位后，备自投装置合上 110kV 母联 QF100，南岭线经母联转供使Ⅰ段全线复电复流。',
        actions: [
          { kind: 'switch', switchId: 'q101', closed: false },
          { kind: 'switch', switchId: 'q100', closed: true },
          ...frameToPointActions(incomingTransferReadings)
        ]
      },
      {
        id: 'cj-ev-3-recover',
        tSec: 14,
        title: '江北线恢复送电 · 合回 QF101 并拉 QF100',
        category: 'recovery',
        detail: '江北线检修消缺完毕，同期合回进线 QF101 并拉开母联 QF100，全站恢复正常双电源分列运行。',
        actions: [
          { kind: 'switch', switchId: 'q101', closed: true },
          { kind: 'switch', switchId: 'q100', closed: false },
          ...frameToPointActions(splitReadings)
        ]
      }
    ]
  }
}

/**
 * 东港变电站（多页分级示范工程）1#进线故障跳闸 + 10kV 母联备自投转供复电剧本。
 * 同时覆盖总图页（p1-qf101 / p1-qf100）与子画面细部页（p2-qf101）及共享点表。
 */
export function buildDonggangFaultPlaybackScript(drawing: Drawing): PlaybackScript {
  const initialSwitches = collectDrawingInitialSwitches(drawing)
  const initialPoints: Record<string, OverrideSpec> = {}
  for (const pt of drawing.project.points) {
    initialPoints[pt.id] = {
      value: pt.simulation.value,
      quality: 'good'
    }
  }

  // 查找所有绑定了 qf101-closed / qf100-closed（或首段进线/母联）的跨页开关图元
  const qf101Uuids: string[] = []
  const qf100Uuids: string[] = []

  for (const page of getAllDrawingPages(drawing)) {
    const graph = buildTopologyGraph(page.children, drawing.project)
    for (const sw of graph.switches.values()) {
      if (sw.closedPointId === 'qf101-closed' || sw.uuid.endsWith('qf101')) {
        qf101Uuids.push(sw.uuid)
      } else if (sw.closedPointId === 'qf100-closed' || sw.uuid.endsWith('qf100')) {
        qf100Uuids.push(sw.uuid)
      }
    }
  }

  if (qf101Uuids.length === 0) qf101Uuids.push('p1-qf101', 'p2-qf101')
  if (qf100Uuids.length === 0) qf100Uuids.push('p1-qf100')

  const hasPoint = (id: string) => drawing.project.points.some(p => p.id === id)
  const ptAction = (pointId: string, value: Scalar): PlaybackPointAction[] =>
    hasPoint(pointId) ? [{ kind: 'point', pointId, value, quality: 'good' }] : []

  const swActions = (uuids: string[], closed: boolean): PlaybackSwitchAction[] =>
    uuids.map(switchId => ({ kind: 'switch', switchId, closed }))

  return {
    id: 'donggang-10kv-bzt-playback',
    name: '东港配电室 · 1#进线跳闸与母联备自投回放',
    description: '演示 1#进线 QF101 故障跳闸导致 10kV Ⅰ段母线失电、母联 QF100 备自投合闸转供复电及恢复分列运行。',
    durationSec: 18,
    initialSwitches,
    initialPoints,
    events: [
      {
        id: 'dg-ev-0-normal',
        tSec: 0,
        title: '双主变 10kV 正常分列运行',
        category: 'normal',
        detail: 'QF101、QF102 合闸供电，10kV 母联 QF100 处于分闸热备用状态。',
        actions: [
          ...swActions(qf101Uuids, true),
          ...swActions(qf100Uuids, false),
          ...ptAction('qf101-closed', true),
          ...ptAction('qf100-closed', false),
          ...ptAction('qf101-power', 2.86),
          ...ptAction('qf102-power', 2.04),
          ...ptAction('tr1-voltage', 10.46),
          ...ptAction('tr1-load', 68.5),
          ...ptAction('qf111-current', 132.5),
          ...ptAction('qf112-current', 96.4)
        ]
      },
      {
        id: 'dg-ev-1-trip',
        tSec: 3,
        title: '1#进线 QF101 故障跳闸 · Ⅰ段失电',
        category: 'trip',
        detail: '1 号主变低压进线 QF101 保护跳闸，10kV Ⅰ段母线及智能制造一线、储能专线失电停流。',
        actions: [
          ...swActions(qf101Uuids, false),
          ...swActions(qf100Uuids, false),
          ...ptAction('qf101-closed', false),
          ...ptAction('qf100-closed', false),
          ...ptAction('qf101-power', 0),
          ...ptAction('tr1-load', 0),
          ...ptAction('qf111-current', 0),
          ...ptAction('qf112-current', 0)
        ]
      },
      {
        id: 'dg-ev-2-bzt',
        tSec: 8,
        title: '母联 QF100 备自投合闸 · Ⅰ段转供复电',
        category: 'bzt',
        detail: '10kV 备自投装置动作合上母联开关 QF100，由 2 号主变经母联向 10kV Ⅰ段恢复供电。',
        actions: [
          ...swActions(qf101Uuids, false),
          ...swActions(qf100Uuids, true),
          ...ptAction('qf101-closed', false),
          ...ptAction('qf100-closed', true),
          ...ptAction('qf102-power', 4.9),
          ...ptAction('qf111-current', 132.5),
          ...ptAction('qf112-current', 96.4)
        ]
      },
      {
        id: 'dg-ev-3-recover',
        tSec: 14,
        title: '合回 QF101 并拉开 QF100 · 恢复分列',
        category: 'recovery',
        detail: '1 号主变恢复送电，合上进线 QF101 并断开母联 QF100，两段母线恢复独立分列运行。',
        actions: [
          ...swActions(qf101Uuids, true),
          ...swActions(qf100Uuids, false),
          ...ptAction('qf101-closed', true),
          ...ptAction('qf100-closed', false),
          ...ptAction('qf101-power', 2.86),
          ...ptAction('qf102-power', 2.04),
          ...ptAction('tr1-load', 68.5),
          ...ptAction('qf111-current', 132.5),
          ...ptAction('qf112-current', 96.4)
        ]
      }
    ]
  }
}

/**
 * 通用开关拓扑演示回放生成器：
 * 对任意含开关的自定义图纸或 DSL 生成图纸，自动识别默认合位主开关与默认分位联络/备用开关，
 * 构建「正常运行 -> 故障跳闸 -> 备自投转供（若有备用分位开关） -> 恢复正常」确定性回放剧本。
 */
export function buildAutoSwitchDemoScript(
  graph: TopologyGraph,
  diagramTitle = '当前图纸'
): PlaybackScript {
  const initialSwitches: Record<string, boolean> = {}
  const initialPoints: Record<string, OverrideSpec> = {}
  const switchList: TopologySwitchMeta[] = []

  for (const sw of graph.switches.values()) {
    if (sw.isGroundingSwitch) {
      initialSwitches[sw.uuid] = sw.defaultClosed
      continue
    }
    initialSwitches[sw.uuid] = sw.defaultClosed
    if (sw.closedPointId) {
      initialPoints[sw.closedPointId] = { value: sw.defaultClosed, quality: 'good' }
    }
    switchList.push(sw)
  }

  const cleanTitle = stripControlChars(diagramTitle, 36) || '当前图纸'

  if (switchList.length === 0) {
    return {
      id: 'auto-empty-demo-playback',
      name: `${cleanTitle} · 运行基线回放`,
      durationSec: 10,
      initialSwitches,
      initialPoints,
      events: [
        {
          id: 'auto-ev-0-baseline',
          tSec: 0,
          title: '初始运行基线',
          category: 'normal',
          detail: '当前图纸未检测到可分合开关，保持初始拓扑运行态。',
          actions: []
        }
      ]
    }
  }

  const primaryClosedSw = switchList.find(sw => sw.defaultClosed) ?? switchList[0]
  const standbyOpenSw = switchList.find(
    sw => !sw.defaultClosed && sw.uuid !== primaryClosedSw.uuid
  )

  const makeSwActions = (sw: TopologySwitchMeta, closed: boolean): PlaybackAction[] => {
    const list: PlaybackAction[] = [{ kind: 'switch', switchId: sw.uuid, closed }]
    if (sw.closedPointId) {
      list.push({ kind: 'point', pointId: sw.closedPointId, value: closed, quality: 'good' })
    }
    return list
  }

  if (primaryClosedSw.defaultClosed && standbyOpenSw) {
    const pName = stripControlChars(primaryClosedSw.name, 28)
    const tName = stripControlChars(standbyOpenSw.name, 28)
    return {
      id: 'auto-bzt-demo-playback',
      name: `${cleanTitle} · 故障跳闸与联络转供演示`,
      durationSec: 18,
      initialSwitches,
      initialPoints,
      events: [
        {
          id: 'auto-ev-0-normal',
          tSec: 0,
          title: '正常供电运行',
          category: 'normal',
          detail: `主供开关「${pName}」合位运行，备用/母联开关「${tName}」分位热备用。`,
          actions: [
            ...makeSwActions(primaryClosedSw, true),
            ...makeSwActions(standbyOpenSw, false)
          ]
        },
        {
          id: 'auto-ev-1-trip',
          tSec: 3,
          title: `${pName} 故障跳闸分闸`,
          category: 'trip',
          detail: `模拟「${pName}」保护动作分闸，下游母线或负荷支路失电。`,
          actions: [
            ...makeSwActions(primaryClosedSw, false),
            ...makeSwActions(standbyOpenSw, false)
          ]
        },
        {
          id: 'auto-ev-2-transfer',
          tSec: 8,
          title: `${tName} 备自投合闸转供`,
          category: 'bzt',
          detail: `备用/母联开关「${tName}」自动合闸投入，恢复失电区段供电。`,
          actions: [
            ...makeSwActions(primaryClosedSw, false),
            ...makeSwActions(standbyOpenSw, true)
          ]
        },
        {
          id: 'auto-ev-3-recover',
          tSec: 14,
          title: `合回 ${pName} 并拉开 ${tName}`,
          category: 'recovery',
          detail: `故障消除后恢复「${pName}」主供并断开「${tName}」，回到初始运行方式。`,
          actions: [
            ...makeSwActions(primaryClosedSw, true),
            ...makeSwActions(standbyOpenSw, false)
          ]
        }
      ]
    }
  }

  const targetName = stripControlChars(primaryClosedSw.name, 32)
  const initClosed = primaryClosedSw.defaultClosed
  return {
    id: 'auto-single-switch-demo-playback',
    name: `${cleanTitle} · 开关分合动作回放`,
    durationSec: 12,
    initialSwitches,
    initialPoints,
    events: [
      {
        id: 'auto-ev-0-init',
        tSec: 0,
        title: `初始运行态（${targetName} ${initClosed ? '合闸' : '分闸'}）`,
        category: 'normal',
        actions: makeSwActions(primaryClosedSw, initClosed)
      },
      {
        id: 'auto-ev-1-act',
        tSec: 3,
        title: `${targetName} 动作切换为${!initClosed ? '合闸' : '分闸'}`,
        category: initClosed ? 'trip' : 'transfer',
        actions: makeSwActions(primaryClosedSw, !initClosed)
      },
      {
        id: 'auto-ev-2-restore',
        tSec: 9,
        title: `${targetName} 恢复为${initClosed ? '合闸' : '分闸'}`,
        category: 'recovery',
        actions: makeSwActions(primaryClosedSw, initClosed)
      }
    ]
  }
}

/**
 * 按当前工程特征自动匹配最佳内置故障回放剧本（澄江 110kV -> 东港多页 -> 通用开关自动回退）。
 */
export function buildDefaultPlaybackScript(drawing: Drawing): PlaybackScript {
  if (isChengjiang(drawing.project)) {
    return buildChengjiangFaultPlaybackScript(drawing)
  }
  const ptIds = new Set(drawing.project.points.map(p => p.id))
  if (ptIds.has('qf101-closed') && ptIds.has('qf100-closed')) {
    return buildDonggangFaultPlaybackScript(drawing)
  }
  const activePage = getActiveDrawingPage(drawing)
  const graph = buildTopologyGraph(activePage.children, drawing.project)
  return buildAutoSwitchDemoScript(graph, drawing.project.name || activePage.name)
}

/**
 * 手操开关录制器纯函数：
 * - 上限 200 条事件；
 * - 0 条有效步骤时返回 `{ ok: false, script: null, message }`，绝不覆写现有剧本。
 */
export function createRecordedScript(
  name: string,
  initialSwitches: ReadonlyMap<string, boolean> | Readonly<Record<string, boolean>>,
  recordedSteps: readonly RecordedSwitchStep[]
): CreateRecordedScriptResult {
  if (!Array.isArray(recordedSteps) || recordedSteps.length === 0) {
    return {
      ok: false,
      script: null,
      message: '未录制到有效的开关操作步骤，保持当前回放剧本不变'
    }
  }

  const validSteps: RecordedSwitchStep[] = []
  for (const step of recordedSteps) {
    if (!step || typeof step !== 'object') continue
    if (!isValidIdentifier(step.switchId)) continue
    if (typeof step.closed !== 'boolean') continue
    if (typeof step.tSec !== 'number' || !Number.isFinite(step.tSec) || step.tSec < 0) continue
    validSteps.push({
      tSec: roundTime(Math.min(MAX_PLAYBACK_DURATION_SEC, Math.max(0, step.tSec))),
      switchId: step.switchId,
      closed: step.closed,
      ...(typeof step.switchName === 'string' ? { switchName: step.switchName } : {}),
      ...(isValidIdentifier(step.pointId) ? { pointId: step.pointId } : {})
    })
  }

  if (validSteps.length === 0) {
    return {
      ok: false,
      script: null,
      message: '未录制到有效的开关操作步骤，保持当前回放剧本不变'
    }
  }

  validSteps.sort((a, b) => a.tSec - b.tSec)

  const truncated = validSteps.length > MAX_PLAYBACK_EVENTS
  const cappedSteps = truncated ? validSteps.slice(0, MAX_PLAYBACK_EVENTS) : validSteps

  const cleanInitialSwitches: Record<string, boolean> = {}
  if (initialSwitches instanceof Map) {
    for (const [k, v] of initialSwitches.entries()) {
      if (isValidIdentifier(k) && typeof v === 'boolean') {
        cleanInitialSwitches[k] = v
      }
    }
  } else if (initialSwitches && typeof initialSwitches === 'object') {
    for (const [k, v] of Object.entries(initialSwitches)) {
      if (isValidIdentifier(k) && typeof v === 'boolean') {
        cleanInitialSwitches[k] = v
      }
    }
  }

  const events: PlaybackEvent[] = cappedSteps.map((step, idx) => {
    const label = stripControlChars(step.switchName || step.switchId, 48) || step.switchId
    const stateWord = step.closed ? '合闸' : '分闸'
    const actions: PlaybackAction[] = [
      { kind: 'switch', switchId: step.switchId, closed: step.closed }
    ]
    if (step.pointId) {
      actions.push({ kind: 'point', pointId: step.pointId, value: step.closed, quality: 'good' })
    }
    return {
      id: `rec-ev-${idx + 1}`,
      tSec: step.tSec,
      title: stripControlChars(`${label} ${stateWord}`, MAX_PLAYBACK_TITLE_LENGTH),
      category: 'manual',
      actions
    }
  })

  const lastTSec = events[events.length - 1].tSec
  const durationSec = Math.min(
    MAX_PLAYBACK_DURATION_SEC,
    Math.max(5, Math.ceil(lastTSec + 2))
  )

  const cleanName = stripControlChars(name || '手操录制回放剧本', MAX_PLAYBACK_TITLE_LENGTH) || '手操录制回放剧本'

  return {
    ok: true,
    truncated,
    stepCount: events.length,
    script: {
      id: 'recorded-switch-playback',
      name: cleanName,
      durationSec,
      initialSwitches: cleanInitialSwitches,
      initialPoints: {},
      events
    }
  }
}

const ALLOWED_ROOT_KEYS = new Set([
  'format',
  'version',
  'id',
  'name',
  'description',
  'durationSec',
  'initialSwitches',
  'initialPoints',
  'events'
])

const ALLOWED_EVENT_KEYS = new Set([
  'id',
  'tSec',
  'title',
  'category',
  'detail',
  'actions'
])

const ALLOWED_SWITCH_ACTION_KEYS = new Set(['kind', 'switchId', 'closed'])
const ALLOWED_POINT_ACTION_KEYS = new Set(['kind', 'pointId', 'value', 'quality'])
const ALLOWED_OVERRIDE_KEYS = new Set(['value', 'quality'])

function checkWhitelistedObject(
  obj: unknown,
  allowedKeys: ReadonlySet<string>,
  label: string
): { ok: true; record: Record<string, unknown> } | { ok: false; code: ParsePlaybackScriptErrorCode; error: string } {
  if (!isPlainObject(obj)) {
    return { ok: false, code: 'EXPECTED_OBJECT', error: `${label}必须为 JSON 对象` }
  }
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
      return { ok: false, code: 'UNSAFE_KEY', error: `${label}包含不安全的保留键「${key}」` }
    }
    if (!allowedKeys.has(key)) {
      return { ok: false, code: 'UNKNOWN_FIELD', error: `${label}包含未授权字段「${key}」` }
    }
  }
  return { ok: true, record: obj }
}

function isValidScalarOrNull(val: unknown): val is Scalar | null {
  if (val === null || typeof val === 'boolean') return true
  if (typeof val === 'number') return Number.isFinite(val) && Math.abs(val) <= 1_000_000_000
  if (typeof val === 'string') return val.length <= 120 && !hasControlChars(val)
  return false
}

/**
 * 序列化回放剧本为带格式与版本号的规范 JSON 文本。
 */
export function serializePlaybackScriptJson(script: PlaybackScript): string {
  return JSON.stringify(
    {
      format: PLAYBACK_SCRIPT_FORMAT,
      version: PLAYBACK_SCRIPT_VERSION,
      ...script
    },
    null,
    2
  )
}

/**
 * 剧本 JSON 严格白名单沙箱解析器：
 * - 拒绝 > 256 KB 超大输入；
 * - 拒绝原型污染键、未知字段与非确定性动作（如 `toggle`）；
 * - 拒绝 > 200 条事件、越界或逆序时间戳（必须 0 <= tSec <= 3600 单调递增/不减）。
 */
export function parsePlaybackScriptJson(raw: string): ParsePlaybackScriptResult {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, code: 'INVALID_INPUT', error: '回放剧本内容不能为空' }
  }
  if (
    raw.length > MAX_PLAYBACK_JSON_BYTES ||
    textEncoder.encode(raw).byteLength > MAX_PLAYBACK_JSON_BYTES
  ) {
    return {
      ok: false,
      code: 'SCRIPT_TOO_LARGE',
      error: `回放剧本 JSON 超过 ${MAX_PLAYBACK_JSON_BYTES / 1024} KB 安全上限`
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, code: 'INVALID_JSON', error: '回放剧本 JSON 语法解析失败' }
  }

  const rootCheck = checkWhitelistedObject(parsed, ALLOWED_ROOT_KEYS, '回放剧本')
  if (!rootCheck.ok) return rootCheck
  const root = rootCheck.record

  if (root.format !== undefined && root.format !== PLAYBACK_SCRIPT_FORMAT) {
    return {
      ok: false,
      code: 'INVALID_SCRIPT_META',
      error: `剧本格式标识无效，应为「${PLAYBACK_SCRIPT_FORMAT}」`
    }
  }
  if (root.version !== undefined && root.version !== PLAYBACK_SCRIPT_VERSION) {
    return {
      ok: false,
      code: 'INVALID_SCRIPT_META',
      error: `不支持的剧本版本「${String(root.version)}」`
    }
  }

  const id = root.id === undefined ? 'imported-playback-script' : root.id
  if (!isValidIdentifier(id)) {
    return { ok: false, code: 'INVALID_SCRIPT_META', error: '剧本 id 无效' }
  }

  if (
    typeof root.name !== 'string' ||
    !root.name.trim() ||
    root.name.trim().length > MAX_PLAYBACK_TITLE_LENGTH ||
    hasControlChars(root.name)
  ) {
    return {
      ok: false,
      code: 'INVALID_SCRIPT_META',
      error: `剧本名称必填且不超过 ${MAX_PLAYBACK_TITLE_LENGTH} 字，不可含控制字符`
    }
  }

  let description: string | undefined
  if (root.description !== undefined) {
    if (
      typeof root.description !== 'string' ||
      root.description.length > MAX_PLAYBACK_DETAIL_LENGTH ||
      hasControlChars(root.description)
    ) {
      return { ok: false, code: 'INVALID_SCRIPT_META', error: '剧本描述无效或过长' }
    }
    description = root.description.trim() || undefined
  }

  if (
    typeof root.durationSec !== 'number' ||
    !Number.isFinite(root.durationSec) ||
    root.durationSec <= 0 ||
    root.durationSec > MAX_PLAYBACK_DURATION_SEC
  ) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      error: `剧本总时长 durationSec 必须在 (0, ${MAX_PLAYBACK_DURATION_SEC}] 秒范围内`
    }
  }

  const initialSwitches: Record<string, boolean> = {}
  if (root.initialSwitches !== undefined) {
    if (!isPlainObject(root.initialSwitches)) {
      return { ok: false, code: 'INVALID_SCRIPT_META', error: 'initialSwitches 必须为对象' }
    }
    const swKeys = Object.getOwnPropertyNames(root.initialSwitches)
    if (swKeys.length > 500) {
      return { ok: false, code: 'INVALID_SCRIPT_META', error: 'initialSwitches 条目数超出安全上限' }
    }
    for (const k of swKeys) {
      if (!isValidIdentifier(k)) {
        return { ok: false, code: 'UNSAFE_KEY', error: `initialSwitches 键名「${k}」无效` }
      }
      const val = root.initialSwitches[k]
      if (typeof val !== 'boolean') {
        return { ok: false, code: 'INVALID_SCRIPT_META', error: `initialSwitches.${k} 必须为布尔值` }
      }
      initialSwitches[k] = val
    }
  }

  const initialPoints: Record<string, OverrideSpec> = {}
  if (root.initialPoints !== undefined) {
    if (!isPlainObject(root.initialPoints)) {
      return { ok: false, code: 'INVALID_SCRIPT_META', error: 'initialPoints 必须为对象' }
    }
    const ptKeys = Object.getOwnPropertyNames(root.initialPoints)
    if (ptKeys.length > 1000) {
      return { ok: false, code: 'INVALID_SCRIPT_META', error: 'initialPoints 条目数超出安全上限' }
    }
    for (const k of ptKeys) {
      if (!isValidIdentifier(k)) {
        return { ok: false, code: 'UNSAFE_KEY', error: `initialPoints 键名「${k}」无效` }
      }
      const specCheck = checkWhitelistedObject(
        root.initialPoints[k],
        ALLOWED_OVERRIDE_KEYS,
        `initialPoints.${k}`
      )
      if (!specCheck.ok) return specCheck
      const spec = specCheck.record
      if (!isValidScalarOrNull(spec.value)) {
        return { ok: false, code: 'INVALID_SCRIPT_META', error: `initialPoints.${k}.value 值无效` }
      }
      if (spec.quality !== undefined && (typeof spec.quality !== 'string' || !VALID_QUALITIES.has(spec.quality as Quality))) {
        return { ok: false, code: 'INVALID_SCRIPT_META', error: `initialPoints.${k}.quality 无效` }
      }
      initialPoints[k] = spec.quality
        ? { value: spec.value, quality: spec.quality as Quality }
        : { value: spec.value }
    }
  }

  if (!Array.isArray(root.events)) {
    return { ok: false, code: 'INVALID_EVENT', error: '剧本缺少 events 事件数组' }
  }
  if (root.events.length === 0) {
    return { ok: false, code: 'EMPTY_EVENTS', error: '剧本 events 至少需要包含 1 条事件' }
  }
  if (root.events.length > MAX_PLAYBACK_EVENTS) {
    return {
      ok: false,
      code: 'TOO_MANY_EVENTS',
      error: `剧本事件数量超过 ${MAX_PLAYBACK_EVENTS} 条硬上限`
    }
  }

  const events: PlaybackEvent[] = []
  let prevTSec = 0

  for (let i = 0; i < root.events.length; i++) {
    const evCheck = checkWhitelistedObject(root.events[i], ALLOWED_EVENT_KEYS, `events[${i}]`)
    if (!evCheck.ok) return evCheck
    const rawEv = evCheck.record

    const evId = rawEv.id === undefined ? `ev-${i + 1}` : rawEv.id
    if (!isValidIdentifier(evId)) {
      return { ok: false, code: 'INVALID_EVENT', error: `events[${i}].id 无效` }
    }

    if (
      typeof rawEv.tSec !== 'number' ||
      !Number.isFinite(rawEv.tSec) ||
      rawEv.tSec < 0 ||
      rawEv.tSec > MAX_PLAYBACK_DURATION_SEC
    ) {
      return {
        ok: false,
        code: 'INVALID_TIMESTAMP',
        error: `events[${i}].tSec 时间戳越界（必须满足 0 <= tSec <= ${MAX_PLAYBACK_DURATION_SEC}）`
      }
    }
    if (i > 0 && rawEv.tSec < prevTSec) {
      return {
        ok: false,
        code: 'UNSORTED_TIMESTAMP',
        error: `events[${i}].tSec（${rawEv.tSec}s）小于前序事件时间（${prevTSec}s），事件必须按时间升序排列`
      }
    }
    prevTSec = rawEv.tSec

    if (
      typeof rawEv.title !== 'string' ||
      !rawEv.title.trim() ||
      rawEv.title.trim().length > MAX_PLAYBACK_TITLE_LENGTH ||
      hasControlChars(rawEv.title)
    ) {
      return {
        ok: false,
        code: 'INVALID_EVENT',
        error: `events[${i}].title 必填且不超过 ${MAX_PLAYBACK_TITLE_LENGTH} 字`
      }
    }

    if (typeof rawEv.category !== 'string' || !VALID_CATEGORIES.has(rawEv.category)) {
      return {
        ok: false,
        code: 'INVALID_EVENT',
        error: `events[${i}].category 类型「${String(rawEv.category)}」不在允许白名单内`
      }
    }

    let detail: string | undefined
    if (rawEv.detail !== undefined) {
      if (
        typeof rawEv.detail !== 'string' ||
        rawEv.detail.length > MAX_PLAYBACK_DETAIL_LENGTH ||
        hasControlChars(rawEv.detail)
      ) {
        return { ok: false, code: 'INVALID_EVENT', error: `events[${i}].detail 无效或过长` }
      }
      detail = rawEv.detail.trim() || undefined
    }

    if (!Array.isArray(rawEv.actions) || rawEv.actions.length > MAX_ACTIONS_PER_EVENT) {
      return {
        ok: false,
        code: 'INVALID_ACTION',
        error: `events[${i}].actions 必须为不超过 ${MAX_ACTIONS_PER_EVENT} 项的动作数组`
      }
    }

    const actions: PlaybackAction[] = []
    for (let a = 0; a < rawEv.actions.length; a++) {
      const rawAct = rawEv.actions[a]
      if (!isPlainObject(rawAct)) {
        return { ok: false, code: 'EXPECTED_OBJECT', error: `events[${i}].actions[${a}] 必须为对象` }
      }
      const kind = rawAct.kind
      if (kind === 'switch') {
        const actCheck = checkWhitelistedObject(
          rawAct,
          ALLOWED_SWITCH_ACTION_KEYS,
          `events[${i}].actions[${a}]`
        )
        if (!actCheck.ok) return actCheck
        if (!isValidIdentifier(rawAct.switchId)) {
          return { ok: false, code: 'INVALID_ACTION', error: `events[${i}].actions[${a}].switchId 无效` }
        }
        if (typeof rawAct.closed !== 'boolean') {
          return { ok: false, code: 'INVALID_ACTION', error: `events[${i}].actions[${a}].closed 必须为布尔值` }
        }
        actions.push({
          kind: 'switch',
          switchId: rawAct.switchId,
          closed: rawAct.closed
        })
      } else if (kind === 'point') {
        const actCheck = checkWhitelistedObject(
          rawAct,
          ALLOWED_POINT_ACTION_KEYS,
          `events[${i}].actions[${a}]`
        )
        if (!actCheck.ok) return actCheck
        if (!isValidIdentifier(rawAct.pointId)) {
          return { ok: false, code: 'INVALID_ACTION', error: `events[${i}].actions[${a}].pointId 无效` }
        }
        if (!isValidScalarOrNull(rawAct.value)) {
          return { ok: false, code: 'INVALID_ACTION', error: `events[${i}].actions[${a}].value 值无效` }
        }
        if (
          rawAct.quality !== undefined &&
          (typeof rawAct.quality !== 'string' || !VALID_QUALITIES.has(rawAct.quality as Quality))
        ) {
          return { ok: false, code: 'INVALID_ACTION', error: `events[${i}].actions[${a}].quality 无效` }
        }
        actions.push({
          kind: 'point',
          pointId: rawAct.pointId,
          value: rawAct.value,
          ...(rawAct.quality ? { quality: rawAct.quality as Quality } : {})
        })
      } else {
        return {
          ok: false,
          code: 'UNKNOWN_ACTION_KIND',
          error: `events[${i}].actions[${a}] 动作类型「${String(kind)}」非法（仅允许确定性 switch / point，禁止 toggle）`
        }
      }
    }

    events.push({
      id: evId,
      tSec: roundTime(rawEv.tSec),
      title: rawEv.title.trim(),
      category: rawEv.category as PlaybackCategory,
      ...(detail ? { detail } : {}),
      actions
    })
  }

  const finalDuration = Math.max(roundTime(root.durationSec), prevTSec)

  return {
    ok: true,
    script: {
      id,
      name: root.name.trim(),
      ...(description ? { description } : {}),
      durationSec: Math.min(MAX_PLAYBACK_DURATION_SEC, finalDuration),
      initialSwitches,
      initialPoints,
      events
    }
  }
}
