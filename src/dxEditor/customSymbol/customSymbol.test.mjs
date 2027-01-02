import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let Box, Ellipse, Group, Img, Line, Matrix3, Rect, Text, Vector2
let getPortWorldPoint, getPortWorldDirection, getPortWorldAngle, portDirToAngle, syncWireConnections
let resolveCanvasThemeProfile, rewriteSvgForTheme, rewriteSvgDataUri, contrastRatio
let checkImage, normalizeDocument, assertAppend, emptyProject, ImportDiagnosticError
let schemaMod, bakeMod, storeMod

function createMemoryStorage(options = {}) {
  const map = new Map()
  let failSet = false
  let failCorruptBackup = Boolean(options.failCorruptBackup)
  return {
    map,
    setQuotaExceeded(flag) {
      failSet = Boolean(flag)
    },
    setFailCorruptBackup(flag) {
      failCorruptBackup = Boolean(flag)
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      if (failCorruptBackup && key.includes('corrupt')) {
        const err = new Error('QuotaExceededError: corrupt backup failed')
        err.name = 'QuotaExceededError'
        err.code = 22
        throw err
      }
      if (failSet) {
        const err = new Error('Setting the value exceeded the quota')
        err.name = 'QuotaExceededError'
        err.code = 22
        throw err
      }
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    }
  }
}

before(async () => {
  const defaultStorage = createMemoryStorage()
  globalThis.localStorage = defaultStorage
  globalThis.window = { localStorage: defaultStorage }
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
    naturalWidth = 64
    naturalHeight = 64
    onload = null
    onerror = null
    removeAttribute(name) {
      if (name === 'src') this.src = ''
    }
  }

  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return `\0test-style:${id}.js` },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({
    Box,
    Ellipse,
    Group,
    Img,
    Line,
    Matrix3,
    Rect,
    Text,
    Vector2
  } = await vite.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({
    getPortWorldPoint,
    getPortWorldDirection,
    getPortWorldAngle,
    portDirToAngle,
    syncWireConnections
  } = await vite.ssrLoadModule('/src/dxEditor/wireConnections.ts'))
  ;({
    resolveCanvasThemeProfile,
    rewriteSvgForTheme,
    rewriteSvgDataUri,
    contrastRatio
  } = await vite.ssrLoadModule('/src/dxEditor/canvasThemeAdapter.ts'))
  ;({
    checkImage,
    normalizeDocument,
    assertAppend
  } = await vite.ssrLoadModule('/src/monitor/document.ts'))
  ;({ emptyProject } = await vite.ssrLoadModule('/src/monitor/model.ts'))
  ;({ ImportDiagnosticError } = await vite.ssrLoadModule('/src/monitor/importDiagnostics.ts'))
  schemaMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/schema.ts')
  bakeMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/bakeSvg.ts')
  storeMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/store.ts')
})

after(async () => {
  await vite?.close()
})

const SAMPLE_VECTOR_ICON =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" fill="none" width="40" height="40" viewBox="0 0 40 40">' +
      '<defs><clipPath id="master_svg0_31_678"><rect x="0" y="0" width="40" height="40"/></clipPath></defs>' +
      '<g clip-path="url(#master_svg0_31_678)"><circle cx="20" cy="20" r="14" stroke="#A00100" stroke-width="2"/></g>' +
    '</svg>'
  )

const TINY_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

function makeValidSymbolDef(overrides = {}) {
  return {
    id: 'sym-valve-01',
    name: '电动调节阀',
    category: '热力阀门',
    keywords: ['阀门', 'FM', 'valve'],
    baseSize: [80, 60],
    svgSrc:
      'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60" viewBox="0 0 80 60">' +
          '<rect x="1" y="1" width="78" height="58" data-fill-role="surface" fill="#ffffff" stroke="#1e293b" stroke-width="2"/>' +
          '<path d="M10 15 L70 45 L70 15 L10 45 Z" fill="none" stroke="#1e293b" stroke-width="2"/>' +
        '</svg>'
      ),
    ports: [
      { rx: 0, ry: 0.5, name: '进水', dir: 'left' },
      { rx: 1, ry: 0.5, name: '出水', dir: 'right' },
      { rx: 0.5, ry: 0, name: '控制端', dir: 'up' }
    ],
    updatedAt: 1735550000000,
    ...overrides
  }
}

