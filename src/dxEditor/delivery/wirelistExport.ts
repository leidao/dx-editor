import { Group, Img, Line, type Object2D } from '@/dxCanvas'
import { getBuiltinSymbolById } from '@/dxEditor/customSymbol/builtinSymbols'
import {
  extractProjectCustomSymbols,
  type CustomSymbolDef
} from '@/dxEditor/customSymbol/schema'
import { DisjointSet } from '@/dxEditor/topologyCore'
import {
  getLineRole,
  isBusbar,
  isBusbarConnection,
  isPortConnection,
  syncWireConnections,
  type WireConnections
} from '@/dxEditor/wireConnections'
import { normalizeDocument } from '@/monitor/document'
import { buildExportNodes } from '@/monitor/exportPng'
import type { Drawing, DrawingPage, Entity } from '@/monitor/model'
import { getActiveDrawingPage, getAllDrawingPages } from '@/monitor/pages'
import { encodeCsvWithBom } from './csvSafe'
import type { DeliveryPageScope } from './deliveryPrefs'

export type WirelistConnectionType = '直连' | 'T接分支' | '悬空'

export type WirelistRow = {
  netId: string
  pageName: string
  connectionType: WirelistConnectionType
  fromDevice: string
  fromPort: string
  toDevice: string
  toPort: string
  cableType: string
  remark: string
  openEnded: boolean
}

export type WirelistExtractOptions = {
  scope?: DeliveryPageScope
  activePageId?: string
  customSymbols?: readonly CustomSymbolDef[]
  alreadyNormalized?: boolean
}

export type WirelistExtractResult = {
  rows: WirelistRow[]
  netCount: number
  openEndedCount: number
  hasWires: boolean
}

export const WIRELIST_CSV_HEADERS = [
  '导线/网络号',
  '所在页面',
  '连接类型',
  '起点设备',
  '起点端口',
  '终点设备',
  '终点端口',
  '线缆/母线类型',
  '备注'
] as const

export const OPEN_ENDED_TERMINAL_LABEL = '未连接（悬空）'

const VOLTAGE_TOKEN_RE = /(\d+(?:\.\d+)?\s*(?:kV|V|MV))\b/i

type TerminalLeaf = {
  kind: 'device' | 'busbar'
  uniqueKey: string
  deviceName: string
  portName: string
  sortKey: string
  voltage: string
}

function compareLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function extractVoltageToken(text: string): string {
  const m = VOLTAGE_TOKEN_RE.exec(text)
  return m ? m[1].replace(/\s+/g, ' ').trim() : ''
}

function resolveBusbarDisplayName(bus: Line, entitiesById: Map<string, Entity>): { name: string; voltage: string } {
  const entId = typeof bus.userData?.entityId === 'string' ? bus.userData.entityId : ''
  const ent = entId ? entitiesById.get(entId) : undefined
  const rawName = (bus.name || '').replace(/\s+/g, ' ').trim()
  const baseName = rawName || ent?.name?.trim() || `母线(${bus.uuid.slice(0, 6)})`
  const name =
    ent?.code && !baseName.includes(ent.code)
      ? `${ent.code} · ${baseName}`
      : baseName
  const voltage =
    (ent?.voltage && ent.voltage !== '—' ? ent.voltage.trim() : '') ||
    extractVoltageToken(baseName)
  return { name, voltage }
}

function resolveDeviceDisplayName(
  dev: Img,
  entitiesById: Map<string, Entity>,
  customById: Map<string, CustomSymbolDef>
): { name: string; voltage: string } {
  const entId = typeof dev.userData?.entityId === 'string' ? dev.userData.entityId : ''
  const ent = entId ? entitiesById.get(entId) : undefined
  const rawSymId = typeof dev.userData?.symbolId === 'string' ? dev.userData.symbolId.trim() : ''
  const symName =
    (rawSymId && (getBuiltinSymbolById(rawSymId)?.name ?? customById.get(rawSymId)?.name)) || ''
  const rawName = (dev.name || '').replace(/\s+/g, ' ').trim()
  const baseName =
    rawName && rawName !== 'Img' && rawName !== '图元'
      ? rawName
      : ent?.name?.trim() || symName || `设备(${dev.uuid.slice(0, 6)})`
  const name =
    ent?.code && !baseName.includes(ent.code)
      ? `${ent.code} · ${baseName}`
      : baseName
  const voltage =
    (ent?.voltage && ent.voltage !== '—' ? ent.voltage.trim() : '') ||
    extractVoltageToken(baseName)
  return { name, voltage }
}

