import type { StandStyleType } from '@/dxCanvas'

export function hasInk(value: StandStyleType['fillStyle']) {
  if (!value) return false
  if (typeof value !== 'string') return true
  const color = value.trim().toLowerCase()
  if (!color || color === 'none' || color === 'transparent' || /^#(?:[\da-f]{3}0|[\da-f]{6}00)$/.test(color)) return false
  // CSS allows both comma-separated rgba() and space-separated rgb(... / alpha).
  const components = color.match(/^(?:rgba?|hsla?)\((.*)\)$/)?.[1]
  if (!components) return true
  const alpha = components.includes('/') ? components.split('/')[1] : components.split(',')[3]
  const opacity = parseFloat(alpha)
  return Number.isNaN(opacity) || opacity > 0
}
