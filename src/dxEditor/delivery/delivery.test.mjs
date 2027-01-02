import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let UTF8_BOM,
  sanitizeCsvFormula,
  escapeCsvCell,
  encodeCsvWithBom,
  buildSafeDeliveryFilename,
  DELIVERY_PREFS_STORAGE_KEY,
  MAX_PROJECT_LRU_ENTRIES,
  DEFAULT_STAGE_VERSION,
  createDefaultDeliveryPrefs,
  parseDeliveryPrefs,
  upsertDeliveryPrefs,
  resolveInitialTitleBlockValues,
  BOM_CSV_HEADERS,
  extractDrawingBom,
  encodeBomCsv,
  WIRELIST_CSV_HEADERS,
  OPEN_ENDED_TERMINAL_LABEL,
  extractDrawingWirelist,
  encodeWirelistCsv,
  PRINT_WHITE_PAPER,
  PRINT_DEEP_INK,
  buildDrawingPrintSheets,
  getPaperDimensionsMm
let exportSvg, exportDrawingPagesSvg
let chengjiangStation, buildDemoMultiPageDrawing, emptyProject, createPoint, createBinding, normalizeDocument
let generateTemplateSvg, validateCustomSymbolDef, instantiateCustomSymbol, getBuiltinSymbolById

let fontsReadyReadCount = 0

before(async () => {
  globalThis.document = {
    documentElement: { dataset: {}, style: {} },
    createElement: () => ({
      width: 300,
      height: 150,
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
            width += text.charCodeAt(i) > 0x7f ? 14 : 8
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
    }),
    fonts: {
      get ready() {
        fontsReadyReadCount += 1
        return Promise.resolve()
      },
      check: () => true
    }
  }

  globalThis.Image = class {
    src = ''
    complete = true
    naturalWidth = 64
    naturalHeight = 64
    onload = null
    onerror = null
    decode() {
      return Promise.resolve()
    }
    removeAttribute(name) {
      if (name === 'src') this.src = ''
    }
  }

  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({
    UTF8_BOM,
    sanitizeCsvFormula,
    escapeCsvCell,
    encodeCsvWithBom,
    buildSafeDeliveryFilename,
    DELIVERY_PREFS_STORAGE_KEY,
    MAX_PROJECT_LRU_ENTRIES,
    DEFAULT_STAGE_VERSION,
    createDefaultDeliveryPrefs,
    parseDeliveryPrefs,
    upsertDeliveryPrefs,
    resolveInitialTitleBlockValues,
    BOM_CSV_HEADERS,
    extractDrawingBom,
    encodeBomCsv,
    WIRELIST_CSV_HEADERS,
    OPEN_ENDED_TERMINAL_LABEL,
    extractDrawingWirelist,
    encodeWirelistCsv,
    PRINT_WHITE_PAPER,
    PRINT_DEEP_INK,
    buildDrawingPrintSheets,
    getPaperDimensionsMm
  } = await vite.ssrLoadModule('/src/dxEditor/delivery/index.ts'))

  ;({ exportSvg, exportDrawingPagesSvg } = await vite.ssrLoadModule('/src/monitor/exportSvg.ts'))
  ;({ chengjiangStation } = await vite.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ buildDemoMultiPageDrawing } = await vite.ssrLoadModule('/src/monitor/pages.ts'))
  ;({ emptyProject, createPoint, createBinding } = await vite.ssrLoadModule('/src/monitor/model.ts'))
  ;({ normalizeDocument } = await vite.ssrLoadModule('/src/monitor/document.ts'))
  ;({
    generateTemplateSvg,
    validateCustomSymbolDef,
    getBuiltinSymbolById
  } = await vite.ssrLoadModule('/src/dxEditor/customSymbol/index.ts'))
  ;({ instantiateCustomSymbol } = await vite.ssrLoadModule(
    '/src/dxEditor/customSymbol/schema.ts'
  ))
})

after(async () => {
  await vite?.close()
})

const JUNCTION_SRC =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="#254F82"/></svg>'
  )

const DECORATIVE_PNG_SRC =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

function assertWellFormedSvgFragment(xml) {
  // eslint-disable-next-line no-control-regex
  assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(xml), false)
  const stripped = xml.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, '')
  assert.equal(stripped.includes('&'), false, 'SVG 中存在未转义的 &')
  const stack = []
  const tagRe = /<(\/?)([a-zA-Z_][\w:.-]*)([^>]*?)(\/?)>/g
  let m
  while ((m = tagRe.exec(xml)) !== null) {
    const [, closing, name, , selfClosing] = m
    if (closing) {
      assert.equal(stack.pop(), name, `SVG 标签闭合不匹配: </${name}>`)
    } else if (!selfClosing) {
      stack.push(name)
    }
  }
  assert.deepEqual(stack, [])
}

