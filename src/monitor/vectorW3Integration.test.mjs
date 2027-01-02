import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let dx, docMod, exportSvgMod, modelMod, bakeMod, themeMod, printMod, docStoreMod, sceneSyncMod

function makeCanvas() {
  const context = {
    font: '',
    save() {}, restore() {}, beginPath() {}, rotate() {},
    scale() {}, translate() {}, moveTo() {}, lineTo() {}, bezierCurveTo() {}, closePath() {},
    arc() {}, arcTo() {}, rect() {}, clip() {}, stroke() {}, fill() {}, strokeRect() {}, fillRect() {},
    ellipse() {}, fillText() {}, strokeText() {}, drawImage() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({ setTransform() {} }),
    measureText(text) {
      const len = Array.from(String(text)).length
      return {
        width: len * 8,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: len * 8,
        actualBoundingBoxAscent: 8,
        actualBoundingBoxDescent: 2
      }
    }
  }
  return {
    width: 300,
    height: 150,
    getContext: () => context
  }
}

function assertWellFormedXml(xml) {
  const stripped = xml.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, '')
  assert.equal(stripped.includes('&'), false, '存在未转义的 & 字符')
  const stack = []
  const tagRe = /<(\/?)([a-zA-Z_][\w:.-]*)([^>]*?)(\/?)>/g
  let match
  while ((match = tagRe.exec(xml)) !== null) {
    const [, closing, name, , selfClosing] = match
    if (closing) assert.equal(stack.pop(), name, `标签闭合不匹配: </${name}>`)
    else if (!selfClosing) stack.push(name)
  }
  assert.deepEqual(stack, [], `存在未闭合标签: ${stack.join(', ')}`)
}

before(async () => {
  globalThis.document = {
    createElement: makeCanvas,
    fonts: { ready: Promise.resolve(), check: () => true }
  }
  globalThis.Image = class {
    src = ''
    complete = true
    naturalWidth = 64
    naturalHeight = 64
    removeAttribute(k) { if (k === 'src') this.src = '' }
  }
  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    resolve: {
      alias: {
        '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'),
        '@dx/canvas': path.resolve('src/dxCanvas/index.ts'),
        '@': path.resolve('src')
      }
    },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;[dx, docMod, exportSvgMod, modelMod, bakeMod, themeMod, printMod, docStoreMod, sceneSyncMod] =
    await Promise.all([
      vite.ssrLoadModule('/src/dxCanvas/index.ts'),
      vite.ssrLoadModule('/src/monitor/document.ts'),
      vite.ssrLoadModule('/src/monitor/exportSvg.ts'),
      vite.ssrLoadModule('/src/monitor/model.ts'),
      vite.ssrLoadModule('/src/dxEditor/customSymbol/bakeSvg.ts'),
      vite.ssrLoadModule('/src/core/theme/svgThemeRewrite.ts'),
      vite.ssrLoadModule('/src/core/theme/printInk.ts'),
      vite.ssrLoadModule('/src/core/doc/store.ts'),
      vite.ssrLoadModule('/src/dxEditor/sceneSync.ts')
    ])
})

after(async () => {
  await vite?.close()
})

