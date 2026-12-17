import { createBinding, type Binding, type Drawing } from '../model'
import { createDiagramTools, type Position, type Terminal } from '../diagram'
import { formatValue } from '../rules'
import { banks, chengjiangProject, feeders, section, type Feeder } from './plant'
import { colors, terminals, windings } from './symbols'

const paper = '#EFF7FF'
const secondary = '#AEC3D8'
const green = '#64EDC6'
const dim = '#738CA9'
const hot = '#FF914D'
const width = 1880
const center = width / 2
const yBus = { 110: 168, 35: 532, 10: 806 }
type Level = keyof typeof yBus
type Tap = (x: number) => Terminal
type Align = 'left' | 'right' | 'center'

/** Plain v2 editor objects, with the same endpoints, bindings and styles used
 * when a diagram is drawn by hand. Coordinates are in world units. */
export function chengjiangStation(): Drawing {
  const project = chengjiangProject()
  const children: Drawing['children'] = []
  const { add, symbol, device, breaker, label } = createDiagramTools(children)
  const points = new Map(project.points.map(p => [p.id, p]))
  const text = (
    id: string,
    content: string,
    x: number,
    y: number,
    size: number,
    color = secondary,
    align: Align = 'left',
    owner?: string,
    weight = 500
  ) => {
    label(id, content, [x, y], size, color, align, weight, owner ? { entityId: owner } : {})
  }
  function reading(id: string, x: number, y: number, size = 24, color = paper, align: Align = 'left') {
    const p = points.get(id)!
    const bindings = [createBinding(id, 'value', { activeColor: color })]
    if (p.type === 'boolean') bindings.push(createBinding(id, 'color', { activeColor: green, inactiveColor: colors[35] }))
    else if (p.high !== undefined || p.low !== undefined) {
      bindings.push(createBinding(id, 'color', { when: 'alarm', activeColor: hot, inactiveColor: color }))
    }
    label(id, formatValue(p, p.simulation.value), [x, y], size, color, align, 650, {
      entityId: p.entityId,
      bindings,
      widget: 'readout'
    })
  }
  function panel(id: string, name: string, x: number, y: number, w: number, h: number) {
    add('Rect', id, name, [x, y], {
      width: w,
      height: h,
      index: -1,
      style: { fillStyle: '#102740', strokeStyle: '#25415D', lineWidth: 1.5 }
    })
  }
  const wire = (
    id: string,
    name: string,
    start: Terminal,
    end: Terminal,
    power: string,
    closed: string,
    kv: Level,
    bends: Position[] = []
  ) => {
    const p = points.get(power)!
    const [x, y] = start.at
    add('Line', id, name, [x, y], {
      points: [start.at, ...bends, end.at].map(([u, v]) => [u - x, v - y]),
      style: {
        strokeStyle: points.get(closed)!.simulation.value ? colors[kv] : dim,
        lineWidth: 4.4,
        lineCap: 'round',
        lineJoin: 'round'
      },
      userData: {
        entityId: p.entityId,
        role: 'wire',
        connections: { start: start.ref, end: end.ref },
        bindings: [
          createBinding(closed, 'color', { activeColor: colors[kv], inactiveColor: dim }),
          createBinding(power, 'flow', {
            when: 'always',
            followSign: true,
            closedPointId: closed,
            variant: 'arrows',
            speed: 0.74,
            activeColor: paper
          })
        ]
      }
    })
  }
  function bus(kv: Level, bank: 1 | 2, a: number, b: number): Tap {
    const id = 'b' + kv + '-' + bank
    const title = kv + ' kV  ' + section(bank) + ' 段'
    const y = yBus[kv]
    add('Line', id, title + '母线', [a, y], {
      points: [
        [0, 0],
        [b - a, 0]
      ],
      index: 1,
      style: { strokeStyle: colors[kv], lineWidth: 9, lineCap: 'round' },
      userData: { role: 'busbar', entityId: id }
    })
    const first = bank === 1
    const align = first ? 'left' : 'right'
    text(id, title, first ? a : b, y - 30, 25, colors[kv], align, id, 700)
    reading(id + '-voltage', first ? a + 174 : b - 174, y - 30, 24, paper, align)
    return x => ({ at: [x, y], ref: { targetId: id, segmentIndex: 0, ratio: (x - a) / (b - a) } })
  }

  function tie(kv: 110 | 10, left: Tap, right: Tap) {
    const id = kv === 110 ? 'q100' : 'q900'
    const title = kv + ' kV 分段'
    const y = yBus[kv]
    const closed = id + '-closed'
    const [a, b] = symbol(
      id,
      id,
      title + '开关',
      [center - 34, y - 19],
      [68, 38],
      [
        [0, 19],
        [68, 19]
      ],
      'tie',
      colors[35],
      [createBinding(closed, 'color', { activeColor: colors[kv], inactiveColor: colors[35] })]
    )
    wire(id + '-west', title + ' · Ⅰ 段引线', left(center - 118), a, id + '-power', closed, kv)
    wire(id + '-east', title + ' · Ⅱ 段引线', b, right(center + 118), id + '-power', closed, kv)
    text(id, 'QF' + id.slice(1) + '  分段', center, y - 50, 23, secondary, 'center', id, 600)
    reading(closed, center - 70, y + 39, 23, colors[35], 'center')
    reading(id + '-power', center + 33, y + 39, 23, paper, 'center')
  }

  function incomer(bank: 1 | 2, tap: Tap) {
    const id = 'q10' + bank
    const west = bank === 1
    const name = west ? '江北线' : '南岭线'
    const x = west ? 420 : width - 420
    const align = west ? 'left' : 'right'
    const rx = x + (west ? 38 : -38)
    const [head] = symbol(
      id + '-terminal',
      id,
      name + ' · 电源端',
      [x - 14, 0],
      [28, 27],
      [[14, 27]],
      'incoming',
      colors[110]
    )
    const [a, b] = breaker(id, name + '进线断路器', x, 58, points.get(id + '-closed')!, colors[110])
    wire(id + '-upper', name + '进线', head, a, id + '-power', id + '-closed', 110)
    wire(id + '-lower', name + '母线引线', b, tap(x), id + '-power', id + '-closed', 110)
    text(id, name + '   QF10' + bank, rx, 21, 25, paper, align, id, 650)
    reading(id + '-power', rx, 61, 27, green, align)
    reading(id + '-current', rx, 99, 22, secondary, align)
    reading(id + '-closed', x + (west ? -36 : 36), 87, 22, green, west ? 'right' : 'left')
  }

  function transformer(bank: 1 | 2, high: Tap, medium: Tap, low: Tap) {
    const id = 't' + bank
    const title = bank + ' 号主变'
    const west = bank === 1
    const dir = west ? 1 : -1
    const x = west ? 568 : width - 568
    const mx = x - 38 * dir,
      lx = x + 38 * dir,
      trunk = x + 90 * dir
    const [h, m, l] = device(
      id,
      id,
      title + ' · 三绕组',
      [x - 70, 284],
      [140, 124],
      [
        [70, 0],
        [70 - 38 * dir, 124],
        [70 + 38 * dir, 124]
      ],
      windings(bank),
      paper,
      [createBinding(id + '-load', 'blink', { variant: 'ripple', speed: 0.65, activeColor: hot })]
    )
    const branch = (
      code: string,
      name: string,
      suffix: string,
      x: number,
      y: number,
      kv: Level,
      start: Terminal,
      end: Terminal,
      power: string,
      bends?: Position[]
    ) => {
      const status = id + '-' + suffix
      const segment = title + name
      const [a, b] = breaker('q' + code, segment + '断路器', x, y, points.get(status)!, colors[kv])
      wire('q' + code + '-top', segment + '上引线', start, a, id + '-' + power, status, kv, bends)
      wire('q' + code + '-bottom', segment + '下引线', b, end, id + '-' + power, status, kv)
      const offset = suffix === 'lv' ? 48 : suffix === 'mv' ? -86 : 88
      text('cb' + code, 'QF' + code, x + dir * offset, y + 29, 22, secondary, 'center', id, 600)
    }
    branch('11' + bank, '高压侧', 'hv', x, 202, 110, high(x), h, 'power')
    branch('30' + bank, '中压侧', 'mv', mx, 424, 35, m, medium(mx), 'medium')
    branch('90' + bank, '低压侧', 'lv', trunk, 556, 10, l, low(trunk), 'low', [
      [lx, 425],
      [trunk, 425]
    ])
    reading(id + '-medium', mx - 38 * dir, 502, 23, paper, west ? 'right' : 'left')
    reading(id + '-low', trunk - 27 * dir, 776, 23, paper, west ? 'right' : 'left')
    const px = west ? 0 : width - 432
    panel(id + '-panel', title + '仪表底板', px, 205, 432, 198)
    text('transformer-' + bank, title, px + 22, 239, 28, paper, 'left', id, 700)
    text('rating-' + bank, '50 MVA  ·  90% 告警线', px + 410, 239, 21, secondary, 'right', id)
    reading(id + '-power', px + 22, 286, 29, green)
    reading(id + '-load', px + 410, 286, 29, paper, 'right')
    add('Rect', id + '-bar', title + '负载率', [px + 22, 314], {
      width: 388,
      height: 9,
      style: { fillStyle: '#34536F' },
      userData: {
        entityId: id,
        widget: 'bar',
        bindings: [
          createBinding(id + '-load', 'bar', { activeColor: green, inactiveColor: '#34536F' }),
          createBinding(id + '-load', 'color', { when: 'alarm', activeColor: hot, inactiveColor: green })
        ]
      }
    })
    text('oil-' + id, '油温', px + 22, 364, 22, secondary, 'left', id)
    reading(id + '-oil', px + 88, 364, 23)
    text('tap-' + id, '分接', px + 258, 364, 22, secondary, 'left', id)
    reading(id + '-tap', px + 410, 364, 23, paper, 'right')
  }

  function feeder(item: Feeder, tap: Tap, x: number) {
    const { id, name, kv, kind } = item
    const y = yBus[kv]
    const signal = id + '-closed'
    const [a, b] = breaker(id, name + '断路器', x, y + 19, points.get(signal)!, colors[kv])
    const bindings: Binding[] = []
    if (id === 'q913') bindings.push(createBinding('q913-trip', 'blink', { variant: 'ripple', activeColor: hot }))
    const [end] = device(
      id + '-terminal',
      id,
      name + '接入点',
      [x - 26, y + 142],
      [52, 56],
      [[26, 0]],
      terminals[kind],
      kind === 'wind' || kind === 'pv' ? green : colors[kv],
      bindings
    )
    wire(id + '-bus', name + '母线引线', tap(x), a, id + '-power', signal, kv)
    wire(id + '-out', name + '馈线', b, end, id + '-power', signal, kv)
    text(id, 'QF' + id.slice(1), x + 30, y + 43, 21, secondary, 'left', id, 600)
    reading(id + '-power', x + 30, y + 84, 23, kind === 'storage' || kind === 'wind' || kind === 'pv' ? green : paper)
    reading(id + '-current', x + 30, y + 118, 21, secondary)
    text('bay-' + id, name, x + 36, y + 170, 23, paper, 'left', id, 600)
    if (kind === 'storage') {
      text('soc-' + id, 'SOC', x, y + 222, 20, secondary, 'left', id)
      reading(id + '-soc', x + 66, y + 222, 21, green)
    }
    if (id === 'q913') {
      label('relay', '保护正常', [x + 9, y + 222], 21, green, 'left', 600, {
        entityId: id,
        widget: 'readout',
        bindings: [
          createBinding('q913-relay', 'value', { activeColor: green }),
          createBinding('q913-trip', 'color', { when: 'positive', activeColor: hot, inactiveColor: green })
        ]
      })
    }
  }

  function totals() {
    text('title', '澄江枢纽站', 0, 26, 34, paper, 'left', 'station', 750)
    text('subtitle', '110 / 35 / 10 kV   一次接线', 0, 72, 23, secondary, 'left', 'station')
    text('hz', '电网频率', width, 24, 23, secondary, 'right', 'station')
    reading('station-hz', width, 70, 30, paper, 'right')
    panel('meter-panel', '全站统计底板', center - 190, 258, 380, 416)
    text('net-title', '全站净受电', center - 162, 301, 24, secondary, 'left', 'station', 600)
    reading('station-power', center + 162, 301, 31, green, 'right')
    add('Rect', 'net-trend', '全站净受电趋势', [center - 162, 341], {
      width: 324,
      height: 90,
      style: { fillStyle: '#0B1E33' },
      userData: {
        entityId: 'station',
        widget: 'trend',
        bindings: [createBinding('station-power', 'value', { activeColor: green })]
      }
    })
    for (const [field, title, y] of [
      ['generation', '风光出力', 480],
      ['demand', '用电负荷', 549],
      ['storage', '储能净充电', 618]
    ] as const) {
      text(field, title, center - 162, y, 23, secondary, 'left', 'station')
      reading('station-' + field, center + 162, y, 26, paper, 'right')
    }
    text('legend', '正值约定', center, 903, 21, paper, 'center', 'station', 650)
    text('source-sign', '进线受电', center, 938, 20, secondary, 'center', 'station')
    text('bay-sign', '馈线送出', center, 969, 20, secondary, 'center', 'station')
    text('tie-sign', '分段 Ⅰ → Ⅱ', center, 1000, 20, secondary, 'center', 'station')
  }

  const h1 = bus(110, 1, 0, center - 118),
    h2 = bus(110, 2, center + 118, width)
  const l1 = bus(10, 1, 0, center - 118),
    l2 = bus(10, 2, center + 118, width)
  const m1 = bus(35, 1, 0, 556),
    m2 = bus(35, 2, width - 556, width)
  tie(110, h1, h2)
  tie(10, l1, l2)
  for (const bank of banks) {
    const west = bank === 1
    const h = west ? h1 : h2,
      m = west ? m1 : m2,
      l = west ? l1 : l2
    incomer(bank, h)
    transformer(bank, h, m, l)
    feeders.filter(f => f.bank === bank && f.kv === 35).forEach((f, i) => feeder(f, m, (west ? 23 : 1350) + i * 179))
    feeders.filter(f => f.bank === bank && f.kv === 10).forEach((f, i) => feeder(f, l, (west ? 23 : 1081) + i * 162))
  }
  totals()
  return { schemaVersion: 2, project, children }
}
