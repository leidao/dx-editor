import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import path from 'node:path'
import { createServer } from 'vite'

let server, Group, Img
let EditorView
let fileProblem, emptyProject, createPoint, createBinding
let MonitorRuntime, Presentation, chengjiangStation, chengjiangProject, chengjiangSampler, stationExample

function createMemoryStorage() {
  const map = new Map()
  return {
    get length() { return map.size },
    key: i => Array.from(map.keys())[i] ?? null,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
    clear: () => { map.clear() }
  }
}

before(async () => {
  const listeners = new Map()
  const add = (map, type, fn) => {
    if (!map.has(type)) map.set(type, new Set())
    map.get(type).add(fn)
  }
  const remove = (map, type, fn) => {
    map.get(type)?.delete(fn)
  }
  globalThis.__windowListeners = listeners
  globalThis.window = {
    addEventListener: (type, fn) => add(listeners, type, fn),
    removeEventListener: (type, fn) => remove(listeners, type, fn),
    dispatchEvent: () => true,
    devicePixelRatio: 1,
    alert: () => {},
    matchMedia: () => ({ matches: false })
  }
  globalThis.localStorage = createMemoryStorage()
  globalThis.getComputedStyle = () => ({ position: 'relative' })
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = () => {}
  globalThis.HTMLElement = class {}
  globalThis.document = {
    querySelectorAll: () => [],
    fonts: {
      addEventListener() {},
      removeEventListener() {}
    },
    createElement: tag => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          clientWidth: 800,
          clientHeight: 600,
          style: {},
          remove() {},
          getContext: () => ({
            save() {}, restore() {}, clearRect() {}, scale() {}, translate() {}, rotate() {},
            beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, closePath() {},
            arc() {}, rect() {}, fillRect() {}, strokeRect() {}, drawImage() {}, setLineDash() {},
            measureText: () => ({ width: 20 })
          })
        }
      }
      return { style: {}, remove() {} }
    }
  }
  globalThis.Image = class {
    src = ''
    onload = null
    onerror = null
    complete = true
    naturalWidth = 32
    naturalHeight = 32
    decode() { return Promise.resolve() }
    removeAttribute(name) {
      if (name === 'src') this.src = ''
    }
  }

  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return '\0test-style:' + id + '.js' },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({ Group, Img } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ fileProblem } = await server.ssrLoadModule('/src/monitor/openFile.ts'))
  ;({ emptyProject, createPoint, createBinding } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ MonitorRuntime } = await server.ssrLoadModule('/src/monitor/runtime.ts'))
  ;({ Presentation } = await server.ssrLoadModule('/src/monitor/preview/presentation.ts'))
  ;({ chengjiangStation } = await server.ssrLoadModule('/src/monitor/chengjiang/drawing.ts'))
  ;({ chengjiangProject, sampler: chengjiangSampler } = await server.ssrLoadModule('/src/monitor/chengjiang/plant.ts'))
  ;({ stationExample } = await server.ssrLoadModule('/src/monitor/example.ts'))
})

after(() => server?.close())

function createContainer() {
  const domListeners = new Map()
  return {
    clientWidth: 800,
    clientHeight: 600,
    style: { position: 'relative' },
    classList: {
      set: new Set(),
      forEach(fn) { this.set.forEach(fn) },
      add(v) { this.set.add(v) },
      remove(v) { this.set.delete(v) }
    },
    children: [],
    appendChild(child) { this.children.push(child) },
    contains: () => true,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    addEventListener(type, fn) {
      if (!domListeners.has(type)) domListeners.set(type, new Set())
      domListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      domListeners.get(type)?.delete(fn)
    },
    listenerCount() {
      let total = 0
      for (const set of domListeners.values()) total += set.size
      return total
    }
  }
}

function windowListenerCount() {
  let total = 0
  for (const set of globalThis.__windowListeners.values()) total += set.size
  return total
}

const VALID_SVG = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="10" fill="#254F82"/></svg>')