test('1.1 沙箱合规与复合选区烘焙：含 Line/白底Rect/表格Rect/Ellipse/引号字体Text/Box/旋转镜像Group 的产物 100% 通过 checkImage 与 normalizeDocument', () => {
  const { bakeSelectionToSvg } = bakeMod
  const { instantiateCustomSymbol, extractProjectCustomSymbols } = schemaMod

  // 1) 白底圆角矩形（带阴影属性，烘焙器必须自动丢弃阴影，绝不产出 <filter>）
  const whiteCard = new Rect({
    position: [100, 80],
    width: 180,
    height: 110,
    cornerRadius: 8,
    style: {
      fillStyle: '#ffffff',
      strokeStyle: '#1e293b',
      lineWidth: 2,
      shadowColor: 'rgba(0,0,0,0.25)',
      shadowBlur: 8
    }
  })

  // 2) 手绘折线与手绘圆弧 Line
  const handArc = new Line({
    position: [110, 95],
    points: [[0, 10], [30, 0], [60, 10]],
    style: { strokeStyle: '#254F82', lineWidth: 2, lineCap: 'round' },
    userData: { role: 'drawing', pathKind: 'arc' }
  })

  // 3) 表格 Rect（含特殊字符与默认带引号字体栈）
  const tableRect = new Rect({
    position: [110, 120],
    width: 160,
    height: 52,
    style: { fillStyle: '#f8fafc', strokeStyle: '#334155', lineWidth: 1 },
    userData: {
      table: {
        header: true,
        color: '#1e293b',
        fontSize: 12,
        cells: [
          ['参数 & 项', '阈值 <kV>'],
          ['U@1 //A', '/*10.5*/']
        ]
      }
    }
  })

  // 4) 整椭圆与扇形 Ellipse
  const fullEllipse = new Ellipse({
    position: [240, 100],
    width: 24,
    height: 16,
    style: { fillStyle: '#0ea5e9', strokeStyle: '#1e293b', lineWidth: 1.5 }
  })
  const pieEllipse = new Ellipse({
    position: [266, 100],
    width: 16,
    height: 16,
    startAngle: 0,
    endAngle: 135,
    style: { fillStyle: '#f59e0b', strokeStyle: '#1e293b', lineWidth: 1 }
  })

  // 5) 含双引号/单引号字体栈与易触发 UNSAFE_SVG 特殊字符的多行 Text
  const trickyText = new Text({
    position: [190, 96],
    offset: [4, -2],
    text: 'QF-01 & <10kV>\n@bus //1 /*2*/ on1=0 url(a) http:8',
    style: {
      fillStyle: '#1e293b',
      fontSize: 13,
      fontWeight: 600,
      fontFamily: '"JetBrains Mono", \'PingFang SC\', sans-serif',
      textAlign: 'center',
      textBaseline: 'middle'
    }
  })

  // 6) Box 标签容器
  const badgeBox = new Box({
    position: [310, 105],
    padding: [10, 6],
    cornerRadius: 4,
    style: { fillStyle: '#ffffff', strokeStyle: '#1767dd', lineWidth: 1.5 }
  })
  badgeBox.add(new Text({ text: 'GIS', style: { fillStyle: '#1767dd', fontSize: 12 } }))

  // 7) 旋转 90° + 水平镜像 Group，内含两个同名 clipPath 的纯矢量 SVG Img 与子直线
  const rotatedMirrorGroup = new Group({
    position: [330, 155],
    rotate: Math.PI / 2,
    scale: [-1, 1]
  })
  rotatedMirrorGroup.add(
    new Img({
      position: [-20, -20],
      size: [36, 36],
      offset: [0, 0],
      src: SAMPLE_VECTOR_ICON
    }),
    new Img({
      position: [24, -20],
      size: [36, 36],
      offset: [0, 0],
      src: SAMPLE_VECTOR_ICON
    }),
    new Line({
      points: [[-20, 0], [50, 0]],
      style: { strokeStyle: '#1e293b', lineWidth: 2 },
      userData: { role: 'drawing', pathKind: 'straight' }
    })
  )

  const baked = bakeSelectionToSvg([
    whiteCard,
    handArc,
    tableRect,
    fullEllipse,
    pieEllipse,
    trickyText,
    badgeBox,
    rotatedMirrorGroup
  ])

  assert.equal(baked.ok, true, baked.ok ? '' : baked.message)
  assert.ok(baked.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="'))
  assert.equal(baked.svg.includes('<?xml'), false, '严禁包含 <?xml> 声明')
  assert.equal(baked.svg.includes('<metadata'), false, '严禁包含 <metadata>')
  assert.equal(baked.svg.includes('<filter'), false, '严禁包含 <filter>')
  assert.equal(baked.svg.includes('<image'), false, '严禁包含 <image>')
  assert.equal(baked.svg.includes('&'), false, '严禁包含任何 & 实体字符以契合 validateImage 正则')
  assert.ok(baked.svg.includes('data-fill-role="surface"'), '实心底框必须标记 data-fill-role="surface"')
  // 两个同名 clipPath ID 必须被隔离为不同前缀
  assert.ok(baked.svg.includes('id="dxe1_master_svg0_31_678"'))
  assert.ok(baked.svg.includes('id="dxe2_master_svg0_31_678"'))

  // 100% 通过现有未放宽的 checkImage()
  assert.doesNotThrow(() => checkImage(baked.svgSrc))

  // 实例化为方案 A 自包含标准 Img，并通过 normalizeDocument 与 assertAppend
  const def = makeValidSymbolDef({
    id: 'sym-composite-01',
    name: '复合开关柜',
    baseSize: baked.baseSize,
    svgSrc: baked.svgSrc,
    ports: [
      { rx: 0.5, ry: 0, name: '母线侧', dir: 'up' },
      { rx: 0.5, ry: 1, name: '馈线侧', dir: 'down' }
    ]
  })
  const inst1 = instantiateCustomSymbol(def, [200, 300])
  const inst2 = instantiateCustomSymbol(def, [480, 300])

  assert.deepEqual(inst1.hoverStyle, {})
  assert.deepEqual(inst1.selectStyle, {})
  assert.equal(inst1.userData.symbolId, 'sym-composite-01')
  assert.deepEqual(inst1.userData.portSize, baked.baseSize)
  assert.equal(inst1.userData.ellipseData.length, 2)
  assert.equal(inst1.userData.ellipseData[0].name, '母线侧')
  assert.equal(inst1.userData.ellipseData[0].dir, 'up')

  const baseDoc = {
    schemaVersion: 2,
    project: emptyProject('自定义图元合规验证'),
    children: []
  }
  assert.doesNotThrow(() => assertAppend(baseDoc, [inst1.toJSON(), inst2.toJSON()]))

  const normalized = normalizeDocument({
    ...baseDoc,
    children: [inst1.toJSON(), inst2.toJSON()]
  })
  assert.equal(normalized.children.length, 2)
  assert.equal(normalized.children[0].userData.symbolId, 'sym-composite-01')
  assert.equal(normalized.children[0].userData.ellipseData[0].dir, 'up')

  // extractProjectCustomSymbols 扫描画布提取当前工程自定义图元并按 symbolId 去重
  const sceneGroup = new Group()
  sceneGroup.add(inst1, inst2)
  const extractedFromGroup = extractProjectCustomSymbols(sceneGroup)
  const extractedFromDoc = extractProjectCustomSymbols(normalized)
  assert.equal(extractedFromGroup.length, 1)
  assert.equal(extractedFromDoc.length, 1)
  assert.equal(extractedFromGroup[0].id, 'sym-composite-01')
  assert.equal(extractedFromGroup[0].name, '复合开关柜')
  assert.deepEqual(extractedFromGroup[0].ports, def.ports)
})

test('1.2 选区准入清洗边界：自动剥离导线/连接点/业务绑定并精确计数，明确拒绝空选区、位图与嵌套自定义图元', () => {
  const { inspectSelectionForSymbol, bakeSelectionToSvg } = bakeMod
  const { instantiateCustomSymbol } = schemaMod

  // 1) 空选区拒绝
  const emptyRes = inspectSelectionForSymbol([])
  assert.equal(emptyRes.ok, false)
  assert.equal(emptyRes.code, 'EMPTY_SELECTION')

  // 2) 混入 2 根导线 + 1 个连接点 + 3 项业务绑定（entityId + 2 条 bindings），自动剥离不篡改原组
  const boundRect = new Rect({
    position: [50, 60],
    width: 80,
    height: 40,
    style: { fillStyle: '#ffffff', strokeStyle: '#1e293b', lineWidth: 2 },
    userData: {
      entityId: 'ent-qf-01',
      bindings: [
        { pointId: 'pt-1', effect: 'color', when: 'on', threshold: 0, activeColor: '#008879', inactiveColor: '#8193A7', speed: 1, prefix: '', reverse: false },
        { pointId: 'pt-2', effect: 'blink', when: 'alarm', threshold: 10, activeColor: '#CE5B18', inactiveColor: '#8193A7', speed: 1, prefix: '', reverse: false }
      ]
    }
  })
  const wireTop = new Line({
    uuid: 'wire-1',
    name: '导线',
    points: [[0, 0], [100, 0]],
    style: { strokeStyle: '#254F82', lineWidth: 2 },
    userData: { role: 'wire', connections: { start: { targetId: 'dev-a', portIndex: 0 } } }
  })
  const junctionDot = new Img({
    uuid: 'junc-1',
    name: '连接点',
    size: [12, 12],
    src: SAMPLE_VECTOR_ICON,
    userData: { junction: true, ellipseData: [{ x: 6, y: 6 }], portSize: [12, 12] }
  })
  const mixedGroup = new Group({ position: [10, 10] })
  const innerWire = new Line({
    uuid: 'wire-2',
    points: [[0, 0], [40, 40]],
    style: { strokeStyle: '#254F82', lineWidth: 2 },
    userData: { role: 'wire', connections: {} }
  })
  const innerCircle = new Ellipse({
    position: [40, 20],
    width: 20,
    height: 20,
    style: { strokeStyle: '#1e293b', lineWidth: 2 }
  })
  mixedGroup.add(innerWire, innerCircle)

  const mixedInspect = inspectSelectionForSymbol([boundRect, wireTop, junctionDot, mixedGroup])
  assert.equal(mixedInspect.ok, true)
  assert.equal(mixedInspect.strippedWires, 2)
  assert.equal(mixedInspect.strippedJunctions, 1)
  assert.equal(mixedInspect.strippedBindings, 3)
  assert.equal(mixedGroup.children.length, 2, '只读检查严禁篡改画布原 Group 子节点')

  const mixedBaked = bakeSelectionToSvg([boundRect, wireTop, junctionDot, mixedGroup])
  assert.equal(mixedBaked.ok, true)
  assert.equal(mixedBaked.strippedWires, 2)
  assert.equal(mixedBaked.strippedJunctions, 1)
  assert.equal(mixedBaked.strippedBindings, 3)
  assert.equal(mixedBaked.svg.includes('ent-qf-01'), false, '设备实体 ID 绝不可带入模板 SVG')
  assert.equal(mixedBaked.svg.includes('pt-1'), false, '测点绑定绝不可带入模板 SVG')
  // 剥离了起点在 (0,0) 的 wireTop 后，包围盒原点应紧贴 boundRect/innerCircle，而非被导线拉到 (0,0)
  assert.deepEqual(mixedBaked.worldOrigin, [39, 19])

  // 3) 仅选导线和连接点（剥离后剩 0 个可绘制矢量图元） -> 拒绝
  const onlyWireAndJunc = inspectSelectionForSymbol([wireTop, junctionDot])
  assert.equal(onlyWireAndJunc.ok, false)
  assert.equal(onlyWireAndJunc.code, 'NO_DRAWABLE_SHAPES')
  assert.equal(onlyWireAndJunc.strippedWires, 1)
  assert.equal(onlyWireAndJunc.strippedJunctions, 1)

  // 4) 含位图 Img（顶层及嵌套在 Group 内） -> 拒绝
  const bitmapImg = new Img({ name: '现场照片', src: TINY_PNG_DATA_URI, size: [60, 40] })
  const bitmapRes = inspectSelectionForSymbol([boundRect, bitmapImg])
  assert.equal(bitmapRes.ok, false)
  assert.equal(bitmapRes.code, 'BITMAP_NOT_ALLOWED')

  const groupWithBitmap = new Group()
  groupWithBitmap.add(bitmapImg.clone())
  assert.equal(inspectSelectionForSymbol([groupWithBitmap]).code, 'BITMAP_NOT_ALLOWED')

  // 5) 含已有自定义图元（v1 禁嵌套，顶层及嵌套在 Group 内） -> 拒绝
  const existingCustom = instantiateCustomSymbol(makeValidSymbolDef(), [0, 0])
  const nestedRes = inspectSelectionForSymbol([boundRect, existingCustom])
  assert.equal(nestedRes.ok, false)
  assert.equal(nestedRes.code, 'NESTED_CUSTOM_SYMBOL')

  const groupWithCustom = new Group()
  groupWithCustom.add(existingCustom.clone())
  assert.equal(inspectSelectionForSymbol([groupWithCustom]).code, 'NESTED_CUSTOM_SYMBOL')

  // 6) 超大几何尺寸 (> 4096px) -> 拒绝
  const hugeRect = new Rect({ width: 5000, height: 40, style: { fillStyle: '#ffffff' } })
  const hugeRes = bakeSelectionToSvg([hugeRect])
  assert.equal(hugeRes.ok, false)
  assert.equal(hugeRes.code, 'SIZE_OUT_OF_RANGE')
})

test('1.3 恶意图元包沙箱拦截：<script>/onload=/外链href/__proto__/超2MB/位图伪装/非法方向/NaN坐标/过密端口 均抛结构化错且原库分毫无损', () => {
  const {
    MAX_PACK_BYTES,
    parseCustomSymbolPack,
    validateCustomSymbolDef
  } = schemaMod
  const {
    CUSTOM_SYMBOLS_STORAGE_KEY,
    upsertCustomSymbol,
    importCustomSymbolPack,
    listCustomSymbols
  } = storeMod

  const storage = createMemoryStorage()
  const seed = makeValidSymbolDef({ id: 'sym-seed', name: '基准阀门' })
  assert.equal(upsertCustomSymbol(seed, { storage }).ok, true)
  const snapshotBefore = storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY)
  assert.ok(snapshotBefore)

  const wrapPack = symbolObj => JSON.stringify({
    format: 'dx-custom-symbols',
    version: 1,
    symbols: [symbolObj]
  })

  const maliciousPacks = [
    [
      '<script> 脚本注入',
      wrapPack(makeValidSymbolDef({
        id: 'evil-script',
        svgSrc: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
      })),
      'UNSAFE_SVG'
    ],
    [
      'onload= 事件处理器注入',
      wrapPack(makeValidSymbolDef({
        id: 'evil-onload',
        svgSrc: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>')
      })),
      'UNSAFE_SVG'
    ],
    [
      '外链 href / <image> 注入',
      wrapPack(makeValidSymbolDef({
        id: 'evil-href',
        svgSrc: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/track.png" width="10" height="10"/></svg>')
      })),
      'UNSAFE_SVG'
    ],
    [
      'CSS url(https://...) 外链泄露',
      wrapPack(makeValidSymbolDef({
        id: 'evil-css-url',
        svgSrc: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="url(https://evil.example/x)"/></svg>')
      })),
      'UNSAFE_SVG'
    ],
    [
      '__proto__ 原型链污染键',
      '{"format":"dx-custom-symbols","version":1,"__proto__":{"polluted":true},"symbols":[]}',
      'UNSAFE_KEY'
    ],
    [
      '图元对象内 constructor 保留字段注入',
      `{"format":"dx-custom-symbols","version":1,"symbols":[${JSON.stringify(makeValidSymbolDef()).slice(0, -1)},"constructor":{"bad":1}}]}`,
      'UNSAFE_KEY'
    ],
    [
      '超过 2MB 图元包 DoS',
      '{"format":"dx-custom-symbols","version":1,"symbols":[],"pad":"' + 'a'.repeat(MAX_PACK_BYTES + 32) + '"}',
      'PACK_TOO_LARGE'
    ],
    [
      'PNG 位图伪装为 svgSrc',
      wrapPack(makeValidSymbolDef({ id: 'evil-png', svgSrc: TINY_PNG_DATA_URI })),
      'BITMAP_DISGUISE'
    ],
    [
      '非法端口出线方向 dir',
      wrapPack(makeValidSymbolDef({
        id: 'evil-dir',
        ports: [{ rx: 0.5, ry: 0, dir: 'north-east' }]
      })),
      'INVALID_PORT_DIR'
    ],
    [
      '越界归一化端口坐标',
      wrapPack(makeValidSymbolDef({
        id: 'evil-coord',
        ports: [{ rx: 1.25, ry: -0.1, dir: 'up' }]
      })),
      'INVALID_PORT_COORD'
    ],
    [
      '过密重合端口 (< 6px)',
      wrapPack(makeValidSymbolDef({
        id: 'evil-close-ports',
        baseSize: [100, 100],
        ports: [
          { rx: 0.5, ry: 0.5, dir: 'up' },
          { rx: 0.53, ry: 0.53, dir: 'down' } // 距离 4.24px < 6px
        ]
      })),
      'PORTS_TOO_CLOSE'
    ]
  ]

  for (const [label, rawPack, expectedCode] of maliciousPacks) {
    assert.throws(
      () => parseCustomSymbolPack(rawPack),
      err => {
        assert.ok(err instanceof ImportDiagnosticError, `${label} 应抛出 ImportDiagnosticError`)
        assert.ok(
          err.issues.some(issue => issue.code === expectedCode),
          `${label} 期望错误码 ${expectedCode}，实际为 ${JSON.stringify(err.issues)}`
        )
        return true
      }
    )

    const importRes = importCustomSymbolPack(rawPack, 'overwrite', storage)
    assert.equal(importRes.ok, false, `${label} 导入必须失败`)
    assert.equal(importRes.imported, 0)
    assert.equal(importRes.overwritten, 0)
    assert.ok(importRes.failed >= 1)
    assert.ok(importRes.issues.some(issue => issue.code === expectedCode))
    assert.equal(({}).polluted, undefined, '全局 Object.prototype 绝不能被污染')
    assert.equal(storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY), snapshotBefore, `${label} 失败后原库必须字节级分毫无损`)
  }

  // 直接向 validateCustomSymbolDef 与 document.ts normalizeDocument 喂内存 NaN / 控制字符端口名称
  assert.throws(
    () => validateCustomSymbolDef(makeValidSymbolDef({ ports: [{ rx: Number.NaN, ry: 0.5, dir: 'up' }] })),
    err => err instanceof ImportDiagnosticError && err.issues.some(i => i.code === 'INVALID_PORT_COORD')
  )
  assert.throws(
    () => validateCustomSymbolDef(makeValidSymbolDef({ ports: [{ rx: 0.5, ry: 0, name: '端口\u0007', dir: 'up' }] })),
    err => err instanceof ImportDiagnosticError && err.issues.some(i => i.code === 'INVALID_PORT_NAME')
  )
  assert.throws(
    () => normalizeDocument({
      schemaVersion: 2,
      project: emptyProject(),
      children: [{
        uuid: 'bad-port-img',
        tag: 'Img',
        name: '坏端口图元',
        position: [0, 0],
        scale: [1, 1],
        rotate: 0,
        index: 0,
        offset: [0, 0],
        size: [40, 40],
        src: SAMPLE_VECTOR_ICON,
        style: {},
        hoverStyle: {},
        selectStyle: {},
        userData: {
          symbolId: 'sym-1',
          portSize: [40, 40],
          ellipseData: [{ x: 20, y: 0, name: 'bad\u0000name', dir: 'invalid-dir' }]
        }
      }]
    }),
    err => err instanceof ImportDiagnosticError &&
      err.issues.some(i => i.code === 'INVALID_PORT_NAME') &&
      err.issues.some(i => i.code === 'INVALID_PORT_DIR')
  )

  assert.equal(listCustomSymbols(storage).length, 1)
  assert.equal(listCustomSymbols(storage)[0].name, '基准阀门')
})

