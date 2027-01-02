import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let parseDsl, compileDslToDrawing, serializeDrawingToDsl, DSL_PRESETS
let generateTemplateSvg, validateCustomSymbolDef, instantiateCustomSymbol
let normalizeDocument, inspectDrawing, emptyProject
let DisjointSet, partitionDslPreviewChildren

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
          const text = String(str ?? '')
          let width = 0
          for (let i = 0; i < text.length; i++) {
            width += text.charCodeAt(i) > 0x7f ? 14 : 8.5
          }
          return {
            width,
            actualBoundingBoxLeft: 0,
            actualBoundingBoxRight: width,
            actualBoundingBoxAscent: 10,
            actualBoundingBoxDescent: 3
          }
        }
      })
    })
  }
  globalThis.Image = class {
    src = ''
    complete = true
    naturalWidth = 96
    naturalHeight = 96
    onload = null
    onerror = null
    decode() {
      return Promise.resolve()
    }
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
        name: 'ignore-scss-in-serializer-tests',
        enforce: 'pre',
        resolveId(id) {
          if (id.endsWith('.scss')) return `\0test-style:${id}.js`
        },
        load(id) {
          if (id.startsWith('\0test-style:')) return 'export default ""'
        }
      }
    ],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({
    parseDsl,
    compileDslToDrawing,
    serializeDrawingToDsl,
    DSL_PRESETS
  } = await server.ssrLoadModule('/src/core/dsl/index.ts'))
  ;({
    generateTemplateSvg,
    validateCustomSymbolDef
  } = await server.ssrLoadModule('/src/dxEditor/customSymbol/index.ts'))
  ;({ instantiateCustomSymbol } = await server.ssrLoadModule(
    '/src/dxEditor/customSymbol/schema.ts'
  ))
  ;({ normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts'))
  ;({ inspectDrawing } = await server.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ DisjointSet } = await server.ssrLoadModule('/src/core/topology/topologyCore.ts'))
  ;({ partitionDslPreviewChildren } = await server.ssrLoadModule(
    '/src/dxEditor/dsl/DslGeneratorModal.tsx'
  ))
})

after(async () => {
  await server?.close()
})

/**
 * 独立计算一张图纸上所有导电节点（母线 + 非连接点设备，将 Junction 连通导电）的无向连通分量签名，
 * 按各分量内设备/母线显示名称集合排序比对，杜绝与被测模块同源假阳性。
 */
function computeConductiveComponentSignature(children) {
  const nodes = new Map() // uuid -> { kind, label }
  const junctions = new Set()
  const wires = []

  const walk = list => {
    for (const item of list) {
      if (!item || item.visible === false) continue
      if (item.tag === 'Group' || item.tag === 'Box') {
        if (Array.isArray(item.children)) walk(item.children)
        continue
      }
      if (item.tag === 'Line') {
        const role = item.userData?.role ?? (item.name === '母线' ? 'busbar' : 'wire')
        if (role === 'busbar') {
          nodes.set(item.uuid, { kind: 'bus', label: item.name || item.uuid })
        } else if (role === 'wire') {
          wires.push(item)
        }
      } else if (item.tag === 'Img') {
        if (item.userData?.junction === true) {
          junctions.add(item.uuid)
        } else {
          nodes.set(item.uuid, { kind: 'device', label: item.name || item.uuid })
        }
      }
    }
  }
  walk(children)

  const allIds = [...nodes.keys(), ...junctions]
  const idxById = new Map(allIds.map((id, i) => [id, i]))
  const dsu = new DisjointSet(allIds.length)

  for (const w of wires) {
    const s = w.userData?.connections?.start?.targetId
    const e = w.userData?.connections?.end?.targetId
    if (s && e && idxById.has(s) && idxById.has(e)) {
      dsu.union(idxById.get(s), idxById.get(e))
    }
  }

  const compMap = new Map()
  for (const [uuid, meta] of nodes.entries()) {
    const root = dsu.find(idxById.get(uuid))
    if (!compMap.has(root)) compMap.set(root, [])
    compMap.get(root).push(`${meta.kind}:${meta.label}`)
  }

  const sortedComps = [...compMap.values()]
    .map(list => list.sort().join('|'))
    .sort()

  return {
    conductiveNodeCount: nodes.size,
    componentCount: sortedComps.length,
    signature: sortedComps
  }
}

function assertZeroErrorsAndWarnings(drawing, contextLabel) {
  const normalized = normalizeDocument(drawing)
  const report = inspectDrawing(normalized)
  const bad = report.findings.filter(f => f.level === 'error' || f.level === 'warning')
  assert.deepEqual(
    bad,
    [],
    `${contextLabel} 存在非预期 error/warning: ${JSON.stringify(bad)}`
  )
}

