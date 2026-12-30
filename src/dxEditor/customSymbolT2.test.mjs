import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let Group, Img
let getPortWorldDirection
let computeGuidedFirstWirePoints
let snapPortOnPreview, hasPortCollision, allocateNextPortName, formatSelectionStripNotice
let formatTerminalLabel
let instantiateCustomSymbol

const SAMPLE_SVG_SRC =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60" viewBox="0 0 80 60">' +
      '<rect x="2" y="2" width="76" height="56" fill="#FFFFFF" data-fill-role="surface" stroke="#162423" stroke-width="2"/>' +
      '</svg>'
  )

before(async () => {
  globalThis.document = {
    documentElement: { dataset: {}, style: {} },
    createElement: () => ({
      getContext: () => ({
        font: '',
        textAlign: 'start',
        textBaseline: 'alphabetic',
        save() {},
        restore() {},
        measureText(str) {
          const width = Array.from(String(str)).length * 8
          return {
            width,
            actualBoundingBoxLeft: 0,
            actualBoundingBoxRight: width,
            actualBoundingBoxAscent: 9,
            actualBoundingBoxDescent: 3
          }
        }
      })
    })
  }
  globalThis.Image = class {
    src = ''
    complete = true
    naturalWidth = 80
    naturalHeight = 60
    onload = null
    onerror = null
    removeAttribute() {}
  }

  vite = await createServer({
    root: path.resolve(import.meta.dirname, '../..'),
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
    logLevel: 'silent'
  })

  const canvasMod = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  Group = canvasMod.Group
  Img = canvasMod.Img

  const wireMod = await vite.ssrLoadModule('/src/dxEditor/wireConnections.ts')
  getPortWorldDirection = wireMod.getPortWorldDirection
  formatTerminalLabel = wireMod.formatWireTerminalLabel

  const drawWireMod = await vite.ssrLoadModule('/src/dxEditor/tools/drawWire.ts')
  computeGuidedFirstWirePoints = drawWireMod.computeGuidedFirstWirePoints

  const makerMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/makerMath.ts')
  snapPortOnPreview = makerMod.snapPortOnPreview
  hasPortCollision = makerMod.hasPortCollision
  allocateNextPortName = makerMod.allocateNextPortName
  formatSelectionStripNotice = makerMod.formatSelectionStripNotice

  const schemaMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/schema.ts')
  instantiateCustomSymbol = schemaMod.instantiateCustomSymbol
})

after(async () => {
  await vite?.close()
})

test('T2-1: 制作器预览四边 8px 吸附、自动出线方向、Alt 内部打点、6px 防重合与端口自动编号', () => {
  // 左边缘 3px (盒宽 200) -> rx=0, dir=left
  const left = snapPortOnPreview(3 / 200, 0.5, 200, 150)
  assert.equal(left.rx, 0)
  assert.equal(left.ry, 0.5)
  assert.equal(left.snappedEdge, 'left')

  // 右边缘 4px -> rx=1, dir=right
  const right = snapPortOnPreview(196 / 200, 0.5, 200, 150)
  assert.equal(right.rx, 1)
  assert.equal(right.ry, 0.5)
  assert.equal(right.snappedEdge, 'right')

  // 上边缘 2px -> ry=0, dir=up
  const top = snapPortOnPreview(0.4, 2 / 150, 200, 150)
  assert.equal(top.rx, 0.4)
  assert.equal(top.ry, 0)
  assert.equal(top.snappedEdge, 'up')

  // 下边缘 5px -> ry=1, dir=down
  const bottom = snapPortOnPreview(0.6, 145 / 150, 200, 150)
  assert.equal(bottom.rx, 0.6)
  assert.equal(bottom.ry, 1)
  assert.equal(bottom.snappedEdge, 'down')

  // 按住 Alt 键点击边缘附近：不吸附边缘，不强制赋方向
  const altNearEdge = snapPortOnPreview(3 / 200, 0.5, 200, 150, { altKey: true })
  assert.equal(altNearEdge.rx, 0.015)
  assert.equal(altNearEdge.snappedEdge, undefined)

  // 内部点击：无边缘吸附
  const interior = snapPortOnPreview(0.35, 0.45, 200, 150)
  assert.equal(interior.rx, 0.35)
  assert.equal(interior.ry, 0.45)
  assert.equal(interior.snappedEdge, undefined)

  // < 6px 防重合检测（基于 baseSize 像素距离）
  const existing = [{ rx: 0, ry: 0.5, name: 'P1', dir: 'left' }]
  assert.equal(hasPortCollision(existing, { rx: 0.05, ry: 0.5 }, [80, 60]), true) // dx = 4px < 6px
  assert.equal(hasPortCollision(existing, { rx: 0.1, ry: 0.5 }, [80, 60]), false) // dx = 8px >= 6px
  assert.equal(hasPortCollision(existing, { rx: 0.02, ry: 0.5 }, [80, 60], 0), false) // 编辑自身索引豁免

  // 默认端口名递增且避让已占用编号
  assert.equal(allocateNextPortName([]), 'P1')
  assert.equal(allocateNextPortName([{ rx: 0, ry: 0.5, name: 'P1' }]), 'P2')
  assert.equal(
    allocateNextPortName([
      { rx: 0, ry: 0.5, name: 'p1' },
      { rx: 1, ry: 0.5, name: 'P3' }
    ]),
    'P2'
  )

  // 剥离提示条文案
  assert.equal(
    formatSelectionStripNotice({ strippedWires: 2, strippedJunctions: 1, strippedBindings: 3 }),
    '已自动忽略选中的 2 条导线、1 个连接点 并清除 3 项原设备/测点绑定，仅保留纯矢量外观。'
  )
  assert.equal(
    formatSelectionStripNotice({ strippedWires: 0, strippedJunctions: 0, strippedBindings: 0 }),
    undefined
  )
})

