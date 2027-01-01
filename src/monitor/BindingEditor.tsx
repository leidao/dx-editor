import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Select, Switch } from 'antd'
import NumberInput from '@/dxEditor/components/rightPanel/components/numberInput'
import { DeleteOutlined, DownOutlined, ExclamationCircleFilled, PlusOutlined, RightOutlined } from '@ant-design/icons'
import type { Object2D } from '@/dxCanvas'
import type { EditorView } from '@/dxEditor'
import { EditorEvent } from '@/dxEditor/event'
import { CONDITIONS, EFFECTS, createBinding, getAllowedConditions, type Binding, type Entity, type Point, type Project } from './model'
import { sourceLabels } from './rules'
import { presetFor } from './motion'
import PageLinkSection from './PageLinkSection'
import TopologyRoleSection from './TopologyRoleSection'
import { assertBindings } from './validation'
import './bindings.scss'

export type BindingEditorProps = {
  editor: EditorView
  target: Object2D
  initialEffect?: EffectKey
  onMotion?: (effect: EffectKey) => void
  onManage: (tab: 'entities' | 'points' | 'sources', entityId?: string, pointId?: string) => void
}

type EffectKey = Binding['effect']
type ConditionKey = Binding['when']

type RuleIssue = {
  severity: 'error' | 'warning'
  message: string
  action?: 'limits'
}

type PointOption = {
  value: string
  label: string
  search: string
  code: string
  entityName: string
  pointName: string
  pointKey: string
  pointType: Point['type']
  unit: string
  sourceName: string
  isCurrentEntity: boolean
  disabled?: boolean
  incompatible?: boolean
}

const EFFECT_KEYS = Object.keys(EFFECTS) as EffectKey[]
const POINT_TYPE_LABELS: Record<Point['type'], string> = {
  number: '数值',
  boolean: '开关',
  string: '文本',
}
const HEX_COLOR = /^#[\da-f]{6}$/i

const EFFECT_META: Record<
  EffectKey,
  { activeColor?: string; inactiveColor?: string; speed?: string; reverse?: boolean; prefix?: boolean }
> = {
  value: { prefix: true, activeColor: '读数颜色' },
  color: { activeColor: '激活颜色', inactiveColor: '常态颜色' },
  flow: { activeColor: '流动颜色', speed: '流动速率', reverse: true },
  blink: { activeColor: '闪烁光晕', speed: '闪烁频率' },
  visible: {},
  rotate: { speed: '旋转速率', reverse: true },
  bar: { activeColor: '填充颜色', inactiveColor: '底槽颜色', reverse: true },
}

function hasPointLimits(point: Point): boolean {
  return point.low !== undefined || point.high !== undefined
}

function isTrendWidget(target: Object2D): boolean {
  return target.tag === 'Rect' && target.userData?.widget === 'trend'
}

function isEffectAllowedForTarget(target: Object2D, effect: EffectKey): boolean {
  if (effect === 'flow') return target.tag === 'Line' && target.userData.role !== 'drawing'
  if (effect === 'bar') return target.tag === 'Rect' && !isTrendWidget(target) && !target.userData.table
  return true
}

function getEffectPriority(target: Object2D): EffectKey[] {
  const widget = target.userData?.widget
  if (widget === 'readout' || widget === 'trend' || target.tag === 'Text') {
    return ['value', 'color', 'blink', 'visible', 'rotate', 'bar', 'flow']
  }
  if (widget === 'bar') {
    return ['bar', 'color', 'blink', 'visible', 'value', 'rotate', 'flow']
  }
  if (widget === 'lamp' || widget === 'breaker' || widget === 'tie' || target.tag === 'Ellipse' || target.tag === 'Img') {
    return ['color', 'blink', 'visible', 'value', 'rotate', 'bar', 'flow']
  }
  if (target.tag === 'Line') {
    return ['flow', 'color', 'blink', 'visible', 'value', 'rotate', 'bar']
  }
  return EFFECT_KEYS
}

function isPointCompatibleWithEffect(target: Object2D, effect: EffectKey, point: Point): boolean {
  if (effect === 'bar') return point.type === 'number'
  if (effect === 'value' && isTrendWidget(target)) return point.type === 'number'
  return true
}

function getDefaultCondition(effect: EffectKey, point: Point): ConditionKey {
  if (effect === 'value' || effect === 'bar') return 'always'
  if (point.type === 'boolean') return 'on'
  if (point.type === 'string') return 'always'
  if (effect === 'flow') return 'positive'
  if (effect === 'blink') return hasPointLimits(point) ? 'alarm' : 'above'
  if (effect === 'color') return hasPointLimits(point) ? 'alarm' : 'positive'
  return 'positive'
}

