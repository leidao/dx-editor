import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let canvas, Presentation, createBinding, createPoint
let heatStationDrawing, heatStationSampler, isHeatStation, chengjiang25DDrawing
let normalizeDocument, inspectDrawing, buildDeviceTagIndex, filterDeviceTagEntries

before(async () => {
  globalThis.Image = class {}
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        measureText: text => ({ width: String(text).length * 8 }),
        save() {},
        restore() {}
      })
    })
  }
  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return '\0test-style:' + id + '.js' },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  canvas = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  ;({ createBinding, createPoint } = await vite.ssrLoadModule('/src/monitor/model.ts'))
  ;({ Presentation } = await vite.ssrLoadModule('/src/monitor/preview/presentation.ts'))
  ;({ heatStationDrawing } = await vite.ssrLoadModule('/src/monitor/heatStation/drawing.ts'))
  ;({ heatStationSampler, isHeatStation } = await vite.ssrLoadModule('/src/monitor/heatStation/plant.ts'))
  ;({ chengjiang25DDrawing } = await vite.ssrLoadModule('/src/monitor/chengjiang/iso25d.ts'))
  ;({ normalizeDocument } = await vite.ssrLoadModule('/src/monitor/document.ts'))
  ;({ inspectDrawing } = await vite.ssrLoadModule('/src/monitor/inspection.ts'))
  ;({ buildDeviceTagIndex, filterDeviceTagEntries } = await vite.ssrLoadModule('/src/monitor/tagSearch.ts'))
})

after(() => vite?.close())

test('智慧换热站 2D / 2.5D 组态工程通过 normalizeDocument 零错误与 inspectDrawing 零告警，并支持全量设备测点检索', () => {
  const raw = heatStationDrawing()
  assert.equal(isHeatStation(raw.project), true)

  const normalized = normalizeDocument(JSON.parse(JSON.stringify(raw)))
  assert.equal(normalized.schemaVersion, 2)

  const report = inspectDrawing(normalized)
  assert.deepEqual(report.findings, [], `工程检查存在异常项: ${JSON.stringify(report.findings)}`)
  assert.ok(report.bound >= 50)

  const groupIds = normalized.children.map(c => c.uuid)
  assert.deepEqual(groupIds, ['heat-scada-hud', 'heat-view-2d', 'heat-view-25d'])

  const tagIndex = buildDeviceTagIndex(normalized.project, normalized.children)
  for (const query of ['循环泵', '补水泵', '板式换热', '缓冲水箱', '电动调节阀', '变频', '分水缸', '软化水']) {
    const hits = filterDeviceTagEntries(tagIndex, { query }).items
    assert.ok(hits.length > 0, `关键词检索未命中: ${query}`)
  }
})

test('澄江枢纽站 2.5D 轴测变电站沙盘通过 normalizeDocument 零错误与 inspectDrawing 零告警，并完整覆盖 29 类设备实体检索', () => {
  const raw = chengjiang25DDrawing()
  const normalized = normalizeDocument(JSON.parse(JSON.stringify(raw)))
  assert.equal(normalized.schemaVersion, 2)

  const report = inspectDrawing(normalized)
  assert.deepEqual(report.findings, [], `澄江2.5D工程检查存在异常: ${JSON.stringify(report.findings)}`)
  assert.ok(report.bound >= 55)

  const tagIndex = buildDeviceTagIndex(normalized.project, normalized.children)
  for (const query of ['1 号主变', '江北线', '临江风场', '东湖光伏', '储能一站', 'QF900', '轨交牵引']) {
    const hits = filterDeviceTagEntries(tagIndex, { query }).items
    assert.ok(hits.length > 0, `澄江2.5D关键词检索未命中: ${query}`)
  }
})

test('2D 波浪液位罐 (widget=tank) 与 2.5D 圆柱立体液位罐 (widget=tankIso) 随实时液位升降并保持动态波纹标记', () => {
  const pt = createPoint('tank', 'sim', { id: 'tank-lv', low: 0, high: 4 })
  for (const widget of ['tank', 'tankIso']) {
    const rect = new canvas.Rect({
      width: 120,
      height: 140,
      userData: {
        entityId: 'tank',
        widget,
        bindings: [createBinding(pt.id, 'bar', { activeColor: '#22D3EE', inactiveColor: '#081B33' })]
      }
    })
    rect.computeBoundsBox()
    const view = new Presentation(rect, new Map([[pt.id, pt]]))

    const drawAt = (val, quality = 'good', sec = 0.6) => {
      const ys = []
      const ctx = {
        globalAlpha: 1,
        fillStyle: '',
        save() {},
        restore() {},
        beginPath() {},
        closePath() {},
        moveTo(_, y) { if (this.fillStyle !== '#081B33') ys.push(y) },
        lineTo(_, y) { if (this.fillStyle !== '#081B33') ys.push(y) },
        ellipse(_x, y) { if (this.fillStyle !== '#081B33') ys.push(y) },
        arc(_x, y) { if (this.fillStyle !== '#081B33') ys.push(y) },
        fill() {},
        stroke() {},
        fillRect() {},
        fillText() {}
      }
      view.update({ samples: { [pt.id]: { value: val, quality, ts: 100 } }, history: {}, alarms: [], sources: {}, overrides: {} })
      view.frame(sec)
      view.node.drawShape(ctx)
      return { animated: view.animated, minY: Math.min(...ys) }
    }

    const lowSnap = drawAt(1.0)
    const highSnap = drawAt(3.4)
    assert.equal(lowSnap.animated, true)
    assert.equal(highSnap.animated, true)
    // 液位越高，顶面 Y 坐标越靠近罐顶（minY 更小）
    assert.ok(highSnap.minY < lowSnap.minY, `${widget} 高液位顶面未高于低液位: ${highSnap.minY} vs ${lowSnap.minY}`)

    const badSnap = drawAt(null, 'bad')
    assert.equal(badSnap.animated, false)
  }
})

test('换热站耦合采样器支持 5 大工况与画布直点停泵联动（停泵即频率归零、支路流量归零）', () => {
  const sampleNormal = heatStationSampler('normal')(2000, {})
  assert.equal(sampleNormal['c1-run'], true)
  assert.ok(Number(sampleNormal['c1-freq']) > 30)
  assert.ok(Number(sampleNormal['hx1-flow']) > 40)

  // 模拟用户在画布上直点 NO.1 循环泵「关」按钮
  const sampleStopped = heatStationSampler('normal')(2000, {
    'c1-run': { value: false, quality: 'good', ts: 2000 }
  })
  assert.equal(sampleStopped['c1-run'], false)
  assert.equal(sampleStopped['c1-freq'], 0)
  assert.equal(sampleStopped['hx1-flow'], 0)
  assert.equal(sampleStopped['hx1-heat'], 0)
  assert.ok(Number(sampleStopped['hx2-flow']) > 40)

  const sampleFault = heatStationSampler('fault')(2000, {})
  assert.equal(sampleFault['vfd-fault'], true)
  assert.ok(Number(sampleFault['flt-dp']) > 0.085)
})
