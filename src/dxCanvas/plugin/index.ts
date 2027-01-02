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
export type {
  SetOfMarkBadgeInput,
  SetOfMarkBadgeKind,
  SetOfMarkLeaderLine,
  SetOfMarkRenderOptions,
  SetOfMarkRenderResult,
  SetOfMarkSceneLike
} from './SetOfMarkRenderer'

export const loadMinimapOverlay = () => import('./MinimapOverlay')
export const loadSmartSnapOverlay = () => import('./SmartSnapOverlay')
export const loadInkMarkupOverlay = () => import('./InkMarkupOverlay')
export const loadSetOfMarkRenderer = () => import('./SetOfMarkRenderer')

export async function renderSetOfMark(
  ...args: Parameters<typeof import('./SetOfMarkRenderer').renderSetOfMark>
): ReturnType<typeof import('./SetOfMarkRenderer').renderSetOfMark> {
  const mod = await loadSetOfMarkRenderer()
  return await mod.renderSetOfMark(...args)
}
