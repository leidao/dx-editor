import { useState } from 'react'
import { Img, Line, type Object2D } from '@/dxCanvas'
import type { EditorView } from '@/dxEditor'
import { blockedLayer } from '@/dxEditor/layerAccess'
import { getLineRole, isPortConnection, type WireConnection, type WireConnections } from '@/dxEditor/wireConnections'
import { kindOf } from '@/monitor/references'
import CircuitTracePanel from './CircuitTrace'

const sides = ['start', 'end'] as const
const pageSize = 5

function terminal(link: WireConnection) {
  return isPortConnection(link) ? '端口 ' + (link.portIndex + 1)
    : '第 ' + (link.segmentIndex + 1) + ' 段 · ' + Number((link.ratio * 100).toFixed(1)) + '%'
}

export default function Connections({ editor, item, revision }: { editor: EditorView, item: Object2D, revision: number }) {
  const [page, changePage] = useState(0)
  const { tree } = editor
  const role = item instanceof Line ? getLineRole(item) : undefined
  if (role !== 'wire' && role !== 'busbar' && !(item instanceof Img && item.userData.ellipseData?.length)) return null
  const trace = <CircuitTracePanel editor={editor} item={item} revision={revision}/>

  const locate = (node: Object2D, label: string, detail: string) => {
    const block = blockedLayer(node, tree)
    const name = node.name || kindOf(node)
    const sub = block ? block.reason : detail
    return <button key={label} type="button" disabled={!!block} title={block ? block.node.name + block.reason : '定位' + name}
      onClick={() => editor.focusObject(node)}>
      <span>{label}</span><strong title={name}>{name}</strong><small title={sub}>{sub}</small>
    </button>
  }

  if (role === 'wire') {
    const links: WireConnections = item.userData.connections ?? {}
    return <section className="dx-property-section dx-connections" aria-label="接线关系">
      <h3>接线关系</h3>
      {sides.map(side => {
        const label = side === 'start' ? '起点' : '终点'
        const link = links[side]
        const target = link && tree.getObjectById(link.targetId)
        return link && target ? locate(target, label, terminal(link))
          : <div key={side}><span>{label}</span><em>未连接</em></div>
      })}
      {trace}
    </section>
  }

  const incident: { wire: Line, detail: string }[] = []
  tree.traverse(node => {
    if (!(node instanceof Line) || getLineRole(node) !== 'wire') return
    const links: WireConnections = node.userData.connections ?? {}
    const ends: string[] = []
    for (const side of sides) {
      const link = links[side]
      if (link?.targetId === item.uuid) ends.push((side === 'start' ? '起点' : '终点') + ' · ' + terminal(link))
    }
    if (ends.length) incident.push({ wire: node, detail: ends.join(' / ') })
  })
  const last = Math.max(0, Math.ceil(incident.length / pageSize) - 1)
  const current = Math.min(last, page)
  const start = current * pageSize
  return <section className="dx-property-section dx-connections" aria-label="接线关系">
    <h3>接线关系 <small>{incident.length} 条导线</small></h3>
    {!incident.length && <p className="dx-helper">{role === 'busbar' ? '用导线点击母线的任意线段接线。'
      : '用导线靠近端口，出现红点时单击接线。'}</p>}
    {incident.slice(start, start + pageSize).map(({ wire, detail }, index) =>
      locate(wire, String(start + index + 1).padStart(2, '0'), detail))}
    {last > 0 && <nav>
      <button type="button" disabled={!current} onClick={() => changePage(current - 1)}>上页</button>
      {current + 1} / {last + 1}
      <button type="button" disabled={current === last} onClick={() => changePage(current + 1)}>下页</button>
    </nav>}
    {trace}
  </section>
}
