import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import {
  createGridNodeMapSampler,
  getRegisteredGridNodeMapPlugin,
  GRID_NODEMAP_SOURCE_ID,
  GRID_PRESETS,
  isGridNodeMap,
  loadGridNodeMapPlugin,
  registerGridNodeMapPluginLoader,
  resetGridNodeMapPluginForTests,
  TIDE_REGIMES,
  type GridNodeMapMeta,
  type GridNodeMapPlugin
} from '#core/plugins/gridNodeMapPlugin'

describe('src/core/plugins/gridNodeMapPlugin 插件契约与懒加载注册表', () => {
  afterEach(() => {
    resetGridNodeMapPluginForTests()
  })

  it('isGridNodeMap 准确识别节点地图工程数据源标识', () => {
    assert.equal(TIDE_REGIMES.length, 6)
    assert.equal(GRID_PRESETS.length, 7)
    assert.equal(isGridNodeMap(null), false)
    assert.equal(isGridNodeMap({ sources: [] }), false)
    assert.equal(
      isGridNodeMap({
        sources: [{ id: GRID_NODEMAP_SOURCE_ID, name: 'nm', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 }]
      }),
      true
    )
  })

  it('registerGridNodeMapPluginLoader 仅在 loadGridNodeMapPlugin 调用时按需触发且并发合并为 1 次', async () => {
    let loadCalls = 0
    const fakeMeta = {
      dataset: {
        name: 'test',
        synthetic: true,
        updatedAt: '2027-01-02',
        bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100, width: 100, height: 100 },
        riverY: 50,
        nodes: [],
        renderableNodes: [
          {
            id: 'n1',
            name: '站1',
            x: 10,
            y: 20,
            rawBizType: 'substation',
            category: 'substation' as const,
            isGasTurbine: false,
            voltage: '500',
            voltageLabel: '500kV',
            zone: '江北',
            transformerVolume: '',
            unitCapacity: '',
            units: [],
            maintenanceTags: [],
            colocatedIds: []
          }
        ],
        nodeById: new Map(),
        edges: [
          {
            id: 'e1',
            name: '线1',
            circuits: ['线1'],
            category: 'main500' as const,
            voltageLabel: '500kV',
            zone: '江北',
            resolvedStartNodeIds: ['n1'],
            resolvedEndNodeIds: ['n1'],
            fromLabel: '站1',
            toLabel: '站1',
            hasTide: true,
            tide: { sp: 320, ss: 200, sv: 120, wp: -180, ws: -90, wv: -40 },
            units: []
          }
        ],
        edgeById: new Map(),
        diagnostics: { renderableNodes: 1, totalEdges: 1, edgesWithTide: 1, gasTurbineCount: 0 }
      },
      entityInsightById: new Map(),
      oneHopByEntityId: new Map(),
      presetEntityIds: {
        all: new Set(),
        north: new Set(),
        south: new Set(),
        gasTurbine: new Set(),
        converter: new Set(),
        river: new Set(),
        offshore: new Set()
      },
      presetFitEntityIds: {
        all: [],
        north: [],
        south: [],
        gasTurbine: [],
        converter: [],
        river: [],
        offshore: []
      },
      backboneEdgeIds: new Set(),
      sub220EdgeIds: new Set(),
      labelLodEntries: [],
      stationBaseMwByRegime: {
        sp: new Map([['n1', 500]]),
        ss: new Map(),
        sv: new Map(),
        wp: new Map([['n1', 420]]),
        ws: new Map(),
        wv: new Map()
      },
      summaryByRegime: {} as GridNodeMapMeta['summaryByRegime']
    } satisfies GridNodeMapMeta

    const fakePlugin: GridNodeMapPlugin = {
      getCachedMeta: () => fakeMeta,
      ensureMeta: async () => fakeMeta,
      load25DBuilder: async () => () => ({
        drawing: { schemaVersion: 2, project: { name: '25d', description: '', background: '#000', sources: [], entities: [], points: [] }, children: [] },
        labelLodEntries: [],
        vfx25d: { beacons: [], windRotors: [], flylines: [] }
      })
    }

    registerGridNodeMapPluginLoader(async () => {
      loadCalls++
      return fakePlugin
    })

    assert.equal(loadCalls, 0)
    assert.equal(getRegisteredGridNodeMapPlugin(), null)

    const [p1, p2] = await Promise.all([loadGridNodeMapPlugin(), loadGridNodeMapPlugin()])
    assert.equal(loadCalls, 1)
    assert.equal(p1, fakePlugin)
    assert.equal(p2, fakePlugin)

    const spSample = createGridNodeMapSampler('sp')(0, {})
    const wpSample = createGridNodeMapSampler('wp')(0, { 'e1-flow': { value: -999, quality: 'good' } })
    assert.equal(spSample['n1-power'], 500)
    assert.equal(spSample['e1-flow'], 320)
    assert.equal(wpSample['e1-flow'], -999)
  })
})