test('T2-2: drawWire 首段正交出线引导适配旋转/镜像后端口方向，并在短距 (<2*gridSize) 与反向同轴时不死板折返', () => {
  const def = {
    id: 'sym_valve_t2',
    name: '电动阀',
    category: '我的图元',
    keywords: ['valve'],
    baseSize: [80, 60],
    svgSrc: SAMPLE_SVG_SRC,
    ports: [
      { rx: 0, ry: 0.5, name: 'IN', dir: 'left' },
      { rx: 1, ry: 0.5, name: 'OUT', dir: 'right' }
    ],
    updatedAt: 1700000000000
  }
  const stage = new Group()
  const inst = instantiateCustomSymbol(def, [100, 100])
  stage.add(inst)

  // 顺时针旋转 90° 后水平翻转 (scale.x = -1)：
  // 原 OUT(right=[1,0]) -> 旋转90° 变 down=[0,1] -> 父级或自身 scale.x=-1 时验证 getPortWorldDirection
  inst.rotate = Math.PI / 2
  inst.computeBoundsBox(true)
  assert.equal(getPortWorldDirection(inst, 1), 'down')
  assert.equal(getPortWorldDirection(inst, 0), 'up')

  // 1) 距离 < gridSize(10) 不干预
  assert.equal(computeGuidedFirstWirePoints({ x: 200, y: 200 }, { x: 205, y: 205 }, 'down', 10), null)

  // 2) 终点在出线方向前方 (dy=+40 > 0)，即使水平偏移 |dx|=120 远大于 |dy|=40，首段仍严格先向 down 出线
  const forwardDown = computeGuidedFirstWirePoints({ x: 200, y: 200 }, { x: 320, y: 240 }, 'down', 10)
  assert.deepEqual(forwardDown, [
    { x: 200, y: 200 },
    { x: 200, y: 240 },
    { x: 320, y: 240 }
  ])

  // 3) 终点在出线方向后方 (dy=-50 <= 0) 且距离 >= 2*gridSize(20)、侧向偏移 dx=+80 !== 0：先向 down 引出 20px 再正交绕行
  const aroundDown = computeGuidedFirstWirePoints({ x: 200, y: 200 }, { x: 280, y: 150 }, 'down', 10)
  assert.deepEqual(aroundDown, [
    { x: 200, y: 200 },
    { x: 200, y: 220 },
    { x: 280, y: 220 },
    { x: 280, y: 150 }
  ])

  // 4) 起止间距 < 2*gridSize 且在后方：尊重用户落点返回 null，绝不强插折返段
  assert.equal(computeGuidedFirstWirePoints({ x: 200, y: 200 }, { x: 210, y: 190 }, 'down', 10), null)

  // 5) 终点处于 180° 正后方同轴 (dx=0, dy=-60)：避免产生 180° 重叠折返线，返回 null 交由直连处理
  assert.equal(computeGuidedFirstWirePoints({ x: 200, y: 200 }, { x: 200, y: 140 }, 'down', 10), null)
})

test('T2-3: Connections 接线端子标签展示自定义端口名，无端口名与母线分段保持零回归', () => {
  const customImg = new Img({
    name: '自定义保护装置',
    src: SAMPLE_SVG_SRC,
    size: [80, 60],
    userData: {
      symbolId: 'sym_relay',
      portSize: [80, 60],
      ellipseData: [
        { x: 0, y: 30, name: 'A相', dir: 'left' },
        { x: 80, y: 30 }
      ]
    }
  })

  assert.equal(
    formatTerminalLabel({ targetId: customImg.uuid, portIndex: 0 }, customImg),
    '端口 1 · A相'
  )
  assert.equal(
    formatTerminalLabel({ targetId: customImg.uuid, portIndex: 1 }, customImg),
    '端口 2'
  )
  assert.equal(
    formatTerminalLabel({ targetId: 'bus-1', segmentIndex: 1, ratio: 0.5 }),
    '第 2 段 · 50%'
  )
})
