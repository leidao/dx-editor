import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let Group, Img, Line
let getPortWorldPoint, getBusbarWorldPoint, getPortWorldDirection, syncWireConnections
let createDocStore, buildDocIndex
let getAnchorWorldMatrix, getContentWorldMatrix, getPortWorldPointById, getBusbarWorldPointById, computePortWorldDirection
let wireEndpointSyncHook, validateDrawingWireEndpoints
let chengjiangStation, stationExample, buildDemoMultiPageDrawing, heatStationDrawing

before(async () => {
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        measureText: () => ({ width: 20 }),
        save() {},
        restore() {}
      })
    })
  }
  globalThis.Image = class {
    src = ''
    onload = null
    onerror = null
    removeAttribute(name) {
      if (name === 'src') this.src = ''
    }
  }
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [
      {
        name: 'ignore-scss-in-node-tests',
        enforce: 'pre',
        resolveId(id) {
          if (id.endsWith('.scss')) return '\0test-style:' + id + '.js'
        },
        load(id) {
          if (id.startsWith('\0test-style:')) return 'export default ""'
        }
      }
    ],
    resolve: {
      alias: {
        '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src'),
        '#core': path.resolve('src/core')
      }
    },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({ Group, Img, Line } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({
    getPortWorldPoint,
    getBusbarWorldPoint,
    getPortWorldDirection,
    syncWireConnections
  } = await server.ssrLoadModule('/src/dxEditor/wireConnections.ts'))
  ;({ createDocStore } = await server.ssrLoadModule('/src/core/doc/store.ts'))
  ;({ buildDocIndex } = await server.ssrLoadModule('/src/core/doc/indexBuilder.ts'))
  ;({
    getAnchorWorldMatrix,
    getContentWorldMatrix,
    getPortWorldPointById,
    getBusbarWorldPointById,
    computePortWorldDirection
  } = await server.ssrLoadModule('/src/core/geometry/transform2d.ts'))
  ;({
    wireEndpointSyncHook,
    validateDrawingWireEndpoints
  } = await server.ssrLoadModule('/src/core/topology/wireData.ts'))
  ;({ chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ stationExample } = await server.ssrLoadModule('/src/monitor/example.ts'))
  ;({ buildDemoMultiPageDrawing } = await server.ssrLoadModule('/src/monitor/pages.ts'))
  ;({ heatStationDrawing } = await server.ssrLoadModule('/src/monitor/heatStation/drawing.ts'))
})

after(() => server?.close())

const SVG_SRC =
  'data:image/svg+xml,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#254F82"/></svg>')

function emptyProject(name = '精度对照样本') {
  return { name, description: '', background: '#F6F9FD', sources: [], entities: [], points: [] }
}