test('WA-T1-DSL-1: 3 套内置 DSL_PRESETS compile -> serialize -> compile 往返 0 报错、inspectDrawing 0 error/0 warning、节点与连通分量 100% 等价且字节级一致', () => {
  assert.equal(DSL_PRESETS.length, 3)

  for (const preset of DSL_PRESETS) {
    const first = compileDslToDrawing(preset.source, emptyProject(preset.name))
    assert.equal(first.ok, true, `内置模板 ${preset.id} 首次编译应成功`)
    assertZeroErrorsAndWarnings(first.drawing, `内置模板 ${preset.id} 首次编译`)

    const exported1 = serializeDrawingToDsl(first.children, first.drawing.project, {
      pageName: first.pageName
    })
    const exported2 = serializeDrawingToDsl(first.children, first.drawing.project, {
      pageName: first.pageName
    })
    // 多次导出字节级 100% 一致
    assert.equal(exported1.dsl, exported2.dsl, `${preset.id} 多次反导出应字节级 100% 一致`)
    // dsl-lbl-* 自动消噪，绝不误计入 skippedDecorativeCount
    assert.equal(
      exported1.skippedDecorativeCount,
      0,
      `${preset.id} 附属 dsl-lbl-* 标签不应计入 skippedDecorativeCount`
    )
    assert.deepEqual(exported1.skippedTypes, [])

    if (preset.id === 'dual-bus-10kv') {
      assert.match(exported1.dsl, /B1 -- QF0 -- B2/, '双母线分段母联应还原为 -- 语法')
    }

    const second = compileDslToDrawing(exported1.dsl, emptyProject(preset.name))
    assert.equal(
      second.ok,
      true,
      `${preset.id} 反导出再编译失败: ${!second.ok ? JSON.stringify(second.issues) : ''}`
    )
    assertZeroErrorsAndWarnings(second.drawing, `内置模板 ${preset.id} 反导出再编译`)

    const sig1 = computeConductiveComponentSignature(first.children)
    const sig2 = computeConductiveComponentSignature(second.children)
    assert.equal(sig2.conductiveNodeCount, sig1.conductiveNodeCount, `${preset.id} 节点数应 100% 等价`)
    assert.equal(sig2.componentCount, sig1.componentCount, `${preset.id} 连通分量数应 100% 等价`)
    assert.deepEqual(sig2.signature, sig1.signature, `${preset.id} 各连通分量成员应 100% 等价`)
  }
})

