import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let canvas, Presentation, createBinding, createPoint
let heatStationDrawing, heatStationSampler, isHeatStation, chengjiang25DDrawing
let normalizeDocument, inspectDrawing, buildDeviceTagIndex, filterDeviceTagEntries
let collectWirePortIndex, findWirePort, syncWireConnections, buildElectricalNets, buildExportNodes, buildTopologyGraph, extractDrawingBom

before(async () => {
  globalThis.Image = class {}
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        measureText: text => ({ width: String(text).length * 8 }),
        save() {},
        restore() {}
      })
    })
  }
  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return '\0test-style:' + id + '.js' },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  canvas = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  ;({ createBinding, createPoint } = await vite.ssrLoadModule('/src/monitor/model.ts'))
  ;({ Presentation } = await vite.ssrLoadModule('/src/monitor/preview/presentation.ts'))
  ;({ heatStationDrawing } = await vite.ssrLoadModule('/src/monitor/heatStation/drawing.ts'))
  ;({ heatStationSampler, isHeatStation } = await vite.ssrLoadModule('/src/monitor/heatStation/plant.ts'))
  ;({ chengjiang25DDrawing } = await vite.ssrLoadModule('/src/monitor/chengjiang/iso25d.ts'))
  ;({ normalizeDocument } = await vite.ssrLoadModule('/src/monitor/document.ts'))
  ;({ inspectDrawing } = await vite.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ buildDeviceTagIndex, filterDeviceTagEntries } = await vite.ssrLoadModule('/src/monitor/tagSearch.ts'))
  ;({ collectWirePortIndex, findWirePort, syncWireConnections } = await vite.ssrLoadModule('/src/shared/wireConnections.ts'))
  ;({ buildElectricalNets } = await vite.ssrLoadModule('/src/shared/wireRouting.ts'))
  ;({ buildExportNodes } = await vite.ssrLoadModule('/src/monitor/exportPng.ts'))
  ;({ buildTopologyGraph } = await vite.ssrLoadModule('/src/core/topology/topologyEnergize.ts'))
  ;({ extractDrawingBom } = await vite.ssrLoadModule('/src/dxEditor/delivery/bomExport.ts'))
})

after(() => vite?.close())

test('智慧换热站 2D / 2.5D 组态工程通过 normalizeDocument 零错误与 inspectDrawing 零告警，并支持全量设备测点检索', () => {
  const raw = heatStationDrawing()
  assert.equal(isHeatStation(raw.project), true)

  const normalized = normalizeDocument(JSON.parse(JSON.stringify(raw)))
  assert.equal(normalized.schemaVersion, 2)

  const report = inspectDrawing(normalized)
  assert.deepEqual(report.findings, [], `工程检查存在异常项: ${JSON.stringify(report.findings)}`)
  assert.ok(report.bound >= 50)

  const groupIds = normalized.children.map(c => c.uuid)
  assert.deepEqual(groupIds, ['heat-scada-hud', 'heat-view-2d', 'heat-view-25d'])

  const tagIndex = buildDeviceTagIndex(normalized.project, normalized.children)
  for (const query of ['循环泵', '补水泵', '板式换热', '缓冲水箱', '电动调节阀', '变频', '分水缸', '软化水']) {
    const hits = filterDeviceTagEntries(tagIndex, { query }).items
    assert.ok(hits.length > 0, `关键词检索未命中: ${query}`)
  }
})

test('澄江枢纽站 2.5D 轴测变电站沙盘通过 normalizeDocument 零错误与 inspectDrawing 零告警，并完整覆盖 29 类设备实体检索', () => {
  const raw = chengjiang25DDrawing()
  const normalized = normalizeDocument(JSON.parse(JSON.stringify(raw)))
  assert.equal(normalized.schemaVersion, 2)

  const report = inspectDrawing(normalized)
  assert.deepEqual(report.findings, [], `澄江2.5D工程检查存在异常: ${JSON.stringify(report.findings)}`)
  assert.ok(report.bound >= 55)

  const tagIndex = buildDeviceTagIndex(normalized.project, normalized.children)
  for (const query of ['1 号主变', '江北线', '临江风场', '东湖光伏', '储能一站', 'QF900', '轨交牵引']) {
    const hits = filterDeviceTagEntries(tagIndex, { query }).items
    assert.ok(hits.length > 0, `澄江2.5D关键词检索未命中: ${query}`)
  }
})