/** 比对整页纯数据 DocIndex 与真实 dxCanvas Group.one 场景树的矩阵、端口与母线坐标误差 */
function auditPageParity(children, label) {
  const doc = { schemaVersion: 2, project: emptyProject(label), children }
  const index = buildDocIndex(doc)
  const root = Group.one({ children: structuredClone(children) })

  const canvasByUuid = new Map()
  root.traverse(node => {
    if (node !== root && node.uuid) canvasByUuid.set(node.uuid, node)
  })

  let maxPortError = 0
  let maxMatrixError = 0
  let portCount = 0
  let nodeCount = 0

  for (const [uuid, entry] of index.byUuid.entries()) {
    const canvasNode = canvasByUuid.get(uuid)
    assert.ok(canvasNode, `[${label}] dxCanvas 未找到节点 ${uuid}`)
    nodeCount++

    const coreAnchor = getAnchorWorldMatrix(index, uuid)
    const ce = canvasNode.anchorWorldMatrix.elements
    const canvasAnchor = [ce[0], ce[1], ce[3], ce[4], ce[6], ce[7]]
    for (let k = 0; k < 6; k++) {
      maxMatrixError = Math.max(maxMatrixError, Math.abs(coreAnchor[k] - canvasAnchor[k]))
    }

    const coreContent = getContentWorldMatrix(index, uuid)
    const me = canvasNode.contentWorldMatrix.elements
    const canvasContent = [me[0], me[1], me[3], me[4], me[6], me[7]]
    for (let k = 0; k < 6; k++) {
      maxMatrixError = Math.max(maxMatrixError, Math.abs(coreContent[k] - canvasContent[k]))
    }

    if (canvasNode instanceof Img) {
      const rawPorts = Array.isArray(entry.record.userData?.ellipseData)
        ? entry.record.userData.ellipseData
        : []
      for (let pi = 0; pi < rawPorts.length; pi++) {
        const corePt = getPortWorldPointById(index, uuid, pi)
        const canvasPt = getPortWorldPoint(canvasNode, pi)
        assert.equal(Boolean(corePt), Boolean(canvasPt), `[${label}] ${uuid}#${pi} 有效性不一致`)
        if (corePt && canvasPt) {
          const err = Math.hypot(corePt[0] - canvasPt.x, corePt[1] - canvasPt.y)
          maxPortError = Math.max(maxPortError, err)
          assert.ok(
            err < 1e-6,
            `[${label}] 端口 ${uuid}#${pi} 欧氏误差 ${err} >= 1e-6 (core=${corePt}, canvas=[${canvasPt.x},${canvasPt.y}])`
          )
          assert.equal(
            computePortWorldDirection(entry.record, coreAnchor, pi),
            getPortWorldDirection(canvasNode, pi),
            `[${label}] 端口 ${uuid}#${pi} 世界出线方向不一致`
          )
          portCount++
        }
      }
    }

    if (canvasNode instanceof Line && entry.record.userData?.connections) {
      for (const side of ['start', 'end']) {
        const link = entry.record.userData.connections[side]
        if (!link || typeof link.segmentIndex !== 'number') continue
        const busCanvas = canvasByUuid.get(link.targetId)
        if (!busCanvas || !(busCanvas instanceof Line)) continue
        const coreBusPt = getBusbarWorldPointById(index, link.targetId, link.segmentIndex, link.ratio)
        const canvasBusPt = getBusbarWorldPoint(busCanvas, link.segmentIndex, link.ratio)
        if (coreBusPt && canvasBusPt) {
          const err = Math.hypot(coreBusPt[0] - canvasBusPt.x, coreBusPt[1] - canvasBusPt.y)
          maxPortError = Math.max(maxPortError, err)
          assert.ok(err < 1e-6, `[${label}] 母线挂点 ${uuid}.${side} 误差 ${err} >= 1e-6`)
        }
      }
    }
  }

  assert.ok(maxMatrixError < 1e-6, `[${label}] 矩阵元素最大误差 ${maxMatrixError} >= 1e-6`)
  return { nodeCount, portCount, maxPortError, maxMatrixError }
}