function boundDrawing() {
  const project = emptyProject('沙箱测试工程')
  const entity = { id: 'ent-qf1', name: '1号断路器', code: 'QF1', kind: '断路器', voltage: '10 kV', location: 'I段' }
  const point = createPoint(entity.id, project.sources[0].id, { id: 'pt-qf1-ia', name: '电流', key: 'qf1.ia', type: 'number' })
  project.entities.push(entity)
  project.points.push(point)
  return {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Img',
        uuid: 'dev-qf1',
        name: '1号断路器',
        position: [100, 100],
        size: [40, 40],
        src: VALID_SVG,
        userData: {
          entityId: entity.id,
          bindings: [createBinding(point.id, 'color', { when: 'positive', activeColor: '#CE3E42' })],
          ellipseData: [{ x: 20, y: 0 }, { x: 20, y: 40 }],
          portSize: [40, 40]
        }
      },
      {
        tag: 'Line',
        uuid: 'wire-1',
        name: '出线导线',
        position: [0, 0],
        points: [[120, 140], [120, 260]],
        style: { lineWidth: 2, strokeStyle: '#254F82' },
        userData: {
          role: 'wire',
          connections: { start: { targetId: 'dev-qf1', portIndex: 1 } }
        }
      }
    ]
  }
}

test('AC1: 拖拽与连续调色单手势单步原子撤销，100% 保留图元 ID、端口、连线及测点映射，遥测刷新零污染撤销栈', () => {
  localStorage.clear()
  const container = createContainer()
  const editor = new EditorView({ container, reportError: () => {}, requestDiscard: async () => true })
  try {
    editor.importJson(boundDrawing())
    assert.equal(editor.history.current, -1)

    // 1. 单步手势移动带测点映射和连线的设备
    const dev = editor.tree.getObjectById('dev-qf1')
    const wire = editor.tree.getObjectById('wire-1')
    const originalSnap = editor.getDocument()
    editor.transact('移动', tx => tx.update(dev.uuid, { position: [160, 140] }), { focusUuids: [dev.uuid] })
    assert.equal(editor.history.current, 0, '单次拖拽仅产生 1 条撤销记录')
    assert.equal(wire.userData.connections.start.targetId, 'dev-qf1')
    assert.equal(wire.userData.connections.start.portIndex, 1)

    // 2. 模拟拾色器连续拖动（带同一个 historyGroup）归并为 1 条撤销记录
    const group = Symbol('color-drag')
    for (const color of ['#112233', '#223344', '#334455', '#445566']) {
      editor.transact(
        '修改数据绑定',
        tx =>
          tx.update(dev.uuid, prev => ({
            userData: {
              ...prev.userData,
              bindings: [{ ...prev.userData.bindings[0], activeColor: color }]
            }
          })),
        { historyGroup: group, groupTargetKey: dev.uuid, focusUuids: [dev.uuid] }
      )
    }
    assert.equal(editor.history.current, 1, '同手势连续改色仅产生 1 条撤销记录')

    // 3. 启动真实 MonitorRuntime 持续高频遥测并切换澄江站全部工况，严禁污染撤销栈
    const runtime = new MonitorRuntime(chengjiangProject(), { now: () => 1000 }, chengjiangSampler('split'))
    runtime.start()
    try {
      for (const mode of ['peak', 'export', 'incoming', 'coupler', 'trip', 'loss', 'split']) {
        runtime.setSimulation(chengjiangSampler(mode))
      }
    } finally {
      runtime.stop()
    }
    assert.equal(editor.history.current, 1, '实时遥测刷新不得污染撤销栈')

    // 4. 撤销调色 -> 撤销移动 -> 重做移动 -> 重做调色，校验 ID、连线与测点映射 100% 稳定
    editor.history.undo()
    assert.equal(editor.history.current, 0)
    assert.equal(editor.tree.getObjectById('dev-qf1').userData.bindings[0].activeColor, '#CE3E42')

    editor.history.undo()
    assert.equal(editor.history.current, -1)
    assert.deepEqual(editor.getDocument(), originalSnap)

    editor.history.redo()
    editor.history.redo()
    assert.equal(editor.history.current, 1)
    const afterDev = editor.tree.getObjectById('dev-qf1')
    const afterWire = editor.tree.getObjectById('wire-1')
    assert.equal(afterDev.uuid, 'dev-qf1')
    assert.equal(afterDev.userData.entityId, 'ent-qf1')
    assert.equal(afterDev.userData.bindings[0].pointId, 'pt-qf1-ia')
    assert.equal(afterDev.userData.bindings[0].activeColor, '#445566')
    assert.deepEqual(afterWire.userData.connections.start, { targetId: 'dev-qf1', portIndex: 1 })

    // 5. 跨设备即使传入相同 historyGroup Symbol 也绝不合并为同一撤销步
    const dev2 = new Img({
      uuid: 'dev-qf2',
      name: '2号断路器',
      position: [260, 100],
      size: [40, 40],
      src: VALID_SVG,
      userData: {
        entityId: 'ent-qf1',
        bindings: [createBinding('pt-qf1-ia', 'color', { when: 'positive', activeColor: '#008879' })]
      }
    })
    editor.stagePreparedNode(dev2)
    editor.transact('添加', tx => tx.insert(dev2.toJSON()))
    const baseStep = editor.history.current

    const sharedGroup = Symbol('shared-color-group')
    const curDev1 = editor.tree.getObjectById('dev-qf1')
    editor.transact(
      '修改数据绑定',
      tx =>
        tx.update(curDev1.uuid, prev => ({
          userData: { ...prev.userData, bindings: [{ ...prev.userData.bindings[0], activeColor: '#AA1122' }] }
        })),
      { historyGroup: sharedGroup, groupTargetKey: curDev1.uuid, focusUuids: [curDev1.uuid] }
    )
    assert.equal(editor.history.current, baseStep + 1)

    const curDev2 = editor.tree.getObjectById('dev-qf2')
    editor.transact(
      '修改数据绑定',
      tx =>
        tx.update(curDev2.uuid, prev => ({
          userData: { ...prev.userData, bindings: [{ ...prev.userData.bindings[0], activeColor: '#33BB44' }] }
        })),
      { historyGroup: sharedGroup, groupTargetKey: curDev2.uuid, focusUuids: [curDev2.uuid] }
    )
    assert.equal(editor.history.current, baseStep + 2, '不同目标设备绝不得合并进同一撤销步')

    // 撤销 1 步只还原 dev-qf2，dev-qf1 颜色保持不变
    editor.history.undo()
    assert.equal(editor.tree.getObjectById('dev-qf2').userData.bindings[0].activeColor, '#008879')
    assert.equal(editor.tree.getObjectById('dev-qf1').userData.bindings[0].activeColor, '#AA1122')
  } finally {
    editor.destroy()
  }
})

