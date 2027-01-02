import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ALL_DSL_PRESETS,
  compileDslToDrawing,
  computeObjectAabb,
  MAX_DSL_BYTES,
  MAX_DSL_EDGES,
  MAX_DSL_LINES,
  MAX_DSL_NODES,
  parseDsl,
  PRESET_10KV_DUAL_BUS_DSL,
  resolveDslSymbolDef,
  sanitizeDslLabel
} from '#core/dsl/index'
import { listBuiltinSymbols, type CoreSymbolDef } from '#core/symbol/catalog'
import { getEffectiveLineRole, isEffectiveBusbar } from '#core/topology/lineRole'
import { analyzeDrawingTopology } from '#core/topology/topologyCore'
import { buildTopologyGraph, evaluateEnergization } from '#core/topology/topologyEnergize'
import { validateDrawingWireEndpoints } from '#core/topology/wireValidation'

test('core/dsl：全部 4 套内置预设在纯 Node 24 下解析编译成功、拓扑与计数准确、端点 0 漂移且包围盒 0 碰撞', () => {
  const expectedStats: Record<string, { buses: number; devices: number; edges: number; ties: number }> = {
    'dual-bus-10kv': { buses: 2, devices: 13, edges: 14, ties: 1 },
    'pv-ess-station': { buses: 2, devices: 11, edges: 12, ties: 0 },
    'water-dual-pump-hx': { buses: 0, devices: 10, edges: 10, ties: 0 },
    'interlock-10kv-bay': { buses: 1, devices: 6, edges: 6, ties: 0 }
  }

  assert.equal(ALL_DSL_PRESETS.length, 4)
  for (const sym of listBuiltinSymbols()) {
    assert.equal(resolveDslSymbolDef(sym.id)?.id, sym.id)
  }

  for (const preset of ALL_DSL_PRESETS) {
    const compiled = compileDslToDrawing(preset.source)
    assert.equal(compiled.ok, true, `${preset.id} 应编译通过`)
    if (!compiled.ok) continue

    const exp = expectedStats[preset.id]
    assert.ok(exp)
    assert.equal(compiled.pageName, preset.name)
    assert.equal(compiled.direction, preset.direction)
    assert.equal(compiled.ast.buses.length, exp.buses)
    assert.equal(compiled.ast.devices.length, exp.devices)
    assert.equal(compiled.ast.edges.length, exp.edges)
    assert.equal(compiled.ast.ties.length, exp.ties)

    const busNodes = compiled.children.filter(c => isEffectiveBusbar(c))
    const devNodes = compiled.children.filter(c => c.tag === 'Img')
    const wireNodes = compiled.children.filter(c => c.tag === 'Line' && getEffectiveLineRole(c) === 'wire')
    assert.equal(busNodes.length, exp.buses)
    assert.equal(devNodes.length, exp.devices)
    assert.equal(wireNodes.length, exp.edges)

    assert.deepEqual(
      validateDrawingWireEndpoints(compiled.drawing, 2e-3),
      [],
      `${preset.id} 导线端点与端口/母线几何坐标必须 0 漂移`
    )

    const topo = analyzeDrawingTopology(compiled.children)
    assert.deepEqual(topo.collinearOverlaps, [])
    assert.deepEqual(topo.openEnds, [])
    assert.deepEqual(topo.brokenEnds, [])

    const boxes = compiled.children
      .filter(c => c.tag === 'Img' || c.tag === 'Text' || isEffectiveBusbar(c))
      .map(c => computeObjectAabb(c))
      .filter(b => b !== null)
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const overlap = Math.min(a.maxX, b.maxX) > Math.max(a.minX, b.minX) &&
          Math.min(a.maxY, b.maxY) > Math.max(a.minY, b.minY)
        assert.equal(overlap, false, `${preset.id} 包围盒不得重叠: ${a.name} vs ${b.name}`)
      }
    }
  }

  // 验证 10kV 双母线拓扑带电与拉进线/合母联转供复电
  const dual = compileDslToDrawing(PRESET_10KV_DUAL_BUS_DSL)
  assert.equal(dual.ok, true)
  if (dual.ok) {
    const graph = buildTopologyGraph(dual.children, dual.drawing.project)
    const init = evaluateEnergization(graph)
    assert.equal(init.energizedUuids.has(dual.nodeUuidById.L1), true)
    assert.equal(init.deEnergizedUuids.has(dual.nodeUuidById.QF0), true)

    const tripped = evaluateEnergization(graph, sw =>
      sw.uuid === dual.nodeUuidById.QF1 ? false : sw.defaultClosed
    )
    assert.equal(tripped.energizedUuids.has(dual.nodeUuidById.L1), false)

    const restored = evaluateEnergization(graph, sw =>
      sw.uuid === dual.nodeUuidById.QF1 ? false : sw.uuid === dual.nodeUuidById.QF0 ? true : sw.defaultClosed
    )
    assert.equal(restored.energizedUuids.has(dual.nodeUuidById.L1), true)
  }
})