test('2.1 双主题不隐身对比度单测：「白底 #ffffff 矩形 + 深色 #1e293b 文字」烘焙后在宣纸态与玄墨态下对比度均 >= 4.5:1', () => {
  const { bakeSelectionToSvg } = bakeMod

  const card = new Rect({
    position: [20, 30],
    width: 120,
    height: 56,
    style: { fillStyle: '#ffffff', strokeStyle: '#1e293b', lineWidth: 2 }
  })
  const title = new Text({
    position: [80, 58],
    text: '10kV 进线柜',
    style: {
      fillStyle: '#1e293b',
      fontSize: 14,
      fontWeight: 600,
      textAlign: 'center',
      textBaseline: 'middle'
    }
  })

  const baked = bakeSelectionToSvg([card, title])
  assert.equal(baked.ok, true)
  assert.match(baked.svg, /<rect[^>]*data-fill-role="surface"[^>]*fill="#ffffff"[^>]*stroke="#1e293b"/)
  assert.match(baked.svg, /<text[^>]*fill="#1e293b"/)

  const extractColors = svgText => {
    const rectTag = svgText.match(/<rect\b[^>]*data-fill-role="surface"[^>]*>/)?.[0]
    const textTag = svgText.match(/<text\b[^>]*>/)?.[0]
    assert.ok(rectTag, '应找到带 data-fill-role="surface" 的底框 <rect>')
    assert.ok(textTag, '应找到文字 <text>')
    const rectFill = rectTag.match(/\bfill="([^"]+)"/)?.[1]
    const rectStroke = rectTag.match(/\bstroke="([^"]+)"/)?.[1]
    const textFill = textTag.match(/\bfill="([^"]+)"/)?.[1]
    assert.ok(rectFill && rectStroke && textFill)
    return { rectFill, rectStroke, textFill }
  }

  for (const projectBg of ['#F6F9FD', '#0C1D31']) {
    // 白日宣纸态 (light)
    const lightProfile = resolveCanvasThemeProfile(projectBg, 'light', true)
    const lightSvg = rewriteSvgForTheme(baked.svg, lightProfile)
    const lightColors = extractColors(lightSvg)
    const lightContrast = contrastRatio(lightColors.textFill, lightColors.rectFill)
    const lightBorderContrast = contrastRatio(lightColors.rectStroke, lightProfile.canvasBg)
    assert.equal(lightColors.rectFill, '#FBF9F4', `宣纸态 (${projectBg}) 白底框应融入暖白宣纸卡`)
    assert.ok(
      lightContrast >= 4.5,
      `宣纸态 (${projectBg}) 文字 ${lightColors.textFill} vs 底框 ${lightColors.rectFill} 对比度 ${lightContrast.toFixed(2)} < 4.5`
    )
    assert.ok(lightBorderContrast >= 4.5)

    // 黑夜玄墨态 (dark)
    const darkProfile = resolveCanvasThemeProfile(projectBg, 'dark', true)
    const darkSvg = rewriteSvgForTheme(baked.svg, darkProfile)
    const darkColors = extractColors(darkSvg)
    const darkContrast = contrastRatio(darkColors.textFill, darkColors.rectFill)
    const darkBorderContrast = contrastRatio(darkColors.rectStroke, darkProfile.canvasBg)
    assert.equal(darkColors.rectFill, '#182927', `玄墨态 (${projectBg}) 白底框应映射为深黛卡`)
    assert.ok(
      darkContrast >= 4.5,
      `玄墨态 (${projectBg}) 文字 ${darkColors.textFill} vs 底框 ${darkColors.rectFill} 对比度 ${darkContrast.toFixed(2)} < 4.5`
    )
    assert.ok(darkBorderContrast >= 4.5)

    // Data URI 整链重写同样有效且仍可通过 checkImage
    const darkDataUri = rewriteSvgDataUri(baked.svgSrc, darkProfile)
    assert.notEqual(darkDataUri, baked.svgSrc)
    assert.doesNotThrow(() => checkImage(darkDataUri))
  }
})

