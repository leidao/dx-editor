import type { IObject } from '@/dxCanvas'
import { createBinding, type Binding, type Point } from './model'
import { formatValue } from './rules'
import type { WireConnection } from '@/dxEditor/wireConnections'

export type Position = [number, number]
export type Terminal = { at: Position, ref: WireConnection }
export const ink = '#183452'
export const muted = '#617895'
export const left = '#1B68D7'
export const right = '#008879'
export const stopped = '#9DAABD'
export const open = '#B76822'

// Keep all XML local. Device names and field values are drawn as text.
const paths = {
  breaker: '<path d="M18 0V13M18 45V58"/><rect x="7" y="13" width="22" height="32" rx="2"/><path d="M12 19L24 39M24 19L12 39"/>',
  incoming: '<path d="M14 27V3M4 13L14 3L24 13"/>',
  transformer: '<path d="M30 0V6M30 72V78"/><circle cx="30" cy="27" r="21"/><circle cx="30" cy="51" r="21"/><path stroke-width="2" d="M30 27V16M30 27L21 32M30 27L39 32M21 60H39L30 45Z"/>',
  tie: '<path d="M0 19H13M55 19H68M18 16L48 3"/><circle cx="16" cy="19" r="3"/><circle cx="52" cy="19" r="3"/>',
  outgoing: '<path d="M14 0V24M4 14L14 24L24 14"/>'
}

export function createDiagramTools(children: IObject[]) {
  function add(tag: string, uuid: string, name: string, position: Position, props: IObject) {
    children.push({ tag, name, position, uuid, ...props })
  }
  function label(id: string, content: string, at: Position, size: number, color: string,
    align = 'left', weight = 500, userData: IObject = {}) {
    add('Text', 'label-' + id, content, at, {
      index: 4, text: content, userData,
      style: { fontSize: size, fontWeight: weight, fillStyle: color, fontFamily: 'Arial, PingFang SC, sans-serif', textAlign: align, textBaseline: 'middle' },
      hoverStyle: { fillStyle: '#377CF5' }, selectStyle: { fillStyle: '#175CE4' }
    })
  }
  function readout(point: Point, at: Position, color: string, size = 18) {
    const bindings = [createBinding(point.id, 'value', { activeColor: color })]
    if (point.type === 'number') {
      bindings.push(createBinding(point.id, 'color', { when: 'alarm', activeColor: '#C64626', inactiveColor: color }))
      bindings.push(createBinding(point.id, 'blink', { when: 'alarm', speed: 0.7 }))
    }
    label(point.id, formatValue(point, point.simulation.value), at, size, color, 'left', 600,
      { entityId: point.entityId, bindings, widget: 'readout' })
  }
  function symbol(id: string, entityId: string, name: string, at: Position, size: Position,
    ports: Position[], body: keyof typeof paths, color: string, bindings: Binding[] = []): Terminal[] {
    const widget = body === 'breaker' || body === 'tie' ? body : undefined
    return device(id, entityId, name, at, size, ports, paths[body], color, bindings, widget)
  }
  function device(id: string, entityId: string, name: string, at: Position, size: Position,
    ports: Position[], artwork: string, color: string, bindings: Binding[] = [], widget?: 'breaker' | 'tie'): Terminal[] {
    const [w, h] = size
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><g stroke="${color}" fill="none" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round">${artwork}</g></svg>`
    const src = 'data:image/svg+xml,' + encodeURIComponent(svg)
    add('Img', id, name, at, {
      index: 2, size, src,
      userData: {
        entityId, bindings, portSize: size, ellipseData: ports.map(([x, y]) => ({ x, y })),
        ...(widget ? { widget } : {})
      }
    })
    return ports.map(([x, y], portIndex) => ({ at: [x + at[0], y + at[1]], ref: { targetId: id, portIndex } }))
  }
  function bus(id: string, name: string, start: number, end: number, color: string, y: number) {
    add('Line', id, name, [start, y], {
      points: [[0, 0], [end - start, 0]], style: { strokeStyle: color, lineWidth: 7, lineCap: 'round' },
      index: 1, userData: { role: 'busbar' }
    })
    return (x: number): Terminal => ({
      at: [x, y], ref: { targetId: id, segmentIndex: 0, ratio: (x - start) / (end - start) }
    })
  }
  function wire(id: string, start: Terminal, end: Terminal, point: Point, color: string, name = '导线 · ' + id.toUpperCase()) {
    const [x, y] = start.at
    const when = point.type === 'boolean' ? 'on' : 'positive'
    add('Line', id, name, start.at, {
      points: [[0, 0], [end.at[0] - x, end.at[1] - y]],
      style: { strokeStyle: color, lineWidth: 3.2, lineCap: 'round' },
      userData: {
        role: 'wire', entityId: point.entityId, connections: { start: start.ref, end: end.ref },
        bindings: [
          createBinding(point.id, 'color', { when, activeColor: color, inactiveColor: stopped }),
          createBinding(point.id, 'flow', { when, activeColor: '#F6FCFF', speed: 1.1 })
        ]
      }
    })
  }
  function breaker(id: string, name: string, x: number, y: number, signal: Point, color: string) {
    return symbol(id, signal.entityId, name, [x - 18, y], [36, 58], [[18, 0], [18, 58]],
      'breaker',
      color, [createBinding(signal.id, 'color', { when: 'on', activeColor: color, inactiveColor: stopped })])
  }
  return { add, label, readout, symbol, device, bus, wire, breaker }
}
