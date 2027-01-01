import { useMemo, useRef, useState } from 'react'
import { Button, Select } from 'antd'
import { CaretRightOutlined, PauseOutlined, CheckOutlined, DeleteOutlined } from '@ant-design/icons'
import { assertBindings, assertProject } from './validation'
import { CONDITIONS, getAllowedConditions, type Binding, type Point, type Sample } from './model'
import { sourceLabels, matches } from './rules'
import { addTrialPoint, defaultMotion, flowDirection, isMotion, presetFor, presets, type MotionKind } from './motion'
import { MotionCanvas } from './MotionCanvas'
import type { BindingEditorProps } from './BindingEditor'
import './motion.scss'

const palette = ['#1767DD', '#008879', '#11ACCE', '#DC6521', '#CE3E42', '#8246D0', '#FFFFFF']
type Playback = { revision: number, suspended: boolean }
const sameRule = (a: Binding | undefined, b: Binding) => !!a &&
  (Object.keys({...a, ...b}) as (keyof Binding)[]).every(key => a[key] === b[key])

function trialValue(point: Point, rule: Binding) {
  if (point.type === 'boolean') return rule.when !== 'off'
  if (point.type === 'string') return String(point.simulation.value)
  const step = (v: number) => Math.max(1, Math.abs(v) * 0.1)
  let n = Number(point.simulation.value) || 1
  if (rule.when === 'above') n = rule.threshold + step(rule.threshold)
  else if (rule.when === 'below') n = rule.threshold - step(rule.threshold)
  else if (rule.when === 'alarm') {
    if (point.high != null) n = point.high + step(point.high)
    else if (point.low != null) n = point.low - step(point.low)
  } else if (rule.when === 'positive') n = Math.abs(n)
  return Number.isFinite(n) ? n : 0
}

function Audition({ target, point, rule, background, revision, suspended, playing, toggle }: Pick<BindingEditorProps, 'target'> & Playback &
  { point: Point, rule: Binding, background: string, playing: boolean, toggle: () => void }) {
  const [test, setTest] = useState<string | boolean | null>()
  const [closed, setClosed] = useState<boolean | null>(true)
  const input = test === undefined ? trialValue(point, rule) : test
  const value = input === null || input === '' && point.type === 'number' ? null : point.type === 'number' ? Number(input) : input
  const sample: Sample = { value, ts: 0, quality: value === null ? 'bad' : 'good' }
  const indication: Sample = { value: closed, ts: 0, quality: closed === null ? 'bad' : 'good' }
  const direction = rule.effect === 'flow' ? flowDirection(rule, point, sample, indication) : 0
  const active = rule.effect === 'flow' ? !!direction : matches(rule, point, sample)
  const state = sample.quality === 'bad' || rule.closedPointId && closed === null ? '失效 · 停止'
    : rule.closedPointId && !closed ? '分位 · 停止' : !active ? '停止' :
    direction ? direction > 0 ? '正向' : '反向' : '已触发'
  const trial = (name: string, v: string | boolean | null) =>
    <button type="button" title={name} onClick={() => setTest(v)}
      aria-pressed={input === v || typeof input === 'number' && String(input) === v}>{name}</button>
  return <>
    <div className="dx-motion-monitor">
      <div className="dx-motion-stage" style={{ backgroundColor: background }}>
        <MotionCanvas key={revision} target={target} rule={rule} playing={playing && !suspended}
          point={point} sample={sample} closed={indication} />
      </div>
      <header>
        <button type="button" title={playing ? '暂停试播' : '开始试播'} aria-label={playing ? '暂停试播' : '开始试播'}
          onClick={toggle}>{playing ? <PauseOutlined /> : <CaretRightOutlined />}</button>
        <span title={target.name}>{target.name || '选中图形'}</span>
        <output className={'dx-motion-state' + (active ? ' active' : '')}>
          {!playing && active ? '暂停 · ' : ''}{state}
        </output>
      </header>
    </div>
    <div className="dx-motion-try">
      <span>试播值</span>
      {point.type === 'number' ? <>
        <input aria-label="动效试播值" type="number" step="any" value={input === null ? '' : String(input)}
          onChange={e => setTest(e.target.value)} />
        {trial('正值','1')}{trial('零值','0')}{trial('负值','-1')}
      </> : point.type === 'boolean' ? <>
        {trial(point.trueText || '真', true)}{trial(point.falseText || '假', false)}
      </> : <button type="button" onClick={() => setTest(String(point.simulation.value))}>有效文本</button>}
      {trial('失效',null)}
    </div>
    {rule.closedPointId && <div className="dx-motion-try">
      <span>试播开关</span>
      <button aria-pressed={closed === true} onClick={() => setClosed(true)}>合位</button>
      <button aria-pressed={closed === false} onClick={() => setClosed(false)}>分位</button>
      <button aria-pressed={closed === null} onClick={() => setClosed(null)}>开关失效</button>
    </div>}
  </>
}

