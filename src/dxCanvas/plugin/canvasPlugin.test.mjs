import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

const noop = () => {}

function makeMockCtx() {
  return {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    shadowColor: '',
    lineWidth: 1,
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save: noop,
    restore: noop,
    scale: noop,
    translate: noop,
    rotate: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arcTo: noop,
    ellipse: noop,
    rect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    strokeRect: noop,
    fillText: noop,
    strokeText: noop,
    setLineDash: noop,
    drawImage: noop,
    measureText: t => ({ width: Array.from(String(t)).length * 8 })
  }
}

function makeMockEl() {
  const children = []
  return {
    style: {},
    children,
    clientWidth: 800,
    clientHeight: 600,
    width: 800,
    height: 600,
    appendChild(child) {
      children.push(child)
      return child
    },
    removeChild(child) {
      const idx = children.indexOf(child)
      if (idx >= 0) children.splice(idx, 1)
    },
    remove: noop,
    removeAttribute: noop,
    addEventListener: noop,
    removeEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    getContext: () => makeMockCtx()
  }
}

let server
let dx
let schemaMod

before(async () => {
  server = await createServer({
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

  // 在尚未注入 globalThis.document 时先行加载 @dx/canvas/schema 与 @dx/canvas，验证零顶层 DOM 崩溃
  delete globalThis.document
  delete globalThis.window
  schemaMod = await server.ssrLoadModule('@dx/canvas/schema')
  dx = await server.ssrLoadModule('@dx/canvas')

  globalThis.window = {
    devicePixelRatio: 2,
    addEventListener: noop,
    removeEventListener: noop,
    getComputedStyle: el => ({ position: el?.style?.position || 'static' })
  }
  globalThis.getComputedStyle = globalThis.window.getComputedStyle
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = noop
  globalThis.Image = class {
    src = ''
    complete = true
    naturalWidth = 32
    naturalHeight = 32
    removeAttribute(k) {
      if (k === 'src') this.src = ''
    }
  }
  globalThis.document = {
    fonts: { addEventListener: noop, removeEventListener: noop },
    createElement: () => makeMockEl(),
    addEventListener: noop,
    removeEventListener: noop
  }
})

after(async () => {
  await server?.close()
})

test('@dx/canvas/schema 零副作用导出纯常量，且无 DOM 环境下加载 @dx/canvas 不崩溃', () => {
  assert.equal(schemaMod.MAX_CURVE_KNOTS, 2048)
  assert.equal(schemaMod.drawingNames.arc, '圆弧')
  assert.equal(schemaMod.TABLE_LIMITS.rows, 50)
  const tbl = schemaMod.emptyTable(2, 3)
  assert.equal(tbl.cells.length, 2)
  assert.equal(tbl.cells[0].length, 3)
  assert.equal(typeof dx.Scene, 'function')
  assert.equal(typeof dx.installCanvasPlugin, 'function')
})

test('CanvasPlugin：registerShape / addDecorator / mountOverlay 注册、渲染同步与幂等卸载', () => {
  const { Creator, Object2D, Scene, installCanvasPlugin } = dx
  const events = []

  class CustomBeacon extends Object2D {
    get tag() {
      return 'CustomBeacon'
    }
    static one(data) {
      return new CustomBeacon(data)
    }
  }

  const container = makeMockEl()
  const scene = new Scene({ container })

  const plugin = {
    id: 'test-beacon-plugin',
    install(ctx) {
      events.push('install')
      ctx.registerShape(CustomBeacon)
      ctx.addDecorator({
        id: 'beacon-decorator',
        afterFrame() {
          events.push('decorator:afterFrame')
        },
        onDetach() {
          events.push('decorator:detach')
        }
      })
      ctx.mountOverlay({
        id: 'beacon-overlay',
        mount(_s, hostEl) {
          events.push(`overlay:mount:${Array.isArray(hostEl.children)}`)
          return () => events.push('overlay:cleanup')
        },
        sync() {
          events.push('overlay:sync')
        },
        unmount() {
          events.push('overlay:unmount')
        }
      })
      return () => events.push('install:cleanup')
    },
    uninstall() {
      events.push('plugin:uninstall')
    }
  }

  const dispose = installCanvasPlugin(scene, plugin)
  assert.equal(scene.hasPlugin('test-beacon-plugin'), true)
  assert.equal(Creator.get('CustomBeacon'), CustomBeacon)
  assert.equal(scene.getDecorators().length, 1)

  // 重复安装同一插件实例返回同一注销句柄，不重复触发 install
  const disposeAgain = scene.usePlugin(plugin)
  assert.equal(disposeAgain, dispose)

  scene.flushRender()
  assert.ok(events.includes('decorator:afterFrame'))
  assert.ok(events.includes('overlay:sync'))

  // 注销插件：按契约完整清理覆盖层、装饰器与自定义图元注册，且重复调用幂等
  dispose()
  dispose()
  assert.equal(scene.hasPlugin('test-beacon-plugin'), false)
  assert.equal(Creator.get('CustomBeacon'), undefined)
  assert.equal(scene.getDecorators().length, 0)
  assert.deepEqual(events.slice(-5), [
    'install:cleanup',
    'overlay:cleanup',
    'overlay:unmount',
    'decorator:detach',
    'plugin:uninstall'
  ])

  // 内置图元注册保持完好
  assert.equal(Creator.get('Rect'), dx.Rect)
  scene.destroy()
})

test('CanvasPlugin：install 抛错时自动回滚已注册资源，Scene.destroy 自动卸载存活插件', () => {
  const { Creator, Object2D, Scene } = dx
  const logs = []

  class TempGlyph extends Object2D {
    get tag() {
      return 'TempGlyph'
    }
    static one(data) {
      return new TempGlyph(data)
    }
  }

  const scene = new Scene({ container: makeMockEl() })

  assert.throws(() => {
    scene.usePlugin({
      id: 'broken-plugin',
      install(ctx) {
        ctx.registerShape(TempGlyph)
        ctx.mountOverlay({
          id: 'broken-overlay',
          mount: () => () => logs.push('rollback:overlay')
        })
        throw new Error('install boom')
      }
    })
  }, /install boom/)

  assert.equal(scene.hasPlugin('broken-plugin'), false)
  assert.equal(Creator.get('TempGlyph'), undefined)
  assert.deepEqual(logs, ['rollback:overlay'])

  scene.usePlugin({
    id: 'destroy-bound-plugin',
    install(ctx) {
      ctx.registerShape(TempGlyph)
      ctx.mountOverlay({
        id: 'destroy-overlay',
        mount: () => () => logs.push('destroy:overlay')
      })
    },
    uninstall: () => logs.push('destroy:plugin')
  })
  assert.equal(Creator.get('TempGlyph'), TempGlyph)

  scene.destroy()
  assert.equal(scene.hasPlugin('destroy-bound-plugin'), false)
  assert.equal(Creator.get('TempGlyph'), undefined)
  assert.deepEqual(logs, ['rollback:overlay', 'destroy:overlay', 'destroy:plugin'])
})