test('WC-T1-1: 澄江 110kV 站与东港 2 页工程 BOM / 接线表确定性输出、跨页合并与纯装饰跳过计数', () => {
  const chengjiang = chengjiangStation()
  const cjOrigJson = JSON.stringify(chengjiang)

  const cjBomGrouped1 = extractDrawingBom(chengjiang, { scope: 'all', mode: 'grouped' })
  const cjBomGrouped2 = extractDrawingBom(chengjiang, { scope: 'all', mode: 'grouped' })
  assert.deepEqual(cjBomGrouped1, cjBomGrouped2, '澄江 BOM 归并模式多次提取必须 100% 确定性一致')
  assert.equal(cjBomGrouped1.hasEquipment, true)
  // 澄江站含 3 块未绑 entityId 的仪表背景面板 Rect（t1-panel / t2-panel / meter-panel），其余均绑定了有效实体
  assert.equal(cjBomGrouped1.skippedCount, 3)

  const cjBomDetailed = extractDrawingBom(chengjiang, { scope: 'all', mode: 'detailed' })
  assert.equal(cjBomDetailed.rows.length, chengjiang.project.entities.length)
  assert.equal(cjBomDetailed.totalQuantity, 29, '澄江站 29 个台账实体应严格统计为 29 台物理设备')
  assert.equal(cjBomGrouped1.totalQuantity, 29, '澄江站归并汇总总台数必须严格等于 29 台物理设备')
  assert.ok(cjBomGrouped1.rows.length < cjBomDetailed.rows.length, '按类型归并汇总行数应少于逐台明细')

  const cjTrGroupRow = cjBomGrouped1.rows.find(r => r.code === 'T1、T2')
  assert.ok(cjTrGroupRow, '应存在 T1、T2 三绕组变压器归并行')
  assert.equal(cjTrGroupRow.quantity, 2, 'T1/T2 两台主变绝不能因高压/中压/低压侧附属图元被虚增为 8 台')

  const cjIncomingGroupRow = cjBomGrouped1.rows.find(r => r.code === 'QF101、QF102')
  assert.ok(cjIncomingGroupRow, '应存在 QF101、QF102 进线归并行')
  assert.equal(cjIncomingGroupRow.quantity, 2, 'QF101/QF102 两回进线绝不能被电源箭头虚增为 4 台')

  const cjBusRow = cjBomDetailed.rows.find(r => r.code === 'B110-1')
  assert.ok(cjBusRow)
  assert.equal(cjBusRow.quantity, 1, '已绑台账母线不应被附属标题/读数文字虚增数量')
  assert.equal(cjBusRow.ledgerStatus, '已关联台账')

  const cjWire1 = extractDrawingWirelist(chengjiang, { scope: 'all' })
  const cjWire2 = extractDrawingWirelist(chengjiang, { scope: 'all' })
  assert.deepEqual(cjWire1, cjWire2, '澄江端子接线表多次提取必须 100% 确定性一致')
  assert.equal(cjWire1.hasWires, true)
  assert.equal(cjWire1.openEndedCount, 0)
  assert.ok(cjWire1.rows.length >= 40)
  // 原工程对象零污染
  assert.equal(JSON.stringify(chengjiang), cjOrigJson)

  // 东港 2 页分级示范工程：验证 all vs current 页面过滤、跨页 entityId 合并与母线未关联台账兜底
  const donggang = buildDemoMultiPageDrawing()
  const dgAllDetailed = extractDrawingBom(donggang, { scope: 'all', mode: 'detailed' })
  const dgPage1Detailed = extractDrawingBom(donggang, {
    scope: 'current',
    activePageId: 'page-overview',
    mode: 'detailed'
  })
  const dgPage2Detailed = extractDrawingBom(donggang, {
    scope: 'current',
    activePageId: 'page-tr1-detail',
    mode: 'detailed'
  })

  // 第 1 页 4 个未绑说明文字 + 第 2 页 1 个返回 Box + 1 个未绑母线标题文字 = 6
  assert.equal(dgPage1Detailed.skippedCount, 4)
  assert.equal(dgPage2Detailed.skippedCount, 2)
  assert.equal(dgAllDetailed.skippedCount, 6)

  const tr1All = dgAllDetailed.rows.find(r => r.code === 'T01')
  assert.ok(tr1All)
  assert.equal(tr1All.quantity, 1, '东港跨 2 页展示的同一台 T01 主变必须严格计为 1 台物理设备')
  assert.equal(tr1All.pages, '主接线总图、1号主变与馈线细节')
  assert.equal(tr1All.pointCount, 3, '1 号主变应聚合电压、油温、负载率 3 个去重测点')
  assert.equal(tr1All.ledgerStatus, '已关联台账')

  // 第 2 页不含 T02（2 号主变仅在第 1 页）
  assert.equal(
    dgPage2Detailed.rows.some(r => r.code === 'T02'),
    false,
    '仅当前页模式在细节页不应混入第 1 页独有的 T02'
  )

  // 东港 3 条未绑台账母线必须全部兜底保留，绝不漏统
  const unboundBuses = dgAllDetailed.rows.filter(r => r.ledgerStatus === '未关联台账')
  assert.equal(unboundBuses.length, 3)
  assert.ok(unboundBuses.every(b => b.code === '-' && b.symbolType === '母线'))

  const dgWireAll = extractDrawingWirelist(donggang, { scope: 'all' })
  const dgWireP1 = extractDrawingWirelist(donggang, {
    scope: 'current',
    activePageId: 'page-overview'
  })
  assert.equal(dgWireAll.openEndedCount, 0)
  assert.ok(dgWireAll.rows.length > dgWireP1.rows.length)
  assert.ok(dgWireAll.rows.some(r => r.fromPort === '母线排' || r.toPort === '母线排'))
})