test('3.1 端口 0 漂移与出线方向单测：非等比 size、旋转 90°/180°/270°、镜像 scale、旋转父 Group 与 JSON->normalizeDocument 往返误差 < 1e-6', () => {
  const { instantiateCustomSymbol } = schemaMod

  const def = makeValidSymbolDef({
    id: 'sym-geo-01',
    name: '四端变压器',
    baseSize: [80, 60],
    ports: [
      { rx: 0.5, ry: 0, name: '高压端', dir: 'up' },
      { rx: 1, ry: 0.5, name: '旁路端', dir: 'right' },
      { rx: 0.5, ry: 1, name: '低压端', dir: 'down' },
      { rx: 0, ry: 0.25, name: '中性点', dir: 'left' },
      { rx: 0.375, ry: 0.625, name: '测温孔' } // 无方向端口返回 undefined
    ]
  })

  const DIR_VEC = {
    up: [0, -1],
    right: [1, 0],
    down: [0, 1],
    left: [-1, 0]
  }

  function quantizeDir(wx, wy) {
    return Math.abs(wx) >= Math.abs(wy) ? (wx >= 0 ? 'right' : 'left') : (wy >= 0 ? 'down' : 'up')
  }

  // 用独立仿射矩阵手算端口世界坐标与微分射线出线方向真值
  function assertAllPortsMatchTruth(img, parentMat, label) {
    const localMat = new Matrix3()
      .scale(img.scale.x, img.scale.y)
      .rotate(img.rotate)
      .translate(img.position.x, img.position.y)
    const worldMat = parentMat ? parentMat.clone().multiply(localMat) : localMat
    const moMat = worldMat.clone().multiply(new Matrix3().makeTranslation(img.offset.x, img.offset.y))

    def.ports.forEach((p, idx) => {
      const lx = p.rx * img.size.x
      const ly = p.ry * img.size.y
      const truthPt = new Vector2(lx, ly).applyMatrix3(moMat)
      const actualPt = getPortWorldPoint(img, idx)
      assert.ok(actualPt, `${label} port[${idx}] 应返回有效世界坐标`)
      const err = Math.hypot(actualPt.x - truthPt.x, actualPt.y - truthPt.y)
      assert.ok(err < 1e-6, `${label} port[${idx}] 坐标漂移 ${err} >= 1e-6`)

      if (!p.dir) {
        assert.equal(getPortWorldDirection(img, idx), undefined)
        assert.equal(getPortWorldAngle(img, idx), undefined)
      } else {
        const [dx, dy] = DIR_VEC[p.dir]
        const tipLx = (p.rx + dx * 0.01) * img.size.x
        const tipLy = (p.ry + dy * 0.01) * img.size.y
        const tipPt = new Vector2(tipLx, tipLy).applyMatrix3(moMat)
        const expectedDir = quantizeDir(tipPt.x - truthPt.x, tipPt.y - truthPt.y)
        assert.equal(getPortWorldDirection(img, idx), expectedDir, `${label} port[${idx}] (${p.dir}) 方向不符`)
        assert.equal(getPortWorldAngle(img, idx), portDirToAngle(expectedDir))
      }
    })
  }

  // 1) 初始状态 + 非等比缩放 size
  const root = new Group()
  const symbol = instantiateCustomSymbol(def, [120, 180])
  root.add(symbol)
  assertAllPortsMatchTruth(symbol, null, '初始尺寸 [80,60]')

  for (const nextSize of [[160, 90], [44, 132], [200, 45]]) {
    symbol.size.set(nextSize[0], nextSize[1])
    symbol.computeBoundsBox()
    assertAllPortsMatchTruth(symbol, null, `非等比缩放 [${nextSize}]`)
  }

  // 2) 旋转 90° / 180° / 270°
  const expectedRotDirs = [
    [Math.PI / 2, ['right', 'down', 'left', 'up']],
    [Math.PI, ['down', 'left', 'up', 'right']],
    [(3 * Math.PI) / 2, ['left', 'up', 'right', 'down']]
  ]
  for (const [rad, expectedDirs] of expectedRotDirs) {
    symbol.rotate = rad
    symbol.scale.set(1, 1)
    assertAllPortsMatchTruth(symbol, null, `旋转 ${(rad * 180) / Math.PI}°`)
    assert.deepEqual(
      [0, 1, 2, 3].map(i => getPortWorldDirection(symbol, i)),
      expectedDirs
    )
  }

  // 3) 水平镜像 scale=[-1,1]、垂直镜像 scale=[1,-1]、双轴镜像 scale=[-1,-1] 与「旋转90° + 镜像」
  const mirrorCases = [
    [0, [-1, 1], ['up', 'left', 'down', 'right']],
    [0, [1, -1], ['down', 'right', 'up', 'left']],
    [0, [-1, -1], ['down', 'left', 'up', 'right']],
    [Math.PI / 2, [-1, 1], ['right', 'up', 'left', 'down']],
    [Math.PI / 2, [1, -1], ['left', 'down', 'right', 'up']]
  ]
  for (const [rad, sc, expectedDirs] of mirrorCases) {
    symbol.rotate = rad
    symbol.scale.set(sc[0], sc[1])
    assertAllPortsMatchTruth(symbol, null, `rotate=${rad} scale=[${sc}]`)
    assert.deepEqual(
      [0, 1, 2, 3].map(i => getPortWorldDirection(symbol, i)),
      expectedDirs
    )
  }

  // 4) 嵌套进旋转 + 镜像 + 缩放父 Group，并接入真实导线跟随与 JSON -> normalizeDocument 往返
  const outerGroup = new Group({
    uuid: 'grp-outer',
    position: [300, 240],
    rotate: Math.PI / 2,
    scale: [-1, 1.5]
  })
  const nestedSymbol = instantiateCustomSymbol(def, [40, -30])
  nestedSymbol.size.set(120, 90)
  nestedSymbol.rotate = Math.PI / 2
  nestedSymbol.scale.set(1, -1)
  outerGroup.add(nestedSymbol)

  const connectedWire = new Line({
    uuid: 'wire-follow',
    name: '导线',
    points: [[0, 0], [500, 500]],
    style: { strokeStyle: '#254F82', lineWidth: 2 },
    userData: {
      role: 'wire',
      connections: {
        start: { targetId: nestedSymbol.uuid, portIndex: 0 },
        end: { targetId: nestedSymbol.uuid, portIndex: 3 }
      }
    }
  })
  const stage = new Group()
  stage.add(outerGroup, connectedWire)

  assertAllPortsMatchTruth(nestedSymbol, outerGroup.worldMatrix, '嵌套旋转镜像父 Group')
  syncWireConnections(stage)
  const p0 = getPortWorldPoint(nestedSymbol, 0)
  const p3 = getPortWorldPoint(nestedSymbol, 3)
  assert.ok(Math.hypot(connectedWire.pointAt(0).x - p0.x, connectedWire.pointAt(0).y - p0.y) < 1e-6)
  assert.ok(Math.hypot(connectedWire.pointAt(1).x - p3.x, connectedWire.pointAt(1).y - p3.y) < 1e-6)

  // JSON.stringify -> JSON.parse -> normalizeDocument 往返无损验证
  const rawJson = JSON.stringify({
    schemaVersion: 2,
    project: emptyProject('几何往返测试'),
    children: stage.children.map(ch => ch.toJSON())
  })
  const roundTrippedDoc = normalizeDocument(JSON.parse(rawJson))
  const rebuiltGroup = Group.one(roundTrippedDoc.children[0])
  const rebuiltSymbol = rebuiltGroup.children[0]
  assert.equal(rebuiltSymbol.userData.symbolId, 'sym-geo-01')
  assert.deepEqual(rebuiltSymbol.userData.portSize, [80, 60])
  assert.deepEqual(rebuiltSymbol.userData.ellipseData, nestedSymbol.userData.ellipseData)

  for (let i = 0; i < def.ports.length; i++) {
    const beforePt = getPortWorldPoint(nestedSymbol, i)
    const afterPt = getPortWorldPoint(rebuiltSymbol, i)
    assert.ok(Math.hypot(beforePt.x - afterPt.x, beforePt.y - afterPt.y) < 1e-6)
    assert.equal(getPortWorldDirection(rebuiltSymbol, i), getPortWorldDirection(nestedSymbol, i))
    assert.equal(getPortWorldAngle(rebuiltSymbol, i), getPortWorldAngle(nestedSymbol, i))
  }
})

