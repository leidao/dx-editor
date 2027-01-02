import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let adapter
let themeMod

before(async () => {
  const storage = new Map()
  globalThis.window = {
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, val) => storage.set(key, String(val)),
      removeItem: key => storage.delete(key)
    }
  }
  globalThis.document = {
    documentElement: { dataset: {}, style: {} }
  }

  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  themeMod = await vite.ssrLoadModule('/src/shared/themeStore.ts')
  adapter = await vite.ssrLoadModule('/src/dxEditor/canvasThemeAdapter.ts')
})

after(async () => {
  await vite?.close()
})

test('follow-theme store defaults to true, persists to localStorage and notifies subscribers', () => {
  const {
    CANVAS_FOLLOW_THEME_KEY,
    getCanvasFollowTheme,
    setCanvasFollowTheme,
    subscribeCanvasFollowTheme
  } = adapter

  assert.equal(getCanvasFollowTheme(), true)
  let notified = 0
  const unsub = subscribeCanvasFollowTheme(() => { notified++ })

  setCanvasFollowTheme(false)
  assert.equal(getCanvasFollowTheme(), false)
  assert.equal(globalThis.window.localStorage.getItem(CANVAS_FOLLOW_THEME_KEY), 'false')
  assert.equal(notified, 1)

  // 重复写入相同值不重复广播
  setCanvasFollowTheme(false)
  assert.equal(notified, 1)

  setCanvasFollowTheme(true)
  assert.equal(getCanvasFollowTheme(), true)
  assert.equal(globalThis.window.localStorage.getItem(CANVAS_FOLLOW_THEME_KEY), 'true')
  assert.equal(notified, 2)

  unsub()
  setCanvasFollowTheme(false)
  setCanvasFollowTheme(true)
  assert.equal(notified, 2)
})

test('white-day Xuan-paper mode adapts dark-background stations with Song palette and WCAG contrast >= 4.5:1', () => {
  const {
    SONG_LIGHT_CANVAS_BG,
    SONG_LIGHT_GRID_MINOR,
    SONG_LIGHT_GRID_MAJOR,
    resolveCanvasThemeProfile,
    mapCanvasColor,
    contrastRatio
  } = adapter

  const profile = resolveCanvasThemeProfile('#0C1D31', 'light', true)
  assert.equal(profile.enabled, true)
  assert.equal(profile.sourceIsDark, true)
  assert.equal(profile.canvasBg, SONG_LIGHT_CANVAS_BG)
  assert.equal(profile.gridMinor, SONG_LIGHT_GRID_MINOR)
  assert.equal(profile.gridMajor, SONG_LIGHT_GRID_MAJOR)

  // 深蓝面板与趋势内槽映射为温润暖宣纸卡
  assert.equal(mapCanvasColor('#102740', profile, 'surface'), '#FBF9F4')
  assert.equal(mapCanvasColor('#0F243B', profile, 'surface'), '#FBF9F4')
  assert.equal(mapCanvasColor('#0B1E33', profile, 'surface'), '#EFEAE0')
  assert.equal(mapCanvasColor('#25415D', profile, 'border'), 'rgba(27, 46, 44, 0.18)')

  // 白/浅灰文字与中性线映射为深墨、次墨、弱墨，在 #F3EFE6 与 #FBF9F4 上对比度均 >= 4.5:1
  const textCases = [
    ['#FFFFFF', '#162423'],
    ['#EFF7FF', '#162423'],
    ['#F8FAFC', '#162423'],
    ['#E2E8F0', '#162423'],
    ['#CBD5E1', '#334E4A'],
    ['#AEC3D8', '#334E4A'],
    ['#94A3B8', '#526A66'],
    ['#738CA9', '#526A66']
  ]
  for (const [raw, expected] of textCases) {
    const mapped = mapCanvasColor(raw, profile, 'text')
    assert.equal(mapped, expected, `raw=${raw}`)
    assert.ok(contrastRatio(mapped, '#F3EFE6') >= 4.5, `${mapped} vs #F3EFE6 < 4.5`)
    assert.ok(contrastRatio(mapped, '#FBF9F4') >= 4.5, `${mapped} vs #FBF9F4 < 4.5`)
  }

  // 荧光高亮电力色保真色相映射为纸面高对比国标电力色，全部 >= 4.5:1
  const powerCases = [
    ['110kV 亮红', '#FF8082', '#C9362B'],
    ['35kV 亮黄', '#FFCC69', '#AD4E07'],
    ['10kV 天蓝', '#58CEFA', '#0E6E9E'],
    ['有功 薄荷绿', '#64EDC6', '#0F766E'],
    ['竹青 亮绿', '#4ADE80', '#147A38'],
    ['热告警 亮橙', '#FF914D', '#BA4312'],
    ['联络 亮紫', '#C084FC', '#7C3AED']
  ]
  for (const [label, raw, expected] of powerCases) {
    const mapped = mapCanvasColor(raw, profile, 'stroke')
    assert.equal(mapped, expected, label)
    const crPaper = contrastRatio(mapped, '#F3EFE6')
    const crCard = contrastRatio(mapped, '#FBF9F4')
    assert.ok(crPaper >= 4.5, `${label} (${mapped}) contrast on #F3EFE6 is ${crPaper.toFixed(2)} < 4.5`)
    assert.ok(crCard >= 4.5, `${label} (${mapped}) contrast on #FBF9F4 is ${crCard.toFixed(2)} < 4.5`)
  }
})

