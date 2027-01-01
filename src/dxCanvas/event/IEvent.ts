import type { Object2D } from '../objects/Object2D'

export type IPointerEvent = PointerEvent
export type IDragEvent = DragEvent
export type IKeyboardEvent = KeyboardEvent

export class IEvent<TTarget = Object2D> {
  /** 自定义属性 */
  [key: string]: any
  target?: TTarget
  origin?: Event
  moveX = 0
  moveY = 0
  constructor(public type: string = '') {}
}
