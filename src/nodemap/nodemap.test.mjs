import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let parseGridDataset, parseTideRecord, isDirtyAliasToken
let buildGridSearchIndex, queryGridSearch
let GridSpatialIndex
let computeVisibleLabelIds, ALL_PLANTS_LABEL_ZOOM
let convertGridToDxDrawing
let buildGridNodeMapDrawing, gridNodeMapSampler, isGridNodeMap
let buildGridNodeMap25DDrawing
let normalizeDocument, inspectDrawing, buildDeviceTagIndex, filterDeviceTagEntries
let rawSynthetic

before(async () => {
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        measureText: text => ({ width: String(text).length * 10 }),
        save() {},
        restore() {}
      })
    })
  }
  server = await createServer({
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
  ;({ parseGridDataset, parseTideRecord, isDirtyAliasToken } = await server.ssrLoadModule('/src/nodemap/parser.ts'))
  ;({ buildGridSearchIndex, queryGridSearch } = await server.ssrLoadModule('/src/nodemap/search.ts'))
  ;({ GridSpatialIndex } = await server.ssrLoadModule('/src/nodemap/spatialIndex.ts'))
  ;({ computeVisibleLabelIds, ALL_PLANTS_LABEL_ZOOM } = await server.ssrLoadModule('/src/nodemap/lod.ts'))
  ;({ convertGridToDxDrawing } = await server.ssrLoadModule('/src/nodemap/toDrawing.ts'))
  ;({ buildGridNodeMapDrawing, gridNodeMapSampler, isGridNodeMap } = await server.ssrLoadModule('/src/nodemap/dxDrawingCase.ts'))
  ;({ buildGridNodeMap25DDrawing } = await server.ssrLoadModule('/src/nodemap/iso25d.ts'))
  ;({ normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts'))
  ;({ inspectDrawing } = await server.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ buildDeviceTagIndex, filterDeviceTagEntries } = await server.ssrLoadModule('/src/monitor/tagSearch.ts'))

  rawSynthetic = JSON.parse(fs.readFileSync(path.resolve('src/nodemap/syntheticGrid.json'), 'utf8'))
})

after(() => server?.close())

test('T1: 全量脱敏合成数据集完整性、脱敏格式、燃机拆类与零脏字符校验', () => {
  const ds = parseGridDataset(rawSynthetic)
  assert.equal(ds.synthetic, true)
  assert.ok(ds.diagnostics.totalNodes >= 1000, `节点总数不足: ${ds.diagnostics.totalNodes}`)
  assert.ok(ds.diagnostics.renderableNodes >= 1000, `可渲染节点不足: ${ds.diagnostics.renderableNodes}`)
  assert.ok(ds.diagnostics.virtualNodes >= 15, `虚拟锚点数异常: ${ds.diagnostics.virtualNodes}`)
  assert.equal(ds.diagnostics.renderableNodes + ds.diagnostics.virtualNodes, ds.diagnostics.totalNodes)
  assert.ok(ds.diagnostics.totalEdges >= 1450, `线路总数不足: ${ds.diagnostics.totalEdges}`)
  assert.ok(ds.diagnostics.gasTurbineCount >= 25, `燃机数量不足: ${ds.diagnostics.gasTurbineCount}`)
  assert.ok(ds.diagnostics.edgesWithTide >= 1150, `含工况潮流边不足: ${ds.diagnostics.edgesWithTide}`)
  assert.ok(ds.diagnostics.edgesWithoutTide >= 80, `无工况潮流边界样本不足: ${ds.diagnostics.edgesWithoutTide}`)
  assert.equal(ds.diagnostics.skippedInvalidItems, 0)

  // ID 必须全部为脱敏非纯数字，且无任何可渲染对象泄漏 notDarw / undefined / null / 1011kV
  for (const n of ds.renderableNodes) {
    assert.equal(/^\d+$/.test(n.id), false, `节点 ID 不应为原始纯数字: ${n.id}`)
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y))
    assert.equal(/notdarw|undefined|null/i.test(n.name), false, `节点名称含脏词: ${n.name}`)
    assert.equal(/101[1-4]kV/i.test(n.voltageLabel), false, `节点电压显示了特殊线型码: ${n.voltageLabel}`)
    assert.equal(n.virtual, false)
  }

  for (const e of ds.edges) {
    assert.equal(/^\d+$/.test(e.id), false, `线路 ID 不应为原始纯数字: ${e.id}`)
    assert.ok(e.name.length > 0)
    assert.equal(/^\d+$/.test(e.name), false, `线路标题不应为裸数字: ${e.name}`)
    assert.equal(/notdarw|undefined|null/i.test(e.name), false, `线路标题含脏词: ${e.name}`)
    assert.equal(/notdarw|undefined|null/i.test(e.fromLabel), false, `首端站名含脏词: ${e.fromLabel}`)
    assert.equal(/notdarw|undefined|null/i.test(e.toLabel), false, `末端站名含脏词: ${e.toLabel}`)
    assert.equal(/101[1-4]kV/i.test(e.voltageLabel), false, `线路电压标签泄漏特殊编码: ${e.voltageLabel}`)
    assert.ok(ds.nodeById.has(e.startId) && ds.nodeById.has(e.endId))
  }
})