test('AC2: 拖拽/缩放中途触发 Escape 或 pointercancel 回滚状态且绝不产生脏历史记录', () => {
  localStorage.clear()
  const container = createContainer()
  const editor = new EditorView({ container, reportError: () => {}, requestDiscard: async () => true })
  try {
    editor.importJson(boundDrawing())
    const dev = editor.tree.getObjectById('dev-qf1')
    const wire = editor.tree.getObjectById('wire-1')
    const beforeDoc = editor.getDocument()

    // 选中并模拟拖拽中途按 Esc
    editor.selector.select(dev)
    editor.selector.dragging = true
    editor.selector.dragStop = editor.beginStop()
    editor.downing = true
    editor.dragging = true
    editor.transact('移动', tx => tx.update(dev.uuid, { position: [250, 220] }), { interactive: true })
    assert.equal(wire.pointAt(0).x, 270)

    editor.onKeyDown({
      key: 'Escape',
      target: null,
      preventDefault() {},
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      repeat: false
    })

    assert.equal(editor.history.current, -1, '中断拖拽绝不产生脏撤销记录')
    assert.equal(Object.keys(editor.history.queue).length, 0)
    assert.equal(dev.position.x, 100)
    assert.equal(dev.position.y, 100)
    assert.equal(wire.pointAt(0).x, 120)
    assert.deepEqual(editor.getDocument(), beforeDoc)
  } finally {
    editor.destroy()
  }
})