test('white-day Xuan-paper mode preserves ink and electrical colors on light-background drawings', () => {
  const { resolveCanvasThemeProfile, mapCanvasColor } = adapter
  const profile = resolveCanvasThemeProfile('#F6F9FD', 'light', true)
  assert.equal(profile.canvasBg, '#F3EFE6')
  assert.equal(profile.sourceIsDark, false)

  // 原有深色文字与高对比电气色 100% 保持原样
  for (const keep of ['#183452', '#617895', '#1B68D7', '#008879', '#d52324', '#00b347', '#1852e6', '#EE3388']) {
    assert.equal(mapCanvasColor(keep, profile, 'text'), keep)
    assert.equal(mapCanvasColor(keep, profile, 'stroke'), keep)
  }
  // 纯白卡片底色柔和融入暖宣纸卡 #FBF9F4，彩色矩形保持原色
  assert.equal(mapCanvasColor('#FFFFFF', profile, 'surface'), '#FBF9F4')
  assert.equal(mapCanvasColor('#d52324', profile, 'surface'), '#d52324')
  // 纯白单线 SVG 符号在宣纸底上自动转深墨防隐身
  assert.equal(mapCanvasColor('#FFFFFF', profile, 'svgStroke'), '#162423')
})

test('night Xuan-ink mode harmonizes dark stations and lifts light-background stations to >= 4.5:1 contrast', () => {
  const {
    SONG_DARK_CANVAS_BG,
    SONG_DARK_GRID_MINOR,
    resolveCanvasThemeProfile,
    mapCanvasColor,
    contrastRatio
  } = adapter

  // 1) 深底图纸（如澄江 #0C1D31）切入深黛玄墨
  const darkSrcProfile = resolveCanvasThemeProfile('#0C1D31', 'dark', true)
  assert.equal(darkSrcProfile.canvasBg, SONG_DARK_CANVAS_BG)
  assert.equal(darkSrcProfile.gridMinor, SONG_DARK_GRID_MINOR)
  assert.equal(mapCanvasColor('#102740', darkSrcProfile, 'surface'), '#152423')
  assert.equal(mapCanvasColor('#132B45', darkSrcProfile, 'surface'), '#1A2D2B')
  assert.equal(mapCanvasColor('#25415D', darkSrcProfile, 'border'), 'rgba(142, 184, 174, 0.22)')
  assert.equal(mapCanvasColor('#EFF7FF', darkSrcProfile, 'text'), '#EFECE4')
  assert.equal(mapCanvasColor('#AEC3D8', darkSrcProfile, 'text'), '#A2BBB6')
  // 原高亮电压色保持醒目且对比度 >= 4.5:1
  for (const vivid of ['#FF8082', '#FFCC69', '#58CEFA', '#64EDC6']) {
    const mapped = mapCanvasColor(vivid, darkSrcProfile, 'stroke')
    assert.equal(mapped, vivid)
    assert.ok(contrastRatio(mapped, '#0E1716') >= 4.5)
  }

  // 2) 浅底图纸（如东港/云岚/空白图 #F6F9FD / #FFFFFF）切入深黛玄墨
  const lightSrcProfile = resolveCanvasThemeProfile('#FFFFFF', 'dark', true)
  assert.equal(lightSrcProfile.canvasBg, '#0E1716')
  assert.equal(mapCanvasColor('#FFFFFF', lightSrcProfile, 'surface'), '#182927')
  assert.equal(mapCanvasColor('#F6F9FD', lightSrcProfile, 'surface'), '#182927')
  assert.equal(mapCanvasColor('#183452', lightSrcProfile, 'text'), '#EFECE4')
  assert.equal(mapCanvasColor('#000000', lightSrcProfile, 'text'), '#EFECE4')
  assert.equal(mapCanvasColor('#617895', lightSrcProfile, 'text'), '#A2BBB6')

  for (const darkInk of ['#183452', '#000000', '#617895', '#1B68D7', '#008879', '#254F82', '#A00100', '#6746AF', '#B76822']) {
    const mapped = mapCanvasColor(darkInk, lightSrcProfile, 'stroke')
    const crBg = contrastRatio(mapped, '#0E1716')
    const crCard = contrastRatio(mapped, '#182927')
    assert.ok(crBg >= 4.5, `${darkInk} -> ${mapped} on #0E1716 contrast ${crBg.toFixed(2)} < 4.5`)
    assert.ok(crCard >= 4.5, `${darkInk} -> ${mapped} on #182927 contrast ${crCard.toFixed(2)} < 4.5`)
  }
})