/**
 * 端口名称严格优先级：
 * 1. node.userData?.ellipseData?.[portIndex]?.name?.trim()
 * 2. getBuiltinSymbolById(symbolId)?.ports?.[portIndex]?.name?.trim()（及自定义图元库同 ID 端口定义）
 * 3. 1-based P${portIndex + 1}
 */
export function resolveDevicePortName(
  dev: Img,
  portIndex: number,
  customById?: Map<string, CustomSymbolDef>
): string {
  const rawPorts = Array.isArray(dev.userData?.ellipseData) ? dev.userData.ellipseData : []
  const instancePortName =
    typeof rawPorts[portIndex]?.name === 'string' ? rawPorts[portIndex].name.trim() : ''
  if (instancePortName) return instancePortName

  const symbolId = typeof dev.userData?.symbolId === 'string' ? dev.userData.symbolId.trim() : ''
  if (symbolId) {
    const builtinPortName = getBuiltinSymbolById(symbolId)?.ports?.[portIndex]?.name?.trim()
    if (builtinPortName) return builtinPortName
    const customPortName = customById?.get(symbolId)?.ports?.[portIndex]?.name?.trim()
    if (customPortName) return customPortName
  }

  return `P${portIndex + 1}`
}

function getCustomWireName(wire: Line): string {
  if (typeof wire.name !== 'string') return ''
  const trimmed = wire.name.trim()
  if (
    !trimmed ||
    trimmed === '导线' ||
    trimmed === '线段' ||
    trimmed === 'Line' ||
    trimmed.startsWith('导线 · ')
  ) {
    return ''
  }
  return wire.name
}

function formatNetCode(seq: number): string {
  return `NET-${String(seq).padStart(2, '0')}`
}

function inferCableType(terminals: readonly TerminalLeaf[], hasBusbar: boolean): string {
  const voltage = terminals.map(t => t.voltage).find(Boolean) || ''
  if (hasBusbar) {
    return voltage ? `${voltage} 母线引线` : '母线引线'
  }
  return voltage ? `${voltage} 一次连接线` : '一次导线'
}

/**
 * 提取工程端子接线表：
 * - 每页在内存离屏 Group 中执行 syncWireConnections(staging)，绝不触碰主画布；
 * - 严格只把 wire 与显式 Junction 放入 DisjointSet 合并电网络，母线（busbar）与设备端口一律作为终端叶子，
 *   绝不把同一母线上挂接的多台断路器误算为两两互连；
 * - 支持直连（2 终端字典序）、T接分支（>=3 终端优先母线侧作公共端共享 NET-xx）、断头悬空（<=1 终端 openEnded: true）。
 */
