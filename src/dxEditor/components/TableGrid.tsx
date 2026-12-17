import { useRef, type ClipboardEvent } from 'react'
import { TABLE_LIMITS } from '@/dxCanvas/objects/drawingTable'
import { pasteCells } from '../tableCells'
import type { Cell, useTableDraft } from './useTableDraft'

type Draft = ReturnType<typeof useTableDraft>
const columnName = (index:number) => String.fromCharCode(65+index)

export default function TableGrid({ draft }: { draft:Draft }) {
  const { table,grid,anchor,end,range,focus,update,finish,setError } = draft
  const { cells } = table
  const rows = cells.length, cols = cells[0].length
  const first = Math.min(anchor[0],end[0]), last = Math.max(anchor[0],end[0])
  const left = Math.min(anchor[1],end[1]), right = Math.max(anchor[1],end[1])
  const multiple = first !== last || left !== right
  const drag = useRef<Cell>()
  const select = (a:Cell,b:Cell) => {
    focus(...a)
    range(a,b)
  }
  const clear = () => {
    const next = cells.slice()
    for (let i=first;i<=last;i++) next[i] = cells[i].slice().fill('',left,right+1)
    update({cells:next})
  }
  const copy = (event:ClipboardEvent) => {
    if (!multiple) return
    event.preventDefault()
    const text = cells.slice(first,last+1).map(line => line.slice(left,right+1)
      .map(cell => cell.replace(/[\t\r\n]+/g,' ')).join('\t')).join('\n')
    event.clipboardData.setData('text/plain',text)
    if (event.type === 'cut') clear()
  }
  return <div className="dx-table-cells" onCopy={copy} onCut={copy}>
    <table ref={grid} aria-label="表格内容" style={{ minWidth: cols * 130 + 36 }}>
      <thead><tr>
        <th><button type="button" aria-label="选择全部单元格" tabIndex={-1}
          onClick={() => select([0,0],[rows-1,cols-1])}>◢</button></th>
        {cells[0].map((_,j)=><th scope="col" key={j} className={j>=left && j<=right ? 'current' : ''}>
          <button type="button" tabIndex={-1} aria-label={'选择第 '+(j+1)+' 列'}
            onClick={() => select([0,j],[rows-1,j])}>{columnName(j)}</button>
        </th>)}
      </tr></thead>
      <tbody>{cells.map((line,i)=><tr key={i} className={table.header && !i ? 'heading' : ''}>
        <th scope="row" className={i>=first && i<=last ? 'current' : ''}>
          <button type="button" tabIndex={-1} aria-label={'选择第 '+(i+1)+' 行'}
            onClick={() => select([i,0],[i,cols-1])}>{i+1}</button>
        </th>
        {line.map((value,j) => <td key={j} aria-selected={i>=first && i<=last && j>=left && j<=right}>
          <input aria-label={'第 '+(i+1)+' 行第 '+(j+1)+' 列'} maxLength={TABLE_LIMITS.text}
            className={anchor[0]===i && anchor[1]===j ? 'active' : undefined} value={value}
            onFocus={() => range([i,j])} onBlur={finish} autoComplete="off"
            onMouseDown={event => {
              if (event.button !== 0) return
              if (event.shiftKey) {
                event.preventDefault()
                select(anchor,[i,j])
                return
              }
              drag.current = [i,j]
              range([i,j])
            }}
            onMouseEnter={event => {
              if (event.buttons === 1 && drag.current) range(drag.current,[i,j])
              else drag.current = undefined
            }}
            onMouseUp={() => { drag.current = undefined }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
              if (multiple && (e.key==='Backspace' || e.key==='Delete')) {
                e.preventDefault()
                clear()
              }
              if (e.key==='Enter') {
                e.preventDefault()
                focus(i + (e.shiftKey ? -1 : 1),j)
              }
              if (e.key==='ArrowDown' || e.key==='ArrowUp' || e.key==='ArrowLeft' || e.key==='ArrowRight') {
                const dy = e.key==='ArrowDown' ? 1 : e.key==='ArrowUp' ? -1 : 0
                const dx = e.key==='ArrowRight' ? 1 : e.key==='ArrowLeft' ? -1 : 0
                // Keep horizontal caret editing inside the text until its edge.
                if (dx && !multiple && (dx<0 ? e.currentTarget.selectionStart !== 0 : e.currentTarget.selectionEnd !== value.length)) return
                e.preventDefault()
                if (!e.shiftKey) return focus(i+dy,j+dx)
                const r = Math.min(rows-1,Math.max(0,end[0]+dy))
                const c = Math.min(cols-1,Math.max(0,end[1]+dx))
                range(anchor,[r,c])
                grid.current?.tBodies[0].rows[r].cells[c+1].scrollIntoView({block:'nearest',inline:'nearest'})
              }
            }}
            onPaste={event => {
              const text = event.clipboardData.getData('text/plain')
              if (!multiple && !/[\r\n\t]/.test(text) && text.length<=TABLE_LIMITS.text) return
              event.preventDefault()
              try {
                update({cells:pasteCells(cells,first,left,text)},undefined,[first,left])
              } catch (error) { setError((error as Error).message) }
            }}
            onChange={event => {
              const next = cells.slice()
              next[i] = line.slice()
              next[i][j] = event.target.value
              range([i,j])
              update({cells:next},i+':'+j)
            }} />
        </td>)}
      </tr>)}</tbody>
    </table>
  </div>
}
