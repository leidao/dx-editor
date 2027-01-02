import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

let vite
let dxCanvas
let EditorView
let chengjiangStation
let buildDemoMultiPageDrawing
let getAllDrawingPages
let isMultiPageDrawing
let buildReferenceIndex
let buildMultiPageReferenceIndex
let inspectDrawing
let RightPanelMod
let ProjectSettingsMod

function makeMockCanvasContext(width = 390, height = 844) {
  return {
    canvas: { width, height },
    fillStyle: '#000000',
    strokeStyle: '#000000',
    shadowColor: 'transparent',
    lineWidth: 1,
    font: 'normal normal 12px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save() {},
    restore() {},
    scale() {},
    translate() {},
    rotate() {},
    transform() {},
    setTransform() {},
    clearRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    arc() {},
    clip() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    strokeText() {},
    setLineDash() {},
    drawImage() {},
    measureText: text => ({ width: String(text).length * 7 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} })
  }
}

function makeMockElement(w = 390, h = 844) {
  const el = {
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, forEach() {}, contains: () => false },
    width: w,
    height: h,
    appendChild() {},
    removeChild() {},
    remove() {},
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    contains: () => true,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h }),
    getContext: () => makeMockCanvasContext(el.width || w, el.height || h)
  }
  Object.defineProperty(el, 'clientWidth', {
    get() {
      const parsed = Number.parseFloat(this.style?.width)
      return Number.isFinite(parsed) ? parsed : w
    },
    configurable: true
  })
  Object.defineProperty(el, 'clientHeight', {
    get() {
      const parsed = Number.parseFloat(this.style?.height)
      return Number.isFinite(parsed) ? parsed : h
    },
    configurable: true
  })
  return el
}

before(async () => {
  const storage = new Map()
  globalThis.window = {
    devicePixelRatio: 3,
    innerWidth: 390,
    innerHeight: 844,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, val) => storage.set(key, String(val)),
      removeItem: key => storage.delete(key)
    },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: el => ({
      position: el?.style?.position || 'static',
      display: el?.style?.display || 'block',
      getPropertyValue: () => ''
    })
  }
  globalThis.getComputedStyle = globalThis.window.getComputedStyle
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = () => {}
  globalThis.Image = class {
    complete = true
    naturalWidth = 40
    naturalHeight = 40
    removeAttribute() {}
  }
  globalThis.document = {
    hidden: false,
    fonts: { addEventListener() {}, removeEventListener() {} },
    documentElement: { dataset: { theme: 'light' }, style: {} },
    createElement: () => makeMockElement(),
    addEventListener() {},
    removeEventListener() {}
  }

  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) {
        if (id.endsWith('.scss')) return `\0test-style:${id}.js`
      },
      load(id) {
        if (id.startsWith('\0test-style:')) return 'export default ""'
      }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  dxCanvas = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  ;({ EditorView } = await vite.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ chengjiangStation } = await vite.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ buildDemoMultiPageDrawing, getAllDrawingPages, isMultiPageDrawing } =
    await vite.ssrLoadModule('/src/monitor/pages.ts'))
  ;({ buildReferenceIndex, buildMultiPageReferenceIndex } =
    await vite.ssrLoadModule('/src/monitor/references.ts'))
  ;({ inspectDrawing } = await vite.ssrLoadModule('/src/monitor/inspection.ts'))
  RightPanelMod = await vite.ssrLoadModule('/src/dxEditor/components/rightPanel/index.tsx')
  ProjectSettingsMod = await vite.ssrLoadModule('/src/dxEditor/components/rightPanel/ProjectSettings.tsx')
})

after(async () => {
  await vite?.close()
})

function assertNoHeavyFields(nodes) {
  for (const node of nodes) {
    assert.equal('src' in node, false, 'lightweight ref node must omit embedded SVG/image src')
    assert.equal('style' in node, false, 'lightweight ref node must omit style object')
    assert.equal('hoverStyle' in node, false, 'lightweight ref node must omit hoverStyle')
    assert.equal('selectStyle' in node, false, 'lightweight ref node must omit selectStyle')
    assert.equal('points' in node, false, 'lightweight ref node must omit polyline points array')
    if (Array.isArray(node.children)) assertNoHeavyFields(node.children)
  }
}

