import { UndoOutlined, RedoOutlined } from '@ant-design/icons'
import { App, Button, Checkbox, Modal } from 'antd'
import type { Rect } from '@/dxCanvas'
import { emptyTable, TABLE_LIMITS, type DrawingTable } from '@/dxCanvas/objects/drawingTable'
import type { EditorView } from '@/dxEditor'
import { updateNodesCommand } from '@/dxEditor/commands/editorCommands'
import { MAX_DRAWING_NUMBER } from '@/monitor/model'
import { registerCells } from '../tableCells'
import { TablePicker } from './TablePicker'
import { useTableDraft } from './useTableDraft'
import TableGrid from './TableGrid'
import './tableDialog.scss'

export type TableRequest = { target: Rect, row: number, col: number }
type Props = { editor: EditorView, request: TableRequest, onClose: () => void }

export default function TableDialog({ editor, request, onClose }: Props) {
  const { target } = request
  const initial: DrawingTable = target.userData.table ?? emptyTable()
  const draft = useTableDraft(initial, request.row, request.col)
  const { table,anchor:current,error,setError,focus,update } = draft
  const { cells } = table
  const rows = cells.length, cols = cells[0].length
  const { modal } = App.useApp()
  const limits = TABLE_LIMITS
  const entities = editor.project.entities
  const resize = (cells: string[][], r: number, c: number) => update({ cells }, undefined, [r,c])
  async function confirm(title: string) {
    return await modal.confirm({ title, okText: '继续', cancelText: '取消', centered: true, autoFocusButton: 'cancel' })
  }
  async function remove(axis: 'row' | 'col') {
    const [r, c] = current
    const row = axis === 'row'
    const affected = row ? cells[r] : cells.map(line => line[c])
    if (affected.some(Boolean) && !await confirm(row ? `删除第 ${r + 1} 行及其内容？` : `删除第 ${c + 1} 列及其内容？`)) return
    if (row) resize(cells.filter((_, i) => i !== r), Math.min(r, rows - 2), c)
    else resize(cells.map(line => line.filter((_, i) => i !== c)), r, Math.min(c, cols - 2))
  }
  const chooseSize = async (height: number, width: number) => {
    if (height === rows && width === cols) return
    const removed = cells.reduce((total, line, i) =>
      total + line.filter((value, j) => (i >= height || j >= width) && value).length, 0)
    if (removed && !await confirm(`缩小表格会删除 ${removed} 个有内容的单元格，继续吗？`)) return
    const next = Array.from({ length: height }, (_, i) =>
      Array.from({ length: width }, (_, j) => cells[i]?.[j] ?? ''))
    resize(next, Math.min(height - 1, current[0]), Math.min(width - 1, current[1]))
  }
  const populate = async () => {
    if (entities.length >= limits.rows) {
      setError(`当前有 ${entities.length} 台设备，清册最多容纳 ${limits.rows - 1} 台。请按间隔分表粘贴。`)
      return
    }
    if (cells.some(line => line.some(Boolean)) && !await confirm('用当前工程的设备清册替换表格内容？')) return
    update({ header: true, cells: registerCells(entities) }, undefined, [0,0])
  }
  const apply = () => {
    if (JSON.stringify(table) !== JSON.stringify(initial)) {
      // Keep the cell size the engineer picked when adding rows and columns.
      const height = target.height * (rows / initial.cells.length)
      const width = target.width * (cols / initial.cells[0].length)
      if (Math.max(height, width) > MAX_DRAWING_NUMBER) {
        setError('表格尺寸超过工程上限。请减少行列数或先缩小表格。')
        return
      }
      const patch: Record<string, unknown> = {
        userData: { ...target.userData, table }
      }
      if (rows !== initial.cells.length) patch.height = Math.max(1, height)
      if (cols !== initial.cells[0].length) patch.width = Math.max(1, width)
      updateNodesCommand(editor, [{ uuid: target.uuid, patch }], { label: '编辑表格' })
      editor.render()
    }
    onClose()
  }
  return <Modal title="编辑表格" open centered width={780} className="dx-table-dialog"
    onCancel={onClose} maskClosable={false} onOk={apply} okText="应用" okButtonProps={{ 'aria-label': '应用' }}
    cancelText="取消" afterOpenChange={open => { if (open) focus(request.row, request.col) }}>
    <div onKeyDown={draft.shortcut}>
      <div className="dx-table-actions">
        <Button size="small" aria-label="撤销表格操作" title="撤销表格操作 (Ctrl / ⌘ + Z)" disabled={!draft.canUndo}
          icon={<UndoOutlined />} onClick={draft.undo}/>
        <Button size="small" aria-label="重做表格操作" title="重做表格操作 (Ctrl / ⌘ + Shift + Z)" disabled={!draft.canRedo}
          icon={<RedoOutlined />} onClick={draft.redo}/>
        <TablePicker rows={rows} columns={cols} onSize={chooseSize}>
          <Button size="small" type="primary" aria-haspopup="grid">调整行列</Button>
        </TablePicker>
        <Button size="small" disabled={rows >= limits.rows} onClick={() =>
          resize([...cells, Array(cols).fill('')], rows, current[1])}>添加行</Button>
        <Button size="small" disabled={cols >= limits.columns} onClick={() =>
          resize(cells.map(line => [...line, '']), current[0], cols)}>添加列</Button>
        <Button size="small" disabled={rows < 2} onClick={() => remove('row')}>删除行</Button>
        <Button size="small" disabled={cols < 2} onClick={() => remove('col')}>删除列</Button>
        <Button size="small" type="link" disabled={!entities.length} onClick={populate}>填入设备清册</Button>
      </div>
      <div className="dx-table-style">
        <Checkbox checked={table.header} onChange={event => update({ header: event.target.checked })}>首行表头</Checkbox>
        <label>字号
          <input type="number" aria-label="表格字号" min={limits.minFont} max={limits.maxFont}
            key={table.fontSize} defaultValue={table.fontSize} onBlur={event => {
              const size = event.target.valueAsNumber
              if (Number.isInteger(size) && size >= limits.minFont && size <= limits.maxFont) update({ fontSize: size })
              else event.target.value = String(table.fontSize)
            }} />
        </label>
        <label>文字颜色<input type="color" value={table.color} onChange={e => update({ color: e.target.value },'color')} onBlur={draft.finish} /></label>
        <span>{rows} 行 × {cols} 列</span>
      </div>
      <TableGrid draft={draft}/>
      {error && <div className="dx-table-error" role="alert">{error}</div>}
      <p>拖选或按住 Shift 选择区域，可复制、剪切、清空或粘贴。Tab 换列，Enter 换行。最多 {limits.rows} 行、{limits.columns} 列。</p>
      <p>应用前可逐步撤销，应用后整表记为一步。设备清册保留填入时的内容。</p>
    </div>
  </Modal>
}
