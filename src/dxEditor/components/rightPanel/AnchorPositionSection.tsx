import { Button } from 'antd'
import {
  computeAnchorOffsetForSide,
  computeUprightLocalRotation,
  getLabelAnchor,
  withLabelAnchor,
  type AnchorSide
} from '#core/doc/anchor'
import { getSymbolPorts, type IObject } from '#core/types'
import type { Object2D } from '@dx/canvas'
import type { EditorView } from '@/dxEditor'

const SIDE_OPTIONS: ReadonlyArray<{ readonly side: AnchorSide; readonly label: string }> = [
  { side: 'top', label: '上' },
  { side: 'bottom', label: '下' },
  { side: 'left', label: '左' },
  { side: 'right', label: '右' }
]

function inferDefaultResetSide(hostRec: IObject): AnchorSide {
  const ports = getSymbolPorts(hostRec)
  const hasDown = ports.some(p => p.dir === 'down')
  const hasUp = ports.some(p => p.dir === 'up')
  if (!hasDown && hasUp) return 'bottom'
  if (hasDown || hasUp) return 'right'
  return 'bottom'
}

export default function AnchorPositionSection({
  editor,
  item
}: {
  editor: EditorView
  item: Object2D
}) {
  const store = editor.getDocStoreIfInitialized?.()
  if (!store) return null

  const index = store.index
  const pageId = editor.getActivePageId()
  const selfAnchor = getLabelAnchor(item)

  let hostUuid = ''
  let targetLabelUuids: string[] = []

  if (selfAnchor) {
    const hostEntry = index.byUuid.get(selfAnchor.id)
    if (!hostEntry || hostEntry.pageId !== pageId) return null
    hostUuid = selfAnchor.id
    targetLabelUuids = [item.uuid]
  } else {
    const attached = index.labelsByHost.get(item.uuid)
    if (!attached || attached.size === 0) return null
    const validLabels = [...attached].filter(lblId => {
      const entry = index.byUuid.get(lblId)
      return Boolean(entry && entry.pageId === pageId && entry.record.visible !== false)
    })
    if (validLabels.length === 0) return null
    hostUuid = item.uuid
    targetLabelUuids = validLabels
  }

  const hostRec = index.byUuid.get(hostUuid)?.record
  if (!hostRec) return null

  const applySide = (side: AnchorSide | 'reset') => {
    const resolvedSide = side === 'reset' ? inferDefaultResetSide(hostRec) : side
    const label = side === 'reset' ? '重置附属标签位置' : '调整附属标签位置'
    editor.transact(
      label,
      tx => {
        const latestHost = tx.get(hostUuid)
        if (!latestHost) return
        for (const lblId of targetLabelUuids) {
          const lblRec = tx.get(lblId)
          if (!lblRec) continue
          const { dx, dy } = computeAnchorOffsetForSide(latestHost, lblRec, resolvedSide, 8, tx.index)
          const sx = Array.isArray(lblRec.scale) && typeof lblRec.scale[0] === 'number' ? lblRec.scale[0] : 1
          const parentUuid = tx.getEntry(lblId)?.parentUuid ?? null
          const uprightRot = computeUprightLocalRotation(tx.index, parentUuid, sx)
          tx.update(lblId, {
            userData: withLabelAnchor(lblRec.userData, { id: hostUuid, dx, dy }),
            rotate: uprightRot
          })
        }
      },
      { focusUuids: targetLabelUuids }
    )
    editor.render()
  }

  return (
    <section
      className="dx-property-section"
      aria-label="附属标签位置"
      data-testid="inspector-anchor-section"
    >
      <h3>附属标签位置</h3>
      <div
        className="dx-prop-row"
        style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'space-between' }}
      >
        <div style={{ display: 'inline-flex', gap: 4 }} role="group" aria-label="快捷方位">
          {SIDE_OPTIONS.map(opt => (
            <Button
              key={opt.side}
              size="small"
              aria-label={`标签置${opt.label}`}
              data-testid={`anchor-side-${opt.side}`}
              onClick={() => applySide(opt.side)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
        <Button
          size="small"
          aria-label="重置标签位置"
          data-testid="anchor-side-reset"
          onClick={() => applySide('reset')}
        >
          重置位置
        </Button>
      </div>
    </section>
  )
}