test('WA-T1-DSL-2: 含空格自定义图元 + [角色=...] 属性扩展支持 parse/compile -> serialize -> compile 无损往返', () => {
  const customAts = validateCustomSymbolDef({
    id: 'sym-dual-power-ats',
    name: '双电源 ATS',
    category: '电力/切换',
    keywords: ['ATS', '双电源'],
    baseSize: [96, 96],
    svgSrc: generateTemplateSvg(
      { kind: 'breaker', label: 'ATS', strokeColor: '#2A6B62', fillColor: '#FBF9F4' },
      { width: 96, height: 96 }
    ),
    ports: [
      { rx: 0.25, ry: 0, name: 'IN1', dir: 'up' },
      { rx: 0.75, ry: 0, name: 'IN2', dir: 'up' },
      { rx: 0.5, ry: 1, name: 'OUT', dir: 'down' }
    ],
    updatedAt: 1735600000000
  })

  const dslSource = `页面 "双电源自动切换与角色往返"
方向: 上下

电源 S1 "市电进线"
"双电源 ATS" BACKUP_SRC "备用微网电源端" [角色=电源]
"双电源 ATS" ATS1 "双电源切换柜" [角色=开关] [合闸]
母线 B_UPS "400V 重要负荷母线" [电压=400V]
负荷 L_CORE "数据中心机柜" [角色=隔离]

S1 -> ATS1:1
BACKUP_SRC:3 -> ATS1:2
ATS1:3 -> B_UPS
B_UPS -> L_CORE
`

  const parsed = parseDsl(dslSource, { customSymbols: [customAts] })
  assert.equal(parsed.ok, true, `自定义图元 DSL 解析应成功: ${!parsed.ok ? JSON.stringify(parsed.issues) : ''}`)

  const compiled1 = compileDslToDrawing(dslSource, emptyProject('双电源测试'), {
    customSymbols: [customAts]
  })
  assert.equal(compiled1.ok, true)
  assertZeroErrorsAndWarnings(compiled1.drawing, '自定义图元首次编译')

  const atsNode1 = compiled1.children.find(c => c.uuid === compiled1.nodeUuidById.ATS1)
  const srcNode1 = compiled1.children.find(c => c.uuid === compiled1.nodeUuidById.BACKUP_SRC)
  const isoNode1 = compiled1.children.find(c => c.uuid === compiled1.nodeUuidById.L_CORE)
  assert.deepEqual(atsNode1.userData.topologyRole, { role: 'switch', defaultClosed: true })
  assert.deepEqual(srcNode1.userData.topologyRole, { role: 'source' })
  assert.deepEqual(isoNode1.userData.topologyRole, { role: 'isolate' })

  const serialized = serializeDrawingToDsl(compiled1.children, compiled1.drawing.project, {
    pageName: compiled1.pageName,
    customSymbols: [customAts]
  })
  assert.equal(serialized.skippedDecorativeCount, 0)
  assert.match(serialized.dsl, /"双电源 ATS" ATS1 "双电源切换柜" \[合闸\] \[角色=开关\]/)
  assert.match(serialized.dsl, /"双电源 ATS" BACKUP_SRC "备用微网电源端" \[角色=电源\]/)
  assert.match(serialized.dsl, /\[角色=隔离\]/)
  assert.match(serialized.dsl, /ATS1:1/)
  assert.match(serialized.dsl, /ATS1:2/)
  assert.match(serialized.dsl, /ATS1:3/)

  const compiled2 = compileDslToDrawing(serialized.dsl, emptyProject('双电源测试'), {
    customSymbols: [customAts]
  })
  assert.equal(
    compiled2.ok,
    true,
    `自定义图元反导出再编译应成功: ${!compiled2.ok ? JSON.stringify(compiled2.issues) : ''}`
  )
  assertZeroErrorsAndWarnings(compiled2.drawing, '自定义图元反导出再编译')

  const atsNode2 = compiled2.children.find(c => c.uuid === compiled2.nodeUuidById.ATS1)
  const srcNode2 = compiled2.children.find(c => c.uuid === compiled2.nodeUuidById.BACKUP_SRC)
  const isoNode2 = compiled2.children.find(c => c.uuid === compiled2.nodeUuidById.L_CORE)
  assert.deepEqual(atsNode2.userData.topologyRole, { role: 'switch', defaultClosed: true })
  assert.deepEqual(srcNode2.userData.topologyRole, { role: 'source' })
  assert.deepEqual(isoNode2.userData.topologyRole, { role: 'isolate' })

  const sig1 = computeConductiveComponentSignature(compiled1.children)
  const sig2 = computeConductiveComponentSignature(compiled2.children)
  assert.deepEqual(sig2, sig1)
})

