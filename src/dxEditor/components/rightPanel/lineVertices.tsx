import { Button } from 'antd'
import { DoubleLeftOutlined, DoubleRightOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Line } from '@/dxCanvas'
import { MAX_CURVE_KNOTS } from '@/dxCanvas/objects/drawingPath'
import EditorContext from '@/dxEditor/context'
import { EditorEvent } from '@/dxEditor/event'
import { getLineRole } from '@/dxEditor/wireConnections'
import NumberInput from './components/numberInput'
import './lineVertices.scss'

const PAGE_SIZE = 12
const ends = ['start', 'end'] as const

const LineVertices = ({ selectList }: { selectList: Line[] }) => {
  const editor = useContext(EditorContext)
  const line = selectList.length === 1 ? selectList[0] : null
  const count = line?.pointCount ?? 0
  const last = Math.max(0, Math.ceil(count / PAGE_SIZE) - 1)
  const focused = editor?.vertexEditor.focusedEnd
  // The inspector is keyed by selection. Refreshing this same line keeps its page.
  const [page, setPage] = useState(() => focused === 'end' ? last : 0)
  const current = Math.min(page, last)
  const focusedRow = useRef<HTMLTableRowElement>(null)
  const [request, setRequest] = useState(0)
  useLayoutEffect(() => {
    focusedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [focused, current, request])
  const [, refresh] = useState(0)
  useEffect(() => {
    if (!editor) return
    const update = () => refresh(value => value + 1)
    editor.addEventListener(EditorEvent.UPDATE, update)
    editor.addEventListener(EditorEvent.DRAG, update)
    return () => {
      editor.removeEventListener(EditorEvent.UPDATE, update)
      editor.removeEventListener(EditorEvent.DRAG, update)
    }
  }, [editor])
  if (!line || !editor || !count) return null
  const start = current * PAGE_SIZE
  const matrix = line.worldMatrix
  const { connections } = line.userData
  const drawing = getLineRole(line) === 'drawing'
  const fixedCount = drawing && line.userData.pathKind !== 'curve'
  const insertAfter = (index: number) => {
    editor.vertexEditor.insertAfter(index)
    setPage(Math.floor((index + 1) / PAGE_SIZE))
  }

  return <section className="dx-line-vertices" aria-label="折点">
    <header>
      <h3>{drawing ? '控制点' : '折点'} <span>{count}</span></h3>
      {last > 0 && <nav aria-label="折点分页">
        <Button type="text" size="small" title="首页" aria-label="首页" icon={<DoubleLeftOutlined />}
          disabled={!current} onClick={() => setPage(0)} />
        <Button type="text" size="small" title="上一页" aria-label="上一页" icon={<LeftOutlined />}
          disabled={!current} onClick={() => setPage(current - 1)} />
        <span aria-live="polite">{current + 1} / {last + 1}</span>
        <Button type="text" size="small" title="下一页" aria-label="下一页" icon={<RightOutlined />}
          disabled={current === last} onClick={() => setPage(current + 1)} />
        <Button type="text" size="small" title="末页" aria-label="末页" icon={<DoubleRightOutlined />}
          disabled={current === last} onClick={() => setPage(last)} />
      </nav>}
    </header>
    {getLineRole(line) === 'wire' && <div className="dx-wire-ends" role="group" aria-label="接线端点">
      {ends.map(end => {
        const label = end === 'start' ? '起点' : '终点'
        return <button key={end} type="button" aria-label={'定位' + label} aria-pressed={focused === end}
          onClick={() => {
            editor.vertexEditor.focusEndpoint(end)
            setPage(end === 'end' ? last : 0)
            setRequest(value => value + 1)
          }}>
          {label}<span className={connections?.[end] ? 'connected' : undefined}>{connections?.[end] ? '已连接' : '未连接'}</span>
        </button>
      })}
    </div>}
    <p>{drawing ? (line.userData.pathKind === 'arc' ? '拖动第 2 点调整弧度，三点共线时显示直线。' : '可拖动蓝色控制点。') + '手绘线不参与电气接线。'
      : connections?.start || connections?.end
      ? '移动已连接的端点会解除该端连接。'
      : '可在画布中直接拖动折点。'}</p>
    <table aria-label="折点坐标">
      <thead><tr><th>序号</th><th>X</th><th>Y</th><th>{fixedCount ? '位置' : '操作'}</th></tr></thead>
      <tbody>{Array.from({ length: Math.min(PAGE_SIZE, count - start) }, (_, offset) => {
        const index = start + offset
        const number = index + 1
        const world = line.pointAt(index).applyMatrix3(matrix)
        const end = index === 0 ? 'start' : number === count ? 'end' : undefined
        const connection = end && connections?.[end]
        const highlight = !!end && end === focused
        return <tr key={index} aria-current={highlight || undefined} ref={highlight ? focusedRow : undefined}>
          <th scope="row">{number}{connection && <span className="dx-vertex-connected" title="已连接">●</span>}</th>
          <td><NumberInput aria-label={`折点 ${number} X`} value={world.x}
            onChange={value => editor.vertexEditor.changeCoordinate(index, 'x', value)} /></td>
          <td><NumberInput aria-label={`折点 ${number} Y`} value={world.y}
            onChange={value => editor.vertexEditor.changeCoordinate(index, 'y', value)} /></td>
          <td>{fixedCount ? end === 'start' ? '起点' : end === 'end' ? '终点' : '弧上点' : number < count && <>
            <Button size="small" title="在后面插入折点" aria-label={`在折点 ${number} 后插入`}
              disabled={drawing && count >= MAX_CURVE_KNOTS}
              onClick={() => insertAfter(index)}>+</Button>
            {index > 0 && <Button size="small" title="删除折点" aria-label={`删除折点 ${number}`}
              onClick={() => editor.vertexEditor.remove(index)}>−</Button>}
          </>}</td>
        </tr>
      })}</tbody>
    </table>
  </section>
}

export default LineVertices
