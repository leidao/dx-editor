import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Group, type Object2D } from '@/dxCanvas'
import type { LayerFocus } from '@/dxEditor/layerAccess'

type Row = { obj: Object2D, depth: number }
const buffer = 4

export function flattenLayers(list: Object2D[], collapsed: Set<string>, term: string) {
  const rows: Row[] = []
  const visit = (objects: Object2D[], depth: number) => {
    for (let i = objects.length - 1; i >= 0; i--) {
      const obj = objects[i]
      const index = rows.length
      rows.push({ obj, depth })
      if (obj instanceof Group && (term || !collapsed.has(obj.uuid))) visit(obj.children, depth + 1)
      // Search keeps a parent when any descendant matched, even if the group was collapsed.
      if (term && rows.length === index + 1 && !obj.name.toLocaleLowerCase().includes(term)) rows.pop()
    }
  }
  visit(list, 0)
  return rows
}

export function useLayerWindow(rows: Row[], focus: LayerFocus | undefined, highlight: Object2D | undefined, editing: Object2D | null) {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(0)
  const [pitch, setPitch] = useState(31)
  const [scrollTop, setScrollTop] = useState(0)
  const populated = rows.length > 0

  useLayoutEffect(() => {
    const tree = ref.current!
    const measure = () => {
      setHeight(tree.clientHeight)
      const row = tree.querySelector<HTMLElement>('[role=treeitem]')
      if (row?.offsetHeight) setPitch(row.offsetHeight)
    }
    measure()
    // An inactive tab can still be zero-sized after aria-hidden changes. Observe the
    // scrollport itself and remeasure the row on viewport changes (mobile CSS).
    const observer = new ResizeObserver(measure)
    observer.observe(tree)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [populated])

  const current = useMemo(() => highlight ? rows.findIndex(row => row.obj === highlight) : -1, [rows, highlight])
  useLayoutEffect(() => {
    const tree = ref.current!
    if (!height || !tree.clientHeight) return
    if (current >= 0) tree.scrollTop = (current + 0.5) * pitch - tree.clientHeight / 2
    setScrollTop(tree.scrollTop)
  }, [current, highlight, focus, height, pitch, rows.length])

  const total = rows.length * pitch
  const top = Math.min(scrollTop, Math.max(0, total - height))
  const start = Math.max(0, Math.floor(top / pitch) - buffer)
  const end = Math.min(rows.length, Math.ceil((top + height) / pitch) + buffer)
  const indices = Array.from({ length: end - start }, (_, i) => start + i)
  // Keep just the focused input mounted outside the window so scrolling cannot
  // trigger blur, discard the draft, or move it to a recycled list position.
  const pinned = useMemo(() => editing ? rows.findIndex(row => row.obj === editing) : -1, [rows, editing])
  if (pinned >= 0 && pinned < start) indices.unshift(pinned)
  if (pinned >= end) indices.push(pinned)
  return { ref, total, pitch, indices, setScrollTop, active: height > 0 }
}