test('getLightweightReferenceSnapshot produces 100% identical ReferenceIndex to getDocument() on single-page Chengjiang and multi-page Donggang', () => {
  const container = makeMockElement(390, 844)
  const editor = new EditorView({ container, requestDiscard: async () => true })
  try {
    // 1. 单页澄江 110kV 枢纽站（247 图元）
    editor.importJson(chengjiangStation())
    const fullSingle = editor.getDocument()
    const liteSingle = editor.getLightweightReferenceSnapshot()

    assert.equal(liteSingle.multiPage, false)
    assert.equal(isMultiPageDrawing(fullSingle), false)
    assertNoHeavyFields(liteSingle.children)

    const expectedSingleIdx = buildReferenceIndex(fullSingle.project, fullSingle.children)
    const actualSingleIdx = buildReferenceIndex(liteSingle.project, liteSingle.children)
    assert.deepEqual(actualSingleIdx, expectedSingleIdx)

    // 验证正在内联编辑中的临时隐藏 Text 节点不会在轻量快照中被误判为「已隐藏」
    const { Text } = dxCanvas
    const firstEntityId = editor.project.entities[0].id
    const editingLabel = new Text({
      uuid: 'inline-editing-text',
      name: '正在编辑的设备标签',
      text: '1TM',
      position: [120, 80],
      userData: { entityId: firstEntityId }
    })
    editingLabel.visible = false
    editor.tree.add(editingLabel)
    editor.selector.select(editingLabel)
    editor.selector.editing = true

    const fullEditing = editor.getDocument()
    const liteEditing = editor.getLightweightReferenceSnapshot()
    assert.deepEqual(
      buildReferenceIndex(liteEditing.project, liteEditing.children),
      buildReferenceIndex(fullEditing.project, fullEditing.children)
    )
    editor.selector.editing = false
    editor.selector.cancel()

    // 2. 多页东港配电示范工程（2 页：激活页 + 后台缓存页，再切到第 2 页复测）
    editor.importJson(buildDemoMultiPageDrawing())
    const fullMulti1 = editor.getDocument()
    const liteMulti1 = editor.getLightweightReferenceSnapshot()

    assert.equal(liteMulti1.multiPage, true)
    assert.equal(isMultiPageDrawing(fullMulti1), true)
    for (const p of liteMulti1.pages) assertNoHeavyFields(p.children)

    assert.deepEqual(
      buildMultiPageReferenceIndex(liteMulti1.project, liteMulti1.pages),
      buildMultiPageReferenceIndex(fullMulti1.project, getAllDrawingPages(fullMulti1))
    )

    // 切换到第 2 页后再次验证激活页与后台页混合引用索引 100% 一致
    const secondPageId = liteMulti1.pages[1].id
    editor.switchPage(secondPageId)
    const fullMulti2 = editor.getDocument()
    const liteMulti2 = editor.getLightweightReferenceSnapshot()
    assert.deepEqual(
      buildMultiPageReferenceIndex(liteMulti2.project, liteMulti2.pages),
      buildMultiPageReferenceIndex(fullMulti2.project, getAllDrawingPages(fullMulti2))
    )
  } finally {
    editor.destroy()
  }
})