function buildSixPrimitivesChildren() {
  return [
    {
      uuid: 'vec-path-1',
      tag: 'Path',
      name: '带圆弧与镂空的受控路径',
      position: [40, 50],
      d: 'M0 20 A20 20 0 0120 0 H120 A20 20 0 01140 20 V80 H0 Z M45 30 H95 V60 H45 Z',
      fillRule: 'evenodd',
      pathLabel: {
        text: '10kV // 1# & A',
        ratio: 0.35,
        offset: -10,
        upright: true,
        fontSize: 12,
        color: '#EFF7FF'
      },
      style: {
        fillGradient: {
          type: 'linear',
          x0: 0, y0: 0, x1: 140, y1: 80,
          stops: [
            { offset: 0, color: '#102740' },
            { offset: 0.5, color: '#1D56B8' },
            { offset: 1, color: '#38BDF8' }
          ]
        },
        strokeStyle: '#EFF7FF',
        lineWidth: 2,
        glow: { color: '#38BDF8', blur: 14 }
      }
    },
    {
      uuid: 'clip-group-1',
      tag: 'Group',
      position: [220, 40],
      clipShape: { type: 'ellipse', cx: 60, cy: 45, rx: 58, ry: 42 },
      children: [
        {
          uuid: 'pat-hatch-45',
          tag: 'Rect',
          width: 60,
          height: 90,
          style: {
            fillPattern: {
              type: 'hatch-45',
              color: '#58CEFA',
              background: '#102740',
              spacing: 10,
              strokeWidth: 1.5
            },
            strokeStyle: '#EFF7FF'
          }
        },
        {
          uuid: 'pat-cross',
          tag: 'Rect',
          position: [60, 0],
          width: 60,
          height: 90,
          style: {
            fillPattern: {
              type: 'hatch-cross',
              color: '#FFCC69',
              spacing: 12,
              strokeWidth: 1.2
            }
          }
        }
      ]
    },
    {
      uuid: 'clip-box-1',
      tag: 'Box',
      position: [400, 60],
      padding: [12, 8],
      cornerRadius: 8,
      clipShape: { type: 'path', d: 'M-50 -30 H70 V40 H-50 Z' },
      style: {
        fillGradient: {
          type: 'radial',
          cx: 0, cy: 0, r: 60,
          stops: [
            { offset: 0, color: '#132B45' },
            { offset: 1, color: '#0B1E33' }
          ]
        },
        strokeStyle: '#58CEFA'
      },
      children: [
        {
          uuid: 'pat-dots',
          tag: 'Ellipse',
          width: 48,
          height: 32,
          style: {
            fillPattern: { type: 'dots', color: '#64EDC6', spacing: 8, radius: 1.8 }
          }
        },
        {
          uuid: 'pat-stripe',
          tag: 'Rect',
          position: [30, -14],
          width: 30,
          height: 28,
          style: {
            fillPattern: { type: 'stripe', color: '#FF8082', spacing: 6, angle: 30 }
          }
        }
      ]
    },
    {
      uuid: 'labeled-wire-draw',
      tag: 'Line',
      points: [[360, 180], [60, 180]],
      pathLabel: {
        text: '110kV母联 // Ⅰ回',
        ratio: 0.5,
        offset: -12,
        upright: true,
        fontSize: 13,
        color: '#FFCC69',
        letterSpacing: 1
      },
      style: {
        strokeStyle: '#FF8082',
        lineWidth: 3,
        glow: { color: '#FF8082', blur: 10 }
      },
      userData: { role: 'drawing', pathKind: 'straight' }
    }
  ]
}

