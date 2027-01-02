export const EDITOR_EVENTS = {
  SELECT: 'editor.select',
  SELECTION_CHANGE: 'editor.selection_change',
  HOVER: 'editor.hover',

  ADD: 'editor.add',
  UPDATE: 'editor.update',
  REMOVE: 'editor.remove',

  START: 'editor.start',
  DRAG: 'editor.drag',
  END: 'editor.end',

  BEFORE_PASTE: 'editor.before_paste',
  PASTE_CHANGE: 'editor.paste_change',

  OPENINNEREDIT: 'editor.openInnerEdit',
  CLOSEINNEREDIT: 'editor.closeInnerEdit',

  HISTORY_CHANGE: 'editor.history_change',
  FIND: 'editor.find',
  EDIT_TABLE: 'editor.editTable',
  MAKE_SYMBOL: 'editor.makeSymbol',
  OPEN_DSL: 'editor.openDsl',
  OPEN_DELIVERY: 'editor.openDelivery',
  AI_PREVIEW_CLEAR: 'editor.ai_preview_clear',
  SAVE: 'editor.save',
  SAVED: 'editor.saved',
  VIEW_CHANGE: 'editor.view_change',
  PAGE_CHANGE: 'editor.page_change',
  PINCH_START: 'editor.pinch_start',
  TOGGLE_MINIMAP: 'editor.toggle_minimap',
  TOGGLE_INK_MARKUP: 'editor.toggle_ink_markup',
  CLEAR_INK_MARKUP: 'editor.clear_ink_markup'
} as const

export type EditorEventName = (typeof EDITOR_EVENTS)[keyof typeof EDITOR_EVENTS]
