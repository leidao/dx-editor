/**
 * DX-V2 Wave 2（写入方向倒转：DocStore + SceneSync）硬指标对比实测脚本。
 * 运行命令：node scripts/bench-w2-verify.mjs
 *
 * 对照基线：scripts/perf-baseline-w1.json
 * 硬性门槛：
 * - 停工指标 #5：2,500 合成场景与 3,690 真实节点地图单次编辑耗时相对 W1 基线下降 >= 80%；
 * - 停工指标 #7：真实浏览器 1440×900 + CDP 6× CPU 降速下平移与拖拽 FPS >= W1 基线的 90%，
 *   并实测断言相机视角与被拖图元确实发生显著非零位移（px）。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE_PATH = path.join(REPO_ROOT, 'scripts', 'perf-baseline-w1.json')
const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))

function round3(n) {
  return Number(n.toFixed(3))
}

function summarizeMs(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const mean = sorted.reduce((acc, v) => acc + v, 0) / Math.max(1, n)
  const median = sorted[Math.floor(n * 0.5)] ?? mean
  const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))] ?? mean
  return {
    samples: n,
    meanMs: round3(mean),
    medianMs: round3(median),
    p95Ms: round3(p95)
  }
}

function buildSynthetic2500Diagram() {
  const children = []
  for (let i = 0; i < 25; i++) {
    children.push({
      tag: 'Group',
      uuid: `group-${i}`,
      name: `${i} 号间隔`,
      position: [0, i * 32],
      children: Array.from({ length: 99 }, (_, j) => ({
        tag: 'Rect',
        uuid: `item-${i}-${j}`,
        name: `元件 ${j}`,
        position: [j * 28, 0],
        width: 20,
        height: 20
      }))
    })
  }
  return { children }
}

async function measureW2EditLatency() {
  const prevDoc = globalThis.document
  const prevImg = globalThis.Image
  globalThis.document = {
    documentElement: { dataset: {}, style: {} },
    createElement: () => ({
      getContext: () => ({
        measureText: s => ({ width: String(s).length * 8 }),
        save() {},
        restore() {}
      })
    })
  }
  globalThis.Image = class {}

  const server = await createServer({
    root: REPO_ROOT,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [
      {
        name: 'ignore-scss-in-w2-bench',
        enforce: 'pre',
        resolveId(id) {
          if (id.endsWith('.scss')) return '\0test-style:' + id + '.js'
        },
        load(id) {
          if (id.startsWith('\0test-style:')) return 'export default ""'
        }
      }
    ],
    resolve: { alias: { '@dx/canvas/schema': path.join(REPO_ROOT, 'src/dxCanvas/schema.ts'), '@dx/canvas': path.join(REPO_ROOT, 'src/dxCanvas/index.ts'), '@': path.join(REPO_ROOT, 'src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  try {
    const { EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts')
    const { Group } = await server.ssrLoadModule('/src/dxCanvas/index.ts')
    const { default: History } = await server.ssrLoadModule('/src/dxEditor/history/historyManager.ts')
    const { loadGridNodeMapDrawing } = await server.ssrLoadModule('/src/nodemap/dxDrawingCase.ts')

    const runCase = (drawingInput, findTarget) => {
      const editor = Object.assign(Object.create(EditorView.prototype), {
        _listeners: new Map(),
        tree: new Group(),
        selector: { cancel() {} },
        tool: { toolMap: new Map() },
        render() {}
      })
      editor.tree.render = () => {}
      editor.history = new History(editor)
      editor.importJson(drawingInput)
      const target = findTarget(editor.tree)
      assert.ok(target, '未找到压测目标图元')

      const editCommitAndSyncMs = []
      const docRefReadMs = []
      const editPlusDocReadMs = []
      const objectCount = editor.docStore.index.byUuid.size

      const totalRuns = 45
      const warmup = 10
      for (let i = 0; i < totalRuns; i++) {
        const nextX = target.position.x + (i % 2 === 0 ? 5 : -5)
        const nextY = target.position.y
        const t0 = performance.now()
        editor.transact('移动', tx => tx.update(target.uuid, { position: [nextX, nextY] }))
        const t1 = performance.now()
        // W2 导出/自动保存直接消费不可变 store.doc 真源
        const latestDoc = editor.docStore.doc
        assert.ok(latestDoc.children.length > 0)
        const t2 = performance.now()
        if (i >= warmup) {
          editCommitAndSyncMs.push(t1 - t0)
          docRefReadMs.push(t2 - t1)
          editPlusDocReadMs.push(t2 - t0)
        }
      }
      assert.equal(editor.history.current >= 30, true)
      editor.history.destroy()
      return {
        objectCount,
        singleEditTransactAndSceneSync: summarizeMs(editCommitAndSyncMs),
        docSnapshotRead: summarizeMs(docRefReadMs),
        editPlusDocSnapshot: summarizeMs(editPlusDocReadMs)
      }
    }

    const synthetic2500 = runCase(buildSynthetic2500Diagram(), tree => tree.children[0].children[0])
    const nodeMapDoc = await loadGridNodeMapDrawing()
    const nodeMapReal = runCase(nodeMapDoc, tree => {
      let found = null
      tree.traverse(n => {
        if (!found && n !== tree && !n.children?.length) found = n
      })
      return found
    })
    return { synthetic2500, nodeMapReal }
  } finally {
    await server.close()
    globalThis.document = prevDoc
    globalThis.Image = prevImg
  }
}

async function measureW2BrowserFps6xThrottle() {
  const webServer = await createServer({
    root: REPO_ROOT,
    configFile: path.join(REPO_ROOT, 'vite.config.ts'),
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, strictPort: false, open: false }
  })
  await webServer.listen()
  const addr = webServer.httpServer.address()
  const port = typeof addr === 'object' && addr ? addr.port : 8029
  const url = `http://127.0.0.1:${port}/dx-editor/`

  const browser = await chromium.launch({ headless: true })
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      locale: 'zh-CN'
    })
    const page = await context.newPage()
    await page.goto(url, { waitUntil: 'networkidle' })
    await page.locator('.dx-project-title').filter({ hasText: '澄江枢纽站' }).waitFor()
    await page.waitForTimeout(250)

    const cdp = await context.newCDPSession(page)

    const startRafSampler = opts =>
      page.evaluate(
        ({ mode, uuid }) =>
          new Promise(resolve => {
            const deltas = []
            const ed = globalThis.document.querySelector('#dx_container')?.__dxEditor
            const startCam = ed ? [ed.camera.position.x, ed.camera.position.y] : [0, 0]
            const targetNode = uuid ? ed?.getLiveNode?.(uuid) : ed?.selector?.list?.[0]
            const startNode = targetNode ? [targetNode.position.x, targetNode.position.y] : [0, 0]
            let peakCamDeltaPx = 0
            let peakNodeDeltaPx = 0
            let prev = performance.now()
            let active = true
            globalThis.__stopBenchRaf = () => {
              active = false
            }
            const tick = now => {
              deltas.push(now - prev)
              prev = now
              if (ed) {
                const cd = Math.hypot(ed.camera.position.x - startCam[0], ed.camera.position.y - startCam[1])
                if (cd > peakCamDeltaPx) peakCamDeltaPx = cd
                const liveTarget = uuid ? ed.getLiveNode?.(uuid) : targetNode
                if (mode === 'drag' && liveTarget) {
                  const nd = Math.hypot(liveTarget.position.x - startNode[0], liveTarget.position.y - startNode[1])
                  if (nd > peakNodeDeltaPx) peakNodeDeltaPx = nd
                }
              }
              if (active) globalThis.requestAnimationFrame(tick)
              else {
                const endCam = ed ? [ed.camera.position.x, ed.camera.position.y] : startCam
                const liveTarget = uuid ? ed?.getLiveNode?.(uuid) : targetNode
                const endNode = liveTarget ? [liveTarget.position.x, liveTarget.position.y] : startNode
                resolve({
                  deltas,
                  peakCamDeltaPx,
                  netCamDeltaPx: Math.hypot(endCam[0] - startCam[0], endCam[1] - startCam[1]),
                  peakNodeDeltaPx,
                  netNodeDeltaPx: Math.hypot(endNode[0] - startNode[0], endNode[1] - startNode[1])
                })
              }
            }
            globalThis.requestAnimationFrame(now => {
              prev = now
              globalThis.requestAnimationFrame(tick)
            })
          }),
        opts
      )

    const summarizeFrames = ({ deltas, ...motion }) => {
      const valid = deltas.slice(1).filter(d => Number.isFinite(d) && d > 0)
      const stats = summarizeMs(valid)
      return {
        ...stats,
        effectiveFps: round3(1000 / Math.max(1, stats.meanMs)),
        medianFps: round3(1000 / Math.max(1, stats.medianMs)),
        peakCamDeltaPx: round3(motion.peakCamDeltaPx),
        netCamDeltaPx: round3(motion.netCamDeltaPx),
        peakNodeDeltaPx: round3(motion.peakNodeDeltaPx),
        netNodeDeltaPx: round3(motion.netNodeDeltaPx)
      }
    }

    const stageBox = await page.locator('#dx_container').boundingBox()
    assert.ok(stageBox, '未找到 #dx_container 画布区域')
    const cx = Math.round(stageBox.x + stageBox.width * 0.5)
    const cy = Math.round(stageBox.y + stageBox.height * 0.5)

    // 1. 6x CPU 降速测量 48 步连续画布平移（终点停在 1.5π 保留净相机位移并记录峰值相机位移）
    await page.keyboard.press('h')
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    const panRaf = startRafSampler({ mode: 'pan', uuid: null })
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    const steps = 48
    for (let i = 1; i <= steps; i++) {
      const angle = (i / steps) * Math.PI * 1.5
      await page.mouse.move(
        Math.round(cx + Math.cos(angle) * 140 - 140),
        Math.round(cy + Math.sin(angle) * 90)
      )
      await page.waitForTimeout(16)
    }
    await page.mouse.up()
    await page.evaluate(() => globalThis.__stopBenchRaf?.())
    const panResult = summarizeFrames(await panRaf)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })

    // 2. 切回选择工具放置断路器，在 6x CPU 降速下连续拖拽 48 步（终点停在 1.5π 保留净图元位移）
    await page.keyboard.press('a')
    const breakerTile = page.getByRole('button', { name: '放置断路器2', exact: true })
    await breakerTile.dragTo(page.locator('#dx_container'), {
      targetPosition: { x: Math.round(stageBox.width * 0.5), y: Math.round(stageBox.height * 0.5) }
    })
    await page.waitForTimeout(120)
    const placedInfo = await page.evaluate(() => {
      const container = globalThis.document.querySelector('#dx_container')
      const ed = container?.__dxEditor
      const node = ed?.selector?.list?.[0]
      if (!container || !ed || !node) return null
      const rect = container.getBoundingClientRect()
      const sz = node.size ? [node.size.x, node.size.y] : [20, 40]
      const pagePt = ed.tree.getPageByWorld(node.position.x + sz[0] * 0.5, node.position.y + sz[1] * 0.5)
      // 先取消选框四角缩放手柄遮挡，再直接从图元几何中心按下拖动整颗设备
      ed.selector.cancel()
      return {
        uuid: node.uuid,
        clientX: Math.round(rect.left + pagePt.x),
        clientY: Math.round(rect.top + pagePt.y)
      }
    })
    assert.ok(placedInfo, '未能成功放置并定位压测断路器图元')

    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    const dragRaf = startRafSampler({ mode: 'drag', uuid: placedInfo.uuid })
    await page.mouse.move(placedInfo.clientX, placedInfo.clientY)
    await page.mouse.down()
    for (let i = 1; i <= steps; i++) {
      const angle = (i / steps) * Math.PI * 1.5
      await page.mouse.move(
        Math.round(placedInfo.clientX + Math.sin(angle) * 120),
        Math.round(placedInfo.clientY + Math.cos(angle) * 80 - 80)
      )
      await page.waitForTimeout(16)
    }
    await page.mouse.up()
    await page.evaluate(() => globalThis.__stopBenchRaf?.())
    const dragResult = summarizeFrames(await dragRaf)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })

    await context.close()
    return {
      viewport: '1440x900',
      cpuThrottlingRate: 6,
      panCanvas: panResult,
      dragSymbolOnStation: dragResult
    }
  } finally {
    await browser.close()
    await webServer.close()
  }
}

const editW2 = await measureW2EditLatency()
const browserW2 = await measureW2BrowserFps6xThrottle()

const coreSamples = []
for (let i = 0; i < 3; i++) {
  const t0 = performance.now()
  execFileSync('pnpm', ['run', 'test:core'], { cwd: REPO_ROOT, stdio: 'pipe' })
  coreSamples.push(performance.now() - t0)
}
const testCoreMedianMs = summarizeMs(coreSamples).medianMs

const w1SynMs = baseline.editLatency2500.synthetic2500.editPlusSerialize.medianMs
const w2SynMs = editW2.synthetic2500.editPlusDocSnapshot.medianMs
const synDropPct = round3(((w1SynMs - w2SynMs) / w1SynMs) * 100)

const w1NodeMapMs = baseline.editLatency2500.nodeMapReal.editPlusSerialize.medianMs
const w2NodeMapMs = editW2.nodeMapReal.editPlusDocSnapshot.medianMs
const nodeMapDropPct = round3(((w1NodeMapMs - w2NodeMapMs) / w1NodeMapMs) * 100)

const w1PanFps = baseline.browser6xCpuThrottling.panCanvas.effectiveFps
const w2PanFps = browserW2.panCanvas.effectiveFps
const panRatioPct = round3((w2PanFps / w1PanFps) * 100)

const w1DragFps = baseline.browser6xCpuThrottling.dragSymbolOnStation.effectiveFps
const w2DragFps = browserW2.dragSymbolOnStation.effectiveFps
const dragRatioPct = round3((w2DragFps / w1DragFps) * 100)

const summary = {
  wave: 'DX-V2-W2',
  measuredAt: new Date().toISOString(),
  nodeVersion: process.version,
  editLatencyComparison: {
    synthetic2500: {
      w1BaselineMedianMs: w1SynMs,
      w2MedianMs: w2SynMs,
      w2P95Ms: editW2.synthetic2500.editPlusDocSnapshot.p95Ms,
      reductionPercent: synDropPct
    },
    nodeMap3690: {
      w1BaselineMedianMs: w1NodeMapMs,
      w2MedianMs: w2NodeMapMs,
      w2P95Ms: editW2.nodeMapReal.editPlusDocSnapshot.p95Ms,
      reductionPercent: nodeMapDropPct
    }
  },
  browser6xCpuComparison: {
    panCanvas: {
      w1BaselineFps: w1PanFps,
      w2EffectiveFps: w2PanFps,
      w2MeanFrameMs: browserW2.panCanvas.meanMs,
      w2P95FrameMs: browserW2.panCanvas.p95Ms,
      retentionPercent: panRatioPct,
      peakCameraDisplacementPx: browserW2.panCanvas.peakCamDeltaPx,
      netCameraDisplacementPx: browserW2.panCanvas.netCamDeltaPx
    },
    dragSymbolOnStation: {
      w1BaselineFps: w1DragFps,
      w2EffectiveFps: w2DragFps,
      w2MeanFrameMs: browserW2.dragSymbolOnStation.meanMs,
      w2P95FrameMs: browserW2.dragSymbolOnStation.p95Ms,
      retentionPercent: dragRatioPct,
      peakSymbolDisplacementPx: browserW2.dragSymbolOnStation.peakNodeDeltaPx,
      netSymbolDisplacementPx: browserW2.dragSymbolOnStation.netNodeDeltaPx
    }
  },
  testCoreMedianMs
}

console.log(JSON.stringify(summary, null, 2))

assert.ok(synDropPct >= 80, `2,500 合成场景耗时降幅 ${synDropPct}% 未达到 >= 80% 停工指标`)
assert.ok(nodeMapDropPct >= 80, `3,690 节点地图耗时降幅 ${nodeMapDropPct}% 未达到 >= 80% 停工指标`)
assert.ok(browserW2.panCanvas.peakCamDeltaPx > 100 && browserW2.panCanvas.netCamDeltaPx > 50, '相机未发生有效平移位移')
assert.ok(browserW2.dragSymbolOnStation.peakNodeDeltaPx > 80 && browserW2.dragSymbolOnStation.netNodeDeltaPx > 50, '被拖图元未发生有效世界位移')
assert.ok(panRatioPct >= 90, `6x CPU 平移帧率保持率 ${panRatioPct}% 未达到 >= 90% 停工指标`)
assert.ok(dragRatioPct >= 90, `6x CPU 拖拽帧率保持率 ${dragRatioPct}% 未达到 >= 90% 停工指标`)
assert.ok(testCoreMedianMs < 1000, `test:core 中位数耗时 ${testCoreMedianMs}ms 超过 1000ms 上限`)
