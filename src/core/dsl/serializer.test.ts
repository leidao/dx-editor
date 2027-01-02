import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ALL_DSL_PRESETS,
  compileDslToDrawing,
  layoutDslAst,
  parseDsl,
  serializeDrawingToDsl
} from '#core/dsl/index'
import { getBuiltinSymbolById, type CoreSymbolDef } from '#core/symbol/catalog'
import { wrapPureCoreSvg } from '#core/symbol/imageSafety'
import { DisjointSet } from '#core/topology/topologyCore'
import {
  DEFAULT_WIRE_ENDPOINT_TOLERANCE,
  validateDrawingWireEndpoints
} from '#core/topology/wireValidation'
import { emptyProject, type IObject } from '#core/types'

function conductiveSignatureOf(children: readonly IObject[]): {
  count: number
  groups: string[]
} {
  const nodes = new Map<string, string>()
  const junctions = new Set<string>()
  const wires: IObject[] = []

  const walk = (list: readonly IObject[]) => {
    for (const item of list) {
      if (!item || item.visible === false) continue
      if (item.tag === 'Group' || item.tag === 'Box') {
        if (Array.isArray(item.children)) walk(item.children)
        continue
      }
      if (item.tag === 'Line') {
        const role = item.userData?.role
        if (role === 'busbar') nodes.set(item.uuid, `bus:${item.name}`)
        else if (role === 'wire') wires.push(item)
      } else if (item.tag === 'Img') {
        if (item.userData?.junction === true) junctions.add(item.uuid)
        else nodes.set(item.uuid, `dev:${item.name}`)
      }
    }
  }
  walk(children)

  const allIds = [...nodes.keys(), ...junctions]
  const idxMap = new Map(allIds.map((id, i) => [id, i]))
  const dsu = new DisjointSet(allIds.length)
  for (const w of wires) {
    const s = w.userData?.connections?.start?.targetId
    const e = w.userData?.connections?.end?.targetId
    if (s && e && idxMap.has(s) && idxMap.has(e)) {
      dsu.union(idxMap.get(s)!, idxMap.get(e)!)
    }
  }

  const byRoot = new Map<number, string[]>()
  for (const [uuid, label] of nodes.entries()) {
    const r = dsu.find(idxMap.get(uuid)!)
    const arr = byRoot.get(r) ?? []
    arr.push(label)
    byRoot.set(r, arr)
  }
  return {
    count: nodes.size,
    groups: [...byRoot.values()].map(g => g.sort().join('|')).sort()
  }
}

test('core/dsl serializer：全部 4 套内置预设 serialize -> parse -> layout 往返一致且字节级确定性输出', () => {
  for (const preset of ALL_DSL_PRESETS) {
    const first = compileDslToDrawing(preset.source, emptyProject(preset.name))
    assert.equal(first.ok, true)
    if (!first.ok) continue

    const s1 = serializeDrawingToDsl(first.children, first.drawing.project, { pageName: first.pageName })
    const s2 = serializeDrawingToDsl(first.children, first.drawing.project, { pageName: first.pageName })
    assert.equal(s1.dsl, s2.dsl)
    assert.equal(s1.skippedDecorativeCount, 0)
    assert.deepEqual(s1.skippedTypes, [])

    const reparsed = parseDsl(s1.dsl)
    assert.equal(reparsed.ok, true)
    if (!reparsed.ok) continue

    const second = layoutDslAst(reparsed.ast, emptyProject(preset.name))
    assert.deepEqual(
      validateDrawingWireEndpoints(second.drawing, DEFAULT_WIRE_ENDPOINT_TOLERANCE),
      []
    )
    assert.deepEqual(conductiveSignatureOf(second.children), conductiveSignatureOf(first.children))
  }
})