test('WC-T1-2: 核心拓扑红线 —— 同母线挂接多台断路器绝不生成断路器两两互连假线，跳弧交叉亦绝不误连通', () => {
  const breakerDef = getBuiltinSymbolById('断路器2')
  assert.ok(breakerDef)

  const makeBreaker = (uuid, name, x) => {
    const raw = JSON.parse(JSON.stringify(instantiateCustomSymbol(breakerDef, [x, 160])))
    raw.uuid = uuid
    raw.name = name
    return raw
  }

  const busbar = {
    tag: 'Line',
    uuid: 'bus-10kv-main',
    name: '10kV 主母线',
    position: [40, 80],
    points: [
      [0, 0],
      [420, 0]
    ],
    style: { strokeStyle: '#1B68D7', lineWidth: 6 },
    userData: { role: 'busbar' }
  }

  const qf1 = makeBreaker('dev-qf1', '1#馈线开关', 100)
  const qf2 = makeBreaker('dev-qf2', '2#馈线开关', 220)
  const qf3 = makeBreaker('dev-qf3', '3#馈线开关', 340)
  // 额外摆一对仅在空间几何上十字交叉、但无显式 Junction 的独立导线
  const qf4 = makeBreaker('dev-qf4', '4#独立开关A', 60)
  const qf5 = makeBreaker('dev-qf5', '5#独立开关B', 380)

  const doc = {
    schemaVersion: 2,
    project: emptyProject('同母线防串连红线测试'),
    children: [
      busbar,
      qf1,
      qf2,
      qf3,
      qf4,
      qf5,
      {
        tag: 'Line',
        uuid: 'w-bus-qf1',
        name: '引线1',
        position: [110, 80],
        points: [
          [0, 0],
          [0, 85]
        ],
        style: { strokeStyle: '#1B68D7', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'bus-10kv-main', segmentIndex: 0, ratio: 0.1667 },
            end: { targetId: 'dev-qf1', portIndex: 1 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'w-bus-qf2',
        name: '引线2',
        position: [230, 80],
        points: [
          [0, 0],
          [0, 85]
        ],
        style: { strokeStyle: '#1B68D7', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'bus-10kv-main', segmentIndex: 0, ratio: 0.4524 },
            end: { targetId: 'dev-qf2', portIndex: 1 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'w-bus-qf3',
        name: '引线3',
        position: [350, 80],
        points: [
          [0, 0],
          [0, 85]
        ],
        style: { strokeStyle: '#1B68D7', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'bus-10kv-main', segmentIndex: 0, ratio: 0.7381 },
            end: { targetId: 'dev-qf3', portIndex: 1 }
          }
        }
      },
      // 横穿上述三条垂直引线（几何交叉无连接点），绝不能与引线合并！
      {
        tag: 'Line',
        uuid: 'w-cross-independent',
        name: '横跨联络线',
        position: [70, 120],
        points: [
          [0, 105],
          [0, 0],
          [320, 0],
          [320, 105]
        ],
        style: { strokeStyle: '#007568', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'dev-qf4', portIndex: 0 },
            end: { targetId: 'dev-qf5', portIndex: 0 }
          }
        }
      }
    ]
  }

  const wl = extractDrawingWirelist(doc)
  assert.equal(wl.netCount, 4, '3 条母线支路 + 1 条横跨独立线必须保持 4 个独立网络')
  assert.equal(wl.rows.length, 4)
  assert.ok(wl.rows.every(r => r.connectionType === '直连'), '同母线多支路每条均应为独立直连，绝不混为 T 接')

  // 验证没有任何一行把 1#、2#、3# 馈线开关直接两两相连
  const breakerNames = new Set(['1#馈线开关', '2#馈线开关', '3#馈线开关'])
  for (const row of wl.rows) {
    const bothAreBusBreakers = breakerNames.has(row.fromDevice) && breakerNames.has(row.toDevice)
    assert.equal(
      bothAreBusBreakers,
      false,
      `严禁把同母线断路器算成两两互连: ${row.fromDevice} <-> ${row.toDevice}`
    )
  }

  const busConnectedRows = wl.rows.filter(
    r => r.fromDevice === '10kV 主母线' || r.toDevice === '10kV 主母线'
  )
  assert.equal(busConnectedRows.length, 3)
  for (const r of busConnectedRows) {
    if (r.fromDevice === '10kV 主母线') assert.equal(r.fromPort, '母线排')
    if (r.toDevice === '10kV 主母线') assert.equal(r.toPort, '母线排')
  }
})