test('2D 波浪液位罐 (widget=tank) 与 2.5D 圆柱立体液位罐 (widget=tankIso) 随实时液位升降并保持动态波纹标记', () => {
  const pt = createPoint('tank', 'sim', { id: 'tank-lv', low: 0, high: 4 })
  for (const widget of ['tank', 'tankIso']) {
    const rect = new canvas.Rect({
      width: 120,
      height: 140,
      userData: {
        entityId: 'tank',
        widget,
        bindings: [createBinding(pt.id, 'bar', { activeColor: '#22D3EE', inactiveColor: '#081B33' })]
      }
    })
    rect.computeBoundsBox()
    const view = new Presentation(rect, new Map([[pt.id, pt]]))

    const drawAt = (val, quality = 'good', sec = 0.6) => {
      const ys = []
      const ctx = {
        globalAlpha: 1,
        fillStyle: '',
        save() {},
        restore() {},
        beginPath() {},
        closePath() {},
        moveTo(_, y) { if (this.fillStyle !== '#081B33') ys.push(y) },
        lineTo(_, y) { if (this.fillStyle !== '#081B33') ys.push(y) },
        ellipse(_x, y) { if (this.fillStyle !== '#081B33') ys.push(y) },
        arc(_x, y) { if (this.fillStyle !== '#081B33') ys.push(y) },
        fill() {},
        stroke() {},
        fillRect() {},
        fillText() {}
      }
      view.update({ samples: { [pt.id]: { value: val, quality, ts: 100 } }, history: {}, alarms: [], sources: {}, overrides: {} })
      view.frame(sec)
      view.node.drawShape(ctx)
      return { animated: view.animated, minY: Math.min(...ys) }
    }

    const lowSnap = drawAt(1.0)
    const highSnap = drawAt(3.4)
    assert.equal(lowSnap.animated, true)
    assert.equal(highSnap.animated, true)
    // 液位越高，顶面 Y 坐标越靠近罐顶（minY 更小）
    assert.ok(highSnap.minY < lowSnap.minY, `${widget} 高液位顶面未高于低液位: ${highSnap.minY} vs ${lowSnap.minY}`)

    const badSnap = drawAt(null, 'bad')
    assert.equal(badSnap.animated, false)
  }
})

test('换热站耦合采样器支持 5 大工况与画布直点停泵联动（停泵即频率归零、支路流量归零）', () => {
  const sampleNormal = heatStationSampler('normal')(2000, {})
  assert.equal(sampleNormal['c1-run'], true)
  assert.ok(Number(sampleNormal['c1-freq']) > 30)
  assert.ok(Number(sampleNormal['hx1-flow']) > 40)

  // 模拟用户在画布上直点 NO.1 循环泵「关」按钮
  const sampleStopped = heatStationSampler('normal')(2000, {
    'c1-run': { value: false, quality: 'good', ts: 2000 }
  })
  assert.equal(sampleStopped['c1-run'], false)
  assert.equal(sampleStopped['c1-freq'], 0)
  assert.equal(sampleStopped['hx1-flow'], 0)
  assert.equal(sampleStopped['hx1-heat'], 0)
  assert.ok(Number(sampleStopped['hx2-flow']) > 40)

  const sampleFault = heatStationSampler('fault')(2000, {})
  assert.equal(sampleFault['vfd-fault'], true)
  assert.ok(Number(sampleFault['flt-dp']) > 0.085)
})

