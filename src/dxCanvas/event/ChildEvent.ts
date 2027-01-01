import { IEvent } from './IEvent'
import type { Object2D } from '../objects/Object2D'

export class ChildEvent<TTarget = Object2D> extends IEvent<TTarget> {
  static ADD = 'childEvent.add'
  static REMOVE = 'childEvent.remove'
  value: TTarget[] = []
  constructor(type: string, options: { target: TTarget; value: TTarget[] }) {
    super(type)
    Object.assign(this, options)
  }
}
