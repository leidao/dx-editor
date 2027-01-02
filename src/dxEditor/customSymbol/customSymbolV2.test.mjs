import assert from 'node:assert/strict'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let resolveCanvasThemeProfile, rewriteSvgForTheme, rewriteSvgDataUri, adapterContrastRatio
let checkImage, normalizeDocument, emptyProject, ImportDiagnosticError
let schemaMod, bakeMod, storeMod, templateMod, portOpsMod, makerMathMod, pasteMod

function createMemoryStorage() {
  const map = new Map()
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    }
  }
}

/**
 * 独立实现的 WCAG 2.1 相对亮度与对比度真实计算（严禁用假断言或直接信任被测模块常量）。
 */
function parseHexOrRgbForTest(raw) {
  const text = String(raw).trim()
  if (/^#[0-9a-fA-F]{6}$/.test(text)) {
    return {
      r: Number.parseInt(text.slice(1, 3), 16),
      g: Number.parseInt(text.slice(3, 5), 16),
      b: Number.parseInt(text.slice(5, 7), 16)
    }
  }
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(text)
  if (m) {
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3])
    }
  }
  throw new Error(`无法解析测试颜色: ${raw}`)
}

function wcagRelativeLuminance({ r, g, b }) {
  const toLinear = channel => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

function wcagContrastRatio(colorA, colorB) {
  const l1 = wcagRelativeLuminance(parseHexOrRgbForTest(colorA))
  const l2 = wcagRelativeLuminance(parseHexOrRgbForTest(colorB))
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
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
    naturalWidth = 96
    naturalHeight = 96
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
    plugins: [
      {
        name: 'ignore-scss-in-node-tests',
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
    resolveCanvasThemeProfile,
    rewriteSvgForTheme,
    rewriteSvgDataUri,
    contrastRatio: adapterContrastRatio
  } = await vite.ssrLoadModule('/src/dxEditor/canvasThemeAdapter.ts'))
  ;({ checkImage, normalizeDocument } = await vite.ssrLoadModule('/src/monitor/document.ts'))
  ;({ emptyProject } = await vite.ssrLoadModule('/src/monitor/model.ts'))
  ;({ ImportDiagnosticError } = await vite.ssrLoadModule('/src/monitor/importDiagnostics.ts'))

  schemaMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/schema.ts')
  bakeMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/bakeSvg.ts')
  storeMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/store.ts')
  templateMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/templateSvg.ts')
  portOpsMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/portOps.ts')
  makerMathMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/makerMath.ts')
  pasteMod = await vite.ssrLoadModule('/src/dxEditor/customSymbol/portPasteParser.ts')
})

after(async () => {
  await vite?.close()
})

