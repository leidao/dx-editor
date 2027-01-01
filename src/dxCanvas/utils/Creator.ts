import type { Object2D } from '../objects/Object2D'
import type { IObject } from '../objects/types'

let ensureBuiltinsHook: (() => void) | undefined

export function bindBuiltinsInitializer(fn: () => void): void {
  ensureBuiltinsHook = fn
}

export const Creator = {
  list: {} as IObject,

  register(UI: any): void {
    const { tag } = UI.prototype
    list[tag] = UI
  },

  get(tag: string): Object2D {
    if (!list[tag] && ensureBuiltinsHook) {
      ensureBuiltinsHook()
    }
    return list[tag]
  }
}

const { list } = Creator
