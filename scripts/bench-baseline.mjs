/**
 * DX-V2 Wave 1 性能基线实测与归档脚本（可复跑，供 Wave 2 对比验收）。
 * 复跑命令：node scripts/bench-baseline.mjs
 * 输出文件：scripts/perf-baseline-w1.json
 *
 * 测量内容：
 * 1. 2,500 图元规模单次编辑耗时（合成 2,500 节点 + 原生电网节点地图 2,500+ 节点，测中位数与 P95 ms）；
 * 2. 真实浏览器（Playwright Chromium 1440×900 + CDP Emulation.setCPUThrottlingRate(6)）平移 FPS 与拖拽图元 FPS；
 * 3. pnpm run test:core 耗时（ms）vs 全量 pnpm test 耗时（ms）。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUTPUT_JSON = path.join(REPO_ROOT, 'scripts', 'perf-baseline-w1.json')

function round2(n) {
  return Number(n.toFixed(2))
}

function summarizeMs(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const mean = sorted.reduce((acc, v) => acc + v, 0) / Math.max(1, n)
  const median = sorted[Math.floor(n * 0.5)] ?? mean
  const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))] ?? mean
  return {
    samples: n,
    meanMs: round2(mean),
    medianMs: round2(median),
    p95Ms: round2(p95)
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

async function measure2500EditLatency() {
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
        name: 'ignore-scss-in-bench',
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
    const { inspectDrawing } = await server.ssrLoadModule('/src/monitor/inspection.ts')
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
      assert.ok(target, '未找到用于编辑压测的目标图元')

      const historyMs = []
      const serializeMs = []
      const inspectMs = []
      const totalEditAndSerializeMs = []
      const totalWithInspectMs = []
      let objectCount = 0

      const totalRuns = 25
      const warmup = 5
      for (let i = 0; i < totalRuns; i++) {
        target.position.set(target.position.x + (i % 2 === 0 ? 5 : -5), target.position.y)
        const t0 = performance.now()
        editor.history.change()
        const t1 = performance.now()
        const doc = editor.getDocument()
        const t2 = performance.now()
        const checked = inspectDrawing(doc)
        const t3 = performance.now()
        objectCount = checked.objects
        if (i >= warmup) {
          historyMs.push(t1 - t0)
          serializeMs.push(t2 - t1)
          inspectMs.push(t3 - t2)
          totalEditAndSerializeMs.push(t2 - t0)
          totalWithInspectMs.push(t3 - t0)
        }
      }
      editor.history.destroy()
      return {
        objectCount,
        historyChange: summarizeMs(historyMs),
        getDocumentSerialize: summarizeMs(serializeMs),
        inspectDrawing: summarizeMs(inspectMs),
        editPlusSerialize: summarizeMs(totalEditAndSerializeMs),
        editPlusSerializePlusInspect: summarizeMs(totalWithInspectMs)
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

async function measureBrowserFps6xThrottle() {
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

    const startRafSampler = () =>
      page.evaluate(
        () =>
          new Promise(resolve => {
            const deltas = []
            let prev = performance.now()
            let active = true
            globalThis.__stopBenchRaf = () => {
              active = false
            }
            const tick = now => {
              deltas.push(now - prev)
              prev = now
              if (active) globalThis.requestAnimationFrame(tick)
              else resolve(deltas)
            }
            globalThis.requestAnimationFrame(now => {
              prev = now
              globalThis.requestAnimationFrame(tick)
            })
          })
      )

    const summarizeFrames = deltas => {
      const valid = deltas.slice(1).filter(d => Number.isFinite(d) && d > 0)
      const stats = summarizeMs(valid)
      return {
        ...stats,
        effectiveFps: round2(1000 / Math.max(1, stats.meanMs)),
        medianFps: round2(1000 / Math.max(1, stats.medianMs))
      }
    }

    const stageBox = await page.locator('#dx_container').boundingBox()
    assert.ok(stageBox, '未找到 #dx_container 画布区域')
    const cx = Math.round(stageBox.x + stageBox.width * 0.5)
    const cy = Math.round(stageBox.y + stageBox.height * 0.5)

    // 1. 切换「拖拽」平移工具，开启 6x CPU 降速测量 48 步连续画布平移 FPS
    await page.keyboard.press('h')
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    const panRaf = startRafSampler()
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    const steps = 48
    for (let i = 1; i <= steps; i++) {
      const angle = (i / steps) * Math.PI * 2
      await page.mouse.move(
        Math.round(cx + Math.cos(angle) * 140 - 140),
        Math.round(cy + Math.sin(angle) * 90)
      )
      await page.waitForTimeout(16)
    }
    await page.mouse.up()
    await page.evaluate(() => globalThis.__stopBenchRaf?.())
    const panDeltas = await panRaf
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })

    // 2. 切回「选择」工具，放置一枚断路器图元至画布中心并在 6x CPU 降速下连续拖拽 48 步测拖拽 FPS
    await page.keyboard.press('a')
    const breakerTile = page.getByRole('button', { name: '放置断路器2', exact: true })
    await breakerTile.dragTo(page.locator('#dx_container'), {
      targetPosition: { x: Math.round(stageBox.width * 0.5), y: Math.round(stageBox.height * 0.5) }
    })
    await page.waitForTimeout(120)

    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    const dragRaf = startRafSampler()
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    for (let i = 1; i <= steps; i++) {
      const angle = (i / steps) * Math.PI * 2
      await page.mouse.move(
        Math.round(cx + Math.sin(angle) * 120),
        Math.round(cy + Math.cos(angle) * 80 - 80)
      )
      await page.waitForTimeout(16)
    }
    await page.mouse.up()
    await page.evaluate(() => globalThis.__stopBenchRaf?.())
    const dragDeltas = await dragRaf
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })

    await context.close()
    return {
      viewport: '1440x900',
      cpuThrottlingRate: 6,
      panCanvas: summarizeFrames(panDeltas),
      dragSymbolOnStation: summarizeFrames(dragDeltas)
    }
  } finally {
    await browser.close()
    await webServer.close()
  }
}

function measureTestSuiteDurations() {
  const coreSamples = []
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now()
    execFileSync('pnpm', ['run', 'test:core'], { cwd: REPO_ROOT, stdio: 'pipe' })
    coreSamples.push(performance.now() - t0)
  }

  const fullStart = performance.now()
  execFileSync('pnpm', ['test'], { cwd: REPO_ROOT, stdio: 'pipe' })
  const fullMs = performance.now() - fullStart

  const coreSummary = summarizeMs(coreSamples)
  return {
    testCoreMs: coreSummary.medianMs,
    testCoreSamplesMs: coreSamples.map(round2),
    fullTestMs: round2(fullMs),
    speedupFactor: round2(fullMs / Math.max(1, coreSummary.medianMs))
  }
}

const edit2500 = await measure2500EditLatency()
const browser6x = await measureBrowserFps6xThrottle()
const testSuites = measureTestSuiteDurations()

const report = {
  wave: 'DX-V2-W1',
  measuredAt: new Date().toISOString(),
  nodeVersion: process.version,
  reproduceCommand: 'node scripts/bench-baseline.mjs',
  editLatency2500: edit2500,
  browser6xCpuThrottling: browser6x,
  testDurations: testSuites
}

fs.writeFileSync(OUTPUT_JSON, JSON.stringify(report, null, 2) + '\n', 'utf8')
console.log(JSON.stringify(report, null, 2))