test('V2-1: 8 模板 × 5 色 × 3 尺寸全组合 + 恶意标题注入对抗：100% 通过 checkImage/normalizeDocument，且白日(#FBF9F4)/玄墨(#182927)真实 WCAG 对比度全部 >= 4.5:1', () => {
  const {
    SYMBOL_TEMPLATE_KINDS,
    SYMBOL_COLOR_PRESETS,
    SYMBOL_SIZE_PRESETS,
    generateTemplateSvg,
    generatePortLayoutPreset
  } = templateMod
  const { decodeSvgDataUri } = bakeMod
  const { instantiateCustomSymbol, validateCustomSymbolDef } = schemaMod

  assert.equal(SYMBOL_TEMPLATE_KINDS.length, 8)
  assert.equal(SYMBOL_COLOR_PRESETS.length, 5)
  assert.equal(SYMBOL_SIZE_PRESETS.length, 3)

  const adversarialLabels = [
    '& < > " \' \\ @ /* // url( data: javascript: onload=<script>',
    'QF&1<10kV>"\'\\@',
    '/*注*/ //url(x)',
    'data:x onload=1',
    'javascript:evil',
    '<script>alert(1)',
    '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸\n\r\t\u0000'
  ]

  const lightProfile = resolveCanvasThemeProfile('#F6F9FD', 'light', true)
  const darkSrcLightProfile = resolveCanvasThemeProfile('#0C1D31', 'light', true)
  const darkProfile = resolveCanvasThemeProfile('#F6F9FD', 'dark', true)
  const darkSrcDarkProfile = resolveCanvasThemeProfile('#0C1D31', 'dark', true)

  let comboCount = 0
  let minLightContrast = Infinity
  let minDarkContrast = Infinity

  for (const kindMeta of SYMBOL_TEMPLATE_KINDS) {
    for (const color of SYMBOL_COLOR_PRESETS) {
      for (const size of SYMBOL_SIZE_PRESETS) {
        const rawAdversarial = adversarialLabels[comboCount % adversarialLabels.length]
        const spec = {
          kind: kindMeta.kind,
          label: '10kV-' + kindMeta.kind.slice(0, 4),
          strokeColor: color.strokeColor,
          fillColor: color.fillColor
        }

        // 1) 标准标题与恶意注入标题均 100% 通过 checkImage
        const svgSrc = generateTemplateSvg(spec, { width: size.width, height: size.height })
        const injectedSrc = generateTemplateSvg(
          { ...spec, label: rawAdversarial },
          { width: size.width, height: size.height }
        )
        assert.doesNotThrow(() => checkImage(svgSrc))
        assert.doesNotThrow(() => checkImage(injectedSrc))

        for (const candidateSrc of [svgSrc, injectedSrc]) {
          const decoded = decodeSvgDataUri(candidateSrc)
          assert.ok(decoded, 'svgSrc 必须可无损解码')
          assert.ok(
            decoded.startsWith(
              `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">`
            )
          )
          assert.equal(/Gradient/i.test(decoded), false, '严禁包含任何渐变标签')
          assert.equal(decoded.includes('<filter'), false, '严禁包含 <filter>')
          assert.equal(decoded.includes('<?xml'), false, '严禁包含 <?xml>')
          assert.equal(decoded.includes('<metadata'), false, '严禁包含 <metadata>')
          assert.equal(decoded.includes('<image'), false, '严禁包含 <image>')
          assert.equal(decoded.includes('&'), false, '严禁包含原始 & 字符或实体')
          assert.ok(decoded.includes('data-fill-role="surface"'), `${kindMeta.kind} 必须包含 surface 底面元素`)
        }

        // 2) 实例化并完整通过 validateCustomSymbolDef 与 normalizeDocument
        const ports = generatePortLayoutPreset(kindMeta.defaultPortLayout)
        const symbolDef = validateCustomSymbolDef({
          id: `sym_v2_${kindMeta.kind}_${color.id}_${size.id}`,
          name: `${kindMeta.label}-${color.label}`,
          category: '工业设备/标准模板',
          keywords: [kindMeta.kind, color.id],
          baseSize: [size.width, size.height],
          svgSrc,
          ports,
          template: spec,
          updatedAt: 1735560000000
        })
        const imgNode = instantiateCustomSymbol(symbolDef, [100, 120])
        const doc = normalizeDocument({
          schemaVersion: 2,
          project: emptyProject('v2模板合规测试'),
          children: [imgNode.toJSON()]
        })
        assert.equal(doc.children.length, 1)

        // 3) 宣纸白日 (#FBF9F4) 与深黛玄墨 (#182927) 两态下真实 WCAG 对比度实测 >= 4.5:1
        const rawSvg = decodeSvgDataUri(svgSrc)
        for (const [modeLabel, profile, expectedSurface] of [
          ['宣纸白日(浅源)', lightProfile, '#FBF9F4'],
          ['宣纸白日(深源)', darkSrcLightProfile, '#FBF9F4'],
          ['深黛玄墨(浅源)', darkProfile, '#182927'],
          ['深黛玄墨(深源)', darkSrcDarkProfile, '#182927']
        ]) {
          const rewritten = rewriteSvgForTheme(rawSvg, profile)
          const surfaceTags = rewritten.match(/<[a-z]+\b[^>]*data-fill-role="surface"[^>]*>/gi) ?? []
          assert.ok(surfaceTags.length >= 1, `${kindMeta.kind} 在 ${modeLabel} 下应保留 surface 标签`)
          const surfaceFills = surfaceTags
            .map(t => t.match(/\bfill="([^"]+)"/i)?.[1])
            .filter(Boolean)
          assert.ok(surfaceFills.length >= 1)
          for (const sf of surfaceFills) {
            assert.equal(sf.toUpperCase(), expectedSurface, `${modeLabel} 底面色应为 ${expectedSurface}`)
          }

          const strokeValues = Array.from(rewritten.matchAll(/\bstroke="([^"]+)"/gi))
            .map(m => m[1])
            .filter(v => v !== 'none')
          assert.ok(strokeValues.length >= 1)

          const textTag = rewritten.match(/<text\b[^>]*>/i)?.[0]
          assert.ok(textTag, `${kindMeta.kind} 应渲染标题 <text>`)
          const textFill = textTag.match(/\bfill="([^"]+)"/i)?.[1]
          assert.ok(textFill)

          for (const fg of [...strokeValues, textFill]) {
            const crVsSurface = wcagContrastRatio(fg, expectedSurface)
            const crVsAdapter = adapterContrastRatio(fg, expectedSurface)
            assert.ok(Math.abs(crVsSurface - crVsAdapter) < 1e-6, '独立 WCAG 公式应与适配器一致')
            assert.ok(
              crVsSurface >= 4.5,
              `${kindMeta.kind}/${color.id}/${size.id} 在 ${modeLabel} 下 ${fg} vs ${expectedSurface} 对比度 ${crVsSurface.toFixed(3)} < 4.5`
            )

            const crVsCanvas = wcagContrastRatio(fg, profile.canvasBg)
            assert.ok(
              crVsCanvas >= 4.5,
              `${kindMeta.kind}/${color.id}/${size.id} 在 ${modeLabel} 下 ${fg} vs 画布底 ${profile.canvasBg} 对比度 ${crVsCanvas.toFixed(3)} < 4.5`
            )

            if (profile.theme === 'light') {
              minLightContrast = Math.min(minLightContrast, crVsSurface)
            } else {
              minDarkContrast = Math.min(minDarkContrast, crVsSurface)
            }
          }

          const themedUri = rewriteSvgDataUri(svgSrc, profile)
          assert.doesNotThrow(() => checkImage(themedUri))
        }

        comboCount += 1
      }
    }
  }

  assert.equal(comboCount, 120)
  assert.ok(minLightContrast >= 4.5)
  assert.ok(minDarkContrast >= 4.5)

  // 尺寸钳制 [24, 1024] 与透明底面 fillColor='none' 验证
  const clampedSmall = decodeSvgDataUri(
    generateTemplateSvg(
      { kind: 'valve', strokeColor: '#2A6B62', fillColor: 'none', label: 'HV-01' },
      { width: 8, height: 12 }
    )
  )
  assert.ok(clampedSmall.includes('width="24" height="24" viewBox="0 0 24 24"'))
  assert.equal(clampedSmall.includes('data-fill-role="surface"'), false)

  const clampedLarge = decodeSvgDataUri(
    generateTemplateSvg(
      { kind: 'pump', strokeColor: '#255E8A', fillColor: '#FBF9F4' },
      { width: 4000, height: 2048 }
    )
  )
  assert.ok(clampedLarge.includes('width="1024" height="1024" viewBox="0 0 1024 1024"'))
})

