import {
  compareLex,
  getCustomWireName,
  inferCableType,
  OPEN_ENDED_TERMINAL_LABEL,
  type TerminalLeaf,
  type WirelistRow
} from '#core/delivery/wirelistHelpers'
import type { IObject } from '#core/types'

export type RawNetGroup = {
  wires: IObject[]
  terminalsByKey: Map<string, TerminalLeaf>
  rawEndpointCount: number
  danglingEnds: number
  danglingWireNames: string[]
}

export function expandWirelistNetGroups(
  pageName: string,
  netGroups: Iterable<RawNetGroup>
): {
  stagedNets: Array<{ sortSignature: string; rows: Omit<WirelistRow, 'netId'>[] }>
  pageOpenEnds: number
} {
  const stagedNets: Array<{ sortSignature: string; rows: Omit<WirelistRow, 'netId'>[] }> = []
  let pageOpenEnds = 0

  for (const grp of netGroups) {
    const terms = [...grp.terminalsByKey.values()].sort((a, b) => {
      const cmp = compareLex(a.sortKey, b.sortKey)
      return cmp !== 0 ? cmp : compareLex(a.uniqueKey, b.uniqueKey)
    })
    const cableType = inferCableType(
      terms,
      terms.some(t => t.kind === 'busbar')
    )
    const minWireUuid = String(grp.wires[0]?.uuid ?? '')
    const singleWireCustomName = grp.wires.length === 1 ? getCustomWireName(grp.wires[0]) : ''

    if (terms.length === 2) {
      const [first, second] = terms
      const rowsForNet: Omit<WirelistRow, 'netId'>[] = [
        {
          pageName,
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
        pageOpenEnds += grp.danglingEnds
        for (let d = 0; d < grp.danglingEnds; d++) {
          const wName = grp.danglingWireNames[d]
          rowsForNet.push({
            pageName,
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
      const hub = terms.find(t => t.kind === 'busbar') ?? terms[0]
      const branches = terms.filter(t => t.uniqueKey !== hub.uniqueKey)
      const teeRemark =
        grp.danglingEnds > 0
          ? `T 接共 ${terms.length} 端（含 ${grp.danglingEnds} 个悬空端）`
          : `T 接共 ${terms.length} 端`
      const branchRows: Omit<WirelistRow, 'netId'>[] = branches.map(br => ({
        pageName,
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
        pageOpenEnds += grp.danglingEnds
        for (let d = 0; d < grp.danglingEnds; d++) {
          const wName = grp.danglingWireNames[d]
          branchRows.push({
            pageName,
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
      if (grp.danglingEnds === 0 && grp.rawEndpointCount >= 2) {
        const defaultLoopRemark =
          only.kind === 'busbar' ? '同母线跨段短接' : '同端口自环（请检查接线）'
        stagedNets.push({
          sortSignature: `0\0${only.sortKey}\0${only.sortKey}\0${minWireUuid}`,
          rows: [
            {
              pageName,
              connectionType: '直连',
              fromDevice: only.deviceName,
              fromPort: only.portName,
              toDevice: only.deviceName,
              toPort: only.portName,
              cableType,
              remark: singleWireCustomName
                ? `${singleWireCustomName}（${defaultLoopRemark}）`
                : defaultLoopRemark,
              openEnded: false
            }
          ]
        })
      } else {
        const count = Math.max(1, grp.danglingEnds)
        pageOpenEnds += count
        const openRows: Omit<WirelistRow, 'netId'>[] = []
        for (let d = 0; d < count; d++) {
          const wName = grp.danglingWireNames[d] || (count === 1 ? singleWireCustomName : '')
          openRows.push({
            pageName,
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
      pageOpenEnds += 1
      stagedNets.push({
        sortSignature: `3\0${OPEN_ENDED_TERMINAL_LABEL}\0${minWireUuid}`,
        rows: [
          {
            pageName,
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
  return { stagedNets, pageOpenEnds }
}
