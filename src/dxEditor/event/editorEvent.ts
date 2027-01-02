import { EDITOR_EVENTS } from '#core/doc/events'
import { IEvent, type Object2D } from '@dx/canvas'
import type { CustomSymbolDef } from '../customSymbol/schema'
import type { DragEvent } from './dragEvent'
import type { PointerEvent } from './pointerEvent'

type Type =
  | 'hover'
  | 'hoverLeave'
  | 'hoverEnter'
  | 'select'
  | 'unselect'
  | 'add'
  | 'update'
  | 'remove'
  | 'before_paste'
  | 'paste'
  | 'shear'
  | 'copy'
  | 'openInnerEdit'
  | 'closeInnerEdit'
  | 'drag'
  | 'end'
  | 'start'
  | 'redo'
  | 'undo'
  | 'reset'
  | 'find'
  | 'save'
  | 'editTable'
  | 'makeSymbol'
  | 'openDsl'
  | 'openDelivery'
  | 'page'
  | 'pinch'

export class EditorEvent extends IEvent {
  static SELECT = EDITOR_EVENTS.SELECT
  static SELECTION_CHANGE = EDITOR_EVENTS.SELECTION_CHANGE
  static HOVER = EDITOR_EVENTS.HOVER

  static ADD = EDITOR_EVENTS.ADD
  static UPDATE = EDITOR_EVENTS.UPDATE
  static REMOVE = EDITOR_EVENTS.REMOVE

  static START = EDITOR_EVENTS.START
  static DRAG = EDITOR_EVENTS.DRAG
  static END = EDITOR_EVENTS.END

  static BEFORE_PASTE = EDITOR_EVENTS.BEFORE_PASTE
  static PASTE_CHANGE = EDITOR_EVENTS.PASTE_CHANGE

  static OPENINNEREDIT = EDITOR_EVENTS.OPENINNEREDIT
  static CLOSEINNEREDIT = EDITOR_EVENTS.CLOSEINNEREDIT

  static HISTORY_CHANGE = EDITOR_EVENTS.HISTORY_CHANGE
  static FIND = EDITOR_EVENTS.FIND
  static EDIT_TABLE = EDITOR_EVENTS.EDIT_TABLE
  static MAKE_SYMBOL = EDITOR_EVENTS.MAKE_SYMBOL
  static OPEN_DSL = EDITOR_EVENTS.OPEN_DSL
  static OPEN_DELIVERY = EDITOR_EVENTS.OPEN_DELIVERY
  static AI_PREVIEW_CLEAR = EDITOR_EVENTS.AI_PREVIEW_CLEAR
  static SAVE = EDITOR_EVENTS.SAVE
  static SAVED = EDITOR_EVENTS.SAVED
  static VIEW_CHANGE = EDITOR_EVENTS.VIEW_CHANGE
  static PAGE_CHANGE = EDITOR_EVENTS.PAGE_CHANGE
  static PINCH_START = EDITOR_EVENTS.PINCH_START
  static TOGGLE_MINIMAP = EDITOR_EVENTS.TOGGLE_MINIMAP
  static TOGGLE_INK_MARKUP = EDITOR_EVENTS.TOGGLE_INK_MARKUP
  static CLEAR_INK_MARKUP = EDITOR_EVENTS.CLEAR_INK_MARKUP

  cancel?: boolean
  cell?: { row: number; col: number }
  symbolId?: string
  forkSymbol?: CustomSymbolDef
  makerSource?: 'template' | 'selection' | 'shortcut'
  /** The validated document for this committed edit, shared with draft storage. */
  snapshot?: string
  historyGroup?: symbol
  historyLabel?: string

  constructor(
    type: Type,
    data: {
      target?: Object2D | Object2D[]
      origin?: PointerEvent | DragEvent | null
      cancel?: boolean
      cell?: EditorEvent['cell']
      symbolId?: string
      forkSymbol?: CustomSymbolDef
      makerSource?: EditorEvent['makerSource']
      historyGroup?: symbol
      historyLabel?: string
    } = {}
  ) {
    super(type)
    Object.assign(this, data)
  }
}
