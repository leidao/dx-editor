/**
 * 独立拓扑划分、跨线跳弧与拖拽更新性能基准（与拓扑正确性测试严格分离）。
 * 用法：node scripts/benchmark-topology.mjs
 */
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { createServer } from 'vite'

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

const server = await createServer({
  configFile: false,
  logLevel: 'silent',
  appType: 'custom',
  resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }
})

const SVG_ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#254F82"/></svg>')

function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = sorted[Math.floor(sorted.length / 2)]
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
  return { medianMs: +mid.toFixed(3), p95Ms: +p95.toFixed(3) }
}

/**
 * 构造可控规模的网格交叉电网拓扑：
 * rows 条水平导线（两端挂设备端口）与 cols 条竖直导线相交，共 rows * cols 个非同网交叉点。
 */
function buildCrossingGrid(Group, Img, Line, rows, cols) {
  const root = new Group()
  const step = 30
  const width = (cols + 2) * step
  const height = (rows + 2) * step
  const devices = []

  for (let r = 0; r < rows; r++) {
    const y = (r + 1) * step
    const left = new Img({
      uuid: `dev-l-${r}`,
      name: `左设备-${r}`,
      src: SVG_ICON,
      position: [0, y - 10],
      size: [20, 20],
      userData: { ellipseData: [{ x: 20, y: 10 }], portSize: [20, 20] }
    })
    const right = new Img({
      uuid: `dev-r-${r}`,
      name: `右设备-${r}`,
      src: SVG_ICON,
      position: [width, y - 10],
      size: [20, 20],
      userData: { ellipseData: [{ x: 0, y: 10 }], portSize: [20, 20] }
    })
    const wire = new Line({
      uuid: `h-${r}`,
      name: `横线-${r}`,
      points: [[20, y], [width, y]],
      style: { lineWidth: 2, strokeStyle: '#254F82' },
      userData: {
        role: 'wire',
        connections: {
          start: { targetId: left.uuid, portIndex: 0 },
          end: { targetId: right.uuid, portIndex: 0 }
        }
      }
    })
    devices.push(left, right)
    root.add(left, right, wire)
  }

  for (let c = 0; c < cols; c++) {
    const x = (c + 1) * step
    const wire = new Line({
      uuid: `v-${c}`,
      name: `竖线-${c}`,
      points: [[x, 0], [x, height]],
      style: { lineWidth: 2, strokeStyle: '#254F82' },
      userData: { role: 'wire', connections: {} }
    })
    root.add(wire)
  }

  return { root, devices }
}

try {
  const { Group, Img, Line } = await server.ssrLoadModule('/src/dxCanvas/index.ts')
  const { syncWireConnections } = await server.ssrLoadModule('/src/dxEditor/wireConnections.ts')
  const {
    buildElectricalNets,
    syncWireJumpArcs,
    analyzeDrawingTopology
  } = await server.ssrLoadModule('/src/dxEditor/wireTopology.ts')
  const { chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts')
  const { Creator } = await server.ssrLoadModule('/src/dxCanvas/utils/index.ts')

  const env = {
    node: process.version,
    platform: `${os.platform()}-${os.arch()}`,
    cpu: os.cpus()[0]?.model ?? 'unknown',
    cores: os.cpus().length
  }

  const cases = [
    { label: 'grid-10x10', rows: 10, cols: 10 },
    { label: 'grid-25x25', rows: 25, cols: 25 },
    { label: 'grid-40x40', rows: 40, cols: 40 },
    { label: 'grid-60x60', rows: 60, cols: 60 }
  ]

  const results = []
  for (const { label, rows, cols } of cases) {
    const { root, devices } = buildCrossingGrid(Group, Img, Line, rows, cols)
    const jsonChildren = root.toJSON().children
    const netSamples = []
    const jumpSamples = []
    const dragSamples = []
    const jsonSamples = []
    let crossingCount = 0

    // 预热 2 轮，采样 10 轮
    for (let i = 0; i < 12; i++) {
      const t0 = performance.now()
      buildElectricalNets(root)
      const t1 = performance.now()
      const res = syncWireJumpArcs(root)
      const t2 = performance.now()
      crossingCount = res.crossings.length

      // 模拟单次拖拽设备（移动 10 台设备并同步连线 + 跳弧）
      const delta = i % 2 === 0 ? 5 : -5
      const d0 = performance.now()
      for (let k = 0; k < Math.min(10, devices.length); k++) {
        devices[k].position.y += delta
        devices[k].computeBoundsBox()
      }
      syncWireConnections(root)
      syncWireJumpArcs(root)
      const d1 = performance.now()

      const j0 = performance.now()
      analyzeDrawingTopology(jsonChildren)
      const j1 = performance.now()

      if (i >= 2) {
        netSamples.push(t1 - t0)
        jumpSamples.push(t2 - t1)
        dragSamples.push(d1 - d0)
        jsonSamples.push(j1 - j0)
      }
    }

    results.push({
      case: label,
      devices: devices.length,
      wires: rows + cols,
      crossings: crossingCount,
      buildNets: stats(netSamples),
      syncJumpArcs: stats(jumpSamples),
      dragSync10Devices: stats(dragSamples),
      jsonTopologyCheck: stats(jsonSamples)
    })
  }

  // 同时记录澄江枢纽站真实内置案例的拓扑与跳弧耗时
  const cj = chengjiangStation()
  const cjRoot = new Group()
  cjRoot.add(...cj.children.map(item => Creator.get(item.tag).one(item)))
  const cjJump = []
  const cjJson = []
  let cjCrossings = 0
  for (let i = 0; i < 12; i++) {
    const a = performance.now()
    syncWireConnections(cjRoot)
    const cjRes = syncWireJumpArcs(cjRoot)
    cjCrossings = cjRes.crossings.length
    const b = performance.now()
    analyzeDrawingTopology(cj.children)
    const c = performance.now()
    if (i >= 2) {
      cjJump.push(b - a)
      cjJson.push(c - b)
    }
  }
  results.push({
    case: 'chengjiang-110kV',
    objects: cj.children.length,
    wires: cj.children.filter(n => n.userData?.role === 'wire').length,
    busbars: cj.children.filter(n => n.userData?.role === 'busbar').length,
    crossings: cjCrossings,
    syncConnectionsAndJumpArcs: stats(cjJump),
    jsonTopologyCheck: stats(cjJson)
  })

  console.log(JSON.stringify({ environment: env, benchmarks: results }, null, 2))
} finally {
  await server.close()
}