test('WA-T1-DSL-3: Group 组合展平 + Junction T 接分叉簇收缩 + dsl-lbl-*/邻近同名标签消噪 + 手绘装饰图形跳过提示与确定性一致性', () => {
  const customMeter = validateCustomSymbolDef({
    id: 'sym-smart-meter',
    name: '智能电能表',
    category: '计量',
    keywords: ['电表'],
    baseSize: [64, 64],
    svgSrc: generateTemplateSvg(
      { kind: 'meter', label: 'kWh', strokeColor: '#255E8A', fillColor: '#FBF9F4' },
      { width: 64, height: 64 }
    ),
    ports: [
      { rx: 0.5, ry: 0, name: 'IN', dir: 'up' },
      { rx: 0.5, ry: 1, name: 'OUT', dir: 'down' }
    ],
    updatedAt: 1735600000000
  })

  const makeBuiltinJsonImg = (uuid, name, symbolId, pos) => {
    const def = parseDsl(`${symbolId} TMP "${name}"`).ok
      ? compileDslToDrawing(`${symbolId} TMP "${name}"`).children.find(c => c.tag === 'Img')
      : null
    assert.ok(def)
    return {
      ...def,
      uuid,
      name,
      position: pos,
      rotate: 0
    }
  }

  const srcImg = makeBuiltinJsonImg('raw-src', '10kV 进线源', '电源', [200, 60])
  const qfImg = makeBuiltinJsonImg('raw-qf', '进线断路器', '断路器', [200, 180])
  // Group 内包含 2 个分叉负荷 + 1 个自定义电表（局部坐标，依靠 Group position [100, 360] 展平）
  const meterRaw = JSON.parse(JSON.stringify(instantiateCustomSymbol(customMeter, [0, 0])))
  meterRaw.uuid = 'grp-meter'
  meterRaw.name = '1#计量表'
  const loadA = makeBuiltinJsonImg('grp-load-a', '1#车间负荷', '负荷', [0, 140])
  const loadB = makeBuiltinJsonImg('grp-load-b', '2#照明负荷', '负荷', [220, 140])

  const junctionSvg =
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4" fill="#1B68D7"/></svg>'
    )
  const junctionNode = {
    tag: 'Img',
    uuid: 'junc-tee-1',
    name: '连接点',
    position: [204, 294],
    offset: [0, 0],
    size: [12, 12],
    scale: [1, 1],
    rotate: 0,
    src: junctionSvg,
    style: {},
    hoverStyle: {},
    selectStyle: {},
    userData: {
      junction: true,
      portSize: [12, 12],
      ellipseData: [{ x: 6, y: 6 }]
    }
  }

  const children = [
    srcImg,
    qfImg,
    junctionNode,
    {
      tag: 'Group',
      uuid: 'bay-group-1',
      name: '典型馈线组合',
      position: [100, 360],
      scale: [1, 1],
      rotate: 0,
      children: [meterRaw, loadA, loadB]
    },
    // S -> QF
    {
      tag: 'Line',
      uuid: 'w-s-qf',
      name: '导线1',
      position: [210, 100],
      points: [
        [0, 0],
        [0, 80]
      ],
      style: { strokeStyle: '#1B68D7', lineWidth: 3 },
      userData: {
        role: 'wire',
        connections: {
          start: { targetId: 'raw-src', portIndex: 0 },
          end: { targetId: 'raw-qf', portIndex: 1 }
        }
      }
    },
    // QF -> Junction T 接点
    {
      tag: 'Line',
      uuid: 'w-qf-j',
      name: '导线2',
      position: [210, 245],
      points: [
        [0, 0],
        [0, 55]
      ],
      style: { strokeStyle: '#1B68D7', lineWidth: 3 },
      userData: {
        role: 'wire',
        connections: {
          start: { targetId: 'raw-qf', portIndex: 0 },
          end: { targetId: 'junc-tee-1', portIndex: 0 }
        }
      }
    },
    // Junction -> Group 内电表
    {
      tag: 'Line',
      uuid: 'w-j-meter',
      name: '导线3',
      position: [210, 300],
      points: [
        [0, 0],
        [-78, 0],
        [-78, 60]
      ],
      style: { strokeStyle: '#1B68D7', lineWidth: 3 },
      userData: {
        role: 'wire',
        connections: {
          start: { targetId: 'junc-tee-1', portIndex: 0 },
          end: { targetId: 'grp-meter', portIndex: 0 }
        }
      }
    },
    // Junction -> Group 内 2#照明负荷
    {
      tag: 'Line',
      uuid: 'w-j-loadb',
      name: '导线4',
      position: [210, 300],
      points: [
        [0, 0],
        [130, 0],
        [130, 200]
      ],
      style: { strokeStyle: '#1B68D7', lineWidth: 3 },
      userData: {
        role: 'wire',
        connections: {
          start: { targetId: 'junc-tee-1', portIndex: 0 },
          end: { targetId: 'grp-load-b', portIndex: 0 }
        }
      }
    },
    // Group 内电表 -> Group 内 1#车间负荷
    {
      tag: 'Line',
      uuid: 'w-meter-loada',
      name: '导线5',
      position: [132, 424],
      points: [
        [0, 0],
        [0, 76]
      ],
      style: { strokeStyle: '#1B68D7', lineWidth: 3 },
      userData: {
        role: 'wire',
        connections: {
          start: { targetId: 'grp-meter', portIndex: 1 },
          end: { targetId: 'grp-load-a', portIndex: 0 }
        }
      }
    },
    // 附属标签 1：dsl-lbl-* 前缀（静默忽略）
    {
      tag: 'Text',
      uuid: 'dsl-lbl-99-qf',
      name: '自动标签',
      position: [235, 195],
      text: 'QF 辅助旁注',
      style: { fontSize: 14, fillStyle: '#183452' },
      userData: {}
    },
    // 附属标签 2：dsl-bus-lbl-* 前缀（静默忽略）
    {
      tag: 'Text',
      uuid: 'dsl-bus-lbl-1',
      name: '母线自动标签',
      position: [235, 70],
      text: '母线旁注',
      style: { fontSize: 14, fillStyle: '#183452' },
      userData: {}
    },
    // 附属标签 3：普通 uuid 但无绑定且文本等于邻近设备 name（静默忽略）
    {
      tag: 'Text',
      uuid: 'manual-near-lbl',
      name: '手放同名标签',
      position: [240, 65],
      text: '10kV 进线源',
      style: { fontSize: 14, fillStyle: '#183452' },
      userData: {}
    },
    // 纯装饰图形 1：手绘分区虚线矩形框（应计入 skippedDecorativeCount）
    {
      tag: 'Rect',
      uuid: 'deco-zone-rect',
      name: '高压室分区框',
      position: [40, 40],
      width: 420,
      height: 540,
      style: { strokeStyle: '#94A3B8', lineWidth: 1.5, lineDash: [6, 4] },
      userData: {}
    },
    // 纯装饰图形 2：独立说明标题（应计入 skippedDecorativeCount）
    {
      tag: 'Text',
      uuid: 'deco-note-text',
      name: '图纸备注',
      position: [60, 20],
      text: '注：本回路采用 T 接双分支供电，检修前请验电接地',
      style: { fontSize: 13, fillStyle: '#475569' },
      userData: {}
    }
  ]

  const project = emptyProject('T接与组合展平测试')
  const normalizedOrig = normalizeDocument({
    schemaVersion: 2,
    project,
    children
  })
  assertZeroErrorsAndWarnings(normalizedOrig, 'T接手绘图纸基线')

  const res1 = serializeDrawingToDsl(normalizedOrig.children, project)
  const res2 = serializeDrawingToDsl(normalizedOrig.children, project)

  assert.equal(res1.dsl, res2.dsl, '同画布多次导出应字节级 100% 一致')
  assert.equal(res1.nodeCount, 5, '应完整识别顶层 2 设备 + Group 内 3 设备 = 5 个节点')
  assert.equal(
    res1.skippedDecorativeCount,
    2,
    '仅手绘矩形与独立说明文字计入 skippedDecorativeCount，3 个附属标签不误报'
  )
  assert.deepEqual(res1.skippedTypes, ['矩形', '说明文字'])
  assert.match(
    res1.dsl,
    /^# 提示：已跳过 2 个纯装饰\/标注图形（不会修改原画布）/
  )

  const recompiled = compileDslToDrawing(res1.dsl, project, {
    customSymbols: [customMeter]
  })
  assert.equal(
    recompiled.ok,
    true,
    `T 接收缩后 DSL 编译失败: ${!recompiled.ok ? JSON.stringify(recompiled.issues) : ''}`
  )
  assertZeroErrorsAndWarnings(recompiled.drawing, 'T 接收缩反导出再编译')

  const origSig = computeConductiveComponentSignature(normalizedOrig.children)
  const nextSig = computeConductiveComponentSignature(recompiled.children)
  assert.equal(nextSig.conductiveNodeCount, 5)
  assert.deepEqual(nextSig, origSig, 'Junction T 接收缩前后节点数与连通分量应 100% 等价')
})