test('WC-T1-3: 嵌套 Group 展平、跨 Junction T 接共享网络号、断头悬空标记、端口名称三级优先级与 BOM 装饰过滤细则', () => {
  const customAts = validateCustomSymbolDef({
    id: 'sym-ats-custom',
    name: '双电源控制器',
    category: '配电',
    keywords: ['ATS'],
    baseSize: [80, 80],
    svgSrc: generateTemplateSvg(
      { kind: 'breaker', label: 'ATS', strokeColor: '#1E293B', fillColor: '#FFFFFF' },
      { width: 80, height: 80 }
    ),
    ports: [
      { rx: 0.25, ry: 0, name: 'MAIN_IN', dir: 'up' },
      { rx: 0.75, ry: 0, name: 'BAK_IN', dir: 'up' },
      { rx: 0.5, ry: 1, name: 'LOAD_OUT', dir: 'down' }
    ],
    updatedAt: 1735600000000
  })

  // 1) 自定义命名端口（ellipseData[i].name = MAIN_IN / BAK_IN / LOAD_OUT）
  const atsImg = JSON.parse(JSON.stringify(instantiateCustomSymbol(customAts, [20, 40])))
  atsImg.uuid = 'dev-ats'
  atsImg.name = '双电源柜1'

  // 2) 内置两卷变（legacy 33 核心图元：ellipseData 无 name，但 getBuiltinSymbolById('两卷变') 含 HV / LV）
  const trDef = getBuiltinSymbolById('两卷变')
  const trImg = JSON.parse(JSON.stringify(instantiateCustomSymbol(trDef, [180, 40])))
  trImg.uuid = 'dev-tr'
  trImg.name = '两卷变' // 未重命名，BOM 应显示「两卷变（未命名）」

  // 3) 手工无 symbolId 且无端口名的原始图元（应回退 1-based P1 / P2）
  const rawDevice = {
    tag: 'Img',
    uuid: 'dev-raw-legacy',
    name: '手工传感器',
    position: [340, 40],
    offset: [0, 0],
    size: [40, 40],
    src: JUNCTION_SRC,
    userData: {
      portSize: [40, 40],
      ellipseData: [
        { x: 20, y: 0 },
        { x: 20, y: 40 }
      ]
    }
  }

  const j1 = {
    tag: 'Img',
    uuid: 'junc-1',
    name: '连接点1',
    position: [180, 200],
    offset: [0, 0],
    size: [12, 12],
    src: JUNCTION_SRC,
    userData: { junction: true, portSize: [12, 12], ellipseData: [{ x: 6, y: 6 }] }
  }
  const j2 = {
    tag: 'Img',
    uuid: 'junc-2',
    name: '连接点2',
    position: [260, 200],
    offset: [0, 0],
    size: [12, 12],
    src: JUNCTION_SRC,
    userData: { junction: true, portSize: [12, 12], ellipseData: [{ x: 6, y: 6 }] }
  }

  const project = emptyProject('嵌套与T接综合测试')
  project.entities.push({
    id: 'ent-cabinet',
    code: 'CAB-01',
    name: '直流屏柜体',
    kind: '屏柜',
    voltage: 'DC 220V',
    location: '继保室'
  })
  const ptCab = createPoint('ent-cabinet', 'sim', { id: 'pt-cab-v', key: 'cab.v', name: '母线电压' })
  project.points.push(ptCab)

  const doc = {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Group',
        uuid: 'outer-group',
        name: '外层间隔组',
        position: [20, 20],
        children: [
          {
            tag: 'Group',
            uuid: 'inner-group',
            name: '内层设备组',
            position: [10, 10],
            children: [atsImg, trImg, rawDevice]
          }
        ]
      },
      j1,
      j2,
      // 跨双 Junction (j1 -- j2) 的 3 终端 T 接网络：dev-ats:LOAD_OUT + dev-tr:LV + dev-raw-legacy:P2
      {
        tag: 'Line',
        uuid: 'w-t-1',
        points: [
          [0, 0],
          [0, 60]
        ],
        style: { strokeStyle: '#1E293B', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'dev-ats', portIndex: 2 },
            end: { targetId: 'junc-1', portIndex: 0 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'w-t-bridge',
        points: [
          [0, 0],
          [80, 0]
        ],
        style: { strokeStyle: '#1E293B', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'junc-1', portIndex: 0 },
            end: { targetId: 'junc-2', portIndex: 0 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'w-t-2',
        points: [
          [0, 0],
          [0, -40]
        ],
        style: { strokeStyle: '#1E293B', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'junc-1', portIndex: 0 },
            end: { targetId: 'dev-tr', portIndex: 1 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'w-t-3',
        points: [
          [0, 0],
          [90, -40]
        ],
        style: { strokeStyle: '#1E293B', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'junc-2', portIndex: 0 },
            end: { targetId: 'dev-raw-legacy', portIndex: 1 }
          }
        }
      },
      // 单端断头悬空导线：仅起点接手工传感器 portIndex=0 (P1)，终点未接
      {
        tag: 'Line',
        uuid: 'w-open-single',
        name: '预留备用线',
        points: [
          [370, 70],
          [460, 70]
        ],
        style: { strokeStyle: '#1E293B', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'dev-raw-legacy', portIndex: 0 }
          }
        }
      },
      // 显式绑定有效 entityId 的 Rect（应保留在 BOM，不计入 skippedCount）
      {
        tag: 'Rect',
        uuid: 'rect-bound-cabinet',
        name: '直流屏外框',
        position: [500, 40],
        width: 80,
        height: 120,
        style: { strokeStyle: '#1E293B', lineWidth: 2 },
        userData: {
          entityId: 'ent-cabinet',
          bindings: [createBinding('pt-cab-v', 'color')]
        }
      },
      // 以下 6 项均应被 BOM 过滤并计入 skippedCount = 6：
      // 1. 纯装饰无端口无 symbolId 无 widget 无 entityId 的位图贴图
      {
        tag: 'Img',
        uuid: 'deco-logo-img',
        name: '业主Logo',
        position: [10, 10],
        size: [24, 24],
        src: DECORATIVE_PNG_SRC,
        userData: {}
      },
      // 2. 手绘几何直线 role === 'drawing'
      {
        tag: 'Line',
        uuid: 'deco-draw-line',
        points: [
          [0, 300],
          [200, 300]
        ],
        style: { strokeStyle: '#94A3B8', lineWidth: 1 },
        userData: { role: 'drawing', pathKind: 'straight' }
      },
      // 3. dsl-lbl-* 文字
      {
        tag: 'Text',
        uuid: 'dsl-lbl-1-ats',
        text: '双电源柜旁注',
        position: [20, 20],
        style: { fillStyle: '#1E293B', fontSize: 12 },
        userData: {}
      },
      // 4. 未绑有效 entityId 的表格 Rect
      {
        tag: 'Rect',
        uuid: 'deco-table',
        position: [20, 320],
        width: 120,
        height: 50,
        style: { strokeStyle: '#1E293B', lineWidth: 1 },
        userData: {
          table: { header: true, color: '#1E293B', fontSize: 12, cells: [['参数', '值']] }
        }
      },
      // 5. 未绑 entityId 的 Ellipse
      {
        tag: 'Ellipse',
        uuid: 'deco-ellipse',
        position: [220, 340],
        width: 30,
        height: 20,
        style: { strokeStyle: '#1E293B' },
        userData: {}
      },
      // 6. 未绑 entityId 的单文字标签 Box（整体按 1 个装饰标签跳过，不双倍计 2）
      {
        tag: 'Box',
        uuid: 'deco-box-tag',
        position: [300, 340],
        padding: [8, 4],
        cornerRadius: 4,
        style: { strokeStyle: '#1E293B' },
        userData: {},
        children: [
          {
            tag: 'Text',
            uuid: 'deco-box-txt',
            text: '检修区',
            style: { fillStyle: '#1E293B', fontSize: 12 }
          }
        ]
      }
    ]
  }

  const bom = extractDrawingBom(doc, {
    mode: 'detailed',
    customSymbols: [customAts]
  })
  assert.equal(bom.skippedCount, 6, '应精准跳过 6 个纯装饰/标注图形（连接点与导线不误算为装饰）')
  assert.equal(bom.rows.length, 4, '应提取 1 台已关联屏柜 Rect + 3 台嵌套 Group 内未关联图元')

  const cabRow = bom.rows.find(r => r.code === 'CAB-01')
  assert.ok(cabRow)
  assert.equal(cabRow.ledgerStatus, '已关联台账')
  assert.equal(cabRow.pointCount, 1)

  const unnamedTrRow = bom.rows.find(r => r.symbolType === '两卷变')
  assert.ok(unnamedTrRow)
  assert.equal(unnamedTrRow.name, '两卷变（未命名）')
  assert.equal(unnamedTrRow.code, '-')
  assert.equal(unnamedTrRow.ledgerStatus, '未关联台账')

  const wl = extractDrawingWirelist(doc, { customSymbols: [customAts] })
  assert.equal(wl.netCount, 2)
  assert.equal(wl.openEndedCount, 1)

  const teeRows = wl.rows.filter(r => r.connectionType === 'T接分支')
  assert.equal(teeRows.length, 2, '3 终端跨双连接点 T 接应展开为 2 行 T接分支')
  assert.equal(teeRows[0].netId, teeRows[1].netId, '同一 T 接簇必须共享同一 NET-xx 网络号')

  const allPorts = new Set(
    teeRows.flatMap(r => [`${r.fromDevice}:${r.fromPort}`, `${r.toDevice}:${r.toPort}`])
  )
  assert.equal(allPorts.has('双电源柜1:LOAD_OUT'), true, '自定义命名端口应命中 ellipseData.name')
  assert.equal(allPorts.has('两卷变:LV'), true, '内置图元应命中 getBuiltinSymbolById 端口名 LV')
  assert.equal(allPorts.has('手工传感器:P2'), true, '无命名第 2 端口应回退 1-based P2')

  const openRow = wl.rows.find(r => r.openEnded)
  assert.ok(openRow)
  assert.equal(openRow.fromDevice, '手工传感器')
  assert.equal(openRow.fromPort, 'P1', '无命名第 1 端口应回退 1-based P1')
  assert.equal(openRow.toDevice, OPEN_ENDED_TERMINAL_LABEL)
})