test('停工指标 #4（1-3）：旋转（90°/180°/270°/37°）、镜像负缩放与 2/3 层嵌套 Group 端口和导线同步误差 < 1e-6', () => {
  const deg = d => (d * Math.PI) / 180
  const ports = [
    { x: 0, y: 15, dir: 'left' },
    { x: 60, y: 15, dir: 'right' },
    { x: 30, y: 0, dir: 'up' },
    { x: 30, y: 30, dir: 'down' }
  ]
  const mkImg = (uuid, extra) => ({
    tag: 'Img',
    uuid,
    name: uuid,
    src: SVG_SRC,
    size: [90, 45],
    offset: [-18, -9],
    userData: { ellipseData: ports, portSize: [60, 30] },
    ...extra
  })

  const children = [
    // 1. 旋转图元：90°、180°、270°、37° 任意角
    mkImg('rot-90', { position: [120, 80], rotate: deg(90), scale: [1, 1] }),
    mkImg('rot-180', { position: [280, 80], rotate: deg(180), scale: [1, 1] }),
    mkImg('rot-270', { position: [440, 80], rotate: deg(270), scale: [1, 1] }),
    mkImg('rot-37', { position: [600, 95], rotate: deg(37), scale: [1.25, 0.85] }),

    // 2. 镜像/负缩放图元：[-1, 1]、[1, -1]、[-1.5, 2]
    mkImg('flip-x', { position: [140, 260], rotate: deg(15), scale: [-1, 1] }),
    mkImg('flip-y', { position: [340, 260], rotate: deg(-28), scale: [1, -1] }),
    mkImg('flip-asym', { position: [560, 260], rotate: deg(37), scale: [-1.5, 2] }),

    // 3. 2 层与 3 层嵌套 Group（每层叠加平移 + 旋转 + 非等比/负缩放 + 子图元 offset）
    {
      tag: 'Group',
      uuid: 'nest-lv1',
      position: [300, 480],
      rotate: deg(23),
      scale: [1.4, -0.9],
      children: [
        mkImg('img-in-lv1', { position: [40, -25], rotate: deg(90), scale: [-1, 1.2] }),
        {
          tag: 'Group',
          uuid: 'nest-lv2',
          position: [-65, 90],
          rotate: deg(-51),
          scale: [-0.8, 1.35],
          children: [
            mkImg('img-in-lv2', { position: [18, 33], rotate: deg(37), offset: [-25, 12] }),
            {
              tag: 'Box',
              uuid: 'nest-lv3-box',
              position: [72, -44],
              rotate: deg(128),
              scale: [1.25, 0.75],
              padding: [12, 8],
              children: [
                mkImg('img-in-lv3', { position: [-15, 22], rotate: deg(270), scale: [-1.5, 2], offset: [-12, -16] }),
                {
                  tag: 'Line',
                  uuid: 'wire-inside-lv3',
                  position: [5, -8],
                  rotate: deg(19),
                  scale: [1.1, -0.95],
                  points: [[0, 0], [33, 44], [10, 10]],
                  userData: {
                    role: 'wire',
                    connections: {
                      start: { targetId: 'img-in-lv3', portIndex: 1 },
                      end: { targetId: 'rot-37', portIndex: 2 }
                    }
                  }
                }
              ]
            }
          ]
        }
      ]
    },
    {
      tag: 'Line',
      uuid: 'wire-cross-hierarchy',
      position: [25, -15],
      rotate: deg(-14),
      scale: [1.2, 0.8],
      points: [[0, 0], [150, 220], [100, 100]],
      userData: {
        role: 'wire',
        connections: {
          start: { targetId: 'flip-asym', portIndex: 0 },
          end: { targetId: 'img-in-lv2', portIndex: 3 }
        }
      }
    }
  ]

  const stats = auditPageParity(children, '极端旋转/镜像/3层嵌套合成样本')
  assert.equal(stats.portCount, 10 * 4)

  // 同时对比纯数据 wireEndpointSyncHook 与 dxCanvas syncWireConnections 算出的导线局部顶点
  const store = createDocStore(
    { schemaVersion: 2, project: emptyProject(), children: structuredClone(children) },
    { derive: wireEndpointSyncHook }
  )
  store.transact('触发全套关联导线端点同步', tx => {
    tx.update('rot-37', { position: [612.5, 104.25] })
    tx.update('flip-asym', { position: [548, 272] })
    tx.update('nest-lv1', { position: [315, 492] })
  })

  const canvasTree = Group.one({ children: structuredClone(store.doc.children) })
  // 先扰动画布导线首尾点再用 dxCanvas 原生 syncWireConnections 重算对照
  const canvasWires = new Map()
  canvasTree.traverse(n => {
    if (n instanceof Line && (n.uuid === 'wire-inside-lv3' || n.uuid === 'wire-cross-hierarchy')) {
      const pts = n.getPoints()
      pts[0] = [-999, -999]
      pts[pts.length - 1] = [999, 999]
      n.setPoints(pts)
      canvasWires.set(n.uuid, n)
    }
  })
  syncWireConnections(canvasTree)

  for (const [wireId, canvasWire] of canvasWires.entries()) {
    const corePts = store.index.byUuid.get(wireId).record.points
    const dxPts = canvasWire.getPoints()
    assert.equal(corePts.length, dxPts.length)
    for (let i = 0; i < corePts.length; i++) {
      const err = Math.hypot(corePts[i][0] - dxPts[i][0], corePts[i][1] - dxPts[i][1])
      assert.ok(err < 1e-6, `导线 ${wireId} 顶点 #${i} 局部坐标误差 ${err} >= 1e-6`)
    }
  }
})

