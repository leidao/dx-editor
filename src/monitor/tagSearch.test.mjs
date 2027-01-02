import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let buildDeviceTagIndex, filterDeviceTagEntries
let chengjiangStation, createBinding, createPoint, emptyProject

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
  ;({ buildDeviceTagIndex, filterDeviceTagEntries } = await server.ssrLoadModule('/src/monitor/tagSearch.ts'))
  ;({ chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ createBinding, createPoint, emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
})

after(() => server?.close())

function buildSampleScene() {
  const project = emptyProject('测试变电站')
  project.entities = [
    { id: 'ent-qf1', name: '1号进线断路器', code: 'QF101', kind: '断路器', voltage: '10 kV', location: 'I段' },
    { id: 'ent-tr1', name: '1号主变压器', code: 'T1', kind: '主变', voltage: '110/10 kV', location: '主变区' },
    { id: 'ent-f2', name: '2号出线开关', code: 'QF102', kind: '断路器', voltage: '10 kV', location: 'II段' }
  ]
  const pBreaker = createPoint('ent-qf1', 'sim', {
    id: 'pt-qf1-pos',
    name: '开关合分位',
    key: 'bay1.qf101.closed',
    type: 'boolean'
  })
  const pPower = createPoint('ent-tr1', 'sim', {
    id: 'pt-tr1-mw',
    name: '主变有功功率',
    key: 'tr1.active_mw',
    type: 'number',
    unit: 'MW'
  })
  const pNoLimit = createPoint('ent-f2', 'sim', {
    id: 'pt-f2-amp',
    name: '出线电流',
    key: 'bay2.amps',
    type: 'number',
    unit: 'A'
  })
  project.points = [pBreaker, pPower, pNoLimit]

  const children = [
    // 1. 正常已绑定设备
    {
      tag: 'Img',
      uuid: 'dev-qf1',
      name: '1号进线断路器',
      position: [100, 120],
      userData: {
        entityId: 'ent-qf1',
        widget: 'breaker',
        bindings: [createBinding('pt-qf1-pos', 'color')]
      }
    },
    // 2. 与上面同类别重复绑定同一个测点 (pt-qf1-pos, color) -> duplicate_binding 异常
    {
      tag: 'Img',
      uuid: 'dev-qf1-dup',
      name: '冗余断路器副本',
      position: [220, 120],
      userData: {
        entityId: 'ent-f2',
        widget: 'breaker',
        bindings: [createBinding('pt-qf1-pos', 'color')]
      }
    },
    // 3. 未绑定测点设备
    {
      tag: 'Img',
      uuid: 'dev-tr1-unbound',
      name: '1号主变符号',
      position: [320, 180],
      userData: { entityId: 'ent-tr1' }
    },
    // 4. 正常绑定多个效果（同一测点 value + color 不应误判重复）
    {
      tag: 'Text',
      uuid: 'readout-tr1',
      name: '主变有功数值框',
      text: '42.0 MW',
      position: [360, 180],
      userData: {
        entityId: 'ent-tr1',
        widget: 'readout',
        bindings: [
          createBinding('pt-tr1-mw', 'value'),
          createBinding('pt-tr1-mw', 'color', { when: 'positive' })
        ]
      }
    },
    // 5. 引用无效测点 -> missing_point 异常
    {
      tag: 'Text',
      uuid: 'readout-broken',
      name: '损坏测点表计',
      position: [460, 180],
      userData: {
        widget: 'readout',
        bindings: [createBinding('pt-nonexistent', 'value')]
      }
    },
    // 6. 告警条件缺少越限阈值 -> invalid_condition 异常
    {
      tag: 'Text',
      uuid: 'readout-nolimit',
      name: '缺阈值电流框',
      position: [540, 180],
      userData: {
        entityId: 'ent-f2',
        widget: 'readout',
        bindings: [createBinding('pt-f2-amp', 'blink', { when: 'alarm' })]
      }
    },
    // 7. 引用无效实体 -> missing_entity 异常
    {
      tag: 'Img',
      uuid: 'dev-ghost-entity',
      name: '孤立实体设备',
      position: [620, 180],
      userData: { entityId: 'ent-deleted' }
    },
    // 8. 导线共享断路器状态变色（不同类别不应触发跨节点重复绑定）
    {
      tag: 'Line',
      uuid: 'wire-qf1',
      name: '1号进线导线',
      position: [100, 160],
      points: [[0, 0], [0, 80]],
      userData: {
        role: 'wire',
        entityId: 'ent-qf1',
        bindings: [createBinding('pt-qf1-pos', 'color')]
      }
    }
  ]

  return { project, children }
}