test('DSL 实时拓扑预览分桶：旧存档 hittable=false 且 role=busbar 的装饰线既不计入母线也不误画为导线', () => {
  const buckets = partitionDslPreviewChildren([
    {
      tag: 'Line',
      uuid: 'real-bus-1',
      name: '母线',
      hittable: true,
      position: [0, 0],
      points: [[0, 0], [200, 0]],
      userData: { role: 'busbar' }
    },
    {
      tag: 'Line',
      uuid: 'legacy-fake-busbar',
      name: '旧装饰边框',
      hittable: false,
      position: [0, 20],
      points: [[0, 0], [200, 0]],
      userData: { role: 'busbar' }
    },
    {
      tag: 'Line',
      uuid: 'explicit-drawing-line',
      name: '分隔虚线',
      hittable: false,
      position: [0, 40],
      points: [[0, 0], [200, 0]],
      userData: { role: 'drawing' }
    },
    {
      tag: 'Line',
      uuid: 'real-wire-1',
      name: '连接线',
      hittable: true,
      position: [0, 60],
      points: [[0, 0], [0, 80]],
      userData: { role: 'wire' }
    }
  ])

  assert.deepEqual(
    buckets.busbars.map(item => item.uuid),
    ['real-bus-1'],
    '仅真实可命中母线应进入预览母线列表'
  )
  assert.deepEqual(
    buckets.wires.map(item => item.uuid),
    ['real-wire-1'],
    '旧存档 hittable=false, role=busbar 的装饰线不得被当成导线画进 DSL 预览'
  )
})

test('validateDrawing 接入 normalizeDocument：拦截含未知字段的脏 project 并返回结构化 issues', () => {
  const dirtyProject = { ...emptyProject('非法字段测试'), rogueField: 'not-allowed' }
  const res = compileDslToDrawing('电源 S1 "进线"\n负荷 L1 "负荷"\nS1 -> L1', dirtyProject, {
    validateDrawing: normalizeDocument
  })
  assert.equal(res.ok, false)
  assert.ok(res.issues.some(i => i.message.includes('rogueField')))
})
