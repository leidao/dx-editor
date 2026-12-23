import type { Patch } from 'immer'
import type { EditorEvent } from '../event'
import type { Object2D } from '@/dxCanvas'
import { kindOf } from '@/monitor/references'

function action(event: EditorEvent | undefined, patches: Patch[]) {
  if (event?.historyLabel) return event.historyLabel
  if (event?.type === 'add') return '添加'
  if (event?.type === 'remove') return '删除'
  const has = (key: string) => patches.some(p => p.path.includes(key))
  if (has('project')) {
    if (has('points')) return '编辑测点'
    if (has('entities')) return '编辑设备'
    if (has('sources')) return '编辑数据源'
    if (has('routing')) return '修改连线通道配置'
    if (has('background')) return '修改画布底色'
    return '修改工程信息'
  }
  if (has('table')) return '编辑表格'
  if (has('bindings') || has('entityId')) return '修改数据绑定'
  if (has('uuid') || has('index')) return '调整图层'
  if (has('name')) return '重命名'
  if (has('locked')) return '切换锁定'
  if (has('visible')) return '切换显隐'
  if (has('text')) return '编辑文字'
  if (has('rotate')) return '旋转'
  if (has('scale') || has('size') || has('width') || has('height')) return '调整尺寸'
  if (has('connections')) return '修改接线'
  if (has('position')) return '移动'
  if (has('points')) return '调整折点'
  if (has('style')) return '修改外观'
  return '编辑图形'
}

export function describeEdit(event: EditorEvent | undefined, changes: Patch[]) {
  const target = event?.target
  const targets: Object2D[] = !target ? [] : Array.isArray(target) ? target : [target]
  const [first] = targets
  const label = action(event, changes)
  const detail = targets.length > 1 ? targets.length + ' 个图形' : first && (first.name || kindOf(first))
  return {
    label: detail && !label.endsWith(detail) ? label + ' · ' + detail : label,
    // Never retain live canvas objects or their parents in the patch queue.
    focus: targets.map(item => item.uuid)
  }
}
