import type { Drawing, IObject, Project } from '#core/types'

export function makeBaseProject(name = '测试工程'): Project {
  return { name, description: '纯数据 DocStore 单测', background: '#F6F9FD', sources: [], entities: [], points: [] }
}

export function makeFlat2500Doc(): Drawing {
  const children: IObject[] = Array.from({ length: 2500 }, (_, i) => ({
    tag: 'Rect',
    uuid: `rect-${i}`,
    name: `矩形 ${i}`,
    position: [(i % 50) * 30, Math.floor(i / 50) * 30],
    scale: [1, 1],
    rotate: 0,
    width: 20,
    height: 20,
    style: { fillStyle: '#254F82' },
    userData: {}
  }))
  return { schemaVersion: 2, project: makeBaseProject(), children }
}

export function makeBenchmark2500WithWires(): Drawing {
  const svg = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22/%3E'
  const ports = [{ x: 20, y: 0 }, { x: 20, y: 40 }]
  const children: IObject[] = [
    {
      tag: 'Img', uuid: 'dev-a', name: '断路器A', position: [100, 120], scale: [1, 1], rotate: 0,
      offset: [0, 0], size: [40, 40], src: svg, userData: { ellipseData: ports, portSize: [40, 40] }
    },
    {
      tag: 'Img', uuid: 'dev-b', name: '断路器B', position: [100, 240], scale: [1, 1], rotate: 0,
      offset: [0, 0], size: [40, 40], src: svg, userData: { ellipseData: ports, portSize: [40, 40] }
    },
    {
      tag: 'Line', uuid: 'bus-main', name: 'Ⅰ段母线', position: [0, 60], scale: [1, 1], rotate: 0,
      points: [[0, 0], [400, 0]], userData: { role: 'busbar' }
    },
    {
      tag: 'Line', uuid: 'wire-bus-a', name: '进线连接', position: [0, 0], scale: [1, 1], rotate: 0,
      points: [[120, 60], [120, 120]],
      userData: {
        role: 'wire',
        connections: { start: { targetId: 'bus-main', segmentIndex: 0, ratio: 0.3 }, end: { targetId: 'dev-a', portIndex: 0 } }
      }
    },
    {
      tag: 'Line', uuid: 'wire-a-b', name: '级联导线', position: [0, 0], scale: [1, 1], rotate: 0,
      points: [[120, 160], [120, 200], [120, 240]],
      userData: {
        role: 'wire',
        connections: { start: { targetId: 'dev-a', portIndex: 1 }, end: { targetId: 'dev-b', portIndex: 0 } }
      }
    }
  ]
  let remainingLeaves = 2500 - 5 - 25
  for (let g = 0; g < 25; g++) {
    const count = g < 24 ? 99 : remainingLeaves
    remainingLeaves -= count
    children.push({
      tag: 'Group', uuid: `bay-${g}`, name: `${g} 号间隔`, position: [0, g * 32], scale: [1, 1], rotate: 0,
      children: Array.from({ length: count }, (_, j) => ({
        tag: 'Rect', uuid: `cell-${g}-${j}`, name: `元件 ${j}`, position: [j * 28, 0], width: 20, height: 20
      }))
    })
  }
  return { schemaVersion: 2, project: makeBaseProject(), children }
}
