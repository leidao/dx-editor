import { Rect, Text } from '@dx/canvas'
import type { EditorView } from '@/dxEditor'
import type { WidgetKind } from '@/dxEditor/components/leftPanel'
import globalConfig from '@/dxEditor/config'
import { hasRoom, snapshotChildren } from '@/dxEditor/design'
import { getClosestTimesVal } from '@/dxEditor/utils'
import type { Point } from '@/monitor/model'
import { createWidget } from '@/monitor/widgets'

export function insertWidget(editor: EditorView, kind: WidgetKind, point?: Point) {
  editor.finishTool()
  if (!hasRoom(editor)) return
  const node = createWidget(kind, point)
  const { viewportWidth, viewportHeight } = editor.tree.viewPort
  const center = editor.tree.getWorldByPage(viewportWidth / 2, viewportHeight / 2)
  const dx = node instanceof Rect ? node.width / 2 : node instanceof Text ? node.size.x / 2 : 0
  const dy = node instanceof Rect ? node.height / 2 : 0
  const x = getClosestTimesVal(center.x - dx, globalConfig.moveSize)
  const y = getClosestTimesVal(center.y - dy, globalConfig.moveSize)
  let offset = 0
  while (editor.tree.children.some(item => item.position.x === x + offset && item.position.y === y + offset)) {
    offset += 20
  }
  node.position.set(x + offset, y + offset)
  const rec = snapshotChildren([node])[0]
  node.destroy()
  const committed = editor.transact('添加', tx => tx.insert(rec), { focusUuids: [rec.uuid] })
  const live = committed ? editor.getLiveNode(rec.uuid) : undefined
  if (live) editor.selector.select(live)
  editor.render()
}
