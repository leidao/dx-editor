import { roundSvg3 } from '#core/svg/svgSafe'
import { resolveCoreSymbolDef } from '#core/symbol/catalog'
import { setSymbolPorts, type IObject } from '@/dxCanvas'
import { createDiagramTools, ink, left, muted, right, stopped, type Terminal } from './diagram'
import { createBinding, createPoint, emptyProject, type Drawing, type Point } from './model'

/** Four feeders on one 400 V bus. All ports are taken from the shared core catalog.
 * No external source, event handler or station-specific renderer. */
export function renewableStation(): Drawing {
  const project = emptyProject('云岚光储充站 · 0.4 kV 一次接线图')
  project.description =
    '四路低压并网示意。并网正值上网，储能正值放电，负值充电。运行预览中点储能支路可修改模拟有功与分合位。各测点独立模拟，手动改值不会重算其他测点。'
  const children: IObject[] = []
  const { add, bus, symbol, label, readout, breaker } = createDiagramTools(children)
  const rail = bus('lv-bus', '0.4 kV 汇集母线', 0, 1000, left, 174)
  const equipment = (
    id: string,
    name: string,
    owner: string,
    symbolId: string,
    x: number,
    y: number,
    alarm?: Point
  ): Terminal[] => {
    const resolved = resolveCoreSymbolDef(symbolId)
    if (!resolved.ok) {
      throw new Error(`缺失内置新能源图元定义: ${symbolId}`)
    }
    const { def } = resolved
    const size: [number, number] = [def.baseSize[0], def.baseSize[1]]
    const ports = def.ports.map(p => ({
      x: roundSvg3(p.rx * size[0]),
      y: roundSvg3(p.ry * size[1])
    }))
    const start = x - size[0] / 2
    const bindings = alarm
      ? [createBinding(alarm.id, 'blink', { variant: 'ripple', speed: 0.8, activeColor: '#D55023' })]
      : []
    const item = setSymbolPorts(
      {
        userData: { entityId: owner, bindings, portSize: size }
      },
      ports
    )
    add('Img', id, name, [start, y], {
      index: 2,
      size,
      src: def.svgSrc,
      userData: item.userData
    })
    return ports.map((p, portIndex) => ({
      at: [start + p.x, y + p.y],
      ref: { targetId: id, portIndex }
    }))
  }
  function measure(
    entityId: string,
    field: string,
    name: string,
    unit: string,
    value: number,
    amplitude: number,
    low: number,
    high: number
  ) {
    const point = createPoint(entityId, 'sim', {
      id: entityId + '-' + field,
      key: entityId + '.' + field,
      name,
      unit,
      low,
      high,
      simulation: { mode: amplitude ? 'sine' : 'constant', value, amplitude, periodSec: 24 }
    })
    project.points.push(point)
    return point
  }
  function bay(
    id: string,
    code: string,
    name: string,
    kind: string,
    baseKW: number,
    amplitude: number,
    rating: number
  ) {
    project.entities.push({ id, code, name, voltage: '0.4 kV', kind, location: '低压配电室' })
    const power = measure(id, 'power', name + '有功', 'kW', baseKW, amplitude, -rating, rating)
    const closed = createPoint(id, 'sim', {
      id: id + '-closed',
      key: id + '.closed',
      name: code + ' 分合位',
      type: 'boolean',
      simulation: { mode: 'constant', value: true, amplitude: 0, periodSec: 24 }
    })
    project.points.push(closed)
    const connect = (
      suffix: string,
      title: string,
      start: Terminal,
      end: Terminal,
      color: string,
      variant: 'arrows' | 'particles' = 'arrows'
    ) => {
      const bindings = [
        createBinding(power.id, 'flow', {
          when: 'always',
          variant,
          activeColor: color,
          followSign: true,
          closedPointId: closed.id
        }),
        createBinding(closed.id, 'color', {
          when: 'on',
          activeColor: '#41638B',
          inactiveColor: stopped
        })
      ]
      add('Line', id + '-' + suffix, title, start.at, {
        points: [
          [0, 0],
          [end.at[0] - start.at[0], end.at[1] - start.at[1]]
        ],
        style: { strokeStyle: '#41638B', lineWidth: 3.4, lineCap: 'round' },
        userData: { role: 'wire', entityId: id, connections: { start: start.ref, end: end.ref }, bindings }
      })
    }
    return { power, closed, connect }
  }

  const grid = bay('grid', 'QF00', '并网', '公共连接点', 18, 60, 100)
  const voltage = measure('grid', 'voltage', '母线线电压', 'V', 400, 3, 372, 428)
  const [top] = symbol('network', 'grid', '公共电网低压侧', [486, 0], [28, 27], [[14, 27]], 'incoming', left)
  const [high, low] = breaker('qf00', '并网断路器', 500, 62, grid.closed, left)
  grid.connect('tie', '并网联络线', high, top, left)
  grid.connect('main', '进线柜下引线', rail(500), low, left)
  label('title', '云岚光储充站', [0, 29], 31, ink, 'left', 700)
  label('subtitle', '风光互补  /  储能  /  充电负荷', [1, 68], 17, muted)
  label('grid', '公共电网', [462, 20], 17, ink, 'right', 600, { entityId: 'grid' })
  label('tie', 'QF00  并网开关', [462, 91], 17, ink, 'right', 600, { entityId: 'grid' })
  readout(grid.closed, [535, 91], left, 17)
  label('voltage', '母线线电压', [674, 26], 16, muted)
  readout(voltage, [674, 60], left, 23)
  label('export', '并网有功', [856, 26], 16, muted)
  readout(grid.power, [856, 60], ink, 23)
  label('bus', '0.4 kV  汇集母线', [0, 145], 18, left, 'left', 600)
  label('convention', '并网正值上网   /   储能正值放电、负值充电', [1000, 145], 16, muted, 'right')

  const feeders = [
    { id: 'pv', code: 'QF11', name: '光伏', kind: '光伏逆变器', title: '光伏发电', x: 52, kw: 126, amp: 6, rating: 150, tint: right, marker: '#00B895' },
    { id: 'wt', code: 'QF12', name: '风电', kind: '并网风机', title: '风力发电', x: 308, kw: 44, amp: 4, rating: 60, tint: right, marker: '#00B895' },
    { id: 'ess', code: 'QF13', name: '储能', kind: '双向变流器', title: '储能系统', x: 564, kw: 12, amp: 58, rating: 80, tint: '#6746AF', marker: '#8C3CE6' },
    { id: 'ev', code: 'QF14', name: '充电', kind: '充电桩群', title: '充电负荷', x: 820, kw: 164, amp: 8, rating: 200, tint: '#AD5714', marker: '#EA812B' }
  ]
  for (const { id, code, name, kind, title, x, kw, amp, rating, tint, marker } of feeders) {
    const { power, closed, connect } = bay(id, code, name, kind, kw, amp, rating)
    const [a, b] = breaker(code.toLowerCase(), name + '断路器', x, 217, closed, left)
    const load = id === 'ev'
    connect('bus', name + '母线引线', load ? rail(x) : a, load ? a : rail(x), marker)
    label('switch-' + id, code, [x + 44, 231], 17, muted, 'left', 600, { entityId: id })
    readout(closed, [x + 44, 259], ink, 16)
    label('power-' + id, name + '有功', [x + 44, 303], 16, muted)
    readout(power, [x + 44, 332], tint, 21)
    const photo = id === 'pv'
    let terminal: Terminal
    if (photo || id === 'ess') {
      const [ac, dc] = equipment(
        id + '-converter',
        photo ? '并网逆变器' : '储能变流器',
        id,
        photo ? '并网逆变器' : '储能变流器',
        x,
        351,
        power
      )
      terminal = ac
      const [source] = equipment(
        id + '-source',
        photo ? '光伏阵列' : '储能电池簇',
        id,
        photo ? '光伏阵列' : '储能电池簇',
        x,
        479
      )
      connect('dc', name + '直流支路', source, dc, marker, 'particles')
      label('converter-' + id, photo ? 'INV  逆变器' : 'PCS  变流器', [x + 44, 395], 16, ink, 'left', 500, {
        entityId: id
      })
    } else {
      const [device] = equipment(
        id + '-unit',
        load ? '充电桩' : '风电机组',
        id,
        load ? '充电桩' : '风电机组',
        x,
        479,
        power
      )
      terminal = device
    }
    connect('ac', name + '交流支路', load ? b : terminal, load ? terminal : b, marker)
    const detail = photo
      ? measure(id, 'irradiance', '辐照度', 'W/m²', 786, 38, 0, 1100)
      : id === 'wt'
        ? measure(id, 'speed', '风速', 'm/s', 8.2, 0.5, 0, 22)
        : id === 'ess'
          ? measure(id, 'soc', '荷电状态', '%', 72, 0, 0, 100)
          : measure(id, 'temp', '枪头温度', '°C', 38, 2, 0, 65)
    label('detail-' + id, id === 'ess' ? '荷电状态 SOC' : detail.name, [x + 44, 482], 15, muted)
    readout(detail, [x + 44, 511], ink, 18)
    if (id === 'ess') {
      add('Rect', 'soc-meter', '储能荷电状态', [x + 44, 532], {
        width: 106,
        height: 7,
        style: { fillStyle: '#DCD9F6' },
        userData: {
          entityId: id,
          widget: 'bar',
          bindings: [createBinding(detail.id, 'bar', { activeColor: tint, inactiveColor: '#DCD9F6' })]
        }
      })
    }
    label('feeder-' + id, title, [x + 58, 595], 21, ink, 'center', 600, { entityId: id })
  }
  return { schemaVersion: 2, project, children }
}
