/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-10-22 15:18:03
 * @LastEditors: ldx
 * @LastEditTime: 2024-10-29 12:05:06
 */
import { IEvent } from '@/dxCanvas/event'
import { PointerEvent, DragEvent } from './index'
import { Object2D } from '@/dxCanvas'
import type { CustomSymbolDef } from '../customSymbol/schema'
type Type =
  'hover' | 'hoverLeave' | 'hoverEnter' | 'select' | 'unselect' |
  'add' | 'update' | 'remove' | 'before_paste' | 'paste' | 'shear' | 'copy' |
  'openInnerEdit' | 'closeInnerEdit' | 'drag' | 'end' | 'start' |
  'redo' | 'undo' | 'reset' | 'find' | 'save' | 'editTable' | 'makeSymbol' | 'openDsl' | 'openDelivery' | 'page' | 'pinch'

export class EditorEvent extends IEvent {

  static SELECT = 'editor.select'
  static SELECTION_CHANGE = 'editor.selection_change'
  static HOVER = 'editor.hover'

  static ADD = 'editor.add'
  static UPDATE = 'editor.update'
  static REMOVE = 'editor.remove'

  static START = 'editor.start'
  static DRAG = 'editor.drag'
  static END = 'editor.end'

  static BEFORE_PASTE = 'editor.before_paste'
  static PASTE_CHANGE = 'editor.paste_change'

  static OPENINNEREDIT = 'editor.openInnerEdit'
  static CLOSEINNEREDIT = 'editor.closeInnerEdit'

  static HISTORY_CHANGE = 'editor.history_change'
  static FIND = 'editor.find'
  static EDIT_TABLE = 'editor.editTable'
  static MAKE_SYMBOL = 'editor.makeSymbol'
  static OPEN_DSL = 'editor.openDsl'
  static OPEN_DELIVERY = 'editor.openDelivery'
  static AI_PREVIEW_CLEAR = 'editor.ai_preview_clear'
  static SAVE = 'editor.save'
  static SAVED = 'editor.saved'
  static VIEW_CHANGE = 'editor.view_change'
  static PAGE_CHANGE = 'editor.page_change'
  static PINCH_START = 'editor.pinch_start'

  cancel?: boolean
  cell?: { row: number, col: number }
  symbolId?: string
  forkSymbol?: CustomSymbolDef
  makerSource?: 'template' | 'selection' | 'shortcut'
  /** The validated document for this committed edit, shared with draft storage. */
  snapshot?: string
  historyGroup?: symbol
  historyLabel?: string
  constructor(type: Type, data: {
    target?: Object2D | Object2D[], origin?: PointerEvent | DragEvent | null, cancel?: boolean,
    cell?: EditorEvent['cell'], symbolId?: string, forkSymbol?: CustomSymbolDef,
    makerSource?: EditorEvent['makerSource'],
    historyGroup?: symbol, historyLabel?: string
  } = {}) {
    super(type)
    Object.assign(this, data)
  }
}