test('core/dsl：恶意与异常输入防护（超限单行/行数/节点/边、非法语法、重复ID、越界端口、危险SVG拦截与XSS清洗）', () => {
  // 1. 空输入与非字符串保护
  assert.equal(parseDsl('   \n# 仅注释\n// 空行').ok, false)
  assert.equal(parseDsl(null as unknown as string).ok, false)

  // 2. 超长单行 (> 32KB) 与超多行 (> 300 行)
  const hugeLine = `电源 S1 "${'X'.repeat(MAX_DSL_BYTES + 128)}"`
  const resHuge = compileDslToDrawing(hugeLine)
  assert.equal(resHuge.ok, false)
  if (!resHuge.ok) {
    assert.equal(resHuge.issues[0].code, 'INPUT_TOO_LARGE')
    assert.equal(resHuge.issues[0].line, 1)
  }

  const tooManyLines = Array.from({ length: MAX_DSL_LINES + 5 }, (_, i) => `# line ${i}`).join('\n')
  const resLines = parseDsl(tooManyLines)
  assert.equal(resLines.ok, false)
  if (!resLines.ok) {
    assert.equal(resLines.issues[0].code, 'TOO_MANY_LINES')
    assert.equal(resLines.issues[0].line, MAX_DSL_LINES + 1)
  }

  // 3. 节点上限 (> 120) 与连线边上限 (> 200)
  const overNodes = Array.from({ length: MAX_DSL_NODES + 2 }, (_, i) => `负荷 L${i + 1}`).join('\n')
  const resNodes = parseDsl(overNodes)
  assert.equal(resNodes.ok, false)
  if (!resNodes.ok) assert.equal(resNodes.issues[0].code, 'TOO_MANY_NODES')

  const baseDecls = Array.from({ length: 24 }, (_, i) => `负荷 N${i + 1}`).join('\n')
  const manyEdges: string[] = []
  for (let i = 1; i <= 24 && manyEdges.length <= MAX_DSL_EDGES + 2; i++) {
    for (let j = i + 1; j <= 24 && manyEdges.length <= MAX_DSL_EDGES + 2; j++) {
      manyEdges.push(`N${i} -> N${j}`)
    }
  }
  const resEdges = parseDsl(`${baseDecls}\n${manyEdges.join('\n')}`)
  assert.equal(resEdges.ok, false)
  if (!resEdges.ok) assert.ok(resEdges.issues.some(i => i.code === 'TOO_MANY_EDGES'))

  // 4. 精准行号与错误码定位
  const syntaxAndSemanticBad = [
    '页面 ""',
    '方向: 斜向',
    '电源 __proto__ "保留字"',
    '电源 S1 "主电源"',
    '电源 S1 "重复声明"',
    '两卷变 T1 "主变"',
    '未知图元 U1 "不存在"',
    'S1 -> QF_NONE',
    'S1 -> S1',
    'T1:0 -> S1',
    'T1:9 -> S1',
    'S1 -- T1 -- T1',
    '电源 S2 "未闭合引号',
    '断路器 QF1 "未闭合括号" [合闸',
    'S1 -> T1 -- S1'
  ].join('\n')
  const badRes = parseDsl(syntaxAndSemanticBad)
  assert.equal(badRes.ok, false)
  if (!badRes.ok) {
    const codeAt = new Map(badRes.issues.map(i => [i.line, i.code]))
    assert.equal(codeAt.get(1), 'INVALID_PAGE_NAME')
    assert.equal(codeAt.get(2), 'INVALID_DIRECTION')
    assert.equal(codeAt.get(3), 'INVALID_NODE_ID')
    assert.equal(codeAt.get(5), 'DUPLICATE_ID')
    assert.equal(codeAt.get(7), 'UNKNOWN_SYMBOL')
    assert.equal(codeAt.get(8), 'UNKNOWN_NODE_REF')
    assert.equal(codeAt.get(9), 'SELF_LOOP')
    assert.equal(codeAt.get(10), 'PORT_OUT_OF_RANGE')
    assert.equal(codeAt.get(11), 'PORT_OUT_OF_RANGE')
    assert.equal(codeAt.get(12), 'SELF_LOOP')
    assert.equal(codeAt.get(13), 'SYNTAX_ERROR')
    assert.equal(codeAt.get(14), 'SYNTAX_ERROR')
    assert.equal(codeAt.get(15), 'SYNTAX_ERROR')
  }

  // 5. 恶意自定义图元 SVG 被纯内核安全自检拦截，不崩溃且返回 ok: false
  const unsafeSym: CoreSymbolDef = {
    id: 'evil-sym',
    name: '恶意图元',
    category: '测试',
    keywords: [],
    baseSize: [60, 60],
    svgSrc: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg onload="alert(1)"><script>evil()</script></svg>'),
    ports: [{ rx: 0.5, ry: 0, dir: 'up' }]
  }
  const unsafeCompile = compileDslToDrawing('evil-sym E1 "危险节点"', undefined, { customSymbols: [unsafeSym] })
  assert.equal(unsafeCompile.ok, false)

  // 6. 恶意标签注入清洗（不动点剥离嵌套 javascript:/url(/onload=）
  const cleaned = sanitizeDslLabel('1#进线 <script> javajavascript:script:alert(1) url(evil) onload = x')
  assert.equal(/[<>\0\\]|javascript:|url\(|onload\s*=/i.test(cleaned), false)
})