test('A3 & A5 & A6: 虚拟锚点多段串联/T接/环路防死循环、脏别名清洗与潮流异常值 Fuzz', () => {
  const fixture = {
    name: '拓扑边界测试',
    synthetic: true,
    mapping: [
      { elementId: 'n_a', elementType: 'NODE', bizType: 'substation', bizName: '青岚站', extraInfo: '{"x":100,"y":100,"vl":"500","zn":"江北"}', bizExtraInfo: '{"alias":{"def":["test1","测试2","青岚#1主变"]}}' },
      { elementId: 'n_b', elementType: 'NODE', bizType: 'substation', bizName: '云泽站', extraInfo: { x: 400, y: 100, vl: '500', zn: '江北' } },
      { elementId: 'n_c', elementType: 'NODE', bizType: 'powerPlant', bizName: '松陵燃机', extraInfo: { x: 250, y: 260, vl: '220', zn: '江北' } },
      // 虚拟锚点环路 + T 接
      { elementId: 'nd_1', elementType: 'NODE', bizType: 'notDarw', bizName: 'notDarw_1', extraInfo: { x: 200, y: 100 } },
      { elementId: 'nd_2', elementType: 'NODE', bizType: 'notDarw', bizName: 'notDarw_2', extraInfo: { x: 300, y: 100 } },
      { elementId: 'nd_3', elementType: 'NODE', bizType: 'notDarw', bizName: 'notDarw_3', extraInfo: { x: 250, y: 160 } },
      { elementId: 'e_1', elementType: 'EDGE', bizType: 'line', bizName: '', extraInfo: { sn: 'n_a', en: 'nd_1', vt: '500', td: { sp: '146,6', ss: '-88.5', sv: '-', wp: '', ws: 'NaN', wv: null } } },
      { elementId: 'e_2', elementType: 'EDGE', bizType: 'line', bizName: '', extraInfo: { sn: 'nd_1', en: 'nd_2', vt: '500' } },
      { elementId: 'e_3', elementType: 'EDGE', bizType: 'line', bizName: '', extraInfo: { sn: 'nd_2', en: 'nd_3', vt: '500' } },
      { elementId: 'e_4', elementType: 'EDGE', bizType: 'line', bizName: '', extraInfo: { sn: 'nd_3', en: 'nd_1', vt: '500' } },
      { elementId: 'e_5', elementType: 'EDGE', bizType: 'line', bizName: '', extraInfo: { sn: 'nd_2', en: 'n_b', vt: '500' } },
      { elementId: 'e_6', elementType: 'EDGE', bizType: 'line', bizName: '', extraInfo: { sn: 'nd_3', en: 'n_c', vt: '500' } }
    ]
  }

  const ds = parseGridDataset(fixture)
  assert.equal(ds.renderableNodes.length, 3)
  assert.equal(ds.diagnostics.virtualNodes, 3)
  // 清洗了 test1 与 测试2，保留了真实设备名
  assert.equal(isDirtyAliasToken('test1'), true)
  assert.equal(isDirtyAliasToken('测试2'), true)
  assert.deepEqual(ds.nodeById.get('n_a').units, ['青岚#1主变'])
  assert.equal(ds.diagnostics.cleanedAliasEntries.length, 2)

  // 一度邻接必须穿透 notDarw 环路与 T 接连通青岚站、云泽站、松陵燃机
  const nodeA = ds.nodeById.get('n_a')
  assert.ok(nodeA.neighborNodeIds.includes('n_b'))
  assert.ok(nodeA.neighborNodeIds.includes('n_c'))
  assert.equal(ds.nodeById.get('n_c').isGasTurbine, true)

  // T 接空名线自动生成含多端点的可读推断名称，无 notDarw
  const e1 = ds.edgeById.get('e_1')
  assert.equal(e1.inferredName, true)
  assert.ok(e1.toLabel.includes('云泽站') && e1.toLabel.includes('松陵燃机'), `T接端点未完整列出: ${e1.toLabel}`)
  assert.equal(e1.tide.sp, 146.6)
  assert.equal(e1.tide.ss, -88.5)
  assert.equal(e1.tide.sv, null)
  assert.equal(e1.tide.wp, null)
  assert.equal(e1.tide.ws, null)
  assert.equal(e1.hasTide, true)

  const noTd = parseTideRecord(null)
  assert.equal(noTd.hasTide, false)
})