test('DX-20261222-02: 支持按设备名、ID、编码、类型与测点名多维大小写不敏感检索', () => {
  const { project, children } = buildSampleScene()
  const entries = buildDeviceTagIndex(project, children)

  // 按设备中文名
  assert.ok(filterDeviceTagEntries(entries, { query: '1号主变' }).items.some(e => e.uuid === 'dev-tr1-unbound'))
  // 按设备 UUID
  assert.deepEqual(
    filterDeviceTagEntries(entries, { query: 'READOUT-TR1' }).items.map(e => e.uuid),
    ['readout-tr1']
  )
  // 按实体编码（大小写不敏感）
  assert.ok(filterDeviceTagEntries(entries, { query: 'qf101' }).items.some(e => e.uuid === 'dev-qf1'))
  // 按设备类型
  assert.ok(filterDeviceTagEntries(entries, { query: '断路器' }).items.some(e => e.uuid === 'dev-qf1'))
  // 按测点字段路径与测点名
  const byTagKey = filterDeviceTagEntries(entries, { query: 'TR1.ACTIVE_MW' })
  assert.deepEqual(byTagKey.items.map(e => e.uuid), ['readout-tr1'])
  const byTagName = filterDeviceTagEntries(entries, { query: '主变有功功率' })
  assert.deepEqual(byTagName.items.map(e => e.uuid), ['readout-tr1'])
  // 多词空格交集搜索
  const multi = filterDeviceTagEntries(entries, { query: '主变 数值框' })
  assert.deepEqual(multi.items.map(e => e.uuid), ['readout-tr1'])
})

test('DX-20261222-02: 准确判定已绑定、未绑定、重复绑定、无效测点、无效实体与条件异常', () => {
  const { project, children } = buildSampleScene()
  const entries = buildDeviceTagIndex(project, children)
  const byId = new Map(entries.map(e => [e.uuid, e]))

  // 正常绑定（含同一测点多效果 value+color 及导线共享状态色）
  assert.equal(byId.get('readout-tr1')?.health, 'bound')
  assert.equal(byId.get('wire-qf1')?.health, 'bound')

  // 未绑定设备
  assert.equal(byId.get('dev-tr1-unbound')?.health, 'unbound')

  // 跨同类别重复绑定同一测点 -> 双方均判 issue
  assert.equal(byId.get('dev-qf1')?.health, 'issue')
  assert.ok(byId.get('dev-qf1')?.issues.some(i => i.kind === 'duplicate_binding'))
  assert.equal(byId.get('dev-qf1-dup')?.health, 'issue')
  assert.ok(byId.get('dev-qf1-dup')?.issues.some(i => i.kind === 'duplicate_binding'))

  // 无效测点
  assert.equal(byId.get('readout-broken')?.health, 'issue')
  assert.ok(byId.get('readout-broken')?.issues.some(i => i.kind === 'missing_point'))

  // 缺越限阈值
  assert.equal(byId.get('readout-nolimit')?.health, 'issue')
  assert.ok(byId.get('readout-nolimit')?.issues.some(i => i.kind === 'invalid_condition'))

  // 无效实体
  assert.equal(byId.get('dev-ghost-entity')?.health, 'issue')
  assert.ok(byId.get('dev-ghost-entity')?.issues.some(i => i.kind === 'missing_entity'))

  // 按健康度分类筛选计数一致
  const all = filterDeviceTagEntries(entries, { health: 'all' })
  const bound = filterDeviceTagEntries(entries, { health: 'bound' })
  const unbound = filterDeviceTagEntries(entries, { health: 'unbound' })
  const issue = filterDeviceTagEntries(entries, { health: 'issue' })
  assert.equal(all.items.length, bound.items.length + unbound.items.length + issue.items.length)
  assert.equal(bound.items.length, 2)
  assert.equal(unbound.items.length, 1)
  assert.equal(issue.items.length, 5)
})