test('停工指标 #4（4-5）：单端悬空、双端悬空与目标已删除断链导线的保留与错误码诊断', () => {
  const doc = {
    schemaVersion: 2,
    project: emptyProject('悬空与断链对照'),
    children: [
      {
        tag: 'Img',
        uuid: 'dev-live',
        position: [100, 100],
        size: [40, 40],
        offset: [-20, -20],
        userData: { ellipseData: [{ x: 40, y: 20 }], portSize: [40, 40] }
      },
      {
        tag: 'Line',
        uuid: 'wire-one-dangling',
        position: [0, 0],
        points: [[120, 100], [200, 100], [260, 180]],
        userData: {
          role: 'wire',
          connections: { start: { targetId: 'dev-live', portIndex: 0 } }
        }
      },
      {
        tag: 'Line',
        uuid: 'wire-both-dangling',
        position: [0, 0],
        points: [[15, 25], [85, 25], [85, 95]],
        userData: { role: 'wire' }
      },
      {
        tag: 'Line',
        uuid: 'wire-broken-target',
        position: [0, 0],
        points: [[310, 420], [390, 420]],
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'deleted-breaker-99', portIndex: 0 },
            end: { targetId: 'dev-live', portIndex: 0 }
          }
        }
      }
    ]
  }

  // 加载期校验：断链导线报 WIRE_TARGET_MISSING 且原坐标零篡改
  const beforeStr = JSON.stringify(doc)
  const diags = validateDrawingWireEndpoints(doc, 1e-6)
  assert.equal(JSON.stringify(doc), beforeStr)
  const missingDiag = diags.find(d => d.wireId === 'wire-broken-target' && d.side === 'start')
  assert.ok(missingDiag)
  assert.equal(missingDiag.code, 'WIRE_TARGET_MISSING')

  // 移动存活设备时：单端悬空线的自由端 [260,180] 不变，双端悬空线完全不变，断链线的断链端 [310,420] 与连接记录均保留
  const store = createDocStore(doc, { derive: wireEndpointSyncHook })
  store.transact('移动并旋转存活设备', tx => {
    tx.update('dev-live', { position: [150, 130], rotate: Math.PI / 2 })
  })

  const liveWorld = getPortWorldPointById(store.index, 'dev-live', 0)
  const canvasImg = Img.one(structuredClone(store.index.byUuid.get('dev-live').record))
  const canvasWorld = getPortWorldPoint(canvasImg, 0)
  assert.ok(Math.hypot(liveWorld[0] - canvasWorld.x, liveWorld[1] - canvasWorld.y) < 1e-6)

  const oneDangling = store.index.byUuid.get('wire-one-dangling').record
  assert.ok(Math.hypot(oneDangling.points[0][0] - liveWorld[0], oneDangling.points[0][1] - liveWorld[1]) < 1e-6)
  assert.deepEqual(oneDangling.points[1], [200, 100])
  assert.deepEqual(oneDangling.points[2], [260, 180])

  assert.deepEqual(store.index.byUuid.get('wire-both-dangling').record.points, [
    [15, 25],
    [85, 25],
    [85, 95]
  ])

  const broken = store.index.byUuid.get('wire-broken-target').record
  assert.deepEqual(broken.points[0], [310, 420])
  assert.ok(Math.hypot(broken.points[1][0] - liveWorld[0], broken.points[1][1] - liveWorld[1]) < 1e-6)
  assert.deepEqual(broken.userData.connections.start, {
    targetId: 'deleted-breaker-99',
    portIndex: 0
  })
})

test('停工指标 #4（6）：澄江 110kV、东港站（单页+多页）、供热站 3 份真实工程全量端口与矩阵对照误差 < 1e-6', () => {
  const chengjiang = chengjiangStation()
  const donggangSingle = stationExample()
  const donggangMulti = buildDemoMultiPageDrawing()
  const heatStation = heatStationDrawing()

  const r1 = auditPageParity(chengjiang.children, '澄江 110kV')
  const r2 = auditPageParity(donggangSingle.children, '东港站单页')
  const r3p1 = auditPageParity(donggangMulti.pages[0].children, '东港站多页-主接线总图')
  const r3p2 = auditPageParity(donggangMulti.pages[1].children, '东港站多页-细节页')
  const r4 = auditPageParity(heatStation.children, '长洲智慧供热站')

  assert.ok(r1.portCount > 0, '澄江 110kV 应检出真实设备端口')
  assert.ok(r2.portCount > 0, '东港站单页应检出真实设备端口')
  assert.ok(r3p1.portCount + r3p2.portCount > 0, '东港站多页应检出真实设备端口')
  assert.ok(r4.nodeCount > 100, '供热站应全量比对所有嵌套组与图元矩阵')

  // 同时校验真实工程已有导线端点在 1e-6 精度内零误报
  assert.deepEqual(validateDrawingWireEndpoints(chengjiang, 1e-6), [])
  assert.deepEqual(validateDrawingWireEndpoints(donggangSingle, 1e-6), [])
  assert.deepEqual(validateDrawingWireEndpoints(donggangMulti, 1e-6), [])
  assert.deepEqual(validateDrawingWireEndpoints(heatStation, 1e-6), [])
})