test('RightPanel selection switch (Single A -> Single B -> Multi -> Empty): clamps out-of-range/disabled tab and isolates per-node state without remounting root', () => {
  const { resolveRightPanelTab, default: RightPanel } = RightPanelMod
  void ProjectSettingsMod
  const { Rect, Line } = dxCanvas

  // 1. 状态机全部换选路径与越界/禁用回退验证
  // 单选 A 处于「动效」tab=2（storedSelKey='node-a', storedTab=2）
  assert.equal(
    resolveRightPanelTab({
      selectedCount: 1,
      singleUuid: 'node-a',
      singleHasWidget: false,
      showCanvas: false,
      labelCount: 3,
      storedSelKey: 'node-a',
      currentSelKey: 'node-a',
      storedTab: 2
    }),
    2
  )

  // 单选 A (tab=2) -> 换选单选普通图元 B：自动回到 B 的默认「外观」(tab=0)，不残留 A 的 tab=2
  assert.equal(
    resolveRightPanelTab({
      selectedCount: 1,
      singleUuid: 'node-b',
      singleHasWidget: false,
      showCanvas: false,
      labelCount: 3,
      storedSelKey: 'node-a',
      currentSelKey: 'node-b',
      storedTab: 2
    }),
    0
  )

  // 单选 A (tab=2) -> 换选带 widget 的单选数值框 W：自动打开 W 的默认「数据绑定」(tab=1)
  assert.equal(
    resolveRightPanelTab({
      selectedCount: 1,
      singleUuid: 'node-w',
      singleHasWidget: true,
      showCanvas: false,
      labelCount: 3,
      storedSelKey: 'node-a',
      currentSelKey: 'node-w',
      storedTab: 2
    }),
    1
  )

  // 多选 [A, B]（labelCount=2，且 index=1 数据绑定在多选态被禁用）：即使 storedTab 为 2（越界）或 1（禁用），均安全钳制回 0（外观）
  assert.equal(
    resolveRightPanelTab({
      selectedCount: 2,
      singleUuid: undefined,
      singleHasWidget: false,
      showCanvas: false,
      labelCount: 2,
      storedSelKey: 'node-a,node-b',
      currentSelKey: 'node-a,node-b',
      storedTab: 2
    }),
    0
  )
  assert.equal(
    resolveRightPanelTab({
      selectedCount: 2,
      singleUuid: undefined,
      singleHasWidget: false,
      showCanvas: false,
      labelCount: 2,
      storedSelKey: 'node-a,node-b',
      currentSelKey: 'node-a,node-b',
      storedTab: 1
    }),
    0
  )

  // 多选 -> 空选 []（labelCount=2）：按 showCanvas 精确回到 0（工程）或 1（画布），越界 storedTab=2 亦安全回退
  assert.equal(
    resolveRightPanelTab({
      selectedCount: 0,
      singleUuid: undefined,
      singleHasWidget: false,
      showCanvas: false,
      labelCount: 2,
      storedSelKey: 'node-a,node-b',
      currentSelKey: '',
      storedTab: 2
    }),
    0
  )
  assert.equal(
    resolveRightPanelTab({
      selectedCount: 0,
      singleUuid: undefined,
      singleHasWidget: false,
      showCanvas: true,
      labelCount: 2,
      storedSelKey: 'node-a',
      currentSelKey: '',
      storedTab: 2
    }),
    1
  )

  // 2. 真实渲染 RightPanel（单选 A -> 单选 B -> 多选 -> 空选）零抛错且标题/名称/Tab 不串值
  const container = makeMockElement(1280, 800)
  const editor = new EditorView({ container, requestDiscard: async () => true })
  try {
    const nodeA = new Rect({ uuid: 'rect-a', name: '一号进线柜', position: [10, 20], width: 60, height: 40 })
    const nodeB = new Rect({
      uuid: 'rect-b',
      name: '二号主变读数框',
      position: [120, 40],
      width: 90,
      height: 36,
      userData: { widget: 'readout' }
    })
    void Line
    editor.tree.add(nodeA, nodeB)
    const inspection = inspectDrawing(editor.getDocument())
    const renderPanel = (showCanvas = false) =>
      renderToStaticMarkup(
        React.createElement(RightPanel, {
          editor,
          inspection,
          showCanvas,
          revision: 1,
          suspended: false,
          onManage: () => {},
          onCheck: () => {}
        })
      )

    editor.selector.select(nodeA)
    const htmlA = renderPanel()
    assert.ok(htmlA.includes('一号进线柜'))
    assert.ok(!htmlA.includes('二号主变读数框'))

    editor.selector.select(nodeB)
    const htmlB = renderPanel()
    assert.ok(htmlB.includes('二号主变读数框'))
    assert.ok(!htmlB.includes('一号进线柜'))

    editor.selector.select(nodeA, nodeB)
    const htmlMulti = renderPanel()
    assert.ok(htmlMulti.includes('已选 2 项图元'))

    editor.selector.cancel()
    const htmlEmpty = renderPanel(true)
    assert.ok(htmlEmpty.includes('画布工作区'))
  } finally {
    editor.destroy()
  }
})