test('core/dsl serializer：嵌套旋转/缩放 Group 2D 仿射变换展平、Junction 星型收缩与自定义图元往返零误差', () => {
  const srcDef = getBuiltinSymbolById('电源')!
  const qfDef = getBuiltinSymbolById('断路器2')!
  const loadDef = getBuiltinSymbolById('负荷')!
  const customAts: CoreSymbolDef = {
    id: 'sym-core-ats',
    name: '核心双电源 ATS',
    category: '切换',
    keywords: ['ATS'],
    baseSize: [80, 80],
    svgSrc: wrapPureCoreSvg(80, 80, '<rect x="8" y="8" width="64" height="64" rx="6"/>'),
    ports: [
      { rx: 0.25, ry: 0, name: 'IN1', dir: 'up' },
      { rx: 0.75, ry: 0, name: 'IN2', dir: 'up' },
      { rx: 0.5, ry: 1, name: 'OUT', dir: 'down' }
    ]
  }

  const makeDevNode = (
    uuid: string,
    name: string,
    def: CoreSymbolDef,
    position: [number, number],
    rotate = 0,
    extraUserData: Record<string, unknown> = {}
  ): IObject => ({
    tag: 'Img',
    uuid,
    name,
    position,
    offset: [0, 0],
    size: [...def.baseSize],
    scale: [1, 1],
    rotate,
    src: def.svgSrc,
    style: {},
    userData: {
      symbolId: def.id,
      portSize: [...def.baseSize],
      ellipseData: def.ports.map(p => ({
        x: p.rx * def.baseSize[0],
        y: p.ry * def.baseSize[1],
        ...(p.dir ? { dir: p.dir } : {})
      })),
      ...extraUserData
    }
  })

  // 外层 Group 带平移 [300, 260]、缩放 [1.25, 1.25] 与 90° 旋转 (Math.PI / 2)
  // 在旋转组内：局部 x 增大对应世界 y 增大（向下）！验证 composeAffine + multiplyAffine 精确换算流向
  const rotatedSubGroup: IObject = {
    tag: 'Group',
    uuid: 'grp-rotated-bay',
    name: '旋转缩放间隔组',
    position: [300, 260],
    scale: [1.25, 1.25],
    rotate: Math.PI / 2,
    children: [
      makeDevNode('g-ats', '切换开关柜', customAts, [0, -20], -Math.PI / 2, {
        topologyRole: { role: 'switch', defaultClosed: true }
      }),
      makeDevNode('g-load-1', '1#机房负荷', loadDef, [160, -80], -Math.PI / 2),
      makeDevNode('g-load-2', '2#机房负荷', loadDef, [160, 60], -Math.PI / 2),
      {
        tag: 'Text',
        uuid: 'g-aff-label',
        name: '组内同名附属标签',
        position: [165, -75],
        offset: [0, 0],
        text: '1#机房负荷',
        userData: {}
      }
    ]
  }

  const juncNode: IObject = {
    tag: 'Img',
    uuid: 'junc-1',
    name: 'T接点',
    position: [300, 380],
    offset: [0, 0],
    size: [10, 10],
    scale: [1, 1],
    rotate: 0,
    src: wrapPureCoreSvg(10, 10, '<circle cx="5" cy="5" r="3"/>'),
    userData: { junction: true, portSize: [10, 10], ellipseData: [{ x: 5, y: 5 }] }
  }

  const sceneChildren: IObject[] = [
    makeDevNode('top-src', '10kV 进线电源', srcDef, [280, 40], Math.PI / 2),
    makeDevNode('top-qf', '进线总开关', qfDef, [280, 140], 0, {
      topologyRole: { role: 'switch', defaultClosed: true }
    }),
    rotatedSubGroup,
    juncNode,
    {
      tag: 'Line',
      uuid: 'w1',
      position: [300, 80],
      points: [[0, 0], [0, 60]],
      userData: { role: 'wire', connections: { start: { targetId: 'top-src', portIndex: 0 }, end: { targetId: 'top-qf', portIndex: 0 } } }
    },
    {
      tag: 'Line',
      uuid: 'w2',
      position: [300, 190],
      points: [[0, 0], [0, 70]],
      userData: { role: 'wire', connections: { start: { targetId: 'top-qf', portIndex: 1 }, end: { targetId: 'g-ats', portIndex: 0 } } }
    },
    {
      tag: 'Line',
      uuid: 'w3',
      position: [300, 340],
      points: [[0, 0], [0, 40]],
      userData: { role: 'wire', connections: { start: { targetId: 'g-ats', portIndex: 2 }, end: { targetId: 'junc-1', portIndex: 0 } } }
    },
    {
      tag: 'Line',
      uuid: 'w4',
      position: [300, 380],
      points: [[0, 0], [-60, 80]],
      userData: { role: 'wire', connections: { start: { targetId: 'junc-1', portIndex: 0 }, end: { targetId: 'g-load-1', portIndex: 0 } } }
    },
    {
      tag: 'Line',
      uuid: 'w5',
      position: [300, 380],
      points: [[0, 0], [60, 80]],
      userData: { role: 'wire', connections: { start: { targetId: 'junc-1', portIndex: 0 }, end: { targetId: 'g-load-2', portIndex: 0 } } }
    }
  ]

  const project = emptyProject('旋转缩放组测试')
  const serialized = serializeDrawingToDsl(sceneChildren, project, { customSymbols: [customAts] })
  assert.equal(serialized.nodeCount, 5)
  assert.equal(serialized.skippedDecorativeCount, 0, '旋转组内邻近同名标签经世界矩阵换算后应准确消噪')
  assert.match(serialized.dsl, /"核心双电源 ATS"/)

  // 验证旋转 90° 后组内 ATS（世界 Y ≈ 260）仍在组内负荷（世界 Y ≈ 460）上方，连线流向为 ATS:3 -> 负荷
  const parsed = parseDsl(serialized.dsl, { customSymbols: [customAts] })
  assert.equal(parsed.ok, true)
  if (parsed.ok) {
    const atsDecl = parsed.ast.devices.find(d => d.label === '切换开关柜')!
    const outEdges = parsed.ast.edges.filter(e => e.from.nodeId === atsDecl.id)
    assert.equal(outEdges.length, 2, 'ATS:3 经 Junction 收缩后应作为源侧主干指向两条下游负荷支路')
    const recompiled = layoutDslAst(parsed.ast, project, { customSymbols: [customAts] })
    assert.deepEqual(conductiveSignatureOf(recompiled.children), conductiveSignatureOf(sceneChildren))
  }
})