export function extractDrawingWirelist(
  drawingInput: Drawing,
  options: WirelistExtractOptions = {}
): WirelistExtractResult {
  const { scope = 'all', alreadyNormalized = false } = options
  const doc = alreadyNormalized ? drawingInput : normalizeDocument(drawingInput)
  const { project } = doc
  const allPages = getAllDrawingPages(doc)

  let targetPages: DrawingPage[]
  if (scope === 'current') {
    const activeId = options.activePageId ?? doc.activePageId
    const found = activeId ? allPages.find(p => p.id === activeId) : undefined
    targetPages = [found ?? getActiveDrawingPage(doc)]
  } else {
    targetPages = allPages
  }

  const customById = new Map<string, CustomSymbolDef>()
  if (Array.isArray(options.customSymbols)) {
    for (const sym of options.customSymbols) {
      if (sym && typeof sym.id === 'string' && sym.id) {
        customById.set(sym.id, sym)
      }
    }
  }
  for (const page of targetPages) {
    for (const extracted of extractProjectCustomSymbols(page.children)) {
      if (!customById.has(extracted.id)) {
        customById.set(extracted.id, extracted)
      }
    }
  }

  const entitiesById = new Map<string, Entity>(project.entities.map(ent => [ent.id, ent]))

  const allRows: WirelistRow[] = []
  let globalNetSeq = 0
  let openEndedCount = 0

  for (const page of targetPages) {
    let nodes: Object2D[] = []
    try {
      nodes = buildExportNodes(page.children, undefined, false, true, false)
      const staging = new Group()
      staging.add(...nodes)
      syncWireConnections(staging)

      const wires: Line[] = []
      const junctions: Img[] = []
      const targetsByUuid = new Map<string, Img | Line>()

      staging.traverse(item => {
        if (item instanceof Img) {
          targetsByUuid.set(item.uuid, item)
          if (item.userData?.junction === true) {
            junctions.push(item)
          }
        } else if (item instanceof Line) {
          const role = getLineRole(item)
          if (role === 'busbar') {
            targetsByUuid.set(item.uuid, item)
          } else if (role === 'wire') {
            wires.push(item)
          }
        }
      })

      staging.clear()

      if (wires.length === 0) {
        continue
      }

      // 确定性排序导线与连接点，消除输入数组顺序扰动
      wires.sort((a, b) => compareLex(a.uuid, b.uuid))
      junctions.sort((a, b) => compareLex(a.uuid, b.uuid))

      const junctionIdxByUuid = new Map<string, number>()
      junctions.forEach((j, idx) => junctionIdxByUuid.set(j.uuid, idx))

      // 核心拓扑红线：仅 wire 与显式 Junction 进入 DisjointSet！
      const dsu = new DisjointSet(wires.length + junctions.length)
      const wireTerminalLeaves: TerminalLeaf[][] = Array.from({ length: wires.length }, () => [])
      const wireDanglingEnds = new Array<number>(wires.length).fill(0)
      const wireDanglingNames: string[][] = Array.from({ length: wires.length }, () => [])
      const junctionDegree = new Array<number>(junctions.length).fill(0)

      for (let wIdx = 0; wIdx < wires.length; wIdx++) {
        const wire = wires[wIdx]
        const conns: WireConnections =
          wire.userData?.connections && typeof wire.userData.connections === 'object'
            ? (wire.userData.connections as WireConnections)
            : {}

        for (const side of ['start', 'end'] as const) {
          const link = conns[side]
          if (!link) {
            wireDanglingEnds[wIdx] += 1
            continue
          }
          const target = targetsByUuid.get(link.targetId)
          if (!target) {
            wireDanglingEnds[wIdx] += 1
            continue
          }

          if (target instanceof Img && target.userData?.junction === true) {
            const jIdx = junctionIdxByUuid.get(target.uuid)
            if (jIdx !== undefined) {
              dsu.union(wIdx, wires.length + jIdx)
              junctionDegree[jIdx] += 1
            } else {
              wireDanglingEnds[wIdx] += 1
            }
            continue
          }

          if (
            target instanceof Img &&
            isPortConnection(link) &&
            Array.isArray(target.userData?.ellipseData) &&
            link.portIndex >= 0 &&
            link.portIndex < target.userData.ellipseData.length
          ) {
            const { name: deviceName, voltage } = resolveDeviceDisplayName(
              target,
              entitiesById,
              customById
            )
            const portName = resolveDevicePortName(target, link.portIndex, customById)
            wireTerminalLeaves[wIdx].push({
              kind: 'device',
              uniqueKey: `dev:${target.uuid}:${link.portIndex}`,
              deviceName,
              portName,
              sortKey: `${deviceName}:${portName}`,
              voltage
            })
            continue
          }

          if (
            target instanceof Line &&
            isBusbar(target) &&
            isBusbarConnection(link) &&
            link.segmentIndex + 1 < target.pointCount
          ) {
            const { name: busName, voltage } = resolveBusbarDisplayName(target, entitiesById)
            wireTerminalLeaves[wIdx].push({
              kind: 'busbar',
              uniqueKey: `bus:${target.uuid}`,
              deviceName: busName,
              portName: '母线排',
              sortKey: `${busName}:母线排`,
              voltage
            })
            continue
          }

          wireDanglingEnds[wIdx] += 1
        }

        const customDanglingName = wireDanglingEnds[wIdx] > 0 ? getCustomWireName(wire) : ''
        if (customDanglingName) {
          for (let k = 0; k < wireDanglingEnds[wIdx]; k++) {
            wireDanglingNames[wIdx].push(customDanglingName)
          }
        }
      }

      type RawNetGroup = {
        wires: Line[]
        terminalsByKey: Map<string, TerminalLeaf>
        rawEndpointCount: number
        hasJunction: boolean
        danglingEnds: number
        danglingWireNames: string[]
      }

      const connectedJunctionRoots = new Set<number>()
      for (let jIdx = 0; jIdx < junctions.length; jIdx++) {
        connectedJunctionRoots.add(dsu.find(wires.length + jIdx))
      }

      const netGroups = new Map<number, RawNetGroup>()
      for (let wIdx = 0; wIdx < wires.length; wIdx++) {
        const root = dsu.find(wIdx)
        let grp = netGroups.get(root)
        if (!grp) {
          grp = {
            wires: [],
            terminalsByKey: new Map(),
            rawEndpointCount: 0,
            hasJunction: connectedJunctionRoots.has(root),
            danglingEnds: 0,
            danglingWireNames: []
          }
          netGroups.set(root, grp)
        }
        grp.wires.push(wires[wIdx])
        grp.danglingEnds += wireDanglingEnds[wIdx]
        grp.danglingWireNames.push(...wireDanglingNames[wIdx])
        for (const leaf of wireTerminalLeaves[wIdx]) {
          grp.rawEndpointCount += 1
          if (!grp.terminalsByKey.has(leaf.uniqueKey)) {
            grp.terminalsByKey.set(leaf.uniqueKey, leaf)
          }
        }
      }

      // 仅接入 1 根导线端点的孤立尽头 Junction 同样属于未延续悬空支路
      for (let jIdx = 0; jIdx < junctions.length; jIdx++) {
        if (junctionDegree[jIdx] === 1) {
          const root = dsu.find(wires.length + jIdx)
          const grp = netGroups.get(root)
          if (grp) {
            grp.danglingEnds += 1
          }
        }
      }

      type StagedNetExpansion = {
        sortSignature: string
        rows: Omit<WirelistRow, 'netId'>[]
      }

      const stagedNets: StagedNetExpansion[] = []

      for (const grp of netGroups.values()) {
        const terms = [...grp.terminalsByKey.values()].sort((a, b) => {
          const cmp = compareLex(a.sortKey, b.sortKey)
          return cmp !== 0 ? cmp : compareLex(a.uniqueKey, b.uniqueKey)
        })
        const hasBus = terms.some(t => t.kind === 'busbar')
        const cableType = inferCableType(terms, hasBus)
        const minWireUuid = grp.wires[0]?.uuid ?? ''
        const singleWireCustomName =
          grp.wires.length === 1 ? getCustomWireName(grp.wires[0]) : ''

        if (terms.length === 2) {
          const [first, second] = terms
          const rowsForNet: Omit<WirelistRow, 'netId'>[] = [
            {
              pageName: page.name,
              connectionType: grp.danglingEnds > 0 ? 'T接分支' : '直连',
              fromDevice: first.deviceName,
              fromPort: first.portName,
              toDevice: second.deviceName,
              toPort: second.portName,
              cableType,
              remark:
                grp.danglingEnds > 0
                  ? `T 接共 2 端（含 ${grp.danglingEnds} 个悬空端）`
                  : singleWireCustomName,
              openEnded: false
            }
          ]
          if (grp.danglingEnds > 0) {
            const hub = terms.find(t => t.kind === 'busbar') ?? first
            openEndedCount += grp.danglingEnds
            for (let d = 0; d < grp.danglingEnds; d++) {
              const wName = grp.danglingWireNames[d]
              rowsForNet.push({
                pageName: page.name,
                connectionType: '悬空',
                fromDevice: hub.deviceName,
                fromPort: hub.portName,
                toDevice: OPEN_ENDED_TERMINAL_LABEL,
                toPort: '-',
                cableType,
                remark: wName
                  ? `${wName}（含 ${grp.danglingEnds} 个悬空端）`
                  : `T 接支路未连接（含 ${grp.danglingEnds} 个悬空端）`,
                openEnded: true
              })
            }
          }
          stagedNets.push({
            sortSignature: `0\0${first.sortKey}\0${second.sortKey}\0${minWireUuid}`,
            rows: rowsForNet
          })
        } else if (terms.length >= 3) {
          const busTerms = terms.filter(t => t.kind === 'busbar')
          const hub = busTerms.length > 0 ? busTerms[0] : terms[0]
          const branches = terms.filter(t => t.uniqueKey !== hub.uniqueKey)
          const teeRemark =
            grp.danglingEnds > 0
              ? `T 接共 ${terms.length} 端（含 ${grp.danglingEnds} 个悬空端）`
              : `T 接共 ${terms.length} 端`
          const branchRows: Omit<WirelistRow, 'netId'>[] = branches.map(br => ({
            pageName: page.name,
            connectionType: 'T接分支',
            fromDevice: hub.deviceName,
            fromPort: hub.portName,
            toDevice: br.deviceName,
            toPort: br.portName,
            cableType,
            remark: teeRemark,
            openEnded: false
          }))
          if (grp.danglingEnds > 0) {
            openEndedCount += grp.danglingEnds
            for (let d = 0; d < grp.danglingEnds; d++) {
              const wName = grp.danglingWireNames[d]
              branchRows.push({
                pageName: page.name,
                connectionType: '悬空',
                fromDevice: hub.deviceName,
                fromPort: hub.portName,
                toDevice: OPEN_ENDED_TERMINAL_LABEL,
                toPort: '-',
                cableType,
                remark: wName
                  ? `${wName}（含 ${grp.danglingEnds} 个悬空端）`
                  : `T 接支路未连接（含 ${grp.danglingEnds} 个悬空端）`,
                openEnded: true
              })
            }
          }
          stagedNets.push({
            sortSignature: `1\0${hub.sortKey}\0${branches[0]?.sortKey ?? ''}\0${minWireUuid}`,
            rows: branchRows
          })
        } else if (terms.length === 1) {
          const only = terms[0]
          // 单终端但零悬空端（rawEndpointCount >= 2）：母线跨段短接或设备同端口自环
          const isClosedSelfLoop = grp.danglingEnds === 0 && grp.rawEndpointCount >= 2
          if (isClosedSelfLoop) {
            const defaultLoopRemark =
              only.kind === 'busbar' ? '同母线跨段短接' : '同端口自环（请检查接线）'
            const loopRemark = singleWireCustomName
              ? `${singleWireCustomName}（${defaultLoopRemark}）`
              : defaultLoopRemark
            stagedNets.push({
              sortSignature: `0\0${only.sortKey}\0${only.sortKey}\0${minWireUuid}`,
              rows: [
                {
                  pageName: page.name,
                  connectionType: '直连',
                  fromDevice: only.deviceName,
                  fromPort: only.portName,
                  toDevice: only.deviceName,
                  toPort: only.portName,
                  cableType,
                  remark: loopRemark,
                  openEnded: false
                }
              ]
            })
          } else {
            const count = Math.max(1, grp.danglingEnds)
            openEndedCount += count
            const openRows: Omit<WirelistRow, 'netId'>[] = []
            for (let d = 0; d < count; d++) {
              const wName = grp.danglingWireNames[d] || (count === 1 ? singleWireCustomName : '')
              openRows.push({
                pageName: page.name,
                connectionType: '悬空',
                fromDevice: only.deviceName,
                fromPort: only.portName,
                toDevice: OPEN_ENDED_TERMINAL_LABEL,
                toPort: '-',
                cableType,
                remark: wName
                  ? `${wName}（未连接悬空端）`
                  : count > 1
                    ? `存在未连接悬空端（含 ${count} 个悬空端）`
                    : '存在未连接悬空端',
                openEnded: true
              })
            }
            stagedNets.push({
              sortSignature: `2\0${only.sortKey}\0${OPEN_ENDED_TERMINAL_LABEL}\0${minWireUuid}`,
              rows: openRows
            })
          }
        } else {
          // 0 终端：两端全部悬空
          openEndedCount += 1
          stagedNets.push({
            sortSignature: `3\0${OPEN_ENDED_TERMINAL_LABEL}\0${minWireUuid}`,
            rows: [
              {
                pageName: page.name,
                connectionType: '悬空',
                fromDevice: OPEN_ENDED_TERMINAL_LABEL,
                fromPort: '-',
                toDevice: OPEN_ENDED_TERMINAL_LABEL,
                toPort: '-',
                cableType: '一次导线',
                remark: singleWireCustomName
                  ? `${singleWireCustomName}（两端均悬空）`
                  : '两端均未接入设备或母线',
                openEnded: true
              }
            ]
          })
        }
      }

      stagedNets.sort((a, b) => compareLex(a.sortSignature, b.sortSignature))

      for (const net of stagedNets) {
        globalNetSeq += 1
        const netId = formatNetCode(globalNetSeq)
        for (const r of net.rows) {
          allRows.push({
            netId,
            ...r
          })
        }
      }
    } finally {
      for (const node of nodes) node.destroy()
    }
  }

  return {
    rows: allRows,
    netCount: globalNetSeq,
    openEndedCount,
    hasWires: allRows.length > 0
  }
}

export function encodeWirelistCsv(result: WirelistExtractResult): string {
  return encodeCsvWithBom(
    WIRELIST_CSV_HEADERS,
    result.rows.map(r => [
      r.netId,
      r.pageName,
      r.connectionType,
      r.fromDevice,
      r.fromPort,
      r.toDevice,
      r.toPort,
      r.cableType,
      r.remark
    ])
  )
}