test('A10 & AC3: 全量 2500+ 图元自搜 100% 命中 + 简拼/机组/电压/多词组合/罗马数字/防注入校验', () => {
  const ds = parseGridDataset(rawSynthetic)
  const index = buildGridSearchIndex(ds)

  // 索引中绝不能包含任何 virtual (notDarw) 节点
  assert.equal(index.length, ds.renderableNodes.length + ds.edges.length)

  // 1. 全量节点自搜 100% 在结果集中命中自身
  for (const node of ds.renderableNodes) {
    const res = queryGridSearch(index, node.name, 80)
    assert.ok(
      res.allMatchedRefs.some(r => r.kind === 'node' && r.id === node.id),
      `节点自搜未命中: ${node.id} ${node.name}`
    )
  }

  // 2. 全量线路（含多回拆分后的每一回）自搜 100% 命中自身
  for (const edge of ds.edges) {
    for (const circuit of edge.circuits) {
      const res = queryGridSearch(index, circuit, 80)
      assert.ok(
        res.allMatchedRefs.some(r => r.kind === 'edge' && r.id === edge.id),
        `线路回路自搜未命中: ${edge.id} ${circuit}`
      )
    }
  }

  // 3. 多维搜索：燃机、换流站、过江、电压、多词交集、罗马数字互搜、特殊正则字符安全
  const gasRes = queryGridSearch(index, '燃机')
  assert.ok(gasRes.countsByKind.gasTurbines >= 25)

  const northGas = queryGridSearch(index, '江北 燃机')
  const southGas = queryGridSearch(index, '江南 燃机')
  assert.ok(northGas.totalMatched > 0 && southGas.totalMatched > 0)
  assert.equal(northGas.countsByKind.gasTurbines + southGas.countsByKind.gasTurbines, ds.diagnostics.gasTurbineCount)

  const unitRes = queryGridSearch(index, '#1机')
  assert.ok(unitRes.totalMatched >= 20, `机组号检索命中过少: ${unitRes.totalMatched}`)

  const romanA = queryGridSearch(index, '特高压I线')
  const romanB = queryGridSearch(index, '特高压Ⅰ线')
  assert.ok(romanA.totalMatched > 0)
  assert.equal(romanA.totalMatched, romanB.totalMatched)

  // 正则元字符不抛异常
  assert.doesNotThrow(() => queryGridSearch(index, '([*+\\?#'))
  assert.equal(queryGridSearch(index, '   ').totalMatched, 0)
})