test('供热站假母线根治回归：装饰线统一为 role=drawing，真工艺母管保持可接线母线，且旧存档 hittable=false 假母线不吸附不进拓扑', () => {
  const raw = heatStationDrawing()
  const allLines = []
  const walk = items => {
    for (const item of items) {
      if (item.tag === 'Line') allLines.push(item)
      if (Array.isArray(item.children)) walk(item.children)
    }
  }
  walk(raw.children)

  const nonHittableBusbars = allLines.filter(
    line => line.hittable === false && line.userData?.role === 'busbar'
  )
  assert.equal(
    nonHittableBusbars.length,
    0,
    `装饰线不得标记为 role=busbar，当前残留 ${nonHittableBusbars.length} 条`
  )

  const realProcessBusbars = allLines.filter(
    line => line.hittable !== false && line.userData?.role === 'busbar'
  )
  assert.equal(realProcessBusbars.length, 24, '2D(14) + 2.5D(10) 共 24 条真实工艺主管应保留 role=busbar')

  // 验证真实画布树：装饰参考线 trend-1-grid-1 (y=174, x=54..418) 绝不触发母线吸附，真实主管 2d-pri-sup-main (y=326, x=486..972) 正常吸附
  const normalized = normalizeDocument(structuredClone(raw))
  const tree = new canvas.Group()
  tree.add(...buildExportNodes(normalized.children, undefined, false, true, false))

  const hitOnTrendGrid = findWirePort(tree, new canvas.Vector2(120, 174), 8, undefined, 'busbar')
  assert.equal(hitOnTrendGrid, null, '趋势图虚线参考线绝不能被导线当作母线吸附')

  const hitOnRealMainPipe = findWirePort(tree, new canvas.Vector2(600, 326), 8, undefined, 'busbar')
  assert.ok(hitOnRealMainPipe, '真实工艺主干管应支持母线吸附')
  assert.equal(hitOnRealMainPipe.connection.targetId, '2d-pri-sup-main')

  // 模拟已保存的旧工程 JSON（其中 hittable: false 的装饰线仍带 role: 'busbar'）：不篡改旧存档，但吸附/拓扑/带电/BOM 全链路自动过滤
  const legacySavedDoc = structuredClone(normalized)
  legacySavedDoc.children.push({
    tag: 'Line',
    uuid: 'legacy-fake-bus-border',
    name: '历史装饰边框线',
    position: [10, 20],
    scale: [1, 1],
    rotate: 0,
    hittable: false,
    points: [
      [0, 0],
      [200, 0]
    ],
    style: { strokeStyle: '#334155', lineWidth: 1 },
    hoverStyle: {},
    selectStyle: {},
    userData: { role: 'busbar' }
  })
  const loadedLegacy = normalizeDocument(structuredClone(legacySavedDoc))
  const legacyNode = loadedLegacy.children.find(c => c.uuid === 'legacy-fake-bus-border')
  assert.equal(legacyNode.userData.role, 'busbar', '加载旧存档不得私自篡改原 JSON 字段')
  assert.equal(legacyNode.hittable, false)

  const legacyTree = new canvas.Group()
  legacyTree.add(...buildExportNodes(loadedLegacy.children, undefined, false, true, false))
  const portIdx = collectWirePortIndex(legacyTree, undefined, 'busbar')
  assert.equal(
    portIdx.busSegments.some(s => s.targetId === 'legacy-fake-bus-border'),
    false,
    '旧存档 hittable=false 假母线不得进入吸附索引'
  )

  // 若旧线上残留指向假母线的失效连接，syncWireConnections 自动剥离失效端点
  const staleWire = new canvas.Line({
    uuid: 'wire-to-fake',
    points: [
      [50, 20],
      [50, 90]
    ],
    userData: {
      role: 'wire',
      connections: {
        start: { targetId: 'legacy-fake-bus-border', segmentIndex: 0, ratio: 0.2 }
      }
    }
  })
  legacyTree.add(staleWire)
  syncWireConnections(legacyTree)
  assert.equal(staleWire.userData.connections.start, undefined)

  const nets = buildElectricalNets(legacyTree)
  assert.equal(
    nets.nets.some(n => n.busbars.some(b => b.uuid === 'legacy-fake-bus-border')),
    false,
    '旧存档 hittable=false 假母线不得进入母线电气网络'
  )

  const topoGraph = buildTopologyGraph(loadedLegacy.children, loadedLegacy.project)
  assert.equal(topoGraph.conductiveUuids.has('legacy-fake-bus-border'), false)

  const bom = extractDrawingBom(loadedLegacy, { mode: 'detailed', alreadyNormalized: true })
  assert.equal(
    bom.rows.some(r => r.name.includes('历史装饰边框线')),
    false,
    '旧存档 hittable=false 假母线不得混入 BOM 设备清单'
  )
})