test('V2-1b: 6 种端口布局预设生成与 replace/append 叠加防重名、防碰撞及 32 上限钳制', () => {
  const { PORT_LAYOUT_PRESETS, generatePortLayoutPreset, applyPortLayoutPreset } = templateMod
  assert.equal(PORT_LAYOUT_PRESETS.length, 6)

  assert.equal(generatePortLayoutPreset('lr2').length, 2)
  assert.equal(generatePortLayoutPreset('tb2').length, 2)
  assert.equal(generatePortLayoutPreset('t3').length, 3)
  assert.equal(generatePortLayoutPreset('cross4').length, 4)

  const sym3x4 = generatePortLayoutPreset('lrSymmetric', { leftCount: 3, rightCount: 4 })
  assert.equal(sym3x4.length, 7)
  assert.deepEqual(
    sym3x4.filter(p => p.dir === 'left').map(p => p.ry),
    [0.25, 0.5, 0.75]
  )
  assert.deepEqual(
    sym3x4.filter(p => p.dir === 'right').map(p => p.ry),
    [0.2, 0.4, 0.6, 0.8]
  )

  const rowDown5 = generatePortLayoutPreset('singleRow', { side: 'down', count: 5 })
  assert.equal(rowDown5.length, 5)
  assert.ok(rowDown5.every(p => p.ry === 1 && p.dir === 'down'))

  // append 模式：与现有 P1(0, 0.5) 坐标重合且重名时，自动改名 + 微移避让且间距 >= 6px
  const baseSize = [96, 96]
  const seed = [{ rx: 0, ry: 0.5, name: 'P1', dir: 'left' }]
  const appended = applyPortLayoutPreset(seed, generatePortLayoutPreset('cross4'), 'append', baseSize)
  assert.equal(appended.length, 5)
  const names = appended.map(p => p.name)
  assert.equal(new Set(names).size, 5, 'append 后端口名称不得重复')
  for (let i = 0; i < appended.length; i++) {
    for (let j = i + 1; j < appended.length; j++) {
      const dist = Math.hypot(
        (appended[i].rx - appended[j].rx) * baseSize[0],
        (appended[i].ry - appended[j].ry) * baseSize[1]
      )
      assert.ok(dist >= 6 - 1e-6, `append 后端口距离 ${dist} < 6px`)
    }
  }

  // 超过 32 上限时严格钳制 <= 32
  const big1 = generatePortLayoutPreset('lrSymmetric', { leftCount: 16, rightCount: 16 })
  const big2 = generatePortLayoutPreset('singleRow', { side: 'up', count: 10 })
  const capped = applyPortLayoutPreset(big1, big2, 'append', [300, 300])
  assert.equal(capped.length, 32)

  // replace 模式完整替换
  const replaced = applyPortLayoutPreset(capped, generatePortLayoutPreset('tb2'), 'replace', baseSize)
  assert.equal(replaced.length, 2)
})

