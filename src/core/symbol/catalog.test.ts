import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'
import {
  getBuiltinSymbolById,
  getBuiltinSymbolGroups,
  isBuiltinSymbolId,
  isLegacyCoreBuiltinSymbolId,
  isSafeEmbeddedImageSrc,
  listBuiltinSymbols,
  resolveCoreSymbolDef,
  searchBuiltinSymbols
} from '#core/symbol/catalog'

const EXPECTED_GROUP_SUMMARY = [
  ['switch-protection', '开关与保护', false, ['断路器1', '断路器2', '断路器3', '刀闸', '接地刀闸', '熔断器', '避雷器']],
  ['transformer', '变压器', false, ['两卷变', '三卷变', '双绕组变压器', '三绕组变压器', '站用变']],
  ['metering', '互感器与线路', false, ['电流互感器', '电压互感器', '电缆终端', '电缆分支箱', '出线箭头']],
  ['new-energy', '新能源与储能', false, ['光伏电源', '光伏阵列', '并网逆变器', '风电机组', '储能变流器', '储能电池簇', '充电桩']],
  ['generation', '发电与负荷', false, ['发电机', '电动机', '负荷']],
  ['power-other', '电源与其余元件', false, ['电源', '电池', '电容器', '电抗器', '消弧线圈', '接地']],
  [
    'ext-power-distribution',
    '扩展电力与配电',
    true,
    [
      '负荷开关', '双电源切换开关', '手车开关', '接触器', '接地变', '隔离变压器', '并网柜',
      '配电箱', '零序电流互感器', '继电器', '多功能电表', '汇流箱', '升压箱变', '柴发机组'
    ]
  ],
  [
    'water-hvac-process',
    '水务与暖通过程',
    true,
    ['调节阀', '止回阀', '离心泵', '换热器', '储罐水箱', '离心风机', '压缩机', '流量计', '压力变送器']
  ],
  [
    'automation-instrumentation',
    '自动化与仪表控制',
    true,
    ['PLC 控制器', '变频器', '温度传感器', '液位传感器', '阀门执行器', '声光报警器']
  ]
] as const

const EXPECTED_CANONICAL_SHA256 = '29e904160f2bc4e46e3f247d4d3646f300130464f9ce0d293fbfb71a630ce636'

test('core/symbol/catalog：62 个内置图元分组、ID、端口坐标与烘焙 SVG 字节级零漂移', () => {
  const groups = getBuiltinSymbolGroups()
  const all = listBuiltinSymbols()
  assert.equal(groups.length, 9)
  assert.equal(all.length, 62)

  const actualSummary = groups.map(g => [g.key, g.name, g.defaultCollapsed, g.symbols.map(s => s.id)])
  assert.deepEqual(actualSummary, EXPECTED_GROUP_SUMMARY)

  let legacyCount = 0
  for (const sym of all) {
    assert.equal(isBuiltinSymbolId(sym.id), true)
    assert.equal(getBuiltinSymbolById(sym.id), sym)
    assert.equal(isSafeEmbeddedImageSrc(sym.svgSrc), true, `${sym.id} SVG 必须通过安全校验`)
    assert.ok(sym.baseSize[0] > 0 && sym.baseSize[1] > 0)
    assert.ok(sym.ports.length >= 1, `${sym.id} 至少包含 1 个端口`)
    for (const p of sym.ports) {
      assert.ok(p.rx >= 0 && p.rx <= 1 && p.ry >= 0 && p.ry <= 1, `${sym.id} 端口归一化坐标越界`)
    }
    if (isLegacyCoreBuiltinSymbolId(sym.id)) legacyCount++
    const resolved = resolveCoreSymbolDef(sym.id)
    assert.equal(resolved.ok, true)
    if (resolved.ok) assert.equal(resolved.def, sym)
  }
  assert.equal(legacyCount, 33)
  assert.equal(isBuiltinSymbolId('不存在的图元'), false)

  const canonicalDigest = crypto.createHash('sha256').update(JSON.stringify(groups)).digest('hex')
  assert.equal(canonicalDigest, EXPECTED_CANONICAL_SHA256)
})

test('core/symbol/catalog：searchBuiltinSymbols 大小写不敏感匹配与空查询全量返回', () => {
  assert.equal(searchBuiltinSymbols('').length, 62)
  assert.equal(searchBuiltinSymbols('   ').length, 62)
  assert.deepEqual(
    searchBuiltinSymbols('qf').map(s => s.id),
    ['断路器1', '断路器2', '断路器3']
  )
  assert.ok(searchBuiltinSymbols('bess').some(s => s.id === '储能电池簇'))
  assert.ok(searchBuiltinSymbols('PLC').some(s => s.id === 'PLC 控制器'))
})
