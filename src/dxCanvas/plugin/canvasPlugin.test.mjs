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

test('CanvasPlugin R1 对抗回归 1：已销毁 Scene 拒绝挂载插件与覆盖层，绝不执行 install / mount 或写入存活表', () => {
  const { Scene } = dx
  const calls = []
  const scene = new Scene({ container: makeMockEl() })
  scene.destroy()
  assert.equal(scene.isDisposed, true)

  const disposePlugin = scene.usePlugin({
    id: 'late-plugin',
    install() {
      calls.push('late:install')
    },
    uninstall() {
      calls.push('late:uninstall')
    }
  })
  const disposeOverlay = scene.mountOverlay({
    id: 'late-overlay',
    mount() {
      calls.push('late:overlay-mount')
    },
    unmount() {
      calls.push('late:overlay-unmount')
    }
  })

  assert.equal(scene.hasPlugin('late-plugin'), false)
  assert.deepEqual(calls, [])
  disposePlugin()
  disposeOverlay()
  assert.deepEqual(calls, [])

  // 若插件在 install() 内部主动销毁 scene，后续挂载被拦截且已注册项立即回收、不留存活记录
  const scene2 = new Scene({ container: makeMockEl() })
  scene2.usePlugin({
    id: 'self-destroying-plugin',
    install(ctx) {
      calls.push('self:install')
      scene2.destroy()
      ctx.mountOverlay({
        id: 'after-destroy-overlay',
        mount() {
          calls.push('should-not-mount')
        }
      })
      return () => calls.push('self:cleanup')
    },
    uninstall() {
      calls.push('self:uninstall')
    }
  })
  assert.equal(scene2.hasPlugin('self-destroying-plugin'), false)
  assert.deepEqual(calls, ['self:install', 'self:cleanup', 'self:uninstall'])
})

test('CanvasPlugin R1 对抗回归 2：install 失败回滚、dispose 与 Scene.destroy 清理函数抛错互相隔离', () => {
  const { Creator, Object2D, Scene } = dx
  const events = []

  class RollbackShape extends Object2D {
    get tag() {
      return 'RollbackShape'
    }
    static one(data) {
      return new RollbackShape(data)
    }
  }

  class SurvivorShape extends Object2D {
    get tag() {
      return 'SurvivorShape'
    }
    static one(data) {
      return new SurvivorShape(data)
    }
  }

  const scene = new Scene({ container: makeMockEl() })

  // 1) install 抛错且中间某个回滚钩子也抛错：必须继续回滚更早注册的图形，并原样抛出 install 原始异常
  assert.throws(() => {
    scene.usePlugin({
      id: 'noisy-rollback-plugin',
      install(ctx) {
        ctx.registerShape(RollbackShape)
        ctx.mountOverlay({
          id: 'throwing-rollback-overlay',
          mount: () => () => {
            events.push('overlay1:cleanup-throw')
            throw new Error('rollback cleanup crash')
          },
          unmount: () => {
            events.push('overlay1:unmount-after-throw')
          }
        })
        throw new Error('primary install failure')
      }
    })
  }, /primary install failure/)

  assert.equal(Creator.get('RollbackShape'), undefined)
  assert.deepEqual(events, ['overlay1:cleanup-throw', 'overlay1:unmount-after-throw'])

  // 2) dispose 与 Scene.destroy 中多个清理钩子连环抛错：绝不中断其余图元、装饰器、覆盖层及 canvas 释放
  let canvasRemoved = false
  scene._canvas.remove = () => {
    canvasRemoved = true
  }

  scene.usePlugin({
    id: 'plugin-a',
    install(ctx) {
      ctx.registerShape(SurvivorShape)
      ctx.addDecorator({
        id: 'dec-a',
        onDetach() {
          events.push('dec-a:detach-throw')
          throw new Error('decorator detach crash')
        }
      })
      ctx.mountOverlay({
        id: 'ov-a',
        mount: () => () => {
          events.push('ov-a:cleanup-throw')
          throw new Error('ov-a cleanup crash')
        },
        unmount() {
          events.push('ov-a:unmount-ran')
          throw new Error('ov-a unmount crash')
        }
      })
      return () => {
        events.push('plugin-a:installCleanup-throw')
        throw new Error('installCleanup crash')
      }
    },
    uninstall() {
      events.push('plugin-a:uninstall-ran')
      throw new Error('uninstall crash')
    }
  })

  scene.mountOverlay({
    id: 'standalone-ov',
    mount: () => () => {
      events.push('standalone:cleanup-ran')
      throw new Error('standalone crash')
    },
    unmount() {
      events.push('standalone:unmount-ran')
    }
  })

  assert.doesNotThrow(() => scene.destroy())
  assert.equal(Creator.get('SurvivorShape'), undefined)
  assert.equal(scene.getDecorators().length, 0)
  assert.equal(canvasRemoved, true, 'Scene.destroy() 后续步骤（含 _canvas.remove）必须完整执行')
  assert.ok(events.includes('ov-a:unmount-ran'))
  assert.ok(events.includes('plugin-a:uninstall-ran'))
  assert.ok(events.includes('standalone:unmount-ran'))
})

test('CanvasPlugin R1 对抗回归 3：同 tag 自定义图形 A -> B 乱序卸载绝不复活已卸载的 A，覆盖内置图元可精准还原', () => {
  const { Creator, Object2D, Rect, registerCanvasShape } = dx

  class CustomSwitchA extends Object2D {
    get tag() {
      return 'CustomSwitch'
    }
    static one(data) {
      return new CustomSwitchA(data)
    }
  }

  class CustomSwitchB extends Object2D {
    get tag() {
      return 'CustomSwitch'
    }
    static one(data) {
      return new CustomSwitchB(data)
    }
  }

  // A -> B 覆盖后先卸载 A 再卸载 B：绝不能把已卸载的 A 复活回 Creator
  const unregA = registerCanvasShape(CustomSwitchA)
  assert.equal(Creator.get('CustomSwitch'), CustomSwitchA)
  const unregB = registerCanvasShape(CustomSwitchB)
  assert.equal(Creator.get('CustomSwitch'), CustomSwitchB)

  unregA()
  assert.equal(Creator.get('CustomSwitch'), CustomSwitchB)
  unregB()
  assert.equal(Creator.get('CustomSwitch'), undefined)

  // 正序 B -> A 卸载：卸载栈顶 B 后正常回退到仍存活的 A，再卸载 A 清空
  const unregA2 = registerCanvasShape(CustomSwitchA)
  const unregB2 = registerCanvasShape(CustomSwitchB)
  unregB2()
  assert.equal(Creator.get('CustomSwitch'), CustomSwitchA)
  unregA2()
  assert.equal(Creator.get('CustomSwitch'), undefined)

  // 覆盖内置 Rect：A -> B 乱序先卸 A 再卸 B 后精确恢复内置 Rect
  class RectOverrideA extends Object2D {
    get tag() {
      return 'Rect'
    }
    static one(data) {
      return new RectOverrideA(data)
    }
  }
  class RectOverrideB extends Object2D {
    get tag() {
      return 'Rect'
    }
    static one(data) {
      return new RectOverrideB(data)
    }
  }
  const unregRectA = registerCanvasShape(RectOverrideA)
  const unregRectB = registerCanvasShape(RectOverrideB)
  assert.equal(Creator.get('Rect'), RectOverrideB)
  unregRectA()
  assert.equal(Creator.get('Rect'), RectOverrideB)
  unregRectB()
  assert.equal(Creator.get('Rect'), Rect)
})