test('V2-2: v1 图元包 100% 向下兼容无损导入、篡改 template 字段严格抛 ImportDiagnosticError 且原库无损、corrupt 备份读写与清理', () => {
  const {
    CUSTOM_SYMBOL_PACK_VERSION,
    parseCustomSymbolPack,
    validateCustomSymbolDef
  } = schemaMod
  const {
    CUSTOM_SYMBOLS_STORAGE_KEY,
    CUSTOM_SYMBOLS_CORRUPT_KEY,
    loadCustomSymbolLibrary,
    readCorruptSymbolBackup,
    clearCorruptSymbolBackup,
    hasPendingCorruptRecoveryNotice,
    importCustomSymbolPack,
    serializeCustomSymbolPack,
    listCustomSymbols
  } = storeMod
  const { generateTemplateSvg } = templateMod

  assert.equal(CUSTOM_SYMBOL_PACK_VERSION, 1, '图元包版本号必须保持 1 不升级')

  const validSvgSrc = generateTemplateSvg(
    { kind: 'rect', label: 'PLC-1', strokeColor: '#2A6B62', fillColor: '#FBF9F4' },
    { width: 96, height: 96 }
  )

  const v1Symbol = {
    id: 'sym-legacy-v1',
    name: '旧版阀门图元',
    category: '热力系统',
    keywords: ['legacy', 'valve'],
    baseSize: [96, 96],
    svgSrc: validSvgSrc,
    ports: [
      { rx: 0, ry: 0.5, name: 'IN', dir: 'left' },
      { rx: 1, ry: 0.5, name: 'OUT', dir: 'right' }
    ],
    updatedAt: 1700000000000
  }

  // 1) v1 图元包（无 template 字段）100% 无损解析与导入，且不凭空塞入 template: undefined
  const storage = createMemoryStorage()
  const v1PackRaw = JSON.stringify({
    format: 'dx-custom-symbols',
    version: 1,
    symbols: [v1Symbol]
  })
  const parsedV1 = parseCustomSymbolPack(v1PackRaw)
  assert.equal(parsedV1.symbols.length, 1)
  assert.equal(Object.hasOwn(parsedV1.symbols[0], 'template'), false)

  const importV1 = importCustomSymbolPack(v1PackRaw, 'keepBoth', storage)
  assert.equal(importV1.ok, true)
  assert.equal(importV1.imported, 1)

  // 2) v2 带合法 template 字段往返序列化无损
  const v2Symbol = {
    ...v1Symbol,
    id: 'sym-v2-breaker',
    name: '10kV断路器',
    category: '电力 / 高压开关',
    template: {
      kind: 'breaker',
      label: 'QF-01',
      strokeColor: '#B83B2E',
      fillColor: '#FBF9F4'
    }
  }
  const importV2 = importCustomSymbolPack(serializeCustomSymbolPack([v2Symbol]), 'keepBoth', storage)
  assert.equal(importV2.ok, true)
  assert.equal(listCustomSymbols(storage).length, 2)
  assert.deepEqual(listCustomSymbols(storage)[1].template, v2Symbol.template)
  assert.equal(listCustomSymbols(storage)[1].category, '电力/高压开关')

  // 3) 恶意篡改 template 各字段或注入未知键：必抛 ImportDiagnosticError 且原库字节级不变
  const snapshotBefore = storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY)
  const badTemplates = [
    [
      'fillColor CSS url(#x) 注入',
      { ...v2Symbol, id: 'bad-1', template: { kind: 'rect', strokeColor: '#2A6B62', fillColor: 'url(#x)' } },
      'INVALID_TEMPLATE_COLOR'
    ],
    [
      'fillColor javascript: 伪协议',
      { ...v2Symbol, id: 'bad-2', template: { kind: 'rect', strokeColor: '#2A6B62', fillColor: 'javascript:1' } },
      'INVALID_TEMPLATE_COLOR'
    ],
    [
      'strokeColor 非 6 位 hex (#fff)',
      { ...v2Symbol, id: 'bad-3', template: { kind: 'rect', strokeColor: '#fff', fillColor: '#FBF9F4' } },
      'INVALID_TEMPLATE_COLOR'
    ],
    [
      '非法 kind = evil',
      { ...v2Symbol, id: 'bad-4', template: { kind: 'evil', strokeColor: '#2A6B62', fillColor: '#FBF9F4' } },
      'INVALID_TEMPLATE_KIND'
    ],
    [
      '超长 label (>16 字)',
      {
        ...v2Symbol,
        id: 'bad-5',
        template: { kind: 'rect', label: '12345678901234567', strokeColor: '#2A6B62', fillColor: '#FBF9F4' }
      },
      'INVALID_TEMPLATE_LABEL'
    ],
    [
      '含换行或控制字符的 label',
      {
        ...v2Symbol,
        id: 'bad-6',
        template: { kind: 'rect', label: 'QF\n01', strokeColor: '#2A6B62', fillColor: '#FBF9F4' }
      },
      'INVALID_TEMPLATE_LABEL'
    ],
    [
      'template 内含未知字段',
      {
        ...v2Symbol,
        id: 'bad-7',
        template: { kind: 'rect', strokeColor: '#2A6B62', fillColor: '#FBF9F4', extraEvil: true }
      },
      'UNKNOWN_FIELD'
    ],
    [
      '顶层包含未知字段',
      {
        ...v2Symbol,
        id: 'bad-8',
        unexpectedTopKey: 'boom'
      },
      'UNKNOWN_FIELD'
    ]
  ]

  for (const [label, badDef, expectedCode] of badTemplates) {
    assert.throws(
      () => validateCustomSymbolDef(badDef),
      err =>
        err instanceof ImportDiagnosticError &&
        err.issues.some(issue => issue.code === expectedCode),
      `${label} 必须抛出 ${expectedCode}`
    )
    const rawBadPack = JSON.stringify({
      format: 'dx-custom-symbols',
      version: 1,
      symbols: [badDef]
    })
    assert.throws(
      () => parseCustomSymbolPack(rawBadPack),
      err =>
        err instanceof ImportDiagnosticError &&
        err.issues.some(issue => issue.code === expectedCode)
    )
    const res = importCustomSymbolPack(rawBadPack, 'overwrite', storage)
    assert.equal(res.ok, false)
    assert.equal(storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY), snapshotBefore, `${label} 拒收后原库不可改变`)
  }

  // 4) readCorruptSymbolBackup 与 clearCorruptSymbolBackup 读写清理验证（且无直接回写后门）
  const corruptStorage = createMemoryStorage()
  assert.equal(readCorruptSymbolBackup(corruptStorage), null)
  const brokenPayload = '{"format":"dx-custom-symbols","version":1,"symbols":[INVALID_JSON'
  corruptStorage.setItem(CUSTOM_SYMBOLS_STORAGE_KEY, brokenPayload)

  const loadRes = loadCustomSymbolLibrary(corruptStorage)
  assert.equal(loadRes.recoveredFromCorrupt, true)
  assert.equal(readCorruptSymbolBackup(corruptStorage), brokenPayload)

  clearCorruptSymbolBackup(corruptStorage)
  assert.equal(readCorruptSymbolBackup(corruptStorage), null)
  assert.equal(corruptStorage.getItem(CUSTOM_SYMBOLS_CORRUPT_KEY), null)

  // 全局默认存储的恢复通知态联动清理
  globalThis.localStorage.setItem(CUSTOM_SYMBOLS_STORAGE_KEY, '{corrupt-global')
  loadCustomSymbolLibrary()
  assert.equal(hasPendingCorruptRecoveryNotice(), true)
  assert.equal(readCorruptSymbolBackup(), '{corrupt-global')
  clearCorruptSymbolBackup()
  assert.equal(readCorruptSymbolBackup(), null)
  assert.equal(hasPendingCorruptRecoveryNotice(), false)
  assert.equal('restoreCorruptSymbolBackup' in storeMod, false, '严禁暴露绕过沙箱校验直接回写损坏原文的后门')
})

