import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { DrawingTable } from '@/dxCanvas/objects/drawingTable'

export type Cell = [number, number]
type Step = { table: DrawingTable, anchor: Cell, end: Cell }
const limit = 50

/** The modal owns its changes until Apply. Cell edits share unchanged rows
 * and coalesce while the same input remains focused. */
export function useTableDraft(initial: DrawingTable, row: number, col: number) {
  const [table,setTable] = useState(initial)
  const [anchor,setAnchor] = useState<Cell>([row,col])
  const [end,setEnd] = useState<Cell>([row,col])
  const [error,setError] = useState('')
  const undo = useRef<Step[]>([]), redo = useRef<Step[]>([])
  const editing = useRef<string>()
  const grid = useRef<HTMLTableElement>(null)
  const restore = useRef<Step>()
  const input = (r:number,c:number) => grid.current?.tBodies[0]?.rows[r]?.cells[c+1]?.querySelector('input')
  const range = (from:Cell,to:Cell = from) => {
    setAnchor(from)
    setEnd(to)
  }
  const focus = (r:number,c:number) => {
    const cell = input(r,c)
    if (!cell) return
    cell.focus()
    cell.select()
    range([r,c])
  }
  useLayoutEffect(() => {
    const step = restore.current
    if (!step) return
    restore.current = undefined
    focus(...step.anchor)
    range(step.anchor,step.end)
  })
  const finish = () => { editing.current = undefined }
  const update = (change:Partial<DrawingTable>, key?:string, position?:Cell) => {
    setError('')
    const next = { ...table,...change }
    if (JSON.stringify(next) === JSON.stringify(table)) return
    if (!key || editing.current !== key) {
      undo.current.push({table,anchor,end})
      if (undo.current.length > limit) undo.current.shift()
    }
    redo.current.length = 0
    editing.current = key
    if (position) restore.current = {table:next,anchor:position,end:position}
    setTable(next)
  }
  const step = (forward:boolean) => {
    const from = forward ? redo : undo
    const to = forward ? undo : redo
    const target = from.current.pop()
    if (!target) return
    to.current.push({table,anchor,end})
    finish()
    setError('')
    restore.current = target
    setTable(target.table)
  }
  const shortcut = (e:KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.altKey || !(e.ctrlKey || e.metaKey)) return
    if (e.target instanceof HTMLInputElement && e.target.type !== 'text') return
    const key = e.key.toLowerCase()
    if (key !== 'z' && key !== 'y') return
    e.preventDefault()
    step(key === 'y' || e.shiftKey)
  }
  return {table,anchor,end,range,error,setError,grid,focus,finish,update,shortcut,
    undo:() => step(false), redo:() => step(true), canUndo:!!undo.current.length, canRedo:!!redo.current.length}
}
