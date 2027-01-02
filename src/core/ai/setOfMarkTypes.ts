import type { DeviceAnchoredLabelItem } from '#core/ai/readerTypes'
import type { WorldAabb } from '#core/geometry/bounds2d'

export interface PixelRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface LeaderSegment {
  readonly fromX: number
  readonly fromY: number
  readonly toX: number
  readonly toY: number
}

export interface ViewportWorldBox {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

export interface SetOfMarkPlanOptions {
  readonly pageId?: string
  readonly viewportWorld?: ViewportWorldBox
  readonly viewportWidth?: number
  readonly viewportHeight?: number
  readonly maxImageSide?: number
  readonly maxMarks?: number
  readonly maxPrimary?: number
  readonly maxCollidingLabels?: number
  readonly includeAllLabels?: boolean
}

export type SetOfMarkKind = 'primary' | 'colliding-label' | 'label'

export interface SetOfMarkPlannedItem {
  readonly label: string
  readonly token: string
  readonly kind: SetOfMarkKind
  readonly uuid: string
  readonly tag: string
  readonly name: string
  readonly text?: string
  readonly hostUuid?: string
  readonly anchoredLabels?: readonly DeviceAnchoredLabelItem[]
  readonly overlapWith?: readonly string[]
  readonly targetWorldBox: WorldAabb
  readonly badgeBox: PixelRect
  readonly badgeWorldBox: WorldAabb
  readonly worldX: number
  readonly worldY: number
  readonly leader?: LeaderSegment
}

export interface SetOfMarkPlanResult {
  readonly pageId: string
  readonly viewportWorld: ViewportWorldBox
  readonly imageWidth: number
  readonly imageHeight: number
  readonly marks: readonly SetOfMarkPlannedItem[]
  readonly primaryCount: number
  readonly collidingLabelCount: number
  readonly extraLabelCount: number
  readonly truncatedCount: number
  readonly totalVisibleObjects: number
  readonly promptMappingText: string
}

/** 格式化给视觉 AI 提示词的精简 Set-of-Mark 映射文本 */
export function formatSetOfMarkPromptMapping(
  plan: Pick<SetOfMarkPlanResult, 'marks' | 'truncatedCount'>
): string {
  const primaries = plan.marks.filter(m => m.kind === 'primary')
  const labels = plan.marks.filter(m => m.kind !== 'primary')
  const lines: string[] = []
  const truncHint = plan.truncatedCount > 0 ? ` · 已省略密集项 ${plan.truncatedCount}` : ''
  lines.push(`## 视口编号截图映射表（主对象 ${primaries.length} · 文字标签 ${labels.length}${truncHint}）`)
  if (primaries.length > 0) {
    lines.push('深青色主对象编号 [1]..[N]：')
    for (const m of primaries) {
      const lbls = m.anchoredLabels?.length
        ? ` 挂靠子标签=[${m.anchoredLabels.map(l => `${l.uuid}:${JSON.stringify(l.text)}@${l.side}`).join(', ')}]`
        : ''
      lines.push(`- ${m.token} -> uuid="${m.uuid}" name=${JSON.stringify(m.name)} (${m.tag})${lbls}`)
    }
  }
  if (labels.length > 0) {
    lines.push('朱红/琥珀色文字标签编号 T1..Tk（可用 moveLabel 移至宿主 top/bottom/left/right）：')
    for (const m of labels) {
      const hostPart = m.hostUuid ? ` hostUuid="${m.hostUuid}"` : ''
      const ovPart = m.overlapWith?.length ? ` overlapWith=${JSON.stringify(m.overlapWith)}` : ''
      lines.push(`- ${m.token} -> uuid="${m.uuid}" text=${JSON.stringify(m.text ?? m.name)}${hostPart}${ovPart}`)
    }
  }
  return lines.join('\n')
}
