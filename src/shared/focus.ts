/** Portals are outside the canvas tree. Their keyboard input belongs to the
 * topmost control even when focus remains on the toolbar trigger. */
export function occupiedKey(event: KeyboardEvent) {
  if (event.isComposing || event.defaultPrevented || event.keyCode === 229) return true
  const target = event.target as HTMLElement | null
  if (
    target?.isContentEditable ||
    target?.closest?.(
      'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="slider"]'
    )
  ) {
    return true
  }
  const layers = document.querySelectorAll(
    '.ant-modal-wrap [role="dialog"], .ant-dropdown:not(.ant-dropdown-hidden), .ant-popover:not(.ant-popover-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden)'
  )
  return Array.from(layers).some(
    layer =>
      !layer.className.includes('-leave') &&
      layer.getClientRects().length &&
      getComputedStyle(layer).visibility !== 'hidden'
  )
}
