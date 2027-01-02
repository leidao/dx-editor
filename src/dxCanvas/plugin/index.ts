export * from './CanvasPlugin'
export type { MinimapOverlay, MinimapOverlayOptions } from './MinimapOverlay'
export type {
  SmartSnapOverlay,
  SmartSnapOverlayOptions,
  SmartSnapQueryOptions,
  SmartSnapResult,
  SnapAxis,
  SnapDistanceBadge,
  SnapGuideKind,
  SnapGuideLine
} from './SmartSnapOverlay'
export type {
  InkMarkupOverlay,
  InkMarkupOverlayOptions,
  InkPoint,
  InkPointerEventLike,
  InkPresetColor,
  InkStroke,
  InkToolKind
} from './InkMarkupOverlay'

export const loadMinimapOverlay = () => import('./MinimapOverlay')
export const loadSmartSnapOverlay = () => import('./SmartSnapOverlay')
export const loadInkMarkupOverlay = () => import('./InkMarkupOverlay')
