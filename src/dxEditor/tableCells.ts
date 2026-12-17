import { TABLE_LIMITS } from '@/dxCanvas/objects/drawingTable'
import type { Entity } from '@/monitor/model'

export const registerCells = (entities: Entity[]) => [
  ['设备编码', '设备名称', '电压等级', '安装位置'],
  ...entities.map(item => [item.code, item.name, item.voltage, item.location])
]

/** Copy only a plain, tab-separated block. No HTML or formulas are interpreted. */
export function pasteCells(cells: string[][], row: number, col: number, text: string) {
  const { rows, columns, text: max } = TABLE_LIMITS
  if (text.length > rows * columns * (max + 2)) throw new Error('粘贴内容过长')
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
  if (row + lines.length > rows) throw new Error(`表格最多 ${rows} 行，未粘贴`)
  const block = lines.map(line => line.split('\t'))
  const width = Math.max(cells[0].length, ...block.map(line => col + line.length))
  if (width > columns) throw new Error(`表格最多 ${columns} 列，未粘贴`)
  if (block.some(line => line.some(value => value.length > max))) {
    throw new Error(`每个单元格最多 ${max} 个字符，未粘贴`)
  }
  return Array.from({ length: Math.max(cells.length, row + block.length) }, (_, i) =>
    Array.from({ length: width }, (_, j) => block[i - row]?.[j - col] ?? cells[i]?.[j] ?? ''))
}