test('E-W3 document.ts 白名单安全门禁：放行全部 6 项合法矢量原语并严格拒收一切越界或恶意载荷', () => {
  const { normalizeDocument, assertAppend, assertEditGeometry } = docMod
  const { emptyProject } = modelMod

  const validDoc = {
    schemaVersion: 2,
    project: { ...emptyProject('E-W3 六原语全链路验收'), background: '#0C1D31' },
    children: buildSixPrimitivesChildren()
  }

  const normalized = normalizeDocument(validDoc)
  assert.equal(normalized.children.length, 4)
  assert.doesNotThrow(() => assertEditGeometry(normalized.children))
  assert.doesNotThrow(() =>
    assertAppend(normalized, [
      {
        uuid: 'appended-path',
        tag: 'Path',
        d: 'M0 0 Q30 40 60 0 Z',
        style: { fillStyle: '#38BDF8' }
      }
    ])
  )

  const base = (child) => ({
    schemaVersion: 2,
    project: emptyProject('恶意输入拦截'),
    children: [child]
  })

  const badCases = [
    ['fillStyle 夹带 url()', { uuid: 'b1', tag: 'Rect', width: 20, height: 20, style: { fillStyle: 'url(#evil)' } }],
    ['渐变色标夹带 url()', {
      uuid: 'b2', tag: 'Rect', width: 20, height: 20,
      style: { fillGradient: { type: 'linear', x0: 0, y0: 0, x1: 10, y1: 10, stops: [{ offset: 0, color: 'url(#x)' }, { offset: 1, color: '#fff' }] } }
    }],
    ['渐变仅 1 个色标', {
      uuid: 'b3', tag: 'Rect', width: 20, height: 20,
      style: { fillGradient: { type: 'linear', x0: 0, y0: 0, x1: 10, y1: 10, stops: [{ offset: 0, color: '#000' }] } }
    }],
    ['渐变超过 8 个色标', {
      uuid: 'b4', tag: 'Rect', width: 20, height: 20,
      style: {
        fillGradient: {
          type: 'linear', x0: 0, y0: 0, x1: 10, y1: 10,
          stops: Array.from({ length: 9 }, (_, i) => ({ offset: i / 8, color: '#123456' }))
        }
      }
    }],
    ['未知 fillPattern 类型', {
      uuid: 'b5', tag: 'Rect', width: 20, height: 20,
      style: { fillPattern: { type: 'checkerboard', color: '#000', spacing: 10 } }
    }],
    ['非正数 fillPattern 间距', {
      uuid: 'b6', tag: 'Rect', width: 20, height: 20,
      style: { fillPattern: { type: 'dots', color: '#000', spacing: 0 } }
    }],
    ['Path d 超 16KB', {
      uuid: 'b7', tag: 'Path', d: 'M0 0 ' + 'L123 456 '.repeat(1900), style: { strokeStyle: '#000' }
    }],
    ['Path d 超 1024 段', {
      uuid: 'b8', tag: 'Path', d: 'M0 0' + 'h1'.repeat(1025), style: { strokeStyle: '#000' }
    }],
    ['Path d 非法指令 S', {
      uuid: 'b9', tag: 'Path', d: 'M0 0 S10 10 20 20', style: { strokeStyle: '#000' }
    }],
    ['Rect 非法挂载 clipShape', {
      uuid: 'b10', tag: 'Rect', width: 20, height: 20, clipShape: { type: 'rect', x: 0, y: 0, width: 10, height: 10 }
    }],
    ['Rect 非法挂载 pathLabel', {
      uuid: 'b11', tag: 'Rect', width: 20, height: 20, pathLabel: { text: 'bad' }
    }],
    ['pathLabel 含非法控制字符', {
      uuid: 'b12', tag: 'Line', points: [[0, 0], [50, 0]], pathLabel: { text: '10kV\x00' }, userData: { role: 'drawing' }
    }],
    ['glow blur 超出 64 上限', {
      uuid: 'b13', tag: 'Rect', width: 20, height: 20, style: { fillStyle: '#000', glow: { color: '#38BDF8', blur: 65 } }
    }],
    ['glow 颜色夹带注入', {
      uuid: 'b14', tag: 'Rect', width: 20, height: 20, style: { fillStyle: '#000', glow: { color: 'expression(alert(1))', blur: 8 } }
    }]
  ]

  for (const [label, child] of badCases) {
    assert.throws(() => normalizeDocument(base(child)), `${label} 必须被 normalizeDocument 拒收`)
  }
})