test('V2-3: portPasteParser 混合格式解析、重名补后缀、碰撞避让、50 行超 32 上限与 100KB 超长随机串 < 50ms 压测', () => {
  const { parsePortPasteText } = pasteMod
  const { generateTemplateSvg } = templateMod
  const { validateCustomSymbolDef } = schemaMod

  const sampleSvgSrc = generateTemplateSvg(
    { kind: 'busblock', label: 'BUS-A', strokeColor: '#255E8A', fillColor: '#FBF9F4' },
    { width: 140, height: 80 }
  )

  const assertValidSymbolPorts = (ports, baseSize = [140, 80]) => {
    assert.ok(ports.length <= 32)
    for (const p of ports) {
      assert.equal(Number.isNaN(p.rx), false)
      assert.equal(Number.isNaN(p.ry), false)
      assert.ok(p.rx >= 0 && p.rx <= 1)
      assert.ok(p.ry >= 0 && p.ry <= 1)
    }
    assert.doesNotThrow(() =>
      validateCustomSymbolDef({
        id: 'sym-paste-check',
        name: '批量端口校验图元',
        category: '测试',
        keywords: [],
        baseSize,
        svgSrc: sampleSvgSrc,
        ports,
        updatedAt: 1735560000000
      })
    )
  }

  // 1) 三种格式混排 + 中英文冒号 + TSV + 注释空行 + 重名自动 _2/_3 + 同坐标碰撞自动沿边微移 + 非法方向跳过
  const existing = [{ rx: 0, ry: 0.25, name: 'IN1', dir: 'left' }]
  const mixedText = [
    '# 左侧进线组（含与 existing 重名的 in1）',
    '左：in1, IN2；IN3',
    '',
    '// 右侧 TSV 与百分比/小数混排',
    'OUT1\tright\t25%',
    'OUT1\tR\t25', // 同名 + 同坐标 (1, 0.25) 碰撞！
    'OUT_END, 右, 0.8',
    '',
    '上:',
    'VCC',
    'EN',
    '',
    'TEMP_A, 0.35, 0.65, down',
    '火星方向: BAD1, BAD2',
    'BAD_DIR_ROW, northeast, 50%',
    '???@@@',
    '\u0000\u0007\ufffd'
  ].join('\n')

  const mixedRes = parsePortPasteText(mixedText, {
    existingPorts: existing,
    baseSize: [140, 80]
  })

  // 既有端口绝不被破坏
  assert.deepEqual(mixedRes.ports[0], existing[0])
  assert.equal(mixedRes.addedCount, 9)
  assert.equal(mixedRes.skippedCount, 4)
  assert.ok(mixedRes.warnings.length >= 4)

  const outNames = mixedRes.ports.map(p => p.name)
  assert.ok(outNames.includes('IN1'))
  assert.ok(outNames.includes('in1_2'), '大小写不敏感重名 in1 应自动重命名为 in1_2')
  assert.ok(outNames.includes('OUT1'))
  assert.ok(outNames.includes('OUT1_2'), '重复的 OUT1 应自动重命名为 OUT1_2')

  // 上侧 2 个无坐标单列引脚 VCC / EN 按 (i+1)/(k+1) = 1/3, 2/3 等分
  const vcc = mixedRes.ports.find(p => p.name === 'VCC')
  const en = mixedRes.ports.find(p => p.name === 'EN')
  assert.ok(vcc && en)
  assert.ok(Math.abs(vcc.rx - 1 / 3) < 1e-5 && vcc.ry === 0 && vcc.dir === 'up')
  assert.ok(Math.abs(en.rx - 2 / 3) < 1e-5 && en.ry === 0 && en.dir === 'up')

  assertValidSymbolPorts(mixedRes.ports, [140, 80])

  // 2) 50 行超过 32 端口上限钳制测试
  const fiftyLines = Array.from({ length: 50 }, (_, idx) => {
    const dirs = ['left', 'right', 'up', 'down']
    return `PIN_${idx + 1}, ${dirs[idx % 4]}`
  }).join('\n')
  const fiftyRes = parsePortPasteText(fiftyLines, { baseSize: [200, 200] })
  assert.equal(fiftyRes.ports.length, 32)
  assert.equal(fiftyRes.addedCount, 32)
  assert.equal(fiftyRes.skippedCount, 18)
  assertValidSymbolPorts(fiftyRes.ports, [200, 200])

  // 3) 100KB 超长随机/恶意分隔符对抗串：零 ReDoS，耗时 < 50ms，总端口 <= 32，0 NaN，100% 过 validateCustomSymbolDef
  const chunks = []
  let totalLen = 0
  let seedNum = 1234567
  const nextRand = () => {
    seedNum = (seedNum * 16807) % 2147483647
    return seedNum
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789,:;：，；\t\n /#?!@\u0000\u0007'
  while (totalLen < 105_000) {
    let line = ''
    const len = 40 + (nextRand() % 300)
    for (let i = 0; i < len; i++) {
      line += alphabet[nextRand() % alphabet.length]
    }
    chunks.push(line)
    totalLen += line.length + 1
  }
  const hugeRandomPayload = chunks.join('\n')
  assert.ok(hugeRandomPayload.length >= 100 * 1024)

  const t0 = performance.now()
  const stressRes = parsePortPasteText(hugeRandomPayload, { baseSize: [140, 80] })
  const elapsedMs = performance.now() - t0

  assert.ok(elapsedMs < 50, `100KB 随机串解析耗时 ${elapsedMs.toFixed(2)}ms 超过 50ms 上限`)
  assert.ok(stressRes.ports.length <= 32)
  assert.ok(stressRes.warnings.some(w => w.includes('16 KB')))
  assertValidSymbolPorts(stressRes.ports, [140, 80])
})

test('V2-4: portOps 边缘等分磁吸、Alt 内部打点、前缀递增、同侧复制回缩、多选均分、方向键微调、50步历史栈与斜杠分类规范化', () => {
  const {
    snapPortWithGuides,
    allocateNextPortName,
    duplicatePortOnSameEdge,
    distributeSelectedPorts,
    nudgeSelectedPorts,
    buildSmartDefaultPorts,
    createMakerHistory,
    pushMakerSnapshot,
    undoMakerHistory,
    redoMakerHistory,
    canUndoMakerHistory,
    canRedoMakerHistory
  } = portOpsMod
  const {
    normalizeSymbolCategory,
    splitSymbolCategoryPath,
    extractCategoryFromName,
    validateCustomSymbolDef
  } = schemaMod
  const { generateTemplateSvg } = templateMod

  // 0) makerMath.ts 100% 兼容重导出验证
  assert.equal(makerMathMod.snapPortOnPreview, portOpsMod.snapPortOnPreview)
  assert.equal(makerMathMod.hasPortCollision, portOpsMod.hasPortCollision)
  assert.equal(makerMathMod.allocateNextPortName, portOpsMod.allocateNextPortName)
  assert.equal(makerMathMod.formatSelectionStripNotice, portOpsMod.formatSelectionStripNotice)

  // 1) 边缘 0 / 0.25 / 0.5 / 0.75 / 1.0 磁吸与 Alt 内部 [0.05..0.95] 打点
  for (const targetFrac of [0, 0.25, 0.5, 0.75, 1]) {
    const jittered = Math.max(0, Math.min(1, targetFrac + (targetFrac === 1 ? -0.02 : 0.02)))
    const snapped = snapPortWithGuides(0.008, jittered, [96, 96], { allowInterior: false })
    assert.equal(snapped.rx, 0)
    assert.equal(snapped.ry, targetFrac)
    assert.equal(snapped.dir, 'left')
    assert.equal(snapped.snappedEdge, 'left')
    assert.equal(snapped.snappedFraction, targetFrac)
  }
  const unsnappedFrac = snapPortWithGuides(0.5, 0.92, [96, 96], { allowInterior: false })
  assert.equal(unsnappedFrac.ry, 1)
  assert.equal(unsnappedFrac.snappedEdge, 'down')
  assert.equal(unsnappedFrac.snappedFraction, 0.5)

  const midFreeEdge = snapPortWithGuides(0.37, 0.03, [96, 96], { allowInterior: false })
  assert.equal(midFreeEdge.ry, 0)
  assert.equal(midFreeEdge.rx, 0.37)
  assert.equal(midFreeEdge.snappedEdge, 'up')
  assert.equal(midFreeEdge.snappedFraction, undefined)

  const altInterior = snapPortWithGuides(0.01, 0.99, [96, 96], { allowInterior: true })
  assert.equal(altInterior.rx, 0.05)
  assert.equal(altInterior.ry, 0.95)
  assert.equal(altInterior.snappedEdge, undefined)
  assert.ok(['left', 'down'].includes(altInterior.dir))

  // 2) 智能前缀编号递增
  assert.equal(allocateNextPortName([]), 'P1')
  assert.equal(allocateNextPortName([{ rx: 0, ry: 0.5, name: 'P1' }]), 'P2')
  assert.equal(allocateNextPortName([{ rx: 0, ry: 0.5, name: 'IN1' }]), 'IN2')
  assert.equal(allocateNextPortName([{ rx: 0, ry: 0.5, name: 'OUT03' }]), 'OUT04')
  assert.equal(allocateNextPortName([{ rx: 0, ry: 0.5, name: 'OUT09' }]), 'OUT10')
  assert.equal(allocateNextPortName([], 'CH'), 'CH1')
  assert.equal(allocateNextPortName(['A_01', 'A_02'], 'A_02'), 'A_03')

  // 3) duplicatePortOnSameEdge 正常步进、越界回缩防重叠与 32 上限
  let dupPorts = [{ rx: 0, ry: 0.92, name: 'IN1', dir: 'left' }]
  const dupNearEnd = duplicatePortOnSameEdge(dupPorts, 0, [96, 96])
  assert.equal(dupNearEnd.ok, true)
  assert.equal(dupNearEnd.port.name, 'IN2')
  assert.equal(dupNearEnd.port.rx, 0)
  assert.ok(dupNearEnd.port.ry >= 0 && dupNearEnd.port.ry <= 1)
  assert.ok(Math.abs(dupNearEnd.port.ry - 0.92) * 96 >= 6 - 1e-6, '越界回缩后不得与原端口碰撞')

  dupPorts = [{ rx: 0, ry: 0.2, name: 'L1', dir: 'left' }]
  for (let step = 0; step < 8; step++) {
    const res = duplicatePortOnSameEdge(dupPorts, dupPorts.length - 1, [96, 96])
    assert.equal(res.ok, true)
    dupPorts = res.ports
  }
  assert.equal(dupPorts.length, 9)
  const svgSrc = generateTemplateSvg(
    { kind: 'rect', strokeColor: '#2A6B62', fillColor: '#FBF9F4' },
    { width: 96, height: 96 }
  )
  assert.doesNotThrow(() =>
    validateCustomSymbolDef({
      id: 'sym-dup-valid',
      name: '连续复制校验',
      category: '测试',
      keywords: [],
      baseSize: [96, 96],
      svgSrc,
      ports: dupPorts,
      updatedAt: 1
    })
  )

  const full32 = Array.from({ length: 32 }, (_, i) => ({
    rx: (i % 8) / 8,
    ry: Math.floor(i / 8) / 4,
    name: `P${i + 1}`
  }))
  const over32 = duplicatePortOnSameEdge(full32, 0, [200, 200])
  assert.equal(over32.ok, false)
  assert.equal(over32.ports.length, 32)

  // 4) 多选均分（水平/垂直）与 <3 个保持原位
  const uneven = [
    { rx: 0.1, ry: 0, name: 'U1', dir: 'up' },
    { rx: 0.18, ry: 0, name: 'U2', dir: 'up' },
    { rx: 0.24, ry: 0, name: 'U3', dir: 'up' },
    { rx: 0.9, ry: 0, name: 'U4', dir: 'up' }
  ]
  assert.deepEqual(distributeSelectedPorts(uneven, [0, 3], 'horizontal', [100, 100]), uneven)
  const distributedH = distributeSelectedPorts(uneven, [3, 0, 2, 1], 'horizontal', [100, 100])
  assert.ok(Math.abs(distributedH[0].rx - 0.1) < 1e-6)
  assert.ok(Math.abs(distributedH[1].rx - (0.1 + 0.8 / 3)) < 1e-5)
  assert.ok(Math.abs(distributedH[2].rx - (0.1 + 1.6 / 3)) < 1e-5)
  assert.ok(Math.abs(distributedH[3].rx - 0.9) < 1e-6)

  const distributedV = distributeSelectedPorts(
    [
      { rx: 0, ry: 0.8, name: 'A' },
      { rx: 0, ry: 0.2, name: 'B' },
      { rx: 0, ry: 0.3, name: 'C' }
    ],
    [0, 1, 2],
    'vertical',
    [100, 100]
  )
  assert.equal(distributedV[1].ry, 0.2)
  assert.equal(distributedV[2].ry, 0.5)
  assert.equal(distributedV[0].ry, 0.8)

  // 重叠坐标（span < 1e-6）均分：围绕原中心按安全间距展开并越界回缩在 [0.08, 0.92] 内
  const overlapped3 = [
    { rx: 0.1, ry: 0.5, name: 'O1' },
    { rx: 0.1, ry: 0.5, name: 'O2' },
    { rx: 0.1, ry: 0.5, name: 'O3' }
  ]
  const spreadH = distributeSelectedPorts(overlapped3, [0, 1, 2], 'horizontal', [100, 100])
  assert.equal(spreadH.some(p => Number.isNaN(p.rx) || Number.isNaN(p.ry)), false)
  assert.ok(spreadH.every(p => p.rx >= 0.08 - 1e-6 && p.rx <= 0.92 + 1e-6))
  assert.ok(spreadH[1].rx - spreadH[0].rx >= 0.08 - 1e-6)
  assert.ok(spreadH[2].rx - spreadH[1].rx >= 0.08 - 1e-6)

  const centeredOverlap = [
    { rx: 0.5, ry: 0.5, name: 'C1' },
    { rx: 0.5, ry: 0.5, name: 'C2' },
    { rx: 0.5, ry: 0.5, name: 'C3' }
  ]
  const spreadCentered = distributeSelectedPorts(centeredOverlap, [0, 1, 2], 'horizontal', [100, 100])
  assert.ok(Math.abs(spreadCentered[0].rx - 0.42) < 1e-6)
  assert.ok(Math.abs(spreadCentered[1].rx - 0.5) < 1e-6)
  assert.ok(Math.abs(spreadCentered[2].rx - 0.58) < 1e-6)

  // 5) 方向键步进微调（1px / 5px）与 [0..1] 边界钳制
  const nudged1 = nudgeSelectedPorts(
    [
      { rx: 0.5, ry: 0.5, name: 'P1' },
      { rx: 0.98, ry: 0.01, name: 'P2' }
    ],
    [0, 1],
    5,
    -5,
    [100, 100]
  )
  assert.equal(nudged1[0].rx, 0.55)
  assert.equal(nudged1[0].ry, 0.45)
  assert.equal(nudged1[1].rx, 1)
  assert.equal(nudged1[1].ry, 0)

  // 6) 选区智能默认双端口
  const lrDefaults = buildSmartDefaultPorts([140, 80])
  assert.deepEqual(
    lrDefaults.map(p => [p.rx, p.ry, p.dir]),
    [
      [0, 0.5, 'left'],
      [1, 0.5, 'right']
    ]
  )
  const tbDefaults = buildSmartDefaultPorts([60, 120])
  assert.deepEqual(
    tbDefaults.map(p => [p.rx, p.ry, p.dir]),
    [
      [0.5, 0, 'up'],
      [0.5, 1, 'down']
    ]
  )

  // 7) 50 步不可变 Undo/Redo 历史栈容量上限与往返误差 < 1e-6
  let hist = createMakerHistory([{ rx: 0, ry: 0, name: 'P1', dir: 'left' }])
  assert.equal(canUndoMakerHistory(hist), false)
  assert.equal(canRedoMakerHistory(hist), false)

  const snapshots = [hist.present]
  for (let step = 1; step <= 55; step++) {
    const nextState = [{ rx: round(step / 100), ry: round((55 - step) / 100), name: 'P1', dir: 'left' }]
    snapshots.push(nextState)
    hist = pushMakerSnapshot(hist, nextState)
  }
  function round(n) {
    return Math.round(n * 1_000_000) / 1_000_000
  }

  assert.equal(hist.past.length, 50, '历史栈容量必须严格限制在 50 步')
  assert.equal(canUndoMakerHistory(hist), true)

  // 连续撤销 50 步回到第 5 步快照，坐标误差 < 1e-6
  for (let u = 0; u < 50; u++) {
    hist = undoMakerHistory(hist)
  }
  assert.equal(canUndoMakerHistory(hist), false)
  assert.equal(hist.future.length, 50)
  assert.ok(Math.abs(hist.present[0].rx - snapshots[5][0].rx) < 1e-6)
  assert.ok(Math.abs(hist.present[0].ry - snapshots[5][0].ry) < 1e-6)

  // 连续重做 50 步精确回到第 55 步快照，误差 < 1e-6
  for (let r = 0; r < 50; r++) {
    hist = redoMakerHistory(hist)
  }
  assert.equal(canRedoMakerHistory(hist), false)
  assert.equal(hist.past.length, 50)
  assert.ok(Math.abs(hist.present[0].rx - snapshots[55][0].rx) < 1e-6)
  assert.ok(Math.abs(hist.present[0].ry - snapshots[55][0].ry) < 1e-6)

  // 撤销后再推新状态清空 future
  hist = undoMakerHistory(hist)
  assert.equal(canRedoMakerHistory(hist), true)
  hist = pushMakerSnapshot(hist, [{ rx: 0.77, ry: 0.33, name: 'P1', dir: 'left' }])
  assert.equal(canRedoMakerHistory(hist), false)

  // 8) 分类斜杠规范化（最多两级、长度 <= 32）与名称斜杠提取
  assert.equal(normalizeSymbolCategory('  电力 /// 高压开关 // '), '电力/高压开关')
  assert.equal(normalizeSymbolCategory(' 电力 / 一次 / 高压 / 断路器 '), '电力/一次·高压·断路器')
  const overlongCat = normalizeSymbolCategory(
    '超长一级工业系统分类名称测试甲乙丙丁/超长二级子分类名称测试戊己庚辛壬癸/三级附加段'
  )
  assert.ok(overlongCat.length <= 32)
  assert.equal(overlongCat.split('/').length, 2)

  assert.deepEqual(splitSymbolCategoryPath('电力 / 一次 / 断路器'), {
    group: '电力',
    subgroup: '一次·断路器'
  })
  assert.deepEqual(splitSymbolCategoryPath('   '), { group: '我的图元' })

  assert.deepEqual(extractCategoryFromName('电力/断路器', '我的图元'), {
    category: '电力',
    displayName: '断路器',
    group: '电力'
  })
  assert.deepEqual(extractCategoryFromName('电力/高压/QF-01', '自定义'), {
    category: '电力/高压',
    displayName: 'QF-01',
    group: '电力',
    subgroup: '高压'
  })
  assert.deepEqual(extractCategoryFromName('DN50/PN16调节阀', '热力/阀门'), {
    category: '热力/阀门',
    displayName: 'DN50/PN16调节阀',
    group: '热力',
    subgroup: '阀门'
  })
})