test('4.1 存储损坏恢复、重名冲突三策略（skip/keepBoth/overwrite）与 QuotaExceededError/容量上限无损防护', () => {
  const {
    CUSTOM_SYMBOLS_STORAGE_KEY,
    CUSTOM_SYMBOLS_CORRUPT_KEY,
    loadCustomSymbolLibrary,
    listCustomSymbols,
    hasDuplicateSymbolName,
    upsertCustomSymbol,
    removeCustomSymbol,
    serializeCustomSymbolPack,
    importCustomSymbolPack,
    subscribeCustomSymbols
  } = storeMod
  const { MAX_CUSTOM_SYMBOLS } = schemaMod

  // 1) 注入截断坏 JSON：自动备份原始串至 corrupt 键并回退空库 + recoveredFromCorrupt=true
  const storage = createMemoryStorage()
  const truncatedJson = '{"format":"dx-custom-symbols","version":1,"symbols":[{"id":"broken-1","name":"截断'
  storage.setItem(CUSTOM_SYMBOLS_STORAGE_KEY, truncatedJson)

  const recovered = loadCustomSymbolLibrary(storage)
  assert.equal(recovered.recoveredFromCorrupt, true)
  assert.deepEqual(recovered.symbols, [])
  assert.equal(storage.getItem(CUSTOM_SYMBOLS_CORRUPT_KEY), truncatedJson)

  // 即使备份 corrupt 键也遭遇配额满异常，仍不崩溃并安全回退空库
  const fullCorruptStorage = createMemoryStorage({ failCorruptBackup: true })
  fullCorruptStorage.map.set(CUSTOM_SYMBOLS_STORAGE_KEY, '{bad-json')
  const recoveredUnderQuota = loadCustomSymbolLibrary(fullCorruptStorage)
  assert.equal(recoveredUnderQuota.recoveredFromCorrupt, true)
  assert.deepEqual(recoveredUnderQuota.symbols, [])

  // 2) 增/改/删、订阅通知与重名冲突策略 skip / keepBoth / overwrite
  let changeEvents = 0
  const unsubscribe = subscribeCustomSymbols(() => { changeEvents++ })

  const valveV1 = makeValidSymbolDef({ id: 'sym-v1', name: '阀门', baseSize: [60, 40], updatedAt: 100 })
  const addRes = upsertCustomSymbol(valveV1, { storage })
  assert.equal(addRes.ok, true)
  assert.equal(addRes.action, 'added')
  assert.equal(changeEvents, 1)
  assert.equal(hasDuplicateSymbolName('阀门', { storage }), true)
  assert.equal(hasDuplicateSymbolName('阀门', { excludeId: 'sym-v1', storage }), false)

  // 未指定策略时重名明确返回 DUPLICATE_NAME 且不改动原库
  const valveV2 = makeValidSymbolDef({ id: 'sym-v2', name: '阀门', baseSize: [90, 50], updatedAt: 200 })
  const dupReject = upsertCustomSymbol(valveV2, { storage })
  assert.equal(dupReject.ok, false)
  assert.equal(dupReject.code, 'DUPLICATE_NAME')
  assert.equal(listCustomSymbols(storage).length, 1)
  assert.deepEqual(listCustomSymbols(storage)[0].baseSize, [60, 40])

  // skip：跳过重名项，保持原库 v1 不变
  const skipRes = upsertCustomSymbol(valveV2, { strategy: 'skip', storage })
  assert.equal(skipRes.ok, true)
  assert.equal(skipRes.action, 'skipped')
  assert.equal(listCustomSymbols(storage).length, 1)
  assert.deepEqual(listCustomSymbols(storage)[0].baseSize, [60, 40])

  // keepBoth：自动后缀「阀门 (2)」「阀门 (3)」+ 分配全新唯一 ID
  const keepRes2 = upsertCustomSymbol(valveV2, { strategy: 'keepBoth', storage })
  assert.equal(keepRes2.ok, true)
  assert.equal(keepRes2.action, 'added')
  assert.equal(keepRes2.symbol.name, '阀门 (2)')
  assert.notEqual(keepRes2.symbol.id, 'sym-v1')
  assert.notEqual(keepRes2.symbol.id, 'sym-v2')

  const keepRes3 = upsertCustomSymbol(valveV2, { strategy: 'keepBoth', storage })
  assert.equal(keepRes3.ok, true)
  assert.equal(keepRes3.symbol.name, '阀门 (3)')
  assert.notEqual(keepRes3.symbol.id, keepRes2.symbol.id)
  assert.equal(listCustomSymbols(storage).length, 3)

  // overwrite：精确覆盖「阀门」为新尺寸 [100, 70]，不影响「阀门 (2)」「阀门 (3)」
  const valveV4 = makeValidSymbolDef({ id: 'sym-v4', name: '阀门', baseSize: [100, 70], updatedAt: 400 })
  const overwriteRes = upsertCustomSymbol(valveV4, { strategy: 'overwrite', storage })
  assert.equal(overwriteRes.ok, true)
  assert.equal(overwriteRes.action, 'overwritten')
  assert.equal(listCustomSymbols(storage).length, 3)
  assert.deepEqual(listCustomSymbols(storage)[0].baseSize, [100, 70])
  assert.equal(listCustomSymbols(storage)[0].id, 'sym-v4')
  assert.equal(listCustomSymbols(storage)[1].name, '阀门 (2)')
  assert.equal(listCustomSymbols(storage)[2].name, '阀门 (3)')

  // 图元包批量导出与导入三策略验证
  const incomingPack = serializeCustomSymbolPack([
    makeValidSymbolDef({ id: 'pack-1', name: '阀门', baseSize: [120, 80], updatedAt: 500 }),
    makeValidSymbolDef({ id: 'pack-2', name: '离心泵', baseSize: [70, 70], updatedAt: 500 })
  ])

  const packSkip = importCustomSymbolPack(incomingPack, 'skip', storage)
  assert.equal(packSkip.ok, true)
  assert.equal(packSkip.imported, 1) // 仅离心泵入库
  assert.equal(packSkip.skipped, 1) // 阀门被跳过
  assert.equal(packSkip.overwritten, 0)
  assert.deepEqual(listCustomSymbols(storage)[0].baseSize, [100, 70])

  const packKeep = importCustomSymbolPack(incomingPack, 'keepBoth', storage)
  assert.equal(packKeep.ok, true)
  assert.equal(packKeep.imported, 2) // 生成「阀门 (4)」与「离心泵 (2)」
  const namesAfterKeep = listCustomSymbols(storage).map(s => s.name)
  assert.ok(namesAfterKeep.includes('阀门 (4)'))
  assert.ok(namesAfterKeep.includes('离心泵 (2)'))

  const packOverwrite = importCustomSymbolPack(incomingPack, 'overwrite', storage)
  assert.equal(packOverwrite.ok, true)
  assert.equal(packOverwrite.overwritten, 2)
  assert.equal(packOverwrite.imported, 0)
  assert.deepEqual(listCustomSymbols(storage).find(s => s.name === '阀门').baseSize, [120, 80])

  // 删除图元
  const countBeforeDel = listCustomSymbols(storage).length
  const targetDel = listCustomSymbols(storage).find(s => s.name === '离心泵 (2)')
  const delRes = removeCustomSymbol(targetDel.id, storage)
  assert.equal(delRes.ok, true)
  assert.equal(delRes.removed, true)
  assert.equal(listCustomSymbols(storage).length, countBeforeDel - 1)

  // 3) 模拟 QuotaExceededError：写入与导入均返回清晰错误且原库字节级无损
  const rawBeforeQuota = storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY)
  storage.setQuotaExceeded(true)

  const quotaUpsert = upsertCustomSymbol(
    makeValidSymbolDef({ id: 'sym-quota', name: '配额测试泵' }),
    { storage }
  )
  assert.equal(quotaUpsert.ok, false)
  assert.equal(quotaUpsert.code, 'QUOTA_EXCEEDED')
  assert.equal(storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY), rawBeforeQuota)

  const quotaImport = importCustomSymbolPack(
    serializeCustomSymbolPack([makeValidSymbolDef({ id: 'sym-q2', name: '配额导入阀' })]),
    'keepBoth',
    storage
  )
  assert.equal(quotaImport.ok, false)
  assert.equal(quotaImport.issues[0].code, 'QUOTA_EXCEEDED')
  assert.equal(storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY), rawBeforeQuota)
  storage.setQuotaExceeded(false)

  // 4) 单库总量上限 MAX_CUSTOM_SYMBOLS (200) 防护
  const capStorage = createMemoryStorage()
  const fullBatch = Array.from({ length: MAX_CUSTOM_SYMBOLS }, (_, i) =>
    makeValidSymbolDef({ id: `sym-cap-${i}`, name: `图元-${i}` })
  )
  assert.equal(
    importCustomSymbolPack(serializeCustomSymbolPack(fullBatch), 'keepBoth', capStorage).ok,
    true
  )
  assert.equal(listCustomSymbols(capStorage).length, MAX_CUSTOM_SYMBOLS)
  const capSnapshot = capStorage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY)

  const overflowRes = upsertCustomSymbol(
    makeValidSymbolDef({ id: 'sym-cap-201', name: '第201个图元' }),
    { storage: capStorage }
  )
  assert.equal(overflowRes.ok, false)
  assert.equal(overflowRes.code, 'TOO_MANY_SYMBOLS')
  assert.equal(capStorage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY), capSnapshot)

  unsubscribe()
})

