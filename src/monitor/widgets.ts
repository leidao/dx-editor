import { Ellipse, Object2D, Rect, Text } from '@dx/canvas'
import { createBinding, type Point } from './model'
import { formatValue } from './rules'

export type WidgetKind = 'readout' | 'lamp' | 'bar' | 'trend'

const titles: Record<WidgetKind, string> = {
  readout: '实时数值',
  lamp: '指示灯',
  bar: '进度条',
  trend: '实时趋势'
}

export function createWidget(kind: WidgetKind, point?: Point): Object2D {
  const name = point?.name || titles[kind]
  const userData = {
    widget: kind,
    ...(point
      ? {
          entityId: point.entityId,
          bindings: [
            createBinding(point.id, kind === 'lamp' ? 'color' : kind === 'bar' ? 'bar' : 'value')
          ]
        }
      : {})
  }
  const common = { name, index: 5, userData }
  if (kind === 'readout') {
    return new Text({
      ...common,
      text: point ? formatValue(point, point.simulation.value) : '— —',
      style: {
        fontFamily: 'Arial, PingFang SC, sans-serif',
        fontSize: 20,
        fontWeight: 600,
        textBaseline: 'middle',
        fillStyle: '#1767DD'
      },
      hoverStyle: { fillStyle: '#4389F1' },
      selectStyle: { fillStyle: '#175CE4' }
    })
  }
  if (kind === 'lamp') {
    return new Ellipse({
      ...common,
      width: 24,
      height: 24,
      style: { fillStyle: '#008879', strokeStyle: '#B9E4DE', lineWidth: 4 }
    })
  }
  const bar = kind === 'bar'
  return new Rect({
    ...common,
    width: bar ? 144 : 190,
    height: bar ? 20 : 78,
    style: { fillStyle: bar ? '#DFE9F4' : '#FFFFFF', strokeStyle: '#90ACC6', lineWidth: 1 }
  })
}
