import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { App, Button, Popover } from 'antd'
import { emptyTable, TABLE_LIMITS, type DrawingTable } from '@/dxCanvas/objects/drawingTable'
import type { EditorView } from '@/dxEditor'
import { registerCells } from '../tableCells'
import './tablePicker.scss'

const axis = Array.from({ length: 9 }, (_, i) => i + 1)
const inside = (n: number, limit: number) => Number.isInteger(n) && n >= 1 && n <= limit
const label = (r: number, c: number) => r + ' 行 × ' + c + ' 列'
type Props = {
  rows?: number, columns?: number, onSize: (rows: number, columns: number) => void
  editor?: EditorView, children: ReactElement
  onTemplate?: (name: string, cells: string[][]) => void
}

function PickerGrid({ rows, columns, onSize, actions }: Required<Pick<Props, 'rows' | 'columns' | 'onSize'>> & { actions?: ReactNode }) {
  const [row, setRow] = useState(String(rows))
  const [col, setCol] = useState(String(columns))
  const valid = inside(+row, TABLE_LIMITS.rows) && inside(+col, TABLE_LIMITS.columns)
  const [r, c] = [Math.min(9, +row || 1), Math.min(9, +col || 1)]
  const grid = useRef<HTMLDivElement>(null)
  const preview = (i: number, j: number) => {
    setRow(String(i))
    setCol(String(j))
  }
  // The first focus should not shrink a pre-existing large table to 9 × 9.
  useEffect(() => {
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true })
  }, [])
  const navigate = (e: KeyboardEvent, i: number, j: number) => {
    const key = e.key
    if (e.nativeEvent.isComposing || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(key)) return
    e.preventDefault()
    const nextRow = Math.min(9, Math.max(1, i + (key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0)))
    const nextCol = key === 'Home' ? 1 : key === 'End' ? 9 :
      Math.min(9, Math.max(1, j + (key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0)))
    preview(nextRow, nextCol)
    grid.current?.querySelectorAll<HTMLButtonElement>('button')[(nextRow - 1) * 9 + nextCol - 1].focus()
  }
  return <div className="dx-table-picker">
    <div className="dx-grid-title">
      <b>{actions ? '插入表格' : '调整行列'}</b>
      <output aria-live="polite">{valid ? label(+row, +col) : '请检查行列数'}</output>
    </div>
    <div ref={grid} role="grid" aria-label="选择表格行列" aria-multiselectable="true">
      {axis.map(i => <div role="row" key={i}>{axis.map(j => <button type="button" key={j}
        role="gridcell" aria-label={label(i, j)} tabIndex={i === r && j === c ? 0 : -1}
        aria-selected={valid && i <= r && j <= c}
        onPointerEnter={e => { if (e.pointerType !== 'touch') preview(i, j) }}
        onKeyDown={e => navigate(e, i, j)} onClick={() => onSize(i, j)} />)}</div>)}
    </div>
    <form onSubmit={e => { e.preventDefault(); if (valid) onSize(+row, +col) }}>
      <label><input type="number" aria-label="表格行数" min={1} max={TABLE_LIMITS.rows}
        value={row} onChange={e => setRow(e.target.value)} />行</label>×
      <label><input type="number" aria-label="表格列数" min={1} max={TABLE_LIMITS.columns}
        value={col} onChange={e => setCol(e.target.value)} />列</label>
      <Button size="small" type="primary" htmlType="submit" disabled={!valid}>{actions ? '开始放置' : '调整大小'}</Button>
    </form>
    {!valid && <div role="alert">行数 1–{TABLE_LIMITS.rows}，列数 1–{TABLE_LIMITS.columns}，请输入整数。</div>}
    {actions}
  </div>
}

export function TablePicker({ rows = 4, columns = 3, onSize, onTemplate, editor, children }: Props) {
  const [open, setOpen] = useState(false)
  const { message } = App.useApp()
  useEffect(() => {
    if (!open) return
    const close = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      if (editor) document.getElementById('dx-insert-table')?.focus()
    }
    // Clicking the canvas directly still starts the familiar default 4 × 3 table.
    const direct = (event: PointerEvent) => {
      if (event.button !== 0) return
      setOpen(false)
      editor?.tool.setActiveTool('drawTable')
    }
    window.addEventListener('keydown', close, true)
    editor?.domElement.addEventListener('pointerdown', direct, true)
    return () => {
      window.removeEventListener('keydown', close, true)
      editor?.domElement.removeEventListener('pointerdown', direct, true)
    }
  }, [open, editor])
  const template = (register: boolean) => {
    if (!editor || !onTemplate) return
    const { name, entities } = editor.project
    if (register && (!entities.length || entities.length >= TABLE_LIMITS.rows)) {
      message.warning(entities.length ? '清册最多容纳 49 台设备，请按间隔分表。' : '请先在数据管理中添加设备。')
      return
    }
    setOpen(false)
    if (register) onTemplate('设备清册', registerCells(entities))
    else onTemplate('图签', [['工程名称', name, '图号', ''], ['图名', '一次接线图', '版本', 'A'], ['设计', '', '校核', '']])
  }
  // Zooming the popover moves cells under a stationary pointer while it opens.
  return <Popover arrow={false} trigger="click" transitionName="" destroyTooltipOnHide open={open} onOpenChange={value => {
    if (value) editor?.finishTool()
    setOpen(value)
  }} placement={editor && window.innerWidth > 1130 ? 'bottomLeft' : 'bottom'}
    overlayInnerStyle={{ padding: 0 }}
    content={<>{open && <PickerGrid rows={rows} columns={columns} onSize={(r, c) => {
      setOpen(false)
      onSize(r, c)
    }} actions={editor && <div className="dx-grid-presets">
      <button type="button" onClick={() => template(true)} title="插入当前台账快照">设备清册</button>
      <button type="button" onClick={() => template(false)}>工程图签</button>
      <span>最多 50 × 12</span>
    </div>} />}</>}>
    {children}
  </Popover>
}

export function TableInsert({ editor, children }: { editor: EditorView, children: ReactElement }) {
  const start = (table: DrawingTable, name = '表格') => editor.tool.setActiveTool('drawTable', { name, table })
  return <TablePicker editor={editor} onSize={(rows, cols) => start(emptyTable(rows, cols))}
    onTemplate={(name, cells) => start({ ...emptyTable(), cells, header: name === '设备清册' }, name)}>
    {children}
  </TablePicker>
}