test('disabling follow-theme passes 100% of backgrounds, colors, SVGs and canvas context calls through untouched', () => {
  const {
    resolveCanvasThemeProfile,
    mapCanvasColor,
    rewriteSvgDataUri,
    createThemedCanvasContext
  } = adapter

  const rawProfile = resolveCanvasThemeProfile('#0C1D31', 'light', false)
  assert.equal(rawProfile.enabled, false)
  assert.equal(rawProfile.canvasBg, '#0C1D31')
  assert.equal(rawProfile.gridMinor, '#36516E')

  const samples = ['#0C1D31', '#102740', '#FF8082', '#FFCC69', '#58CEFA', '#EFF7FF', '#000000', '#FFFFFF']
  for (const color of samples) {
    for (const role of ['text', 'stroke', 'ink', 'svgStroke', 'surface', 'barFill', 'border', 'shadow']) {
      assert.equal(mapCanvasColor(color, rawProfile, role), color)
    }
  }

  const svgUri = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><path stroke="#FFCC69" fill="none"/></svg>')
  assert.equal(rewriteSvgDataUri(svgUri, rawProfile), svgUri)

  // 验证 SVG 符号重写在开启时适配线条且不触碰 <mask> 与透明端口圆
  const lightProfile = resolveCanvasThemeProfile('#0C1D31', 'light', true)
  const complexSymbol =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">' +
    '<defs><mask id="m1"><rect width="80" height="80" fill="#000000"/></mask></defs>' +
    '<g stroke="#FFCC69" fill="none"><path d="M0 0L80 80"/></g>' +
    '<ellipse cx="40" cy="5" rx="3" ry="3" fill="#FFFFFF" fillOpacity="0"/>' +
    '</svg>'
  const themedSvg = adapter.rewriteSvgForTheme(complexSymbol, lightProfile)
  assert.ok(themedSvg.includes('stroke="#AD4E07"'))
  assert.ok(themedSvg.includes('<mask id="m1"><rect width="80" height="80" fill="#000000"/></mask>'))
  assert.ok(themedSvg.includes('fill="#FFFFFF" fillOpacity="0"'))

  // 验证 Canvas 2D 代理在启用/关闭两态下的落笔颜色与 save/restore 栈隔离
  const log = []
  const fakeRawCtx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    shadowColor: 'rgba(0,0,0,0)',
    lineWidth: 2,
    save() { log.push(['save']) },
    restore() { log.push(['restore']) },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fillRect(x, y, w, h) { log.push(['fillRect', this.fillStyle, w, h]) },
    fillText(text) { log.push(['fillText', this.fillStyle, text]) },
    stroke() { log.push(['stroke', this.strokeStyle]) }
  }

  let activeProfile = lightProfile
  const proxy = createThemedCanvasContext(fakeRawCtx, () => activeProfile)
  proxy.save()
  proxy.fillStyle = '#102740'
  proxy.fillRect(0, 0, 380, 200)
  // 读取 proxy.fillStyle 仍返回原始输入值，零篡改调用方读取语义
  assert.equal(proxy.fillStyle, '#102740')
  proxy.fillStyle = '#EFF7FF'
  proxy.fillText('澄江枢纽站', 0, 26)
  proxy.strokeStyle = '#FF8082'
  proxy.beginPath()
  proxy.moveTo(0, 0)
  proxy.lineTo(100, 0)
  proxy.stroke()
  proxy.restore()

  assert.deepEqual(log, [
    ['save'],
    ['fillRect', '#FBF9F4', 380, 200],
    ['fillText', '#162423', '澄江枢纽站'],
    ['stroke', '#C9362B'],
    ['restore']
  ])

  log.length = 0
  activeProfile = rawProfile
  proxy.fillStyle = '#102740'
  proxy.fillRect(0, 0, 380, 200)
  proxy.fillStyle = '#EFF7FF'
  proxy.fillText('澄江枢纽站', 0, 26)
  assert.deepEqual(log, [
    ['fillRect', '#102740', 380, 200],
    ['fillText', '#EFF7FF', '澄江枢纽站']
  ])

  // 确保全局工作台主题切回默认 light
  themeMod.setWorkbenchTheme('light')
})

