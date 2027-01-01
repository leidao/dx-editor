import type { Object2D } from '../objects/Object2D'
import type { IObject } from '../objects/types'

export interface Object2DFactory {
  new (...args: any[]): Object2D
  prototype: { readonly tag: string }
  one(data: IObject): Object2D
}

let ensureBuiltinsHook: (() => void) | undefined

export function bindBuiltinsInitializer(fn: () => void): void {
  ensureBuiltinsHook = fn
}

export const Creator = {
  list: {} as Record<string, Object2DFactory>,

  register(UI: Object2DFactory): void {
    const { tag } = UI.prototype
    list[tag] = UI
  },

  get(tag: string): Object2DFactory {
    if (!list[tag] && ensureBuiltinsHook) {
      ensureBuiltinsHook()
    }
    return list[tag]
  }
}

const { list } = Creator
