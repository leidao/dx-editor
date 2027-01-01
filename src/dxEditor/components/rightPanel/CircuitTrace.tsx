import { useLayoutEffect, useMemo, useState } from 'react'
import { Select } from 'antd'
import type { Object2D } from '@/dxCanvas'
import { getSymbolPorts, Img } from '@/dxCanvas'
import { ExpandOutlined, NodeIndexOutlined, CloseOutlined } from '@ant-design/icons'
import type { EditorView } from '@/dxEditor'
import { traceCircuit, type CircuitTrace } from '@/dxEditor/connectionTrace'
import { TraceLayer, traceSurface } from '@/dxEditor/selector/traceLayer'
import { blockedLayer } from '@/dxEditor/layerAccess'
import { kindOf } from '@/monitor/references'
import './circuitTrace.scss'

type Entry = { node: Object2D, label: string, issue?: boolean, end?: 'start' | 'end' }
const pageSize = 6
function entriesOf(trace: CircuitTrace): Entry[] {
  const ends = trace.open.map(({wire,side}) => ({
    node:wire, label:side === 'start' ? '起点悬空' : '终点悬空', issue:true, end:side
  }))
  const terminals = trace.ports.map(({target,portIndex}) => ({
    node:target, label:target.userData.junction ? '连接点' : '端口 ' + (portIndex+1)
  }))
  const loose = new Set(ends.map(e => e.node))
  return [
    ...ends,
    ...terminals.filter(pin => !pin.node.userData.junction),
    ...trace.busbars.map(node => ({node,label:'母线'})),
    ...terminals.filter(pin => pin.node.userData.junction),
    ...trace.wires.filter(node => !loose.has(node)).map(node => ({node,label:'导线'}))
  ]
}

function Result({ trace, editor }: { trace: CircuitTrace, editor: EditorView }) {
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const { sky, tree } = editor
  useLayoutEffect(() => {
    const layer = new TraceLayer(editor,trace)
    sky.add(layer)
    sky.render()
    return () => {
      sky.remove(layer)
      sky.render()
    }
  }, [editor,sky,trace])

  const list = useMemo(() => entriesOf(trace), [trace])
  const items = useMemo(() => {
    const term = search.trim().toLowerCase()
    return term ? list.filter(({node,label}) => (node.name + ' ' + label).toLowerCase().includes(term)) : list
  },[list,search])
  const last = Math.max(0, Math.ceil(items.length / pageSize) - 1)
  const current = Math.min(page,last)
  const start = current*pageSize
  const tees = trace.ports.filter(pin => pin.target.userData.junction).length
  const fit = () => {
    const nodes = new Set<Object2D>([...trace.wires,...trace.busbars,...trace.ports.map(pin=>pin.target)])
    editor.fitToWindow = false
    const padding = editor.getViewportFitPadding?.(44) ?? 44
    editor.orbitControler.zoomGraph([...nodes].filter(node => traceSurface(node,tree) === 'world'),padding,1.8)
    editor.render()
  }

  return <section className="dx-trace-result" aria-label="接线追踪结果">
    <header>
      <strong>{trace.wires.length} 条导线 · {trace.busbars.length} 条母线</strong>
      <button aria-label="适合接线" title="缩放至全部可见接线" onClick={fit}><ExpandOutlined /> 适合接线</button>
    </header>
    <div>{trace.ports.length-tees} 个端口 · {tees} 个连接点
      {!!trace.open.length && <em> · {trace.open.length} 个悬空端</em>}
    </div>
    {list.length > pageSize && <input aria-label="筛选追踪结果" placeholder="搜索图形名或悬空端" value={search}
      onChange={e => {setSearch(e.target.value); setPage(0)}} />}
    {!items.length && <p>没有匹配的接线</p>}
    {items.slice(start,start+pageSize).map(({node,label,issue,end},index) => {
      const block = blockedLayer(node,tree)
      const name = node.name || kindOf(node)
      return <button key={start+index} disabled={!!block} title={block ? block.node.name+block.reason : '定位'+name}
        onClick={() => {
          editor.focusObject(node)
          if (end) editor.vertexEditor.focusEndpoint(end)
        }}>
        <strong>{name}</strong><span className={issue ? 'loose' : ''}>{label}</span>
        {block && <small>{block.reason}</small>}
      </button>
    })}
    {last > 0 && <nav>
      <button disabled={!current} onClick={() => setPage(current-1)}>上页</button>
      {current+1} / {last+1}
      <button disabled={current === last} onClick={() => setPage(current+1)}>下页</button>
    </nav>}
    <p>止于设备端口，仅核对图纸接线。</p>
  </section>
}

export default function CircuitTracePanel({editor,item,revision}: {editor:EditorView,item:Object2D,revision:number}) {
  const [active,setActive] = useState(false)
  const [port,setPort] = useState(0)
  const count = item instanceof Img ? getSymbolPorts(item).length : 0
  const selected = count ? Math.min(port,count-1) : 0
  // Canvas objects are edited in place, and camera changes do not affect connectivity.
  const trace = useMemo(() => active ? traceCircuit(editor.tree,item,selected) : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor.tree,item,active,selected,revision])
  return <section className="dx-trace-panel">
    <header>
      {count > 1 && (
        <Select
          aria-label="追踪起始端口"
          className="dx-trace-port-select"
          popupMatchSelectWidth={false}
          value={selected}
          options={Array.from({ length: count }, (_, i) => ({
            value: i,
            label: `端口 ${i + 1}`
          }))}
          onChange={val => setPort(Number(val))}
        />
      )}
      <button type="button" aria-pressed={active} aria-label={active?'退出追踪':'追踪接线'} onClick={()=>setActive(!active)}>
        {active ? <CloseOutlined/> : <NodeIndexOutlined/>}{active?'退出追踪':'追踪接线'}
      </button>
    </header>
    {trace && <Result key={selected} trace={trace} editor={editor}/>}
  </section>
}
