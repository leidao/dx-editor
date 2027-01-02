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

/** 注册自定义图形工厂并返回幂等注销函数（若注销时未覆盖同 tag，自动还原先前工厂或移除） */
export function registerCanvasShape(factory: Object2DFactory): () => void {
  const tag = factory.prototype.tag
  const previous = Creator.list[tag]
  Creator.register(factory)
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (Creator.list[tag] === factory) {
      if (previous) Creator.list[tag] = previous
      else delete Creator.list[tag]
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
    const existing = this._overlays.get(overlay.id)
    if (existing) {
      if (existing.overlay === overlay) return existing.dispose
      existing.dispose()
    }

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
      if (typeof cleanup === 'function') cleanup()
      overlay.unmount?.(scene)
    }

    this._overlays.set(overlay.id, { overlay, dispose })
    this._rebuildSyncList()
    return dispose
  }

  use(scene: Scene, plugin: CanvasPlugin): () => void {
    const existing = this._plugins.get(plugin.id)
    if (existing) {
      if (existing.plugin === plugin) return existing.dispose
      existing.dispose()
    }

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
      addDecorator: decorator => track(scene.addDecorator(decorator)),
      mountOverlay: overlay => track(this.mountOverlay(scene, overlay))
    }

    let installCleanup: (() => void) | void
    try {
      installCleanup = plugin.install(context)
    } catch (err) {
      for (let i = childDisposers.length - 1; i >= 0; i--) childDisposers[i]()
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
      if (typeof installCleanup === 'function') installCleanup()
      for (let i = childDisposers.length - 1; i >= 0; i--) childDisposers[i]()
      plugin.uninstall?.(scene)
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
    for (const slot of pluginSlots) slot.dispose()

    const overlaySlots = [...this._overlays.values()].reverse()
    this._overlays.clear()
    this._syncOverlays = []
    for (const slot of overlaySlots) slot.dispose()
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