function getRuleIssues(target: Object2D, rule: Binding, point?: Point): RuleIssue[] {
  const issues: RuleIssue[] = []
  if (!point) {
    issues.push({ severity: 'error', message: '该规则引用的测点不存在或已被删除，请重新选择测点或删除此规则。' })
    return issues
  }
  if (rule.effect === 'flow' && target.tag !== 'Line') {
    issues.push({ severity: 'error', message: '「线路流动」仅适用于线路图元（Line），请删除此规则。' })
  }
  if (rule.effect === 'bar') {
    if (target.tag !== 'Rect' || isTrendWidget(target)) {
      issues.push({ severity: 'error', message: '「进度条」仅适用于非趋势矩形图元，请删除此规则。' })
    }
    if (point.type !== 'number') {
      issues.push({ severity: 'error', message: '「进度条」仅支持数值类型测点，请更换为数值测点。' })
    }
  }
  if (rule.effect === 'value' && isTrendWidget(target) && point.type !== 'number') {
    issues.push({ severity: 'error', message: '趋势曲线仅支持数值类型测点，请更换为数值测点。' })
  }
  if (!getAllowedConditions(point).includes(rule.when)) {
    const required = rule.when === 'on' || rule.when === 'off' ? '开关' : '数值'
    issues.push({
      severity: 'warning',
      message: `条件「${CONDITIONS[rule.when]}」仅适用于${required}测点，当前为${POINT_TYPE_LABELS[point.type]}测点，请调整触发条件或更换测点。`,
    })
  }
  if (point.type === 'number' && rule.when === 'alarm' && !hasPointLimits(point)) {
    issues.push({
      severity: 'warning',
      message: `测点「${point.name}」尚未配置上限或下限，「数值越限」条件不会触发。请先在点表中设置限值或改用其他条件。`,
      action: 'limits',
    })
  }
  return issues
}

function CommitTextInput({
  label,
  value,
  placeholder,
  maxLength = 50,
  onCommit,
}: {
  label: string
  value: string
  placeholder?: string
  maxLength?: number
  onCommit: (next: string) => void
}) {
  const [draft, setDraft] = useState(value)
  const skipBlurRef = useRef(false)

  useEffect(() => {
    setDraft(value)
  }, [value])

  const commit = useCallback(
    (next: string) => {
      if (next !== value) onCommit(next)
    },
    [value, onCommit]
  )

  return (
    <Input
      size="small"
      aria-label={label}
      maxLength={maxLength}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (skipBlurRef.current) {
          skipBlurRef.current = false
          return
        }
        commit(draft)
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          skipBlurRef.current = true
          setDraft(value)
          e.currentTarget.blur()
        }
      }}
    />
  )
}

function ColorInput({
  label,
  value,
  resetKey,
  editor,
  onChange,
}: {
  label: string
  value: string
  resetKey: string
  editor: EditorView
  onChange: (hex: string, historyGroup?: symbol) => void
}) {
  const [text, setText] = useState(value)
  const skipBlurRef = useRef(false)
  const swatchGroupRef = useRef<symbol | undefined>(undefined)
  const selfCommitRef = useRef(false)

  useEffect(() => setText(value), [value])
  // 切换选中对象或规则项时强制重置拾色手势分组，防止跨设备误合并为一次撤销
  useEffect(() => {
    swatchGroupRef.current = undefined
  }, [resetKey])
  // 外部历史变更（如撤销/重做/其他属性修改）发生后，终止旧拾色分组
  useEffect(() => {
    const onHistoryChange = () => {
      if (!selfCommitRef.current) swatchGroupRef.current = undefined
    }
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, onHistoryChange)
    return () => {
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, onHistoryChange)
    }
  }, [editor])

  const commitHex = (raw: string) => {
    const trimmed = raw.trim().toUpperCase()
    if (HEX_COLOR.test(trimmed)) {
      setText(trimmed)
      if (trimmed !== value.toUpperCase()) onChange(trimmed)
    } else {
      setText(value)
    }
  }

  return (
    <div className="dx-binding-editor__field">
      <span className="dx-binding-editor__label">{label}</span>
      <div className="dx-binding-editor__color-wrap">
        <input
          type="color"
          className="dx-binding-editor__color-swatch"
          value={HEX_COLOR.test(value) ? value : '#1D4ED8'}
          aria-label={label}
          onPointerDown={() => {
            swatchGroupRef.current = Symbol('binding-color')
          }}
          onClick={() => {
            swatchGroupRef.current = Symbol('binding-color')
          }}
          onFocus={() => {
            swatchGroupRef.current = Symbol('binding-color')
          }}
          onBlur={() => {
            swatchGroupRef.current = undefined
          }}
          onChange={(e) => {
            const next = e.target.value.toUpperCase()
            setText(next)
            const group = swatchGroupRef.current ?? (swatchGroupRef.current = Symbol('binding-color'))
            if (next !== value.toUpperCase()) {
              selfCommitRef.current = true
              try {
                onChange(next, group)
              } finally {
                selfCommitRef.current = false
              }
            }
          }}
        />
        <Input
          size="small"
          aria-label={`${label}色值`}
          className="dx-binding-editor__mono"
          value={text}
          maxLength={7}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (skipBlurRef.current) {
              skipBlurRef.current = false
              return
            }
            commitHex(text)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              skipBlurRef.current = true
              setText(value)
              e.currentTarget.blur()
            }
          }}
        />
      </div>
    </div>
  )
}

