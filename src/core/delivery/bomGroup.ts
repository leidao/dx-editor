import type { BomLedgerStatus, BomRow } from '#core/delivery/bom'

export type DetailedUnit = {
  pageNames: string[]
  code: string
  symbolType: string
  name: string
  voltage: string
  quantity: number
  pointIds: Set<string>
  ledgerStatus: BomLedgerStatus
  sortOrder: number
}

export function formatBomRows(
  detailedUnits: readonly DetailedUnit[],
  mode: 'grouped' | 'detailed'
): BomRow[] {
  if (mode === 'detailed') {
    return detailedUnits.map((u, i) => ({
      index: i + 1,
      pages: u.pageNames.join('、'),
      code: u.code,
      symbolType: u.symbolType,
      name: u.name,
      voltage: u.voltage,
      quantity: u.quantity,
      pointCount: u.pointIds.size,
      ledgerStatus: u.ledgerStatus
    }))
  }

  type GroupAcc = {
    symbolType: string
    voltage: string
    ledgerStatus: BomLedgerStatus
    pageNames: Set<string>
    codes: Set<string>
    names: Set<string>
    quantity: number
    pointIds: Set<string>
    firstOrder: number
  }
  const groups = new Map<string, GroupAcc>()
  for (const unit of detailedUnits) {
    const key = `${unit.ledgerStatus}\0${unit.symbolType}\0${unit.voltage}`
    let g = groups.get(key)
    if (!g) {
      g = {
        symbolType: unit.symbolType,
        voltage: unit.voltage,
        ledgerStatus: unit.ledgerStatus,
        pageNames: new Set(unit.pageNames),
        codes: new Set(unit.code !== '-' ? [unit.code] : []),
        names: new Set([unit.name]),
        quantity: unit.quantity,
        pointIds: new Set(unit.pointIds),
        firstOrder: unit.sortOrder
      }
      groups.set(key, g)
    } else {
      for (const p of unit.pageNames) g.pageNames.add(p)
      if (unit.code !== '-') g.codes.add(unit.code)
      g.names.add(unit.name)
      g.quantity += unit.quantity
      for (const pid of unit.pointIds) g.pointIds.add(pid)
    }
  }
  return [...groups.values()]
    .sort((a, b) =>
      a.ledgerStatus !== b.ledgerStatus
        ? a.ledgerStatus === '已关联台账'
          ? -1
          : 1
        : a.firstOrder - b.firstOrder
    )
    .map((g, i) => {
      const nameList = [...g.names]
      const codeList = [...g.codes]
      return {
        index: i + 1,
        pages: [...g.pageNames].join('、'),
        code: g.ledgerStatus === '未关联台账' || codeList.length === 0 ? '-' : codeList.join('、'),
        symbolType: g.symbolType,
        name:
          nameList.length <= 4
            ? nameList.join('、')
            : `${nameList.slice(0, 3).join('、')} 等 ${nameList.length} 项`,
        voltage: g.voltage,
        quantity: g.quantity,
        pointCount: g.pointIds.size,
        ledgerStatus: g.ledgerStatus
      }
    })
}
