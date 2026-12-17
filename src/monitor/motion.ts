import { createBinding, createPoint, emptyProject, newId, type Binding, type Point, type Project, type Sample } from './model'
import { matches } from './rules'

export type MotionKind = 'flow' | 'blink' | 'rotate'
type Preset = { kind: MotionKind, variant?: Binding['variant'], label: string, path: string }

/** Variants within a row share the same binding slot. */
export const presets: Preset[] = [
  { kind: 'flow', variant: 'arrows', label: '方向箭头', path: 'M2 12h20M5 7l5 5-5 5m9-10 5 5-5 5' },
  { kind: 'flow', variant: 'particles', label: '流动粒子', path: 'M2 12h2m3-1h2v2H7zM12 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0' },
  { kind: 'flow', label: '流动虚线', path: 'M2 12h4m4 0h4m4 0h4M2 7h20M2 17h20' },
  { kind: 'blink', variant: 'ripple', label: '扩散波纹', path: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0' },
  { kind: 'blink', variant: 'breathe', label: '呼吸光晕', path: 'M1 12h4l2-4 4 11 3-14 4 10 2-3h3' },
  { kind: 'blink', label: '闪烁提示', path: 'M12 2v3m7-1-2 3M5 4l2 3M2 11h3m14 0h3M7 12a5 5 0 1 1 10 0v3l-3 3h-4l-3-3zM10 21h4' },
  { kind: 'rotate', label: '连续旋转', path: 'M20 7a9 9 0 1 0 1 8M20 2v6h-6M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0' },
  { kind: 'rotate', variant: 'swing', label: '往复摆动', path: 'M3 17Q12 25 21 17M3 14v4h4m14-4v4h-4M12 4l5 10M10 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0' }
]

export function presetFor(rule: Binding) {
  return presets.find(preset => preset.kind === rule.effect && preset.variant === rule.variant)
}

export function defaultMotion(kind: MotionKind, point: Point) {
  const numeric = point.type === 'number'
  const blink = kind === 'blink'
  const rule = createBinding(point.id, kind, {
    when: point.type === 'boolean' ? 'on' : !numeric ? 'always'
      : kind === 'flow' ? 'always' : blink && (point.low != null || point.high != null) ? 'alarm' : 'positive',
    activeColor: blink ? '#DC6521' : '#008879'
  })
  if (kind === 'flow') {
    rule.variant = 'arrows'
    if (numeric) rule.followSign = true
  }
  if (blink) rule.variant = 'ripple'
  return rule
}

export function isMotion(effect: Binding['effect']): effect is MotionKind {
  return effect === 'flow' || effect === 'blink' || effect === 'rotate'
}

export function flowDirection(rule: Binding, point: Point, sample?: Sample, closed?: Sample) {
  if (rule.closedPointId && (closed?.quality !== 'good' || closed.value !== true)) return 0
  if (!matches(rule, point, sample)) return 0
  let sign = 1
  if (rule.followSign) {
    if (typeof sample?.value !== 'number' || !sample.value) return 0
    sign = Math.sign(sample.value)
  }
  return rule.reverse ? -sign : sign
}

/** A local signal selected explicitly in the motion panel. The proposed rows
 * are not attached to the project until the whole change has passed validation. */
export function addTrialPoint(project: Project, target: { name: string, userData: { entityId?: string } }, kind: MotionKind) {
  const next = { ...project }
  let source = project.sources.find(s => s.kind === 'sim')
  if (!source) {
    source = { ...emptyProject().sources[0], id: newId('sim') }
    next.sources = [...project.sources, source]
  }
  let entity = project.entities.find(e => e.id === target.userData.entityId)
  if (!entity) {
    const codes = new Set(project.entities.map(e => e.code.toUpperCase().trim()))
    let index = 1
    while (codes.has('SIM' + String(index).padStart(2, '0'))) index++
    const code = 'SIM' + String(index).padStart(2, '0')
    entity = { code, id: newId('sim-device'), name: (target.name.trim() || '动效演示').slice(0, 100),
      kind: '本地联调', voltage: '', location: '' }
    next.entities = [...project.entities, entity]
  }
  const id = newId('pt')
  const point = createPoint(entity.id, source.id, {
    id, key: 'trial.' + id, name: (target.name.trim() || '图形').slice(0,70) + (kind === 'flow' ? ' · 模拟功率' : ' · 模拟状态'),
    ...(kind === 'flow'
      ? { unit: 'MW', simulation: { mode: 'constant', value: 1, amplitude: 0, periodSec: 12 } }
      : { type: 'boolean', trueText: '启用', falseText: '停用',
          simulation: { mode: 'constant', value: true, amplitude: 0, periodSec: 12 } })
  })
  next.points = [...project.points, point]
  return { project: next, point }
}