test('WC-T1-4: CSV UTF-8 BOM、防公式注入（含前导空白）与合法负数保留、RFC 4180 引号转义及 255 字节安全文件名', () => {
  assert.equal(sanitizeCsvFormula('=1+1'), "'=1+1")
  assert.equal(sanitizeCsvFormula('  @SUM(A1)'), "'  @SUM(A1)")
  assert.equal(sanitizeCsvFormula('+cmd'), "'+cmd")
  assert.equal(sanitizeCsvFormula('\t=1'), "'\t=1")
  assert.equal(sanitizeCsvFormula('\r=HYPERLINK("http://evil")'), "'\r=HYPERLINK(\"http://evil\")")
  assert.equal(sanitizeCsvFormula('\n+1'), "'\n+1")
  assert.equal(sanitizeCsvFormula('-cmd|calc'), "'-cmd|calc")
  assert.equal(sanitizeCsvFormula('-'), "'-")

  // 合法纯负数必须原样保留，不得加单引号
  assert.equal(sanitizeCsvFormula('-15.6'), '-15.6')
  assert.equal(sanitizeCsvFormula('-120'), '-120')
  assert.equal(sanitizeCsvFormula('-0.05'), '-0.05')

  // RFC 4180 逗号、双引号、换行包裹与双引号翻倍
  assert.equal(escapeCsvCell('主变, "1#"'), '"主变, ""1#"""')
  assert.equal(escapeCsvCell('  @SUM(A1,B1)'), '"\'  @SUM(A1,B1)"')

  const csvText = encodeCsvWithBom(
    ['公式测试', '负值测试', '多行备注'],
    [['=1+1', '-15.6', '第一行\n"第二行"']]
  )
  assert.equal(csvText.startsWith(UTF8_BOM), true, 'CSV 必须以 \\uFEFF UTF-8 BOM 开头')
  assert.match(csvText, /'=1\+1,-15\.6,"第一行\n""第二行"""\r\n$/)

  // BOM 与接线表真实 CSV 表头及列数验证
  const dg = buildDemoMultiPageDrawing()
  const bomCsv = encodeBomCsv(extractDrawingBom(dg))
  const wireCsv = encodeWirelistCsv(extractDrawingWirelist(dg))
  assert.equal(bomCsv.startsWith('\uFEFF' + BOM_CSV_HEADERS.join(',') + '\r\n'), true)
  assert.equal(wireCsv.startsWith('\uFEFF' + WIRELIST_CSV_HEADERS.join(',') + '\r\n'), true)

  const longFilename = buildSafeDeliveryFilename('超长变电站工程名称'.repeat(25) + '/:*?"<>|', '-BOM清单.csv')
  assert.ok(Buffer.byteLength(longFilename, 'utf8') <= 255)
  assert.ok(longFilename.endsWith('-BOM清单.csv'))
  assert.equal(/[\\/:*?"<>|]/.test(longFilename), false)
})

test('WC-T1-5: 多页离线 SVG 仅跑 1 次 waitFonts、跨页零重复 id="..."、A3/A4 横纵向国标图框标题栏与深色工程自动白底深墨转换', async () => {
  assert.deepEqual(getPaperDimensionsMm('A3', 'landscape'), { widthMm: 420, heightMm: 297 })
  assert.deepEqual(getPaperDimensionsMm('A3', 'portrait'), { widthMm: 297, heightMm: 420 })
  assert.deepEqual(getPaperDimensionsMm('A4', 'landscape'), { widthMm: 297, heightMm: 210 })
  assert.deepEqual(getPaperDimensionsMm('A4', 'portrait'), { widthMm: 210, heightMm: 297 })

  // 构造一个 2 页深色背景（#0C1D31）工程，两页拥有完全相同结构的带阴影与带表格节点，严苛检验跨页 defs ID 零冲突
  const makePageChildren = prefix => [
    {
      tag: 'Rect',
      uuid: `${prefix}-dark-panel`,
      position: [10, 10],
      width: 240,
      height: 140,
      style: {
        fillStyle: '#102740',
        strokeStyle: '#25415D',
        lineWidth: 1.5,
        shadowColor: 'rgba(0,0,0,0.4)',
        shadowBlur: 8,
        shadowOffsetX: 2,
        shadowOffsetY: 2
      },
      userData: {}
    },
    {
      tag: 'Line',
      uuid: `${prefix}-white-wire`,
      points: [
        [20, 40],
        [200, 40]
      ],
      style: { strokeStyle: '#FFFFFF', lineWidth: 3 },
      userData: { role: 'wire' }
    },
    {
      tag: 'Text',
      uuid: `${prefix}-pale-text`,
      position: [30, 70],
      text: '深底浅灰标注',
      style: { fillStyle: '#EFF7FF', fontSize: 16 },
      userData: {}
    },
    {
      tag: 'Line',
      uuid: `${prefix}-alarm-red`,
      points: [
        [20, 100],
        [200, 100]
      ],
      style: { strokeStyle: '#DC2626', lineWidth: 3 },
      userData: { role: 'wire' }
    },
    {
      tag: 'Line',
      uuid: `${prefix}-energized-green`,
      points: [
        [20, 120],
        [200, 120]
      ],
      style: { strokeStyle: '#16A34A', lineWidth: 3 },
      userData: { role: 'wire' }
    },
    {
      tag: 'Rect',
      uuid: `${prefix}-table`,
      position: [280, 20],
      width: 140,
      height: 60,
      style: { fillStyle: '#102740', strokeStyle: '#E2E8F0', lineWidth: 1 },
      userData: {
        table: { header: true, color: '#EFF7FF', fontSize: 12, cells: [['间隔', '状态'], ['101', '合位']] }
      }
    }
  ]

  const darkMultiDoc = {
    schemaVersion: 2,
    project: {
      ...emptyProject('深色双页打印测试站'),
      background: '#0C1D31'
    },
    children: makePageChildren('p1'),
    pages: [
      { id: 'page-dark-1', name: '110kV 主接线', children: makePageChildren('p1') },
      { id: 'page-dark-2', name: '10kV 配电室', children: makePageChildren('p2') }
    ],
    activePageId: 'page-dark-1'
  }

  const beforeFontsCount = fontsReadyReadCount
  const sheets = await buildDrawingPrintSheets(darkMultiDoc, {
    paperSize: 'A3',
    orientation: 'landscape',
    scope: 'all',
    titleBlock: {
      projectName: '深色双页打印测试站',
      drawingNo: 'DX-2027-SLD-01',
      stageVersion: '施工图 · V1.0',
      drawnBy: '张工',
      checkedBy: '李工',
      date: '2027-01-01'
    }
  })

  assert.equal(
    fontsReadyReadCount - beforeFontsCount,
    1,
    '多页批量图框导出内部必须仅等待 1 次 document.fonts.ready'
  )
  assert.equal(sheets.length, 2)

  // 合并进同一个打印 HTML 文档时，所有 id="..." 属性必须 100% 全局唯一零重复！
  const combinedHtml = sheets.map(s => s.sheetSvg).join('\n')
  const idMatches = [...combinedHtml.matchAll(/\bid="([^"]+)"/g)].map(m => m[1])
  assert.ok(idMatches.length >= 4, '两页均应包含各自的 shadow filter 与 table clipPath ID')
  assert.equal(
    new Set(idMatches).size,
    idMatches.length,
    `多页同文档内存在重复 SVG ID: ${JSON.stringify(idMatches)}`
  )

  for (let i = 0; i < sheets.length; i++) {
    const { sheetSvg } = sheets[i]
    assertWellFormedSvgFragment(sheetSvg)
    assert.match(sheetSvg, /width="420mm" height="297mm" viewBox="0 0 420 297"/)
    assert.match(sheetSvg, new RegExp(`data-role="sheet-paper"[^>]*fill="${PRINT_WHITE_PAPER}"`))
    assert.match(sheetSvg, /<g data-role="title-block">/)
    assert.match(
      sheetSvg,
      /<svg data-role="drawing-viewport" x="[^"]+" y="[^"]+" width="[^"]+" height="[^"]+" viewBox="[^"]+" preserveAspectRatio="xMidYMid meet">/
    )
    assert.equal(sheetSvg.includes('<?xml'), false, '内嵌单页 SVG 必须已剥离 XML 头')
    assert.match(sheetSvg, new RegExp(`第 ${i + 1} 页 / 共 2 页`))
    assert.match(sheetSvg, /DX-2027-SLD-01/)
    assert.match(sheetSvg, /施工图 · V1\.0/)
    assert.match(sheetSvg, /张工/)
    assert.match(sheetSvg, /李工/)
    assert.match(sheetSvg, /2027-01-01/)
    assert.match(sheetSvg, /自适应/)
  }

  // 验证深色工程白纸深墨保护：纯白导线 #FFFFFF 与浅灰字 #EFF7FF 自动转为 #1E293B，告警红 #DC2626 与带电绿 #16A34A 原样保留
  const p1Svg = sheets[0].sheetSvg
  assert.match(p1Svg, new RegExp(`data-uuid="p1-white-wire"[^>]*stroke="${PRINT_DEEP_INK}"`))
  assert.match(p1Svg, new RegExp(`data-uuid="p1-pale-text"[^>]*fill="${PRINT_DEEP_INK}"`))
  assert.match(p1Svg, /data-uuid="p1-alarm-red"[^>]*stroke="#DC2626"/)
  assert.match(p1Svg, /data-uuid="p1-energized-green"[^>]*stroke="#16A34A"/)

  // 验证原单页 exportSvg 行为 100% 未变（深色底仍保持原工程底色 #0C1D31 与原白色线条）
  const rawSingle = await exportSvg(darkMultiDoc)
  assert.match(rawSingle.svg, /data-role="background"[^>]*fill="#0C1D31"/)
  assert.match(rawSingle.svg, /data-uuid="p1-white-wire"[^>]*stroke="#FFFFFF"/)

  // 验证 pageIds 过滤仅导出第 2 页
  const onlyP2 = await exportDrawingPagesSvg(darkMultiDoc, { pageIds: ['page-dark-2'] })
  assert.equal(onlyP2.length, 1)
  assert.equal(onlyP2[0].pageId, 'page-dark-2')
})

test('WC-T1-6: 标题栏偏好 localStorage 持久化、30 条工程 LRU 淘汰及工程 JSON 零脏字段红线', () => {
  assert.equal(DELIVERY_PREFS_STORAGE_KEY, 'dx-delivery-prefs-v1')
  assert.equal(MAX_PROJECT_LRU_ENTRIES, 30)

  let prefs = createDefaultDeliveryPrefs()
  for (let i = 1; i <= 35; i++) {
    prefs = upsertDeliveryPrefs(prefs, {
      projectKeySource: `测试变电站-${i}`,
      drawingNo: `DWG-${i}`,
      stageVersion: i % 2 === 0 ? '竣工图 · V2.0' : DEFAULT_STAGE_VERSION,
      drawnBy: '王工',
      checkedBy: '赵总工',
      paperSize: 'A4',
      orientation: 'portrait',
      now: 1700000000000 + i
    })
  }

  assert.equal(prefs.projectLru.length, 30, 'LRU 缓存必须严格控制在最多 30 条')
  assert.equal(prefs.projectLru[0].projectKey, '测试变电站-6', '最早的 1..5 号工程应按 LRU 淘汰')
  assert.equal(prefs.projectLru[29].projectKey, '测试变电站-35')

  const roundTripped = parseDeliveryPrefs(JSON.stringify(prefs))
  assert.deepEqual(roundTripped, prefs)

  const prefilledHit = resolveInitialTitleBlockValues('测试变电站-35', roundTripped, '2027-01-01')
  assert.equal(prefilledHit.drawingNo, 'DWG-35')
  assert.equal(prefilledHit.drawnBy, '王工')
  assert.equal(prefilledHit.checkedBy, '赵总工')

  const prefilledMiss = resolveInitialTitleBlockValues('全新工程站', roundTripped, '2027-01-01')
  assert.equal(prefilledMiss.drawingNo, '')
  assert.equal(prefilledMiss.stageVersion, '施工图 · V1.0')

  // 确认工程 JSON 绝不允许夹带 project.titleBlock（由 document.ts 严格白名单守护）
  const cleanDoc = normalizeDocument(chengjiangStation())
  assert.equal('titleBlock' in cleanDoc.project, false)
  assert.throws(
    () =>
      normalizeDocument({
        ...cleanDoc,
        project: { ...cleanDoc.project, titleBlock: { drawingNo: 'X' } }
      }),
    /不支持的字段/
  )
})

test('WC-T1-7 (R1 红队复审回归): 跨 2 页同名母线实体计 1 台、4 线 Junction 含悬空支路告警展开、设备同端口自环 vs 同母线跨段短接备注区分', () => {
  // 1. 同一母线实体跨 2 页绘制：quantity === 1 且 pages 同时包含两页名
  const crossPageBusProject = emptyProject('跨页母线实体测试')
  crossPageBusProject.entities.push({
    id: 'bus-ent-shared',
    code: 'B10-I',
    name: '10kV Ⅰ段主母线',
    kind: '母线',
    voltage: '10 kV',
    location: '10kV 配电室'
  })
  const makeBusLine = uuid => ({
    tag: 'Line',
    uuid,
    name: '10kV Ⅰ段母线',
    position: [40, 120],
    points: [
      [0, 0],
      [300, 0]
    ],
    style: { strokeStyle: '#1B68D7', lineWidth: 6 },
    userData: { role: 'busbar', entityId: 'bus-ent-shared' }
  })
  const crossBusDoc = {
    schemaVersion: 2,
    project: crossPageBusProject,
    children: [makeBusLine('p1-bus-shared')],
    pages: [
      { id: 'page-a', name: '总览页', children: [makeBusLine('p1-bus-shared')] },
      { id: 'page-b', name: '馈线细部页', children: [makeBusLine('p2-bus-shared')] }
    ],
    activePageId: 'page-a'
  }
  const crossBusBomDetailed = extractDrawingBom(crossBusDoc, { scope: 'all', mode: 'detailed' })
  assert.equal(crossBusBomDetailed.rows.length, 1)
  assert.equal(crossBusBomDetailed.rows[0].quantity, 1, '同一母线实体跨 2 页应计为 1 段/台')
  assert.equal(crossBusBomDetailed.rows[0].pages, '总览页、馈线细部页')
  assert.equal(crossBusBomDetailed.totalQuantity, 1)

  // 2. Minor-1：4 线 Junction（A/B/C 三台设备 + 第 4 根悬空线）必须计入 openEndedCount 并输出悬空徽标行与含悬空端备注
  const breakerDef = getBuiltinSymbolById('断路器2')
  const makeDev = (uuid, name, x) => {
    const raw = JSON.parse(JSON.stringify(instantiateCustomSymbol(breakerDef, [x, 40])))
    raw.uuid = uuid
    raw.name = name
    return raw
  }
  const devA = makeDev('dev-a', '设备A', 60)
  const devB = makeDev('dev-b', '设备B', 180)
  const devC = makeDev('dev-c', '设备C', 300)
  const devSelf = makeDev('dev-q5', '开关Q5', 440)
  const busSelf = {
    tag: 'Line',
    uuid: 'bus-self-1',
    name: '旁路母线',
    position: [540, 60],
    points: [
      [0, 0],
      [120, 0],
      [120, 80]
    ],
    style: { strokeStyle: '#1B68D7', lineWidth: 6 },
    userData: { role: 'busbar' }
  }
  const junc4 = {
    tag: 'Img',
    uuid: 'junc-4way',
    name: '连接点',
    position: [180, 180],
    offset: [0, 0],
    size: [12, 12],
    src: JUNCTION_SRC,
    userData: { junction: true, portSize: [12, 12], ellipseData: [{ x: 6, y: 6 }] }
  }

  const wireTestDoc = {
    schemaVersion: 2,
    project: emptyProject('T接悬空与自环测试'),
    children: [
      devA,
      devB,
      devC,
      devSelf,
      busSelf,
      junc4,
      {
        tag: 'Line',
        uuid: 'w-ja',
        points: [
          [70, 105],
          [186, 186]
        ],
        style: { strokeStyle: '#1E293B', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'dev-a', portIndex: 0 },
            end: { targetId: 'junc-4way', portIndex: 0 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'w-jb',
        points: [
          [190, 105],
          [186, 186]
        ],
        style: { strokeStyle: '#1E293B', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'dev-b', portIndex: 0 },
            end: { targetId: 'junc-4way', portIndex: 0 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'w-jc',
        points: [
          [310, 105],
          [186, 186]
        ],
        style: { strokeStyle: '#1E293B', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'dev-c', portIndex: 0 },
            end: { targetId: 'junc-4way', portIndex: 0 }
          }
        }
      },
      // 第 4 根从连接点引出但另一端悬空
      {
        tag: 'Line',
        uuid: 'w-jdangling',
        name: '预留分支线',
        points: [
          [186, 186],
          [186, 260]
        ],
        style: { strokeStyle: '#C64626', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'junc-4way', portIndex: 0 }
          }
        }
      },
      // Minor-2(a)：设备同一端口首尾自连（开关Q5 P1 <-> 开关Q5 P1）
      {
        tag: 'Line',
        uuid: 'w-dev-self-loop',
        points: [
          [450, 105],
          [490, 105],
          [490, 130],
          [450, 105]
        ],
        style: { strokeStyle: '#1E293B', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'dev-q5', portIndex: 0 },
            end: { targetId: 'dev-q5', portIndex: 0 }
          }
        }
      },
      // Minor-2(b)：母线跨段短接（旁路母线 第0段 <-> 旁路母线 第1段）
      {
        tag: 'Line',
        uuid: 'w-bus-self-jumper',
        points: [
          [580, 60],
          [660, 100]
        ],
        style: { strokeStyle: '#1B68D7', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'bus-self-1', segmentIndex: 0, ratio: 0.3 },
            end: { targetId: 'bus-self-1', segmentIndex: 1, ratio: 0.5 }
          }
        }
      }
    ]
  }

  const wl = extractDrawingWirelist(wireTestDoc)
  assert.equal(wl.netCount, 3, '4 线 T 接簇 + Q5 自环 + 母线跨段短接应为 3 个独立网络')
  assert.equal(wl.openEndedCount, 1, '4 线 T 接簇中的第 4 根悬空支路必须计入 openEndedCount')

  const teeDanglingOpenRow = wl.rows.find(r => r.openEnded)
  assert.ok(teeDanglingOpenRow, '必须生成供 UI 渲染未连接（悬空）徽标的悬空记录')
  assert.equal(teeDanglingOpenRow.toDevice, OPEN_ENDED_TERMINAL_LABEL)
  assert.match(teeDanglingOpenRow.remark, /含 1 个悬空端/)

  const teeBranchRows = wl.rows.filter(r => r.netId === teeDanglingOpenRow.netId)
  assert.equal(teeBranchRows.length, 3, '同一 T 接网络应包含 2 条已接分支 + 1 条悬空支路')
  assert.ok(teeBranchRows.every(r => r.remark.includes('含 1 个悬空端')))

  const devLoopRow = wl.rows.find(r => r.fromDevice === '开关Q5' && r.toDevice === '开关Q5')
  assert.ok(devLoopRow)
  assert.equal(devLoopRow.remark, '同端口自环（请检查接线）')

  const busLoopRow = wl.rows.find(r => r.fromDevice === '旁路母线' && r.toDevice === '旁路母线')
  assert.ok(busLoopRow)
  assert.equal(busLoopRow.remark, '同母线跨段短接')
})