function renderPointOption(opt: { data: PointOption }) {
  const d = opt.data
  const typeLabel = d.unit ? `${POINT_TYPE_LABELS[d.pointType]} · ${d.unit}` : POINT_TYPE_LABELS[d.pointType]
  return (
    <div className="dx-binding-editor__point-opt">
      <div className="dx-binding-editor__point-opt-top">
        {d.code && <span className="dx-binding-editor__code-pill">{d.code}</span>}
        <span className="dx-binding-editor__point-opt-name">{d.pointName}</span>
        {d.isCurrentEntity && <span className="dx-binding-editor__current-pill">当前设备</span>}
        {d.incompatible && <span className="dx-binding-editor__warn-pill">不适用</span>}
      </div>
      <div className="dx-binding-editor__point-opt-meta">
        <span>{typeLabel}</span>
        {d.sourceName && <span>{d.sourceName}</span>}
        <span className="dx-binding-editor__mono">{d.pointKey}</span>
      </div>
    </div>
  )
}

const BindingEditor: React.FC<BindingEditorProps> = ({ editor, target, initialEffect, onManage, onMotion }) => {
  const [, setVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const entryCard = useRef<HTMLDivElement>(null)
  const committingRef = useRef(false)
  const [openEffect, setOpenEffect] = useState<EffectKey | null>(initialEffect ?? null)
  const [nextEffect, setNextEffect] = useState<EffectKey | undefined>(undefined)
  const [nextPointId, setNextPointId] = useState<string | undefined>(undefined)

  useEffect(() => {
    const refresh = () => setVersion((v) => v + 1)
    editor.addEventListener(EditorEvent.UPDATE, refresh)
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, refresh)
    return () => {
      editor.removeEventListener(EditorEvent.UPDATE, refresh)
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, refresh)
    }
  }, [editor])

  const project: Project = editor.project ?? editor.getDocument().project
  const entityId = typeof target.userData?.entityId === 'string' && target.userData.entityId ? target.userData.entityId : undefined
  const rawBindings = target.userData?.bindings
  const bindings = useMemo<Binding[]>(() => Array.isArray(rawBindings) ? rawBindings : [], [rawBindings])

  const entityMap = useMemo(() => new Map<string, Entity>(project.entities.map((e) => [e.id, e])), [project.entities])
  const pointMap = useMemo(() => new Map<string, Point>(project.points.map((p) => [p.id, p])), [project.points])
  const sourceMap = useMemo(() => sourceLabels(project.sources), [project.sources])
  const selectedEntity = entityId ? entityMap.get(entityId) : undefined

  const availableEffects = useMemo(() => {
    const usedEffects = new Set(bindings.map(b => b.effect))
    const priority = getEffectPriority(target)
    return priority.filter((ef) => !usedEffects.has(ef) && isEffectAllowedForTarget(target, ef))
  }, [bindings, target])

  useEffect(() => {
    setError(null)
    setNextPointId(undefined)
    const rules: Binding[] = target.userData?.bindings ?? []
    const used = new Set(rules.map(rule => rule.effect))
    const focused = initialEffect && used.has(initialEffect)
    setOpenEffect(focused ? initialEffect : rules[0]?.effect ?? null)
    if (focused) entryCard.current?.scrollIntoView({ block: 'start', inline: 'nearest' })
    const priority = getEffectPriority(target)
    const firstAvailable = priority.find((ef) => !used.has(ef) && isEffectAllowedForTarget(target, ef))
    setNextEffect(firstAvailable)
  }, [target, initialEffect])

  useEffect(() => {
    if (!nextEffect || !availableEffects.includes(nextEffect)) {
      setNextEffect(availableEffects[0])
    }
  }, [availableEffects, nextEffect])

  useEffect(() => {
    if (!nextPointId || !nextEffect) return
    const point = pointMap.get(nextPointId)
    if (!point || !isPointCompatibleWithEffect(target, nextEffect, point)) {
      setNextPointId(undefined)
    }
  }, [nextPointId, nextEffect, pointMap, target])

  const entityOptions = useMemo(
    () =>
      project.entities.map((e) => ({
        value: e.id,
        label: `${e.code} · ${e.name}`,
        search: `${e.code} ${e.name} ${e.kind} ${e.location} ${e.voltage}`.toLowerCase(),
      })),
    [project.entities]
  )

  const sortedPoints = useMemo(() => {
    return [...project.points].sort((a, b) => {
      const aCurrent = entityId && a.entityId === entityId ? 0 : 1
      const bCurrent = entityId && b.entityId === entityId ? 0 : 1
      if (aCurrent !== bCurrent) return aCurrent - bCurrent
      const entA = entityMap.get(a.entityId)
      const entB = entityMap.get(b.entityId)
      const codeCmp = (entA?.code ?? '').localeCompare(entB?.code ?? '', 'zh-Hans-CN')
      if (codeCmp !== 0) return codeCmp
      return a.name.localeCompare(b.name, 'zh-Hans-CN')
    })
  }, [project.points, entityId, entityMap])

  const buildPointOptions = useCallback(
    (effect: EffectKey | undefined, includePointId?: string): PointOption[] => {
      const result: PointOption[] = []
      for (const p of sortedPoints) {
        const compatible = !effect || isPointCompatibleWithEffect(target, effect, p)
        if (!compatible && p.id !== includePointId) continue
        const ent = entityMap.get(p.entityId)
        const code = ent?.code ?? ''
        const sourceName = sourceMap.get(p.sourceId) ?? ''
        result.push({
          value: p.id,
          label: `${code ? `${code} · ` : ''}${p.name}`,
          search: `${code} ${ent?.name ?? ''} ${p.name} ${p.id} ${p.key} ${sourceName} ${p.sourceId} ${POINT_TYPE_LABELS[p.type]} ${p.unit}`.toLowerCase(),
          code,
          entityName: ent?.name ?? '',
          pointName: p.name,
          pointKey: p.key,
          pointType: p.type,
          unit: p.unit,
          sourceName,
          isCurrentEntity: !!(entityId && p.entityId === entityId),
          incompatible: !compatible,
          disabled: !compatible,
        })
      }
      return result
    },
    [sortedPoints, target, entityMap, sourceMap, entityId]
  )

  const addPointOptions = useMemo(() => buildPointOptions(nextEffect), [buildPointOptions, nextEffect])
  const currentEntityHasCompatiblePoint = useMemo(
    () => !entityId || addPointOptions.some((opt) => opt.isCurrentEntity),
    [entityId, addPointOptions]
  )
  const addRequiresNumber = useMemo(
    () => nextEffect === 'bar' || (nextEffect === 'value' && isTrendWidget(target)),
    [nextEffect, target]
  )

  const commitUserData = useCallback(
    (nextEntityId: string | undefined, nextBindings: Binding[], historyGroup?: symbol): boolean => {
      // 防重入且校验目标仍属于当前画布，避免切图/撤销后过期失焦回调并发脏写
      if (committingRef.current) return false
      if (!target.parent || editor.tree.getObjectById(target.uuid) !== target) return false
      try {
        committingRef.current = true
        setError(null)
        const nextUserData: Record<string, unknown> = { ...(target.userData || {}) }
        if (nextEntityId) nextUserData.entityId = nextEntityId
        else delete nextUserData.entityId
        if (nextBindings.length > 0) nextUserData.bindings = nextBindings
        else delete nextUserData.bindings

        assertBindings([{ tag: target.tag, name: target.name, userData: nextUserData }], project)
        editor.transact(
          '修改数据绑定',
          tx => tx.update(target.uuid, { userData: nextUserData }),
          {
            rethrow: true,
            historyGroup,
            groupTargetKey: target.uuid,
            focusUuids: [target.uuid]
          }
        )
        editor.render()
        return true
      } catch (err) {
        setError(err instanceof Error ? err.message : '绑定配置校验未通过')
        return false
      } finally {
        committingRef.current = false
      }
    },
    [editor, target, project]
  )

  const latestBindings = (): Binding[] => Array.isArray(target.userData?.bindings) ? target.userData.bindings : []

  const handleAddRule = () => {
    if (!nextEffect || !nextPointId) return
    const current = latestBindings()
    // 防连点重复提交同一动效类型
    if (current.some((rule) => rule.effect === nextEffect)) return
    const picked = pointMap.get(nextPointId)
    if (!picked) {
      setError('请选择有效的驱动测点后再添加规则。')
      return
    }
    if (!isEffectAllowedForTarget(target, nextEffect)) {
      setError(`当前图形不支持「${EFFECTS[nextEffect]}」效果。`)
      return
    }
    if (!isPointCompatibleWithEffect(target, nextEffect, picked)) {
      setError(`「${EFFECTS[nextEffect]}」不支持当前测点类型，请选择数值测点。`)
      return
    }
    const defaultWhen = getDefaultCondition(nextEffect, picked)
    const rule = createBinding(picked.id, nextEffect, { when: defaultWhen })
    if (commitUserData(entityId, [...current, rule])) {
      setOpenEffect(rule.effect)
      setNextPointId(undefined)
    }
  }

  const handleUpdateRule = (index: number, patch: Partial<Binding>, historyGroup?: symbol) => {
    const current = latestBindings()
    if (index < 0 || index >= current.length) return
    commitUserData(
      entityId,
      current.map((item, i) => (i === index ? { ...item, ...patch } : item)),
      historyGroup
    )
  }

  const handleChangeRulePoint = (index: number, pointId: string) => {
    const current = latestBindings()
    const rule = current[index]
    const nextPoint = pointMap.get(pointId)
    if (!rule || !nextPoint) return
    const allowed = getAllowedConditions(nextPoint)
    const patch: Partial<Binding> = { pointId }
    if (rule.closedPointId && nextPoint.type !== 'number') {
      setError('当前线路设置了合位条件，请先在动效面板解除该条件，或选择数值测点。')
      return
    }
    if (rule.followSign && nextPoint.type !== 'number') patch.followSign = false
    if (!allowed.includes(rule.when)) {
      patch.when = getDefaultCondition(rule.effect, nextPoint)
    }
    handleUpdateRule(index, patch)
  }

  const handleRemoveRule = (index: number) => {
    const current = latestBindings()
    const removed = current[index]
    if (!removed) return
    const next = current.filter((_, i) => i !== index)
    if (commitUserData(entityId, next) && openEffect === removed?.effect) setOpenEffect(next[0]?.effect ?? null)
  }

  return (
    <div className="dx-binding-editor">
      {error && (
        <div className="dx-binding-editor__error" role="alert">
          <ExclamationCircleFilled className="dx-binding-editor__alert-icon" />
          <span>{error}</span>
        </div>
      )}

      {/* 关联设备实体 */}
      <div className="dx-binding-editor__section">
        <div className="dx-binding-editor__head">
          <span className="dx-binding-editor__title">关联设备</span>
          <button type="button" className="dx-binding-editor__link" onClick={() => onManage('entities', entityId)}>
            管理台账
          </button>
        </div>

        {project.entities.length === 0 ? (
          <div className="dx-binding-editor__empty">
            <span>尚无设备台账，建立设备后即可关联此图元并按设备筛选测点。</span>
            <Button size="small" type="primary" onClick={() => onManage('entities')}>
              新建设备
            </Button>
          </div>
        ) : (
          <>
            <Select
              size="small"
              className="dx-binding-editor__entity-select dx-binding-editor__full-width"
              aria-label="关联设备"
              allowClear
              showSearch
              placeholder="按编码、名称、类型、位置搜索"
              value={entityId}
              options={entityOptions}
              filterOption={(input, opt) => (opt?.search ?? '').includes(input.trim().toLowerCase())}
              onChange={(val) => commitUserData(val || undefined, latestBindings())}
            />
            {selectedEntity && (
              <div className="dx-binding-editor__meta-row">
                <span className="dx-binding-editor__mono">
                  {[selectedEntity.code, selectedEntity.kind, selectedEntity.voltage].filter(Boolean).join(' · ') || '已关联'}
                </span>
                <button type="button" className="dx-binding-editor__link" onClick={() => onManage('points', selectedEntity.id)}>
                  查看测点
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* 动态绑定规则 */}
      <div className="dx-binding-editor__section">
        <div className="dx-binding-editor__head">
          <span className="dx-binding-editor__title">
            <span>动态规则</span>
            <span className="dx-binding-editor__count">{bindings.length}</span>
          </span>
          <button type="button" className="dx-binding-editor__link" onClick={() => onManage('points', entityId)}>
            管理测点
          </button>
        </div>

        {project.points.length === 0 ? (
          <div className="dx-binding-editor__empty">
            <span>尚无测点配置，无法添加动态绑定规则。</span>
            <Button size="small" type="primary" onClick={() => onManage('points', entityId)}>
              新建测点
            </Button>
          </div>
        ) : (
          <>
            {bindings.length === 0 ? (
              <div className="dx-binding-editor__empty">
                <span>未绑定动态规则，请先在下方选择效果与测点后再添加。</span>
              </div>
            ) : (
              <div className="dx-binding-editor__rules">
                {bindings.map((rule, index) => {
                  const point = pointMap.get(rule.pointId)
                  const ent = point ? entityMap.get(point.entityId) : undefined
                  const src = point ? sourceMap.get(point.sourceId) : undefined
                  const isOpen = openEffect === rule.effect
                  const meta = EFFECT_META[rule.effect]
                  const preset = presetFor(rule)
                  const trendValue = rule.effect === 'value' && isTrendWidget(target)
                  const badgeValue = rule.effect === 'value' && !trendValue && target.tag !== 'Text'
                  const issues = getRuleIssues(target, rule, point)
                  const hasIssue = issues.length > 0
                  const isCrossDevice = !!(entityId && point && point.entityId !== entityId)
                  const needThreshold = rule.when === 'above' || rule.when === 'below'
                  const rulePointOptions = buildPointOptions(rule.effect, rule.pointId)

                  const allowedConditions = getAllowedConditions(point)
                  const conditionOptions = [
                    ...allowedConditions.map((k) => ({
                      value: k,
                      label:
                        k === 'alarm' && point && point.type === 'number' && !hasPointLimits(point)
                          ? `${CONDITIONS[k]}（未设限值）`
                          : CONDITIONS[k],
                    })),
                    ...(!allowedConditions.includes(rule.when)
                      ? [{ value: rule.when, label: `${CONDITIONS[rule.when]}（当前测点不适用）`, disabled: true }]
                      : []),
                  ]

                  return (
                    <div
                      key={rule.effect}
                      ref={rule.effect === initialEffect ? entryCard : undefined}
                      className={`dx-binding-editor__card ${isOpen ? 'is-open' : ''} ${hasIssue ? 'has-issue' : ''}`}
                    >
                      <div className="dx-binding-editor__card-head" onClick={() => setOpenEffect(isOpen ? null : rule.effect)}>
                        <div className="dx-binding-editor__card-summary">
                          {isOpen ? (
                            <DownOutlined className="dx-binding-editor__chevron" />
                          ) : (
                            <RightOutlined className="dx-binding-editor__chevron" />
                          )}
                          <span className="dx-binding-editor__effect-tag">{EFFECTS[rule.effect]}</span>
                          {ent && (
                            <span
                              className={`dx-binding-editor__code-pill ${isCrossDevice ? 'is-cross' : ''}`}
                              title={
                                isCrossDevice && selectedEntity
                                  ? `跨设备来源：${ent.code} ${ent.name}（关联设备为 ${selectedEntity.code}）`
                                  : `${ent.code} · ${ent.name}`
                              }
                            >
                              {ent.code}
                            </span>
                          )}
                          <span className="dx-binding-editor__card-point" title={point ? `${ent?.code ?? ''} ${point.name}` : '测点缺失'}>
                            {point ? point.name : '测点缺失'}
                          </span>
                        </div>
                        <div className="dx-binding-editor__card-actions">
                          {hasIssue && (
                            <ExclamationCircleFilled
                              className="dx-binding-editor__issue-icon"
                              title={issues.map((i) => i.message).join(' ')}
                            />
                          )}
                          <button
                            type="button"
                            className="dx-binding-editor__icon-btn"
                            title="删除规则"
                            aria-label={`删除${EFFECTS[rule.effect]}规则`}
                            onClick={(e) => {
                              e.stopPropagation()
                              handleRemoveRule(index)
                            }}
                          >
                            <DeleteOutlined className="dx-binding-editor__delete-icon" />
                          </button>
                        </div>
                      </div>

                      {isOpen && (
                        <div className="dx-binding-editor__card-body">
                          {issues.map((issue, i) => (
                            <div
                              key={i}
                              className={`dx-binding-editor__warning ${issue.severity === 'error' ? 'is-error' : ''}`}
                              role="alert"
                            >
                              <div className="dx-binding-editor__warning-main">
                                <ExclamationCircleFilled className="dx-binding-editor__alert-icon" />
                                <span>{issue.message}</span>
                              </div>
                              {issue.action === 'limits' && point && (
                                <button
                                  type="button"
                                  className="dx-binding-editor__link"
                                  onClick={() => onManage('points', point.entityId, point.id)}
                                >
                                  去点表设置限值
                                </button>
                              )}
                            </div>
                          ))}

                          <div className="dx-binding-editor__field">
                            <span className="dx-binding-editor__label">
                              <span>驱动测点</span>
                              {isCrossDevice && ent && (
                                <span className="dx-binding-editor__cross-tag">跨设备 · {ent.code}</span>
                              )}
                            </span>
                            <Select
                              size="small"
                              className="dx-binding-editor__rule-point-select dx-binding-editor__full-width"
                              aria-label="驱动测点"
                              showSearch
                              value={rule.pointId}
                              options={rulePointOptions}
                              optionRender={renderPointOption}
                              filterOption={(input, opt) => (opt?.search ?? '').includes(input.trim().toLowerCase())}
                              onChange={(pointId) => handleChangeRulePoint(index, pointId)}
                            />
                            {point && (
                              <div className="dx-binding-editor__point-meta">
                                <span>
                                  {POINT_TYPE_LABELS[point.type]}
                                  {point.unit ? ` (${point.unit})` : ''}
                                </span>
                                {src && <span>{src}</span>}
                                <span className="dx-binding-editor__mono">{point.key}</span>
                                <button type="button" className="dx-binding-editor__link"
                                  aria-label={`查看测点 ${ent?.code || ''} ${point.name}`}
                                  onClick={() => onManage('points', point.entityId, point.id)}>查看测点</button>
                              </div>
                            )}
                          </div>

                          <div className={needThreshold ? 'dx-binding-editor__grid' : 'dx-binding-editor__field'}>
                            <div className="dx-binding-editor__field">
                              <span className="dx-binding-editor__label">触发条件</span>
                              <Select
                                size="small"
                                className="dx-binding-editor__condition-select dx-binding-editor__full-width"
                                aria-label="触发条件"
                                value={rule.when}
                                options={conditionOptions}
                                onChange={(when) => handleUpdateRule(index, { when })}
                              />
                            </div>
                            {needThreshold && (
                              <div className="dx-binding-editor__field">
                                <span className="dx-binding-editor__label">阈值</span>
                                <NumberInput
                                  aria-label="阈值"
                                  value={rule.threshold}
                                  onChange={(threshold) => handleUpdateRule(index, { threshold })}
                                />
                              </div>
                            )}
                          </div>

                          {rule.effect === 'color' && target.tag === 'Group' && (
                            <div className="dx-binding-editor__subhint">组内图形随状态变色。子图形自己的变色规则优先，读数、曲线和进度条保留各自的颜色。</div>
                          )}
                          {trendValue && (
                            <div className="dx-binding-editor__subhint">满足条件时显示曲线，隐藏期间继续采样。数据失效时保留历史曲线并标明原因。</div>
                          )}
                          {meta.prefix && (
                            <div className="dx-binding-editor__field">
                              <span className="dx-binding-editor__label">{trendValue ? '失效提示前缀' : '读数前缀'}</span>
                              <CommitTextInput
                                label={trendValue ? '失效提示前缀' : '读数前缀'}
                                maxLength={50}
                                placeholder={trendValue ? '如 主变电流 ' : '如 Ia = '}
                                value={rule.prefix}
                                onCommit={(prefix) => handleUpdateRule(index, { prefix })}
                              />
                            </div>
                          )}

                          {(meta.activeColor || meta.inactiveColor) && (
                            <div className={meta.inactiveColor ? 'dx-binding-editor__grid' : 'dx-binding-editor__field'}>
                              {meta.activeColor && (
                                <ColorInput
                                  label={trendValue ? '曲线颜色' : badgeValue ? '读数标记色条' : meta.activeColor}
                                  value={rule.activeColor}
                                  resetKey={`${target.uuid}:${rule.effect}:active`}
                                  editor={editor}
                                  onChange={(activeColor, historyGroup) => handleUpdateRule(index, { activeColor }, historyGroup)}
                                />
                              )}
                              {meta.inactiveColor && (
                                <ColorInput
                                  label={meta.inactiveColor}
                                  value={rule.inactiveColor}
                                  resetKey={`${target.uuid}:${rule.effect}:inactive`}
                                  editor={editor}
                                  onChange={(inactiveColor, historyGroup) => handleUpdateRule(index, { inactiveColor }, historyGroup)}
                                />
                              )}
                            </div>
                          )}

                          {(meta.speed || meta.reverse) && (
                            <div className={meta.speed && meta.reverse ? 'dx-binding-editor__grid' : 'dx-binding-editor__field'}>
                              {meta.speed && (
                                <div className="dx-binding-editor__field">
                                  <span className="dx-binding-editor__label">
                                    <span>{meta.speed}</span>
                                    <span className="dx-binding-editor__mono">{rule.effect === 'blink' ? '最高 1.5 Hz' : '0.1–10'}</span>
                                  </span>
                                  <NumberInput
                                    aria-label={meta.speed}
                                    min={0.1}
                                    max={rule.effect === 'blink' ? 1.5 : 10}
                                    step={rule.effect === 'blink' ? 0.1 : 0.5}
                                    value={rule.effect === 'blink' ? Math.min(1.5, rule.speed) : rule.speed}
                                    onChange={(speed) => handleUpdateRule(index, { speed })}
                                  />
                                </div>
                              )}
                              {meta.reverse && (
                                <div className="dx-binding-editor__field">
                                  <span className="dx-binding-editor__label">反向</span>
                                  <div className="dx-binding-editor__switch-row">
                                    <span className="dx-binding-editor__switch-text">{rule.reverse ? '反向' : '正向'}</span>
                                    <Switch
                                      size="small"
                                      checked={rule.reverse}
                                      onChange={(reverse) => handleUpdateRule(index, { reverse })}
                                    />
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                          {rule.closedPointId && <div className="dx-binding-editor__field">
                            合位条件 · {pointMap.get(rule.closedPointId)?.name}（仅为真时流动）
                          </div>}
                          {preset && onMotion && <Button size="small" onClick={() => onMotion(rule.effect)}>
                            试播{preset.label}
                          </Button>}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {availableEffects.length > 0 && (
              <div className="dx-binding-editor__add-bar">
                <div className="dx-binding-editor__add-row">
                  <Select
                    size="small"
                    className="dx-binding-editor__effect-select"
                    aria-label="新增规则效果"
                    value={nextEffect}
                    options={availableEffects.map((ef) => ({ value: ef, label: EFFECTS[ef] }))}
                    onChange={(val) => setNextEffect(val)}
                  />
                  <Button
                    size="small"
                    type="primary"
                    icon={<PlusOutlined />}
                    disabled={!nextEffect || !nextPointId}
                    onClick={handleAddRule}
                  >
                    添加
                  </Button>
                </div>

                {addPointOptions.length === 0 ? (
                  <div className="dx-binding-editor__hint">
                    <span>
                      {addRequiresNumber
                        ? `当前工程尚无适用于「${nextEffect ? EFFECTS[nextEffect] : ''}」的数值测点。`
                        : '当前工程尚无可选测点。'}
                    </span>
                    <button type="button" className="dx-binding-editor__link" onClick={() => onManage('points', entityId)}>
                      去点表新建
                    </button>
                  </div>
                ) : (
                  <>
                    <Select
                      size="small"
                      className="dx-binding-editor__point-select dx-binding-editor__full-width"
                      aria-label="新增规则测点"
                      showSearch
                      allowClear
                      placeholder={addRequiresNumber ? '选择数值测点（点名 / 路径）' : '选择驱动测点（点名 / 路径）'}
                      value={nextPointId}
                      options={addPointOptions}
                      optionRender={renderPointOption}
                      filterOption={(input, opt) => (opt?.search ?? '').includes(input.trim().toLowerCase())}
                      onChange={(val) => setNextPointId(val || undefined)}
                    />
                    {addRequiresNumber && (
                      <div className="dx-binding-editor__subhint">已按类型过滤，仅显示适用于当前效果的数值测点。</div>
                    )}
                    {entityId && !currentEntityHasCompatiblePoint && (
                      <div className="dx-binding-editor__subhint">
                        <span>当前设备暂无适用测点，可直接选用其它设备或</span>
                        <button type="button" className="dx-binding-editor__link" onClick={() => onManage('points', entityId)}>
                          打开点表
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* 拓扑角色 */}
      <TopologyRoleSection editor={editor} target={target} project={project} />

      {/* 页面跳转（下钻） */}
      <PageLinkSection editor={editor} target={target} project={project} />
    </div>
  )
}

export default BindingEditor
