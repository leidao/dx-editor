import type { SceneRenderDecorator } from '../core/RenderDecorator'
import type { Scene } from '../core/Scene'
import { Creator, type Object2DFactory } from '../utils/Creator'

export interface CanvasOverlayPlugin {
  readonly id: string
  mount(scene: Scene, container: HTMLDivElement): (() => void) | void
  sync?(scene: Scene): void
  unmount?(scene: Scene): void
}

export interface CanvasPluginContext {
  readonly scene: Scene
  registerShape(factory: Object2DFactory): () => void
  addDecorator(decorator: SceneRenderDecorator): () => void
  mountOverlay(overlay: CanvasOverlayPlugin): () => void
}

export interface CanvasPlugin {
  readonly id: string
  install(context: CanvasPluginContext): (() => void) | void
  uninstall?(scene: Scene): void
}

const noopDispose = () => {}

function safeRun(fn: (() => void) | undefined): void {
  if (typeof fn !== 'function') return
  try {
    fn()
  } catch {
    // 隔离单个清理函数异常，确保其余图元、装饰器、覆盖层及 Scene.destroy() 完整释放
  }
}

interface ActiveShapeEntry {
  readonly token: symbol
  readonly factory: Object2DFactory
}

interface ShapeTagStack {
  readonly base: Object2DFactory | undefined
  readonly entries: ActiveShapeEntry[]
}

const shapeTagStacks = new Map<string, ShapeTagStack>()

/** 注册自定义图形工厂并返回幂等注销函数（按 tag 维护活跃注册栈，防止乱序卸载复活已注销工厂） */
export function registerCanvasShape(factory: Object2DFactory): () => void {
  const tag = factory.prototype.tag
  let stack = shapeTagStacks.get(tag)
  if (!stack) {
    stack = { base: Creator.get(tag), entries: [] }
    shapeTagStacks.set(tag, stack)
  }
  const token = Symbol(tag)
  stack.entries.push({ token, factory })
  Creator.register(factory)

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    const curStack = shapeTagStacks.get(tag)
    if (!curStack) return
    const idx = curStack.entries.findIndex(item => item.token === token)
    if (idx === -1) return
    const wasTop = idx === curStack.entries.length - 1
    curStack.entries.splice(idx, 1)

    if (curStack.entries.length === 0) {
      shapeTagStacks.delete(tag)
      if (wasTop && Creator.list[tag] === factory) {
        if (curStack.base) Creator.list[tag] = curStack.base
        else delete Creator.list[tag]
      }
    } else if (wasTop && Creator.list[tag] === factory) {
      const nextTop = curStack.entries[curStack.entries.length - 1].factory
      Creator.register(nextTop)
    }
  }
}

export function installCanvasPlugin(scene: Scene, plugin: CanvasPlugin): () => void {
  return scene.usePlugin(plugin)
}

interface OverlaySlot {
  readonly overlay: CanvasOverlayPlugin
  readonly dispose: () => void
}

interface PluginSlot {
  readonly plugin: CanvasPlugin
  readonly dispose: () => void
}

export class CanvasPluginManager {
  private readonly _overlays = new Map<string, OverlaySlot>()
  private _syncOverlays: CanvasOverlayPlugin[] = []
  private readonly _plugins = new Map<string, PluginSlot>()

  has(pluginId: string): boolean {
    return this._plugins.has(pluginId)
  }

  listIds(): string[] {
    return [...this._plugins.keys()]
  }

  mountOverlay(scene: Scene, overlay: CanvasOverlayPlugin): () => void {
    if (scene.isDisposed) return noopDispose
    const existing = this._overlays.get(overlay.id)
    if (existing) {
      if (existing.overlay === overlay) return existing.dispose
      safeRun(existing.dispose)
    }
    if (scene.isDisposed) return noopDispose

    const cleanup = overlay.mount(scene, scene.container)
    let disposed = false
    const dispose = () => {
      if (disposed) return
      disposed = true
      const cur = this._overlays.get(overlay.id)
      if (cur && cur.overlay === overlay) {
        this._overlays.delete(overlay.id)
        this._rebuildSyncList()
      }
      safeRun(typeof cleanup === 'function' ? cleanup : undefined)
      safeRun(overlay.unmount ? () => overlay.unmount!(scene) : undefined)
    }

    if (scene.isDisposed) {
      dispose()
      return noopDispose
    }

    this._overlays.set(overlay.id, { overlay, dispose })
    this._rebuildSyncList()
    return dispose
  }

  use(scene: Scene, plugin: CanvasPlugin): () => void {
    if (scene.isDisposed) return noopDispose
    const existing = this._plugins.get(plugin.id)
    if (existing) {
      if (existing.plugin === plugin) return existing.dispose
      safeRun(existing.dispose)
    }
    if (scene.isDisposed) return noopDispose

    const childDisposers: Array<() => void> = []
    const track = (fn: () => void): (() => void) => {
      let called = false
      const wrapped = () => {
        if (called) return
        called = true
        fn()
      }
      childDisposers.push(wrapped)
      return wrapped
    }

    const context: CanvasPluginContext = {
      scene,
      registerShape: factory => track(registerCanvasShape(factory)),
      addDecorator: decorator => (scene.isDisposed ? noopDispose : track(scene.addDecorator(decorator))),
      mountOverlay: overlay => (scene.isDisposed ? noopDispose : track(this.mountOverlay(scene, overlay)))
    }

    let installCleanup: (() => void) | void
    try {
      installCleanup = plugin.install(context)
    } catch (err) {
      for (let i = childDisposers.length - 1; i >= 0; i--) safeRun(childDisposers[i])
      throw err
    }

    let disposed = false
    const dispose = () => {
      if (disposed) return
      disposed = true
      const cur = this._plugins.get(plugin.id)
      if (cur && cur.plugin === plugin) {
        this._plugins.delete(plugin.id)
      }
      safeRun(typeof installCleanup === 'function' ? installCleanup : undefined)
      for (let i = childDisposers.length - 1; i >= 0; i--) safeRun(childDisposers[i])
      safeRun(plugin.uninstall ? () => plugin.uninstall!(scene) : undefined)
    }

    if (scene.isDisposed) {
      dispose()
      return noopDispose
    }

    this._plugins.set(plugin.id, { plugin, dispose })
    return dispose
  }

  syncOverlays(scene: Scene): void {
    for (let i = 0; i < this._syncOverlays.length; i++) {
      this._syncOverlays[i].sync!(scene)
    }
  }

  clear(scene: Scene): void {
    const pluginSlots = [...this._plugins.values()].reverse()
    this._plugins.clear()
    for (const slot of pluginSlots) safeRun(slot.dispose)

    const overlaySlots = [...this._overlays.values()].reverse()
    this._overlays.clear()
    this._syncOverlays = []
    for (const slot of overlaySlots) safeRun(slot.dispose)
    void scene
  }

  private _rebuildSyncList(): void {
    const next: CanvasOverlayPlugin[] = []
    for (const slot of this._overlays.values()) {
      if (typeof slot.overlay.sync === 'function') next.push(slot.overlay)
    }
    this._syncOverlays = next
  }
}