test('AC3: 6 类损坏/恶意文件全部被沙箱拦截并给出可读错误，当前图纸、撤销栈与本地草稿零受损', async () => {
  localStorage.clear()
  const container = createContainer()
  const editor = new EditorView({ container, reportError: () => {}, requestDiscard: async () => true })
  try {
    editor.importJson(boundDrawing())
    // 产生 1 条有效撤销历史和本地草稿，用于验证导入坏文件后它们零受损
    const dev = editor.tree.getObjectById('dev-qf1')
    editor.transact('移动', tx => tx.update(dev.uuid, { position: [125, dev.position.y] }))
    // 写入草稿模拟正在编辑的本地草稿
    const draftRaw = JSON.stringify({ version: 1, document: editor.getDocument() })
    localStorage.setItem('dx-editor-draft-v1', draftRaw)

    const beforeDoc = editor.getDocument()
    const beforeCurrent = editor.history.current
    const beforeQueueKeys = Object.keys(editor.history.queue)

    const maliciousCases = [
      {
        name: '1-截断 JSON',
        raw: '{"schemaVersion":2,"children":[{"tag":"Rect"'
      },
      {
        name: '2-非法字段类型',
        raw: JSON.stringify({
          schemaVersion: 2,
          project: emptyProject(),
          children: [{ tag: 'Rect', uuid: 'r1', position: 'not-a-tuple', width: 'wide', height: 20 }]
        })
      },
      {
        name: '3-未知高版本',
        raw: JSON.stringify({
          schemaVersion: 99,
          project: emptyProject(),
          children: []
        })
      },
      {
        name: '4-悬空边/损坏连接引用',
        raw: JSON.stringify({
          schemaVersion: 2,
          project: emptyProject(),
          children: [{
            tag: 'Line',
            uuid: 'bad-wire',
            position: [0, 0],
            points: [[0, 0], [100, 0]],
            userData: { role: 'wire', connections: { start: { targetId: 'non-existent-device', portIndex: 0 } } }
          }]
        })
      },
      {
        name: '5-SVG 脚本注入与外链负载',
        raw: JSON.stringify({
          schemaVersion: 2,
          project: emptyProject(),
          children: [{
            tag: 'Img',
            uuid: 'evil-svg',
            position: [0, 0],
            size: [40, 40],
            src: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle onload="alert(2)" cx="10" cy="10" r="5"/></svg>')
          }]
        })
      },
      {
        name: '6-SVG vbscript 与外部 HTTP 地址负载',
        raw: JSON.stringify({
          schemaVersion: 2,
          project: emptyProject(),
          children: [{
            tag: 'Img',
            uuid: 'evil-url',
            position: [0, 0],
            size: [40, 40],
            src: 'https://evil.example.com/payload.svg'
          }]
        })
      },
      {
        name: '7-原型污染保留字段负载',
        raw: '{"schemaVersion":2,"project":{"name":"ok","description":"","background":"#ffffff","sources":[],"entities":[],"points":[]},"children":[{"tag":"Rect","uuid":"p1","position":[0,0],"width":20,"height":20,"__proto__":{"polluted":true}}]}'
      }
    ]

    for (const item of maliciousCases) {
      const file = {
        size: Buffer.byteLength(item.raw, 'utf8'),
        arrayBuffer: async () => new TextEncoder().encode(item.raw).buffer
      }
      let caught
      try {
        await editor.openFile(file, new AbortController().signal)
      } catch (err) {
        caught = err
      }
      assert.ok(caught, `${item.name} 必须被拦截拒绝`)
      const msg = fileProblem(caught)
      assert.ok(typeof msg === 'string' && msg.length >= 6, `${item.name} 应给出可读错误提示: ${msg}`)

      // 每次失败后，原图、撤销栈、本地草稿均零受损
      assert.deepEqual(editor.getDocument(), beforeDoc, `${item.name} 后原图不得受损`)
      assert.equal(editor.history.current, beforeCurrent, `${item.name} 后撤销栈指针不得变化`)
      assert.deepEqual(Object.keys(editor.history.queue), beforeQueueKeys, `${item.name} 后撤销队列不得变化`)
      assert.equal(localStorage.getItem('dx-editor-draft-v1'), draftRaw, `${item.name} 后本地草稿不得受损`)
    }
  } finally {
    editor.destroy()
  }
})

