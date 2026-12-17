import type { IObject } from '@/dxCanvas'
import { createBinding, createPoint, emptyProject, type Drawing } from './model'
import { createDiagramTools, ink, left, muted, open, right } from './diagram'

/** A real, editable design. All measurements and visual effects use the same
 *  public point/binding format as a drawing assembled from scratch. */
export function stationExample(): Drawing {
  const project = emptyProject('东港配电室 · 10 kV 一次接线图')
  project.description = '双进线分段母线，四路馈线。预览时使用本地模拟测点，可手动设置分合状态和负载。'
  const children: IObject[] = []
  const { add, label, readout, symbol, bus, wire, breaker } = createDiagramTools(children)
  function device(id: string, code: string, name: string, kind: string, location: string) {
    project.entities.push({ id, code, name, kind, location, voltage: '10 kV' })
  }
  function measure(entityId: string, field: string, name: string, value: number, unit: string, amplitude: number, high: number) {
    const point = createPoint(entityId, 'sim', {
      id: entityId + '-' + field, key: entityId + '.' + field, name, high, unit,
      precision: unit === 'A' ? 1 : 2,
      simulation: { mode: 'sine', value, amplitude, periodSec: 11 + project.points.length }
    })
    project.points.push(point)
    return point
  }
  function status(entityId: string, closed: boolean) {
    const point = createPoint(entityId, 'sim', {
      id: entityId + '-closed', key: entityId + '.closed', type: 'boolean', name: '开关位置', precision: 0,
      simulation: { mode: 'constant', value: closed, amplitude: 0, periodSec: 30 }
    })
    project.points.push(point)
    return point
  }

  const buses = [bus('bus-a', '10 kV Ⅰ段母线', 24, 395, left, 258), bus('bus-b', '10 kV Ⅱ段母线', 505, 876, right, 258)]
  const incoming = [220, 680]
  for (let i = 0; i < 2; i++) {
    const x = incoming[i]
    const color = i === 0 ? left : right
    const section = i === 0 ? 'Ⅰ' : 'Ⅱ'
    const transformer = 'tr' + (i + 1)
    const main = 'qf10' + (i + 1)
    const location = '10 kV ' + section + '段'
    device(transformer, 'T0' + (i + 1), (i + 1) + ' 号主变', '变压器', location)
    device(main, main.toUpperCase(), (i + 1) + ' 号进线', '断路器', location)
    const voltage = measure(transformer, 'voltage', '线电压', i ? 10.32 : 10.46, 'kV', 0.09, 11)
    voltage.low = 9
    const power = measure(main, 'power', '有功功率', i ? 1.96 : 2.84, 'MW', 0.13, 3.2)
    const closed = status(main, true)
    const [source] = symbol('in-' + main, transformer, (i + 1) + ' 号电源', [x - 14, 5], [28, 27], [[14, 27]],
      'incoming', color)
    const [top, bottom] = symbol('coil-' + transformer, transformer, (i + 1) + ' 号主变', [x - 30, 59], [60, 78], [[30, 0], [30, 78]],
      'transformer', color)
    const [a, b] = breaker(main, (i + 1) + ' 号进线断路器', x, 160, closed, color)
    wire(main + '-supply', source, top, voltage, color)
    wire(main + '-high', bottom, a, closed, color)
    wire(main + '-low', b, buses[i](x), closed, color)
    label(transformer, (i + 1) + ' 号主变', [x - 49, 86], 19, ink, 'right', 600, { entityId: transformer })
    label('ratio' + i, '110 / 10 kV', [x - 49, 112], 15, muted, 'right')
    readout(voltage, [x + 48, 99], color, 21)
    label('id' + i, main.toUpperCase(), [x - 49, 189], 17, ink, 'right', 600, { entityId: main })
    readout(power, [x + 48, 188], ink, 19)
    label('bus' + i, '10 kV  ' + section + ' 段母线', [i ? 876 : 24, 235], 17, color, i ? 'right' : 'left', 600)
  }

  device('qf100', 'QF100', '母联开关', '母联', '10 kV 母联间隔')
  const tie = status('qf100', false)
  const [tieA, tieB] = symbol('qf100', 'qf100', '母联开关', [416, 239], [68, 38], [[0, 19], [68, 19]],
    'tie',
    open, [createBinding(tie.id, 'color', { activeColor: left, inactiveColor: open })])
  wire('tie-a', buses[0](395), tieA, tie, left)
  wire('tie-b', tieB, buses[1](505), tie, right)
  label('coupler', '母联 QF100', [450, 208], 16, ink, 'center', 600, { entityId: 'qf100' })
  readout(tie, [433, 293], open, 16)

  const feeders = [
    [82, 'QF111', '生产一线', 126.8, 160],
    [298, 'QF112', '生产二线', 94.2, 130],
    [542, 'QF121', '动力中心', 108.5, 140],
    [758, 'QF122', '综合楼', 68.3, 100]
  ] as const
  feeders.forEach(([x, code, name, current, limit], i) => {
    const id = code.toLowerCase()
    const color = i < 2 ? left : right
    const bus = buses[i < 2 ? 0 : 1]
    device(id, code, name + '馈线', '断路器', '10 kV ' + (i < 2 ? 'Ⅰ' : 'Ⅱ') + '段')
    const amps = measure(id, 'current', '电流', current, 'A', 6 + i, limit)
    const closed = status(id, true)
    const [a, b] = breaker(id, name + '断路器', x, 334, closed, color)
    const [end] = symbol('out-' + id, id, name + '出线', [x - 14, 473], [28, 28], [[14, 0]],
      'outgoing', color)
    wire(id + '-bus', bus(x), a, closed, color)
    wire(id + '-out', b, end, closed, color)
    label('code-' + id, code, [x + 33, 347], 16, muted, 'left', 500, { entityId: id })
    readout(amps, [x + 33, 377], ink, 20)
    add('Rect', 'bar-' + id, name + '负荷率', [x + 33, 400], {
      width: 87, height: 6, style: { fillStyle: color },
      userData: { entityId: id, widget: 'bar', bindings: [createBinding(amps.id, 'bar', { activeColor: color, inactiveColor: '#DCE5EF' })] }
    })
    label('feeder-' + id, name, [x, 535], 19, ink, 'center', 600, { entityId: id })
    readout(closed, [x + 33, 437], color, 15)
  })
  return { schemaVersion: 2, project, children }
}
