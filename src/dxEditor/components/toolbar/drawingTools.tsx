import type { EditorView } from '@/dxEditor'
import ToolDrawPath from '@/dxEditor/tools/drawPath'
import ToolDrawText from '@/dxEditor/tools/drawText'
import ToolDrawRect from '@/dxEditor/tools/drawRect'
import ToolDrawEllipse from '@/dxEditor/tools/drawEllipse'
import ToolAddPic from '@/dxEditor/tools/addPic'

const icons = {
  直线: 'M3 21 21 3',
  圆弧: 'M3 20A17 17 0 0 0 20 3',
  曲线: 'M2 15C2 24 10 24 12 12S22 0 22 9',
  圆: 'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12Z',
  椭圆: 'M22 12A10 6 0 1 1 2 12A10 6 0 1 1 22 12Z',
  矩形: 'M3 3H21V21H3Z',
  文本: 'M3 7V3H21V7M12 3V21M8 21H16',
  图片: 'M2 4H22V20H2ZM3 19L9 13L13 17L17 11L22 16M10 9A2 2 0 1 1 6 9A2 2 0 1 1 10 9Z',
  表格: 'M2 4H22V20H2ZM2 9H22M2 14.5H22M8.5 9V20M15.5 9V20'
}

function icon(name: keyof typeof icons) {
  return function DrawingIcon() {
    return <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round">
      <path d={icons[name]} />
    </svg>
  }
}

/** Ordered to match the drawing strip in the placement menu and toolbar. */
export const drawingTools = ([
  { name: '直线', type: 'drawStraight', keyboard: 'shift+l', instance: (e: EditorView) => new ToolDrawPath(e, 'straight') },
  { name: '圆弧', type: 'drawArc', keyboard: 'shift+a', instance: (e: EditorView) => new ToolDrawPath(e, 'arc') },
  { name: '曲线', type: 'drawCurve', keyboard: 'shift+c', instance: (e: EditorView) => new ToolDrawPath(e, 'curve') },
  { name: '圆', type: 'drawCircle', keyboard: 'c', instance: (e: EditorView) => new ToolDrawEllipse(e, true) },
  { name: '椭圆', type: 'drawEllipse', keyboard: 'e', instance: (e: EditorView) => new ToolDrawEllipse(e) },
  { name: '矩形', type: 'drawRect', keyboard: 'r', instance: (e: EditorView) => new ToolDrawRect(e) },
  { name: '文本', type: 'drawText', keyboard: 't', instance: (e: EditorView) => new ToolDrawText(e) },
  { name: '图片', type: 'addPic', instance: (e: EditorView) => new ToolAddPic(e) },
  { name: '表格', type: 'drawTable', keyboard: 'shift+t', instance: (e: EditorView) => new ToolDrawRect(e, true) },
] as const).map(entry => ({
  ...entry,
  keyboard: 'keyboard' in entry ? entry.keyboard : undefined,
  icon: icon(entry.name)
}))

export function startPlacement(editor: EditorView, type: string) {
  if (type === 'addPic') document.getElementById('dx-drawing-image')?.click()
  else if (type === 'drawTable') document.getElementById('dx-insert-table')?.click()
  else editor.tool.setActiveTool(type)
}