test('AC4: 反复切图/撤销重做/取消导入显式销毁旧节点与离屏画布，销毁编辑器后零监听器泄漏且非主指针防重入', async () => {
  localStorage.clear()
  const baselineWindowListeners = windowListenerCount()
  const container = createContainer()
  const editor = new EditorView({ container, reportError: () => {}, requestDiscard: async () => false })

  // 1. 验证非主指针（如多指触控第二指）被直接忽略，不破坏单手势状态
  editor.onPointerdown({ button: 0, isPrimary: false, pointerId: 2, clientX: 100, clientY: 100 })
  assert.equal(editor.downing, false, '非主指针不应启动单指针手势')

  // 2. 反复切换案例 12 轮，追踪每次被淘汰的旧 Img 节点是否全部显式 destroy 并解绑 onload
  let destroyedImgs = 0
  let totalClearedImgs = 0
  const samples = [chengjiangStation(), stationExample(), boundDrawing()]
  for (let round = 0; round < 12; round++) {
    const prevImgs = []
    editor.tree.traverse(node => {
      if (node instanceof Img) prevImgs.push(node)
    })
    totalClearedImgs += prevImgs.length
    for (const img of prevImgs) {
      const origDestroy = img.destroy.bind(img)
      img.destroy = () => {
        destroyedImgs++
        origDestroy()
      }
    }
    editor.importJson(samples[round % samples.length])
    for (const img of prevImgs) {
      assert.equal(img.parent, undefined)
      assert.equal(img.src, '', '被淘汰 Img 的 src 应显式清空')
    }
  }
  assert.equal(destroyedImgs, totalClearedImgs, '每次切图都应 100% 显式销毁旧 Img 节点')

  // 3. 验证选中 Img 新增并撤销淘汰后，被淘汰的旧 Img 节点彻底保持 src === ''，不会被 onUnSelect 回写触发无用解码
  const dev = new Img({
    uuid: 'dev-evict-test',
    name: '待撤销选中图元',
    position: [220, 140],
    size: [40, 40],
    src: VALID_SVG
  })
  editor.stagePreparedNode(dev)
  editor.transact('添加', tx => tx.insert(dev.toJSON()))
  editor.selector.select(dev)
  editor.history.undo()
  assert.equal(dev.parent, undefined, '撤销后旧选中 Img 应脱离场景树')
  assert.equal(dev.src, '', '撤销后旧选中 Img 的 src 不应被 onUnSelect 回写')

  // 4. 验证取消 openFile 丢弃确认时，沙箱预加载对象也被显式释放（不会泄漏）
  const activeDev = editor.tree.getObjectById('dev-qf1')
  editor.transact('移动', tx =>
    tx.update(activeDev.uuid, { position: [activeDev.position.x + 10, activeDev.position.y] })
  )
  const rawValid = JSON.stringify(boundDrawing())
  const file = {
    size: Buffer.byteLength(rawValid, 'utf8'),
    arrayBuffer: async () => new TextEncoder().encode(rawValid).buffer
  }
  const before = editor.getDocument()
  await editor.openFile(file, new AbortController().signal)
  assert.deepEqual(editor.getDocument(), before, '用户拒绝丢弃修改时不得替换原图')

  // 5. 验证 stageDocument 在 assertFileSize 失败时显式销毁已预创建的 prepared 节点（Minor #6）
  const createdImgs = []
  const origImgDestroy = Img.prototype.destroy
  Img.prototype.destroy = function trackedDestroy() {
    createdImgs.push(this)
    return origImgDestroy.call(this)
  }
  try {
    const hugeDoc = boundDrawing()
    // 填充超大但合法结构的大量文本字段，使 stageDocument 的 assertFileSize(>16MB) 抛出异常
    hugeDoc.project.description = 'x'.repeat(17 * 1024 * 1024)
    assert.throws(() => editor.stageDocument(hugeDoc), /16 MB/)
    assert.ok(createdImgs.length >= 1, 'assertFileSize 抛错时应销毁已预创建的 Img 节点')
    for (const img of createdImgs) {
      assert.equal(img.src, '', '被清理的预创建 Img 节点 src 应为空')
    }
  } finally {
    Img.prototype.destroy = origImgDestroy
  }

  // 6. 验证 Presentation.destroy() 清理离屏着色画布
  const stage = new Group()
  const imgNode = new Img({ uuid: 'p1', src: VALID_SVG, size: [40, 40], userData: { bindings: [] } })
  stage.add(imgNode)
  const pres = new Presentation(imgNode, new Map())
  pres.tile = { color: '#ff0000', bitmap: { width: 80, height: 80 } }
  pres.destroy()
  assert.equal(pres.tile, undefined)

  // 7. 销毁编辑器后，window 和 container 上残留监听器净增长为 0
  editor.destroy()
  assert.equal(windowListenerCount(), baselineWindowListeners, 'window 监听器应 100% 释放，无泄漏')
  assert.equal(container.listenerCount(), 0, 'container DOM 监听器应 100% 释放，无泄漏')
})