test('A7 & A8: 全量节点与线路(含 1011/1014 外侧平行线) 100% 空间拾取可达 + 隐藏层不可误点 + LOD 豁免', () => {
  const ds = parseGridDataset(rawSynthetic)
  const spatial = new GridSpatialIndex(ds)
  const allVisible = {
    isNodeVisible: n => !n.virtual,
    isEdgeVisible: () => true
  }

  // 1. 全部可渲染节点中心点 100% 命中自身（或位于共址候选列表内）
  for (const node of ds.renderableNodes) {
    const hits = spatial.queryPoint(node.x, node.y, 1.0, allVisible)
    assert.ok(
      hits.some(h => h.kind === 'node' && h.id === node.id),
      `节点中心拾取漏检: ${node.id} (${node.name})`
    )
  }

  // 2. 全部线路折线中点 100% 命中自身（在仅测线路或包含全候选列表下均可达）
  const edgeOnlyFilter = {
    isNodeVisible: () => false,
    isEdgeVisible: () => true
  }
  for (const edge of ds.edges) {
    const hits = spatial.queryPoint(edge.bounds.midX, edge.bounds.midY, 1.0, edgeOnlyFilter)
    assert.ok(
      hits.some(h => h.kind === 'edge' && h.id === edge.id),
      `线路中点拾取漏检: ${edge.id} (${edge.name})`
    )
  }

  // 3. 1011 / 1014 三线并列通道：点击最外侧 (+8 法线偏移) 平行线也能准确命中
  const tripleEdges = ds.edges.filter(e => e.category === 'hvdc1011' || e.category === 'keyChannel1014')
  assert.ok(tripleEdges.length > 0)
  for (const edge of tripleEdges) {
    const seg = edge.segments[0]
    const mx = (seg.x0 + seg.x1) / 2
    const my = (seg.y0 + seg.y1) / 2
    const nx = -seg.dy
    const ny = seg.dx
    const hitsOuter = spatial.queryPoint(mx + nx * 8, my + ny * 8, 1.0, edgeOnlyFilter)
    assert.ok(
      hitsOuter.some(h => h.kind === 'edge' && h.id === edge.id),
      `三线通道外侧平行线未命中: ${edge.id} (${edge.name})`
    )
  }

  // 4. 隐藏图层绝不可被点中
  const sampleGas = ds.renderableNodes.find(n => n.isGasTurbine)
  const hiddenHits = spatial.queryPoint(sampleGas.x, sampleGas.y, 1.0, {
    isNodeVisible: n => !n.isGasTurbine,
    isEdgeVisible: () => false
  })
  assert.equal(hiddenHits.some(h => h.id === sampleGas.id), false)

  // 5. LOD 选中/搜索命中豁免：即使在极低鸟瞰倍率 0.15 下，豁免节点标签也 100% 保留显示
  const sample220 = ds.renderableNodes.find(n => n.category === 'substation' && n.voltage === '220')
  const shownLow = computeVisibleLabelIds(ds.renderableNodes, {
    zoom: 0.15,
    viewportMinX: ds.bounds.minX,
    viewportMinY: ds.bounds.minY,
    viewportMaxX: ds.bounds.maxX,
    viewportMaxY: ds.bounds.maxY,
    exemptNodeIds: new Set([sample220.id]),
    isNodeVisible: n => !n.virtual
  })
  assert.equal(shownLow.has(sample220.id), true)
  assert.ok(ALL_PLANTS_LABEL_ZOOM > 0)
})

test('T4 & A11: 局部拓扑子图导出为 DX v2 Drawing 架构不变量（role=drawing）与序列化往返一致性', () => {
  const ds = parseGridDataset(rawSynthetic)
  const hub = ds.renderableNodes.find(n => n.isGasTurbine && n.connectedEdgeIds.length > 0)
  const { drawing, exportedNodeCount, exportedEdgeCount } = convertGridToDxDrawing(ds, {
    focusNodeId: hub.id,
    hops: 2,
    regime: 'sp'
  })

  assert.equal(drawing.schemaVersion, 2)
  assert.ok(exportedNodeCount >= 2)
  assert.ok(exportedEdgeCount >= 1)

  const lines = drawing.children.filter(c => c.tag === 'Line')
  const ellipses = drawing.children.filter(c => c.tag === 'Ellipse')
  assert.equal(lines.length, exportedEdgeCount)
  assert.equal(ellipses.length, exportedNodeCount)
  for (const line of lines) {
    assert.equal(line.userData.role, 'drawing', '地理拓扑导出线路必须为 role=drawing，严禁触发电气跳弧')
  }

  // 通过 DX 核心文档规范化校验器往返无损
  const roundtripped = normalizeDocument(JSON.parse(JSON.stringify(drawing)))
  assert.equal(roundtripped.children.filter(c => c.tag === 'Line').length, exportedEdgeCount)
  assert.equal(roundtripped.children.filter(c => c.tag === 'Ellipse').length, exportedNodeCount)
})