test('DX-20261222-02: 澄江枢纽站全图检索零误报异常，可精准命中设备与测点', () => {
  const doc = chengjiangStation()
  const entries = buildDeviceTagIndex(doc.project, doc.children)
  const summary = filterDeviceTagEntries(entries)
  assert.ok(summary.totalCounts.all > 100)
  assert.ok(summary.totalCounts.bound > 100)
  assert.ok(summary.totalCounts.unbound > 0)
  assert.equal(summary.totalCounts.issue, 0, '澄江枢纽站健康图纸不应产生绑定异常误报')

  const byDevice = filterDeviceTagEntries(entries, { query: '江北线' })
  assert.ok(byDevice.items.length > 0)
  const byPoint = filterDeviceTagEntries(entries, { query: 'CJ.CJ.hz' })
  assert.ok(byPoint.items.length > 0)
  assert.ok(byPoint.items.some(e => e.bindings.some(b => b.pointKey === 'CJ.CJ.hz')))
})

test('DX-20261222-02: 空场景、畸形字段与正则特殊字符查询零异常容错', () => {
  assert.deepEqual(buildDeviceTagIndex(null, null), [])
  assert.deepEqual(buildDeviceTagIndex(undefined, undefined), [])
  assert.deepEqual(filterDeviceTagEntries(null, { query: 'abc' }).items, [])

  // 含畸形字段的脏数据不崩溃
  const malformedEntries = buildDeviceTagIndex(
    { entities: [null, { id: '' }], points: [null, { id: 'p1', name: null }] },
    [
      null,
      123,
      { tag: 'Img', uuid: 'bad-1', name: null, position: 'oops', userData: { bindings: [null, { pointId: 42 }] } },
      { tag: 'Group', uuid: 'g1', children: 'not-array' }
    ]
  )
  assert.equal(malformedEntries.length, 1)
  assert.equal(malformedEntries[0].health, 'issue')

  // 各种正则特殊字符查询零报错
  for (const query of ['.*', '[a-z]+', '(foo|bar)?', '^$\\', '+++***', '   ']) {
    const res = filterDeviceTagEntries(malformedEntries, { query })
    assert.ok(Array.isArray(res.items))
  }
})

test('Minor #3 回归: 流动绑定引用的 closedPointId 测点名称与字段路径均可被检索命中', () => {
  const { project } = buildSampleScene()
  const children = [
    {
      tag: 'Line',
      uuid: 'wire-flow',
      name: '主变联络线',
      position: [0, 0],
      points: [[0, 0], [100, 0]],
      userData: {
        role: 'wire',
        entityId: 'ent-tr1',
        bindings: [
          createBinding('pt-tr1-mw', 'flow', { closedPointId: 'pt-qf1-pos' })
        ]
      }
    }
  ]
  const entries = buildDeviceTagIndex(project, children)
  assert.deepEqual(
    filterDeviceTagEntries(entries, { query: 'bay1.qf101.closed' }).items.map(e => e.uuid),
    ['wire-flow']
  )
  assert.deepEqual(
    filterDeviceTagEntries(entries, { query: '开关合分位' }).items.map(e => e.uuid),
    ['wire-flow']
  )
})
