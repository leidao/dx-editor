import type { Object2D } from '@/dxCanvas'
import type { Binding } from '@/monitor/model'

export type BindingFocus = Partial<Pick<Binding, 'pointId' | 'effect'>>
type Destination = BindingFocus | { endpoint: 'start' | 'end' }
export type LayerFocus = { target: Object2D, destination?: Destination }
export type Locate = (uuid: string, destination?: Destination) => void

/** A hidden or locked ancestor governs all its children. Give the user the
 * outermost blocking layer first, without changing any design properties. */
export function blockedLayer(target: Object2D, root: Object2D) {
  let blocked: { node: Object2D, reason: string } | undefined
  for (let node: Object2D | undefined = target; node && node !== root; node = node.parent) {
    const reason = !node.visible ? '已隐藏' : node.locked ? '已锁定' : !node.hittable ? '禁止选取' : ''
    if (reason) blocked = { node, reason }
  }
  return blocked
}