test('T5: 原生 DX 电网节点地图案例工程（dxDrawingCase）通过 normalizeDocument 零错误、inspectDrawing 零告警，且支持全量拼音/机组/多词检索与六工况潮流采样', () => {
  const ds = parseGridDataset(rawSynthetic)
  const { drawing, meta } = buildGridNodeMapDrawing(ds)

  assert.equal(isGridNodeMap(drawing.project), true)
  const normalized = normalizeDocument(drawing)
  const inspection = inspectDrawing(normalized)
  assert.equal(
    inspection.findings.length,
    0,
    `原生节点地图案例必须 0 工程检查问题，实际发现: ${JSON.stringify(inspection.findings.slice(0, 5))}`
  )
  assert.equal(normalized.project.entities.length, ds.renderableNodes.length + ds.edges.length)
  assert.equal(normalized.project.points.length, ds.renderableNodes.length + ds.edges.length)

  // 验证 DX 原生检索索引覆盖全部 1,033 厂站与 1,535 线路，0 虚拟锚点泄漏，且支持拼音、简拼、多词交集与机组号
  const tagEntries = buildDeviceTagIndex(normalized.project, normalized.children)
  assert.equal(tagEntries.length, ds.renderableNodes.length + ds.edges.length)
  assert.equal(tagEntries.some(e => /notdarw/i.test(e.searchText)), false)

  const gasSearch = filterDeviceTagEntries(tagEntries, { query: '江北 燃机' })
  assert.ok(gasSearch.items.length > 0, '多词组合 "江北 燃机" 应命中江北燃机')
  assert.ok(gasSearch.items.every(item => (item.location || '').includes('江北')))

  const pinyinGas = filterDeviceTagEntries(tagEntries, { query: 'rjdc' })
  assert.ok(pinyinGas.items.length > 0, '简拼 "rjdc"（燃机电厂）应能在 DX 原生检索命中')

  const unitSearch = filterDeviceTagEntries(tagEntries, { query: '#1机' })
  assert.ok(unitSearch.items.length > 0, '机组号 "#1机" 应能在 DX 原生检索命中')

  // 验证六工况采样器：无 td 的线路保持文本状态不造假，可逆潮流线路在夏峰与冬谷符号反转
  const spValues = gridNodeMapSampler('sp', meta)(0, {})
  const wvValues = gridNodeMapSampler('wv', meta)(0, {})
  const noTideEdge = ds.edges.find(e => !e.hasTide)
  assert.equal(typeof spValues[`${noTideEdge.id}-flow`], 'string')

  const revEdge = ds.edges.find(
    e => e.hasTide && e.tide.sp !== null && e.tide.wv !== null && Math.sign(e.tide.sp) !== Math.sign(e.tide.wv) && e.tide.sp !== 0 && e.tide.wv !== 0
  )
  assert.ok(revEdge, '应存在跨工况潮流反向线路')
  assert.equal(Math.sign(Number(spValues[`${revEdge.id}-flow`])), Math.sign(revEdge.tide.sp))
  assert.equal(Math.sign(Number(wvValues[`${revEdge.id}-flow`])), Math.sign(revEdge.tide.wv))
})

test('T6: 节点地图 2.5D 立体沙盘（iso25d）通过 normalizeDocument 安全 SVG 校验、0 检查告警、零重复检索条目且图元增量 < 12%', () => {
  const ds = parseGridDataset(rawSynthetic)
  const { drawing: drawing2d } = buildGridNodeMapDrawing(ds)
  const { drawing: drawing25d, labelLodEntries } = buildGridNodeMap25DDrawing(ds, drawing2d.project)

  const normalized = normalizeDocument(drawing25d)
  assert.equal(normalized.schemaVersion, 2)
  assert.deepEqual(
    inspectDrawing(normalized).findings.filter(f => f.level !== 'info'),
    []
  )

  // 确认深色赛博全息（默认激活）与冰钛亮色双主题 2.5D 沙盘底板 SVG 同时内嵌并通过安全图片校验
  const backdrop = drawing25d.children.find(c => c.uuid === 'layer-backdrop')
  const slabDark = backdrop.children.find(c => c.uuid === 'nm-25d-slab-dark')
  const slabLight = backdrop.children.find(c => c.uuid === 'nm-25d-slab-light')
  assert.ok(slabDark && slabLight && slabDark.visible === true && slabLight.visible === false)

  // 2.5D 检索索引与 2D 实体集合严格 1:1 对齐，地面落影与架空塔杆绝不污染全局检索
  const entries2d = buildDeviceTagIndex(drawing2d.project, drawing2d.children)
  const entries25d = buildDeviceTagIndex(drawing25d.project, drawing25d.children)
  assert.equal(entries25d.length, entries2d.length)
  assert.equal(labelLodEntries.length, ds.renderableNodes.filter(n => n.category !== 'externalNode').length)

  // 性能预算断言：三层海拔分层（220kV 贴地零立柱）保证 2.5D 图元总量相对 2D 增量严格 < 12%
  const countNodes = list => list.reduce((sum, item) => sum + 1 + (Array.isArray(item.children) ? countNodes(item.children) : 0), 0)
  const total2d = countNodes(drawing2d.children)
  const total25d = countNodes(drawing25d.children)
  assert.ok(total25d < total2d * 1.12, `2.5D 图元膨胀超预算: 2D=${total2d}, 2.5D=${total25d}`)
})
