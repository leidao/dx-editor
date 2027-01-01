import { Ellipse, Object2D, Rect, Text } from '@/dxCanvas'
import type { EditorView } from '@/dxEditor'
import type { WidgetKind } from '@/dxEditor/components/leftPanel'
import globalConfig from '@/dxEditor/config'
import { getClosestTimesVal } from '@/dxEditor/utils'
import { createBinding, type Point } from './model'
import { formatValue } from './rules'
import { hasRoom, snapshotChildren } from '@/dxEditor/design'

const titles = { readout: '实时数值', lamp: '指示灯', bar: '进度条', trend: '实时趋势' }

export function createWidget(kind: WidgetKind, point?: Point): Object2D {
  const name = point?.name || titles[kind]
  const userData = {
    widget: kind,
    ...(point ? {
      entityId: point.entityId,
      bindings: [createBinding(point.id, kind === 'lamp' ? 'color' : kind === 'bar' ? 'bar' : 'value')]
    } : {})
  }
  const common = { name, index: 5, userData }
  if (kind === 'readout') return new Text({
    ...common, text: point ? formatValue(point, point.simulation.value) : '— —',
    style: { fontFamily: 'Arial, PingFang SC, sans-serif', fontSize: 20, fontWeight: 600, textBaseline: 'middle', fillStyle: '#1767DD' },
    hoverStyle: { fillStyle: '#4389F1' }, selectStyle: { fillStyle: '#175CE4' }
  })
  if (kind === 'lamp') return new Ellipse({
    ...common, width: 24, height: 24, style: { fillStyle: '#008879', strokeStyle: '#B9E4DE', lineWidth: 4 }
  })
  const bar = kind === 'bar'
  return new Rect({
    ...common, width: bar ? 144 : 190, height: bar ? 20 : 78,
    style: { fillStyle: bar ? '#DFE9F4' : '#FFFFFF', strokeStyle: '#90ACC6', lineWidth: 1 }
  })
}

export function insertWidget(editor: EditorView, kind: WidgetKind, point?: Point) {
  editor.finishTool()
  if (!hasRoom(editor)) return
  const node = createWidget(kind, point)
  const { viewportWidth, viewportHeight } = editor.tree.viewPort
  const center = editor.tree.getWorldByPage(viewportWidth / 2, viewportHeight / 2)
  const dx = node instanceof Rect ? node.width / 2 : node instanceof Text ? node.size.x / 2 : 0
  const dy = node instanceof Rect ? node.height / 2 : 0
  const x = getClosestTimesVal(center.x - dx, globalConfig.moveSize)
  const y = getClosestTimesVal(center.y - dy, globalConfig.moveSize)
  let offset = 0
  while (editor.tree.children.some(item => item.position.x === x + offset && item.position.y === y + offset)) {
    offset += 20
  }
  node.position.set(x + offset, y + offset)
  const rec = snapshotChildren([node])[0]
  node.destroy()
  const committed = editor.transact('添加', tx => tx.insert(rec), { focusUuids: [rec.uuid] })
  const live = committed ? editor.getLiveNode(rec.uuid) : undefined
  if (live) editor.selector.select(live)
  editor.render()
}