test('static trend blueprint placeholder draws celadon border, dashed reference grid and baseline waveform', () => {
  const { resolveCanvasThemeProfile, paintTrendBlueprintPlaceholder } = adapter
  for (const mode of ['light', 'dark']) {
    const profile = resolveCanvasThemeProfile('#0C1D31', mode, true)
    const calls = []
    const ctx = {
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
      save() { calls.push('save') },
      restore() { calls.push('restore') },
      setLineDash(d) { calls.push(['dash', d.length]) },
      strokeRect(x, y, w, h) { calls.push(['strokeRect', this.strokeStyle, w, h]) },
      beginPath() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      stroke() { calls.push(['stroke', this.strokeStyle, this.lineWidth]) },
      fill() { calls.push(['fill']) },
      arc() { calls.push(['arc']) },
      createLinearGradient() {
        return { addColorStop() {} }
      }
    }
    paintTrendBlueprintPlaceholder(ctx, 324, 90, profile, { hasOwnBorder: false, rawAccent: '#64EDC6' })
    assert.ok(calls.some(c => Array.isArray(c) && c[0] === 'strokeRect' && c[2] === 323 && c[3] === 89))
    assert.ok(calls.some(c => Array.isArray(c) && c[0] === 'dash' && c[1] === 2))
    assert.ok(calls.some(c => Array.isArray(c) && c[0] === 'arc'))
  }
})
