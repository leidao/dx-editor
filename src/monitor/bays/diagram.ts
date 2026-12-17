import type { IObject } from '@/dxCanvas'
import type { BusbarConnection } from '@/dxEditor/wireConnections'
import { createDiagramTools, ink, left, muted, open, right, type Position, type Terminal } from '../diagram'
import { createBinding } from '../model'
import type { BayKind, planBay } from './model'

/** The group origin is the insertion point, including when it snaps to a bus. */
export function bayDiagram(kind: BayKind, { entity, points }: ReturnType<typeof planBay>,
  position: Position, external?: BusbarConnection): IObject {
  const children: IObject[] = []
  const { add, label, readout, symbol, bus, wire, breaker } = createDiagramTools(children)
  const { id, code, name } = entity
  const [signal, load] = points
  const meta = { entityId: id }
  const mainBus = (): Terminal => external ? { at: [0, 0], ref: external }
    : bus(id + '-bus', code + ' 母线', -90, 90, left, 0)(0)
  if (kind === 'feeder') {
    const [a, b] = breaker(id + '-breaker', code + ' 断路器', 0, 53, signal, left)
    const [end] = symbol(id + '-out', id, code + ' 出线', [-14, 178], [28, 28], [[14, 0]], 'outgoing', left)
    wire(id + '-high', mainBus(), a, signal, left, code + ' 母线侧')
    wire(id + '-low', b, end, signal, left, code + ' 出线侧')
    label(id + '-code', code, [34, 63], 16, muted, 'left', 500, meta)
    readout(load, [34, 94], ink, 20)
    add('Rect', id + '-bar', code + ' 负荷率', [34, 116], {
      width: 87, height: 6, style: { fillStyle: left },
      userData: { ...meta, widget: 'bar', bindings: [createBinding(load.id, 'bar', { activeColor: left, inactiveColor: '#DCE5EF' })] }
    })
    readout(signal, [34, 148], left, 15)
    label(id, name, [0, 235], 18, ink, 'center', 600, meta)
  } else if (kind === 'transformer') {
    const [source] = symbol(id + '-in', id, code + ' 电源', [-14, -209], [28, 27], [[14, 27]], 'incoming', left)
    const [top, bottom] = symbol(id + '-coil', id, name, [-30, -145], [60, 78], [[30, 0], [30, 78]], 'transformer', left)
    wire(id + '-high', source, top, signal, left, code + ' 电源侧')
    wire(id + '-low', bottom, mainBus(), signal, left, code + ' 母线侧')
    label(id, name, [-44, -121], 18, ink, 'right', 600, meta)
    if (entity.voltage) label(id + '-voltage', entity.voltage, [-44, -91], 15, muted, 'right', 500, meta)
    readout(signal, [44, -121], left, 19)
    readout(load, [44, -91], ink, 18)
  } else {
    const a = bus(id + '-a', code + ' 左母线', -145, -56, left, 0)
    const b = bus(id + '-b', code + ' 右母线', 56, 145, right, 0)
    const [start, end] = symbol(id + '-switch', id, name, [-34, -19], [68, 38], [[0, 19], [68, 19]],
      'tie', open, [createBinding(signal.id, 'color', { activeColor: left, inactiveColor: open })])
    wire(id + '-left', a(-56), start, signal, left, code + ' 左连接')
    wire(id + '-right', end, b(56), signal, right, code + ' 右连接')
    label(id, name, [0, -45], 17, ink, 'center', 600, meta)
    readout(signal, [-17, 39], open, 16)
  }
  return { tag: 'Group', uuid: 'bay-' + id, name, position, userData: meta, children }
}