test('4.2 64KB 单图元烘焙体积上限、1.5MB 图元库总字节上限、editingId 编辑更新与 base64/view 裁剪矢量嵌入', () => {
  const { bakeSelectionToSvg } = bakeMod
  const { MAX_SYMBOL_SVG_BYTES, MAX_LIBRARY_BYTES } = schemaMod
  const {
    CUSTOM_SYMBOLS_STORAGE_KEY,
    upsertCustomSymbol,
    listCustomSymbols
  } = storeMod

  // 1) 超 64KB 复杂路径烘焙自动拦截 SVG_TOO_LARGE
  const denseLines = Array.from({ length: 120 }, (_, row) => {
    const pts = Array.from({ length: 45 }, (__, col) => [col * 3.123, row * 2.456 + (col % 2) * 1.789])
    return new Line({
      points: pts,
      style: { strokeStyle: '#1e293b', lineWidth: 1.5 },
      userData: { role: 'drawing', pathKind: 'straight' }
    })
  })
  const oversizeBake = bakeSelectionToSvg(denseLines)
  assert.equal(oversizeBake.ok, false)
  assert.equal(oversizeBake.code, 'SVG_TOO_LARGE')

  // 2) base64 内嵌矢量 SVG + Img.view 局部裁剪窗烘焙仍为纯矢量且通过 checkImage
  const rawMiniSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect x="10" y="10" width="60" height="60" fill="#0ea5e9"/></svg>'
  const base64SvgSrc = 'data:image/svg+xml;base64,' + Buffer.from(rawMiniSvg, 'utf8').toString('base64')
  const croppedSvgImg = new Img({
    position: [20, 20],
    size: [40, 40],
    offset: [0, 0],
    view: { x: 10, y: 10, width: 40, height: 40 },
    src: base64SvgSrc
  })
  const croppedBaked = bakeSelectionToSvg([croppedSvgImg])
  assert.equal(croppedBaked.ok, true)
  assert.ok(croppedBaked.byteLength <= MAX_SYMBOL_SVG_BYTES)
  assert.ok(croppedBaked.svg.includes('<clipPath id="dxic_1">'))
  assert.equal(croppedBaked.svg.includes('<image'), false)
  assert.doesNotThrow(() => checkImage(croppedBaked.svgSrc))

  // 3) editingId 原地编辑与 1.5MB 库体积上限保护
  const storage = createMemoryStorage()
  // 构造约 45KB 合法 SVG（小于 64KB 单图元上限，36 个将超过 1.5MB 库总上限但小于 200 个数量上限）
  const mediumPaths = Array.from({ length: 420 }, (_, i) => `<path d="M0 ${i % 60} L75 ${(i * 7) % 60}" stroke="#1e293b"/>`).join('')
  const mediumSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60" viewBox="0 0 80 60">${mediumPaths}</svg>`
  const mediumSrc = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(mediumSvg)
  assert.ok(Buffer.byteLength(mediumSrc, 'utf8') < MAX_SYMBOL_SVG_BYTES)

  let inserted = 0
  let hitByteCap = false
  for (let i = 0; i < 60; i++) {
    const beforeRaw = storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY)
    const res = upsertCustomSymbol(
      makeValidSymbolDef({ id: `sym-heavy-${i}`, name: `重型图元-${i}`, svgSrc: mediumSrc }),
      { storage }
    )
    if (!res.ok) {
      assert.equal(res.code, 'LIBRARY_TOO_LARGE')
      assert.equal(storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY), beforeRaw, '触发 1.5MB 上限时原库必须无损')
      assert.ok(Buffer.byteLength(beforeRaw, 'utf8') <= MAX_LIBRARY_BYTES)
      hitByteCap = true
      break
    }
    inserted++
  }
  assert.ok(hitByteCap && inserted > 10 && inserted < 60, `应在未满 200 条前触发 1.5MB 字节上限，实际插入 ${inserted} 条`)

  // editingId 原地改名
  const editStorage = createMemoryStorage()
  upsertCustomSymbol(makeValidSymbolDef({ id: 'sym-e1', name: '原名A' }), { storage: editStorage })
  upsertCustomSymbol(makeValidSymbolDef({ id: 'sym-e2', name: '原名B' }), { storage: editStorage })
  const renameOk = upsertCustomSymbol(
    makeValidSymbolDef({ id: 'sym-e1', name: '新名A' }),
    { editingId: 'sym-e1', storage: editStorage }
  )
  assert.equal(renameOk.ok, true)
  assert.equal(renameOk.action, 'updated')
  assert.deepEqual(listCustomSymbols(editStorage).map(s => s.name), ['新名A', '原名B'])

  // 4) 表格 strokeStyle 与 table.color 非白名单载荷统一走 sanitizeSvgPaintColor 回退（none / #1E293B）且必过 checkImage
  const maliciousTableRect = new Rect({
    position: [0, 0],
    width: 120,
    height: 48,
    style: { fillStyle: '#ffffff', strokeStyle: 'url(#evil-stroke)', lineWidth: 1.5 },
    userData: {
      table: {
        header: true,
        color: 'expression(alert(1))',
        fontSize: 12,
        cells: [
          ['列A', '列B'],
          ['10', '20']
        ]
      }
    }
  })
  const tableBaked = bakeSelectionToSvg([maliciousTableRect])
  assert.equal(tableBaked.ok, true)
  assert.equal(/evil-stroke|expression/i.test(tableBaked.svg), false)
  assert.ok(tableBaked.svg.includes('stroke="none"'))
  assert.ok(tableBaked.svg.includes('fill="#1E293B"'))
  assert.doesNotThrow(() => checkImage(tableBaked.svgSrc))
})