test('E-W3 exportSvg 三端对称导出、暗色/亮色主题重写与白纸打印深墨对比度达标', async () => {
  const { exportSvg, exportDrawingPagesSvg } = exportSvgMod
  const { emptyProject } = modelMod
  const { rewriteSvgForTheme } = themeMod
  const { resolveCanvasThemeProfilePure } = await vite.ssrLoadModule('/src/core/theme/canvasPalette.ts')
  const { contrastRatio } = await vite.ssrLoadModule('/src/core/theme/colorMath.ts')

  const doc = {
    schemaVersion: 2,
    project: { ...emptyProject('六原语导出测试'), background: '#0C1D31' },
    children: buildSixPrimitivesChildren()
  }

  const res = await exportSvg(doc)
  assertWellFormedXml(res.svg)

  assert.match(res.svg, /<path[^>]*data-uuid="vec-path-1"|<g[^>]*data-uuid="vec-path-1"/)
  assert.match(res.svg, /fill-rule="evenodd"/)
  assert.match(res.svg, /<clipPath id="dx-clip-[\w-]+"><ellipse/)
  assert.match(res.svg, /clip-path="url\(#dx-clip-[\w-]+\)"/)
  assert.match(res.svg, /<linearGradient id="dx-grad-[\w-]+"/)
  assert.match(res.svg, /<radialGradient id="dx-grad-[\w-]+"/)
  assert.match(res.svg, /fill="url\(#dx-grad-[\w-]+\)"/)
  assert.match(res.svg, /<pattern id="dx-pattern-[\w-]+"/)
  assert.match(res.svg, /<filter id="dx-glow-[\w-]+"[^>]*><feDropShadow dx="0" dy="0"/)
  assert.equal(res.svg.includes('<textPath'), false, 'exportSvg 沿线文字严禁使用 <textPath>')
  assert.equal(/url\(['"]/.test(res.svg), false, '所有 url(#...) 必须无引号')

  // 宣纸白日主题重写与白纸打印适配均保持合法 XML 且对比度 >= 4.5:1
  const lightProfile = resolveCanvasThemeProfilePure('#0C1D31', 'light', true)
  const themedLight = rewriteSvgForTheme(res.svg, lightProfile)
  assertWellFormedXml(themedLight)

  const printedPages = await exportDrawingPagesSvg(doc, { printFriendlyInk: true })
  assert.equal(printedPages.length, 1)
  assertWellFormedXml(printedPages[0].svg)
  assert.match(printedPages[0].svg, /data-role="background"[^>]*fill="#FFFFFF"/)
  const textFills = [...printedPages[0].svg.matchAll(/<text\b[^>]*\bfill="([^"]+)"/g)].map(m => m[1])
  assert.ok(textFills.length >= 10)
  for (const tf of textFills) {
    assert.ok(contrastRatio(tf, '#FFFFFF') >= 4.5, `打印沿线文字颜色 ${tf} 在白纸上对比度不足 4.5`)
  }
})

test('E-W3 bakeSvg 六原语全覆盖烘焙：100% 过 checkImage、<= 64KB、10kV // 1# 零误拦及大矩形高密图案自动降采样保护', () => {
  const { Creator, Rect } = dx
  const { checkImage } = docMod
  const { bakeSelectionToSvg } = bakeMod
  const { adaptSvgForWhitePaperPrint } = printMod

  // 1. 含全部 6 项新原语（及 "10kV // 1# & A" 电力字符）的选区烘焙
  const liveNodes = buildSixPrimitivesChildren().map(item => Creator.get(item.tag).one(item))
  const baked = bakeSelectionToSvg(liveNodes)
  assert.equal(baked.ok, true, baked.ok ? '' : baked.message)
  assert.ok(baked.byteLength <= 65536, `烘焙体积 ${baked.byteLength} 超过 64KB`)
  assert.doesNotThrow(() => checkImage(baked.svgSrc))

  const svgBody = baked.svg.replace(' xmlns="http://www.w3.org/2000/svg"', '')
  for (const forbidden of ['<pattern', '<textPath', '<filter', 'href=', 'xlink:href=', "url('", 'url("', '&', '//', '/*', '@', '\\']) {
    assert.equal(svgBody.includes(forbidden), false, `bakeSvg 严禁输出 "${forbidden}"`)
  }
  assert.match(baked.svg, /<clipPath id="dxc_\d+">/)
  assert.match(baked.svg, /<clipPath id="dxpc_\d+">/)
  assert.match(baked.svg, /<linearGradient id="dxg_\d+"/)
  assert.match(baked.svg, /<radialGradient id="dxg_\d+"/)
  assert.match(baked.svg, /fill="url\(#dxg_\d+\)"/)
  assert.match(baked.svg, /stroke-opacity="0\.\d+"/, 'glow 应降级为半透明加粗外描边')

  // 2. 大矩形 (960x960) 高密图案 (spacing=2) 降采样保护：无论是 dots 还是 hatch-cross 均远小于 64KB 且过 checkImage
  for (const patType of ['dots', 'hatch-cross', 'hatch-45', 'stripe']) {
    const hugeDenseRect = new Rect({
      width: 960,
      height: 960,
      style: {
        fillPattern: {
          type: patType,
          color: '#254F82',
          background: '#FBF9F4',
          spacing: 2,
          strokeWidth: 1.2,
          radius: 1
        },
        strokeStyle: '#254F82'
      }
    })
    const hugeBaked = bakeSelectionToSvg([hugeDenseRect])
    assert.equal(hugeBaked.ok, true, `${patType} 大矩形降采样烘焙失败: ${hugeBaked.ok ? '' : hugeBaked.message}`)
    assert.ok(hugeBaked.byteLength <= 65536, `${patType} 烘焙体积 ${hugeBaked.byteLength} > 64KB`)
    assert.doesNotThrow(() => checkImage(hugeBaked.svgSrc))
    // 验证单图形图案只生成 1 条合并 <path>
    const clippedGroups = hugeBaked.svg.match(/<g clip-path="url\(#dxpc_\d+\)"><path d="[^"]+"/g) ?? []
    assert.equal(clippedGroups.length, 1)
  }

  // 3. 烘焙产物经白纸打印适配后内嵌 URI 依然 100% 通过 checkImage
  const wrappedForPrint =
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">` +
    `<rect data-role="background" width="400" height="300" fill="#0C1D31"/>` +
    `<image href="${baked.svgSrc}" width="200" height="150"/></svg>`
  const printedWrap = adaptSvgForWhitePaperPrint(wrappedForPrint, '#0C1D31')
  const rewrittenUri = printedWrap.match(/<image href="([^"]+)"/)?.[1]
  assert.ok(rewrittenUri)
  assert.doesNotThrow(() => checkImage(rewrittenUri))
})

test('E-W3 DocStore -> SceneSync 增量同步：Path / clipShape / pathLabel 补丁实时更新存活画布实例', () => {
  const { Group, VectorPath } = dx
  const { createDocStore } = docStoreMod
  const { SceneSync } = sceneSyncMod
  const { emptyProject } = modelMod

  const store = createDocStore({
    schemaVersion: 2,
    project: emptyProject('增量同步测试'),
    children: []
  })
  const tree = new Group()
  const sync = new SceneSync({ tree })
  sync.mountPage(store.index.activePageId, store.doc.children)

  const c1 = store.transact('插入路径', tx => {
    tx.insert({
      uuid: 'p-sync-1',
      tag: 'Path',
      name: '母线弧',
      position: [10, 20],
      scale: [1, 1],
      rotate: 0,
      index: 0,
      d: 'M0 0 A30 30 0 0160 0',
      fillRule: 'evenodd',
      pathLabel: { text: 'Ⅰ段' },
      style: { strokeStyle: '#254F82', lineWidth: 2 },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    })
  })
  sync.applyCommit(c1, store)

  const live = sync.getNode('p-sync-1')
  assert.equal(live instanceof VectorPath, true)
  assert.equal(live.fillRule, 'evenodd')
  assert.equal(live.pathLabel?.text, 'Ⅰ段')

  const c2 = store.transact('更新路径', tx => {
    tx.update('p-sync-1', {
      d: 'M0 0 L80 0',
      pathLabel: { text: 'Ⅱ段', offset: -8 }
    })
  })
  sync.applyCommit(c2, store)
  assert.equal(sync.getNode('p-sync-1'), live, '增量更新必须保持原 VectorPath 实例引用不变')
  assert.equal(live.d, 'M0 0 L80 0')
  assert.equal(live.pathLabel?.text, 'Ⅱ段')
  assert.equal(live.pathLabel?.offset, -8)
})

test('E-W3 R1 防回归 [Major-4, Major-5, Minor-3]：glow 滤镜不包裹偏置 pathLabel、供热站金属插画零改色、烘焙图案 Ellipse 白纸高对比与非有限数容错', async () => {
  const fs = await import('node:fs')
  const { Ellipse, Group, Rect, VectorPath } = dx
  const { checkImage } = docMod
  const { exportSvg } = exportSvgMod
  const { emptyProject } = modelMod
  const { bakeSelectionToSvg } = bakeMod
  const { rewriteSvgDataUri, rewriteSvgForTheme } = themeMod
  const { adaptSvgForWhitePaperPrint } = printMod
  const { resolveCanvasThemeProfilePure } = await vite.ssrLoadModule('/src/core/theme/canvasPalette.ts')
  const { contrastRatio } = await vite.ssrLoadModule('/src/core/theme/colorMath.ts')
  const { decodeSvgDataUri } = await vite.ssrLoadModule('/src/core/svg/svgSafe.ts')
  const hsSymbols = await vite.ssrLoadModule('/src/monitor/heatStation/symbols.ts')

  // 1. [Major-4] exportSvg 中带 glow 与大偏移 pathLabel (offset: -40) 的 Line / Path：label <text> 位于 filter <g> 外部同级
  const glowLabelDoc = {
    schemaVersion: 2,
    project: { ...emptyProject('滤镜与偏置标签隔离测试'), background: '#0C1D31' },
    children: [
      {
        uuid: 'glow-path-offset',
        tag: 'Path',
        position: [60, 120],
        d: 'M 0 0 L 180 0',
        pathLabel: { text: '110kV主母', offset: -40, fontSize: 16, color: '#FF0000' },
        style: { strokeStyle: '#38BDF8', lineWidth: 3, glow: { color: '#38BDF8', blur: 16 } }
      },
      {
        uuid: 'glow-line-offset',
        tag: 'Line',
        points: [[60, 220], [240, 220]],
        pathLabel: { text: '旁路母线', offset: -40, fontSize: 16, color: '#FF0000' },
        style: { strokeStyle: '#38BDF8', lineWidth: 3, glow: { color: '#38BDF8', blur: 16 } },
        userData: { role: 'drawing', pathKind: 'straight' }
      }
    ]
  }
  const glowLabelSvg = (await exportSvg(glowLabelDoc)).svg
  assertWellFormedXml(glowLabelSvg)
  const filterGroups = [...glowLabelSvg.matchAll(/<g\b[^>]*\bfilter="url\(#dx-glow-[^"]+\)"[^>]*>([\s\S]*?)<\/g>/g)]
  assert.equal(filterGroups.length, 2, 'Line 与 Path 本体应各自包裹外发光 filter <g>')
  for (const fg of filterGroups) {
    assert.equal(fg[1].includes('<text'), false, '外发光 filter <g> 内部严禁包裹偏置 pathLabel <text>')
  }
  assert.ok((glowLabelSvg.match(/<text\b/g) ?? []).length >= 9, '全部沿线字符 <text> 必须在滤镜外完整输出')

  // 2. [Major-5] 供热站真实金属图元 PIPE_FLANGE_H / CONTROL_VALVE_2D / DIRT_STRAINER_2D 与 viewer/heatstation.svg 100% 零改色
  const darkProf = resolveCanvasThemeProfilePure('#F6F9FD', 'dark', true)
  const lightProf = resolveCanvasThemeProfilePure('#0C1D31', 'light', true)
  for (const key of ['PIPE_FLANGE_H', 'CONTROL_VALVE_2D', 'DIRT_STRAINER_2D']) {
    const uri = hsSymbols[key]
    assert.equal(rewriteSvgDataUri(uri, darkProf), uri, `${key} 切暗色主题不得改色`)
    assert.equal(rewriteSvgDataUri(uri, lightProf), uri, `${key} 切亮色主题不得改色`)
    const raw = decodeSvgDataUri(uri)
    assert.equal(adaptSvgForWhitePaperPrint(raw, '#0C1D31'), raw, `${key} 直接白纸打印适配不得改色`)
    const embedded = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect data-role="background" width="100" height="100" fill="#0C1D31"/><image href="${uri}" width="50" height="50"/></svg>`
    assert.ok(adaptSvgForWhitePaperPrint(embedded, '#0C1D31').includes(`href="${uri}"`), `${key} 内嵌白纸打印不得改色`)
  }
  const heatstationCover = fs.readFileSync(path.resolve('src/monitor/viewer/heatstation.svg'), 'utf8')
  assert.equal(rewriteSvgForTheme(heatstationCover, darkProf), heatstationCover)
  assert.equal(rewriteSvgForTheme(heatstationCover, lightProf), heatstationCover)
  assert.equal(adaptSvgForWhitePaperPrint(heatstationCover, '#0C1D31'), heatstationCover)

  // 3. [Major-5] 烘焙带深底 fillPattern 的 Ellipse（完整椭圆 + 扇形弧）转白纸打印：底色标 surface -> #FFFFFF，斜线深墨 >= 4.5:1
  const patEllipse = new Ellipse({
    width: 100,
    height: 60,
    style: {
      fillPattern: { type: 'hatch-45', color: '#EFF7FF', background: '#102740', spacing: 10, strokeWidth: 1.6 },
      strokeStyle: '#EFF7FF',
      lineWidth: 2
    }
  })
  const bakedEll = bakeSelectionToSvg([patEllipse])
  assert.equal(bakedEll.ok, true)
  assert.doesNotThrow(() => checkImage(bakedEll.svgSrc))
  assert.match(bakedEll.svg, /<ellipse[^>]*data-fill-role="surface"/)

  const ellPrintDoc =
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="160" viewBox="0 0 200 160">` +
    `<rect data-role="background" width="200" height="160" fill="#0C1D31"/>` +
    `<image href="${bakedEll.svgSrc}" width="100" height="60"/></svg>`
  const printedEllDoc = adaptSvgForWhitePaperPrint(ellPrintDoc, '#0C1D31')
  const printedEllUri = printedEllDoc.match(/<image href="([^"]+)"/)?.[1]
  assert.ok(printedEllUri)
  assert.doesNotThrow(() => checkImage(printedEllUri))
  const printedEllSvg = decodeSvgDataUri(printedEllUri)
  const ellBg = printedEllSvg.match(/<ellipse[^>]*data-fill-role="surface"[^>]*fill="([^"]+)"/)?.[1]
  const ellHatch = printedEllSvg.match(/<g clip-path="url\(#dxpc_\d+\)"><path[^>]*stroke="([^"]+)"/)?.[1]
  assert.equal(ellBg, '#FFFFFF')
  assert.ok(ellHatch && contrastRatio(ellHatch, ellBg) >= 4.5, `烘焙图案 Ellipse 白纸打印对比度不足: ${ellHatch} vs ${ellBg}`)

  // 4. [Minor-3] 非有限数与负值边界容错（直接构造异常内存节点烘焙不产出 NaN / Infinity / 负半径）
  const dirtyGroup = new Group({
    clipShape: { type: 'rect', x: 0, y: 0, width: -20, height: 40, rx: Number.NaN }
  })
  const dirtyRect = new Rect({
    width: 60,
    height: 40,
    style: {
      fillGradient: {
        type: 'radial',
        cx: 30, cy: 20, r: -15, fx: Number.NaN, fy: Number.POSITIVE_INFINITY, r0: Number.POSITIVE_INFINITY,
        stops: [{ offset: Number.NaN, color: '#254F82' }, { offset: 1, color: '#38BDF8' }]
      },
      glow: { color: '#38BDF8', blur: Number.POSITIVE_INFINITY }
    }
  })
  dirtyGroup.add(dirtyRect)
  const dirtyBaked = bakeSelectionToSvg([dirtyGroup, new VectorPath({ d: 'M0 0 L40 0', style: { strokeStyle: '#254F82' } })])
  assert.equal(dirtyBaked.ok, true)
  assert.equal(/NaN|Infinity/.test(dirtyBaked.svg), false)
  assert.doesNotThrow(() => checkImage(dirtyBaked.svgSrc))
})