export default function MotionEditor({ target, editor, initialEffect, onManage, revision, suspended }: BindingEditorProps & Playback) {
  const { project } = editor
  const bindings: Binding[] = target.userData.bindings ?? []
  const isLine = target.tag === 'Line' && target.userData.role !== 'drawing'
  const existing = bindings.find(b => isMotion(b.effect))?.effect
  const [kind, setKind] = useState<MotionKind>(() => initialEffect && isMotion(initialEffect)
    ? initialEffect : existing && isMotion(existing) ? existing : isLine ? 'flow' : 'blink')
  const [draft, setDraft] = useState<{ target: typeof target, project: typeof project, rule: Binding }>()
  const [error, setError] = useState('')
  const applyingRef = useRef(false)
  const [playing, setPlaying] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const saved = bindings.find(b => b.effect === kind)
  const edited = draft?.target === target && draft.project === project && draft.rule.effect === kind ? draft.rule : undefined
  const trial = useMemo(() => addTrialPoint(project, target, kind), [project, target, kind])
  const points = useMemo(() => new Map(project.points.map(p => [p.id,p])), [project.points])
  const labels = useMemo(() => sourceLabels(project.sources), [project.sources])
  const entityId = target.userData.entityId
  const choices = useMemo(() => {
    const codes = new Map(project.entities.map(e => [e.id, e]))
    const current = [], others = []
    for (const point of project.points) {
      const owner = codes.get(point.entityId)
      const code = owner?.code
      const label = [code && !point.name.startsWith(code + ' ') && code, point.name, point.unit].filter(Boolean).join(' · ')
      const source = labels.get(point.sourceId)
      const choice = { label, value: point.id, search: [label, owner?.name, source, point.key, point.id].join(' ') }
      if (point.entityId === entityId) current.push(choice)
      else others.push(choice)
    }
    return [...current, ...others]
  }, [entityId, labels, project])
  const switches = useMemo(() => choices.filter(option => points.get(option.value)?.type === 'boolean'), [choices, points])
  const related = bindings.map(b => points.get(b.pointId)).find(p => p && (!entityId || p.entityId === entityId))
    ?? project.points.find(p => p.entityId === entityId && (kind !== 'flow' || p.type === 'number'))
    ?? project.points.find(p => p.entityId === entityId)
  const point = points.get(edited?.pointId ?? saved?.pointId ?? related?.id ?? '') ?? trial.point
  const creating = point === trial.point
  const rule = edited ?? saved ?? defaultMotion(kind, point)
  const selected = presetFor(rule)
  const allowed = getAllowedConditions(point)
  const validWhen = allowed.includes(rule.when) && (rule.when !== 'alarm' || point.high != null || point.low != null)
  const numeric = point.type === 'number'
  const validSwitch = !rule.closedPointId || numeric
  const needsThreshold = rule.when === 'above' || rule.when === 'below'
  const [threshold, setThreshold] = useState<string>()
  const validThreshold = !needsThreshold || threshold !== '' && Number.isFinite(rule.threshold)
  const change = (next: Binding) => {
    setError('')
    setDraft({ target, project, rule: next })
  }
  const patch = (updates: Partial<Binding>) => change({ ...rule, ...updates })
  const activate = (entry: typeof presets[number]) => {
    const bound = bindings.find(b => b.effect === entry.kind)
    const base = kind === entry.kind ? rule : bound
    setKind(entry.kind)
    setThreshold(undefined)
    // The local trial's type depends on the selected family. Keep its id in
    // sync by using the absence of a real point as the trial marker.
    const source = base ? points.get(base.pointId) : points.get(point.id)
    const suggested = source ?? (kind === entry.kind ? trial.point : addTrialPoint(project, target, entry.kind).point)
    const next = { ...(base ?? defaultMotion(entry.kind, suggested)) }
    if (!source) next.pointId = ''
    if (entry.variant) next.variant = entry.variant
    else delete next.variant
    change(next)
  }
  const changePoint = (id: string) => {
    const nextPoint = points.get(id) ?? trial.point
    const next = { ...rule, pointId: nextPoint.id }
    const defaults = defaultMotion(kind, nextPoint)
    if (point.type !== nextPoint.type || !getAllowedConditions(nextPoint).includes(next.when)) {
      next.when = defaults.when
      if (defaults.followSign) next.followSign = true
      else delete next.followSign
    }
    setThreshold(undefined)
    change(next)
  }
  const apply = (remove = false) => {
    if (applyingRef.current) return
    if (!target.editable || !target.parent || editor.tree.getObjectById(target.uuid) !== target) return
    try {
      applyingRef.current = true
      const currentBindings: Binding[] = Array.isArray(target.userData?.bindings) ? target.userData.bindings : []
      const currentSaved = currentBindings.find(b => b.effect === kind)
      const next = { ...rule, pointId: point.id }
      const updated = remove ? currentBindings.filter(b => b !== currentSaved)
        : currentSaved ? currentBindings.map(b => b === currentSaved ? next : b) : [...currentBindings, next]
      const config = { ...target.userData }
      if (updated.length) config.bindings = updated
      else delete config.bindings
      const addPoint = creating && !remove
      if (addPoint && !entityId) config.entityId = point.entityId
      const nextProject = addPoint ? trial.project : project
      if (addPoint) assertProject(nextProject)
      assertBindings([{tag:target.tag, name:target.name, userData:config}], nextProject)
      const historyLabel = (remove ? '移除' : currentSaved ? '修改' : '添加') + (remove && currentSaved ? presetFor(currentSaved)?.label : selected?.label)
      editor.transact(
        historyLabel,
        tx => {
          if (addPoint) tx.updateProject(nextProject)
          tx.update(target.uuid, { userData: config })
        },
        { rethrow: true, focusUuids: [target.uuid] }
      )
      editor.render()
      setDraft(undefined)
      setThreshold(undefined)
      setError('')
    } catch (err) { setError((err as Error).message) }
    finally { applyingRef.current = false }
  }
  const renderPoint = ({ data }: { data: { label: string, value: string } }) => {
    const item = points.get(data.value)
    return <div className="dx-motion-point-option">{data.label}
      {item && <small>{labels.get(item.sourceId)} · {item.key}</small>}
    </div>
  }
  const unchanged = sameRule(saved, rule)
  return <section className="dx-motion-panel" aria-label="动效设置">
    <h3>本地试播<small>仅演示当前规则</small></h3>
    <Audition target={target} point={point} rule={rule} background={project.background} key={kind + ':' + point.id}
      revision={revision} suspended={suspended} playing={playing} toggle={() => setPlaying(!playing)} />
    <div className="dx-motion-fields">
      <div className="dx-motion-catalog" aria-label="动效样式">
        {presets.filter(p => p.kind !== 'flow' || isLine).map(p =>
          <button key={p.label} aria-pressed={selected === p} title={p.label} onClick={() => activate(p)}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={p.path}/></svg>
            {p.label}
            {bindings.some(b => presetFor(b) === p) && <CheckOutlined aria-hidden="true"/>}
          </button>
        )}
      </div>
      <h3>驱动测点<button onClick={() => onManage('points', entityId)}>管理测点</button></h3>
      <Select size="small" showSearch aria-label="动效驱动测点" className="dx-motion-point" optionFilterProp="search"
        value={point.id} onChange={changePoint} options={[
          { value:trial.point.id,label:'＋ 新建本地模拟测点',search:'新建 本地模拟' }, ...choices
        ]} optionRender={renderPoint} />
      <p title={point.key}>{creating ? (entityId ? '应用时为当前设备新增一个模拟测点' : '应用时同时建立模拟设备和测点')
        : [labels.get(point.sourceId), point.key].join(' · ')}</p>
      <div className="dx-motion-row">触发条件
        <Select
          size="small"
          aria-label="动效触发条件"
          className="dx-motion-when"
          popupMatchSelectWidth={false}
          value={rule.when}
          options={[
            ...(!allowed.includes(rule.when)
              ? [{ value: rule.when, label: '请重选条件', disabled: true }]
              : []),
            ...allowed.map(k => ({
              value: k,
              label: CONDITIONS[k],
              disabled: k === 'alarm' && point.low == null && point.high == null
            }))
          ]}
          onChange={val => {
            setThreshold(undefined)
            patch({ when: val as Binding['when'] })
          }}
        />
      </div>
      {needsThreshold && <label className="dx-motion-row">阈值
        <input type="number" aria-label="动效阈值" step="any" value={edited && threshold != null ? threshold : rule.threshold}
          onChange={e => {
            setThreshold(e.target.value)
            patch({ threshold: Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : rule.threshold })
          }} />
      </label>}
      {kind === 'flow' && numeric && <label className="dx-motion-check">
        <input type="checkbox" checked={!!rule.followSign} onChange={e => patch({followSign:e.target.checked})} />
        按正负换向，零值停止
      </label>}
      {kind === 'flow' && (numeric && switches.length > 0 || rule.closedPointId) && <>
        <h3>合位条件<small>可选 · 仅影响流动显示</small></h3>
        <Select size="small" showSearch aria-label="合位条件测点" className="dx-motion-point" optionFilterProp="search"
          value={rule.closedPointId ?? ''} onChange={id => {
            const next = { ...rule }
            if (id) next.closedPointId = id
            else delete next.closedPointId
            change(next)
          }} options={[{ value:'', label:'不限制开关位置', search:'不限制开关位置' }, ...switches]}
          optionRender={renderPoint} />
        {rule.closedPointId && <p>仅开关为真时流动，分位或失效时停止</p>}
      </>}
      {rule.followSign && rule.when !== 'always' && <small>仅在条件满足时换向。要显示双向流动，请选「数据正常时」。</small>}
      {kind !== 'blink' && <div className="dx-motion-row">方向
        <div className="dx-motion-direction">
          {[false,true].map(reverse => <button type="button" key={String(reverse)} aria-pressed={rule.reverse === reverse}
            onClick={() => patch({reverse})}>{kind === 'flow' ? reverse ? '终 → 起' : '起 → 终' : reverse ? '逆时针' : '顺时针'}</button>)}
        </div>
      </div>}
      <label className="dx-motion-row">{kind === 'blink' ? '频率' : '速度'}
        <input type="range" aria-label="动效速度" min="0.1" max={kind === 'blink' ? 1.5 : 10} step="0.1"
          value={kind === 'blink' ? Math.min(1.5, rule.speed) : rule.speed} onChange={e => patch({speed:e.target.valueAsNumber})} />
        <output>{kind === 'blink' ? Math.min(1.5, rule.speed).toFixed(1) + ' Hz' : rule.speed.toFixed(1) + '×'}</output>
      </label>
      {kind !== 'rotate' && <div className="dx-motion-row">颜色
        <div className="dx-motion-swatches">
          {palette.map(color => <button key={color} title={color} aria-label={'动效颜色 '+color}
            aria-pressed={rule.activeColor.toUpperCase() === color}
            style={{background:color}} onClick={() => patch({activeColor:color})} />)}
          <input type="color" aria-label="自定义动效颜色" value={rule.activeColor} onChange={e => patch({activeColor:e.target.value})} />
        </div>
      </div>}
    </div>
    {(error || !validWhen || !validThreshold || !validSwitch) && <div role="alert">{error || (!validSwitch ?
      '合位条件需要数值驱动测点，请重选或解除合位条件。' : !validWhen ? '请重选适合此测点的触发条件。' : '请填写有效阈值。')}</div>}
    <footer>
      <Button type="primary" size="small" disabled={!target.editable || unchanged || !validWhen || !validThreshold || !validSwitch}
        onClick={() => apply()}>{creating ? '新建模拟测点并应用' : unchanged ? '已应用' : '应用动效'}</Button>
      {saved && <Button type="text" size="small" danger disabled={!target.editable} aria-label="移除此动效" title="移除此动效"
        onClick={() => apply(true)} icon={<DeleteOutlined/>} />}
    </footer>
  </section>
}
