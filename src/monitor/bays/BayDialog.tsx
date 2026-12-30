import { useMemo, useRef, useState } from 'react'
import { Button, Input, Modal, Select } from 'antd'
import type { Point, Project } from '../model'
import { formatValue } from '../rules'
import { useSourceChoices } from '../sourceChoices'
import { bayPoints, bayTitles, defaultBayName, planBay, suggestBay, type BayInput, type BayKind } from './model'
import './dialog.scss'

const KINDS: BayKind[] = ['feeder', 'transformer', 'tie']

const TYPE_LABEL: Record<Point['type'], string> = {
  number: '数值',
  boolean: '布尔',
  string: '文本'
}

const SIM_MODE_LABEL: Record<Point['simulation']['mode'], string> = {
  sine: '正弦',
  toggle: '翻转',
  constant: '恒定',
  ramp: '斜坡'
}

const TEMPLATE_META = {
  feeder: {
    device: '断路器',
    summary: '开关位置 · 电流',
    placement: '顶部可吸附已有母线，空白处自带短母线',
    effects: ['驱动分合符号与线路流动', '实时读数、负荷条与越限告警']
  },
  transformer: {
    device: '变压器',
    summary: '线电压 · 绕组温度',
    placement: '底部可吸附已有母线，空白处自带短母线',
    effects: ['电压读数与供电侧连线状态', '温度读数、独立变色与越限闪烁']
  },
  tie: {
    device: '母联',
    summary: '开关位置，初始分闸',
    placement: '自带左右两段短母线',
    effects: ['合位后开关姿态与双侧连线响应']
  }
}

function BaySchematic({ kind }: { kind: BayKind }) {
  if (kind === 'feeder') {
    return (
      <svg className="dx-bay-schematic" viewBox="0 0 56 52" aria-hidden="true">
        <line x1="8" y1="8" x2="48" y2="8" stroke="var(--dx-accent-text)" strokeWidth="3.2" strokeLinecap="round" />
        <g stroke="var(--dx-accent-text)" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M28 8V16M28 34V46M23 41L28 46L33 41" />
          <rect x="20" y="16" width="16" height="18" rx="1.5" fill="var(--dx-bg-surface)" />
          <path d="M23.5 19.5L32.5 30.5M32.5 19.5L23.5 30.5" />
        </g>
      </svg>
    )
  }
  if (kind === 'transformer') {
    return (
      <svg className="dx-bay-schematic" viewBox="0 0 56 52" aria-hidden="true">
        <line x1="8" y1="45" x2="48" y2="45" stroke="var(--dx-ok)" strokeWidth="3.2" strokeLinecap="round" />
        <g stroke="var(--dx-ok)" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M28 5V12M23 9L28 4L33 9M28 38V45" />
          <circle cx="28" cy="20" r="8" fill="var(--dx-bg-surface)" />
          <circle cx="28" cy="30" r="8" fill="var(--dx-bg-surface)" />
        </g>
      </svg>
    )
  }
  return (
    <svg className="dx-bay-schematic" viewBox="0 0 56 52" aria-hidden="true">
      <line x1="4" y1="26" x2="14" y2="26" stroke="var(--dx-accent-text)" strokeWidth="3.2" strokeLinecap="round" />
      <line x1="42" y1="26" x2="52" y2="26" stroke="var(--dx-ok)" strokeWidth="3.2" strokeLinecap="round" />
      <g stroke="var(--dx-warn)" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 26H17M39 26H42M20 24.5L36.5 15" />
        <circle cx="18.5" cy="26" r="2.2" fill="var(--dx-bg-surface)" />
        <circle cx="37.5" cy="26" r="2.2" fill="var(--dx-bg-surface)" />
      </g>
    </svg>
  )
}

function formatLimits(point: Point) {
  const unit = point.unit ? ` ${point.unit}` : ''
  if (point.low !== undefined && point.high !== undefined) return `${point.low}–${point.high}${unit}`
  if (point.high !== undefined) return `上限 ${point.high}${unit}`
  if (point.low !== undefined) return `下限 ${point.low}${unit}`
  return '无'
}

function formatSample(point: Point) {
  const value = formatValue(point, point.simulation.value)
  return `${value}（${SIM_MODE_LABEL[point.simulation.mode]}）`
}

export default function BayDialog({ project, onCancel, onPlace }: {
  project: Project
  onCancel: () => void
  onPlace: (input: BayInput) => void
}) {
  const [input, setInput] = useState<BayInput>(() => suggestBay(project, 'feeder'))
  const [prefixManual, setPrefixManual] = useState(false)
  const previous = useRef<Partial<Record<BayKind, { input: BayInput, prefixManual: boolean }>>>({})
  const templates = useRef<Partial<Record<BayKind, HTMLButtonElement | null>>>({})

  const meta = TEMPLATE_META[input.kind]
  const { labels, selectProps } = useSourceChoices(project.sources)
  const activeSource = useMemo(
    () => project.sources.find(item => item.id === input.sourceId),
    [project.sources, input.sourceId]
  )

  const plan = useMemo(() => {
    try {
      return { ok: true as const, data: planBay(project, input) }
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) }
    }
  }, [project, input])

  const points = plan.ok ? plan.data.points : bayPoints('', input.sourceId, input.prefix.trim() || '<前缀>', input.kind)
  const previewRows = points.map((point, i) => ({
    key: point.key,
    name: point.name,
    typeLabel: TYPE_LABEL[point.type],
    unit: point.unit || '—',
    sample: formatSample(point),
    limit: formatLimits(point),
    effect: meta.effects[i]
  }))

  function selectKind(nextKind: BayKind) {
    if (nextKind === input.kind) return
    previous.current[input.kind] = { input, prefixManual }
    const draft = previous.current[nextKind]
    const { sourceId, location, voltage } = input
    setInput({ ...(draft?.input ?? suggestBay(project, nextKind)), sourceId, location, voltage })
    setPrefixManual(draft?.prefixManual ?? false)
  }

  function navigateTemplates(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const { key } = event
    const forward = key === 'ArrowRight' || key === 'ArrowDown'
    if (!forward && key !== 'ArrowLeft' && key !== 'ArrowUp') return
    event.preventDefault()
    const next = KINDS[(index + (forward ? 1 : -1) + KINDS.length) % KINDS.length]
    selectKind(next)
    templates.current[next]?.focus()
  }

  function updateCode(code: string) {
    setInput(prev => ({
      ...prev,
      code,
      name: prev.name === defaultBayName(prev.kind, prev.code) ? defaultBayName(prev.kind, code) : prev.name,
      prefix: prefixManual ? prev.prefix : code.trim().toLowerCase()
    }))
  }

  function updatePrefix(prefix: string) {
    setPrefixManual(true)
    setInput(prev => ({ ...prev, prefix }))
  }

  function resetPrefix() {
    setPrefixManual(false)
    setInput(prev => ({ ...prev, prefix: prev.code.trim().toLowerCase() }))
  }

  return (
    <Modal
      open
      title="典型间隔"
      centered
      width={720}
      wrapClassName="dx-bay-modal-wrap"
      className="dx-bay-modal"
      onCancel={onCancel}
      footer={
        <div className="dx-bay-footer">
          <span className="dx-bay-footer-hint">{meta.placement}</span>
          <div className="dx-bay-footer-actions">
            <Button onClick={onCancel}>取消</Button>
            <Button type="primary" htmlType="submit" form="dx-bay-form">开始放置</Button>
          </div>
        </div>
      }
    >
      <form
        id="dx-bay-form"
        className="dx-bay-dialog"
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) {
            event.preventDefault()
          }
        }}
        onSubmit={event => {
          event.preventDefault()
          if (plan.ok) onPlace(input)
        }}
      >
        <div className="dx-bay-templates" role="radiogroup" aria-label="间隔模板">
          {KINDS.map((kind, index) => {
            const active = input.kind === kind
            const item = TEMPLATE_META[kind]
            return (
              <button
                key={kind}
                ref={button => { templates.current[kind] = button }}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                className={`dx-bay-tpl${active ? ' is-active' : ''}`}
                onKeyDown={event => navigateTemplates(event, index)}
                onClick={() => selectKind(kind)}
              >
                <BaySchematic kind={kind} />
                <span className="dx-bay-tpl-info">
                  <strong title={bayTitles[kind]}>{bayTitles[kind]}</strong>
                  <small title={`${item.device} · ${item.summary}`}>{item.device} · {item.summary}</small>
                </span>
              </button>
            )
          })}
        </div>

        <div className="dx-bay-form">
          <div className="dx-bay-field">
            <label htmlFor="dx-bay-code">设备编码</label>
            <Input
              id="dx-bay-code"
              value={input.code}
              onChange={event => updateCode(event.target.value)}
              placeholder="如 QF101"
              maxLength={64}
              autoComplete="off"
            />
          </div>

          <div className="dx-bay-field">
            <label htmlFor="dx-bay-name">设备名称</label>
            <Input
              id="dx-bay-name"
              value={input.name}
              onChange={event => setInput(prev => ({ ...prev, name: event.target.value }))}
              placeholder="如 1 号馈线"
              maxLength={100}
              autoComplete="off"
            />
          </div>

          <div className="dx-bay-field">
            <label htmlFor="dx-bay-voltage">电压等级</label>
            <Input
              id="dx-bay-voltage"
              value={input.voltage}
              onChange={event => setInput(prev => ({ ...prev, voltage: event.target.value }))}
              placeholder="如 10 kV"
              maxLength={48}
              autoComplete="off"
            />
          </div>

          <div className="dx-bay-field">
            <label htmlFor="dx-bay-location">安装位置</label>
            <Input
              id="dx-bay-location"
              value={input.location}
              onChange={event => setInput(prev => ({ ...prev, location: event.target.value }))}
              placeholder="如 10 kV Ⅰ段"
              maxLength={128}
              autoComplete="off"
            />
          </div>

          <div className="dx-bay-field">
            <label htmlFor="dx-bay-source">数据源</label>
            <Select
              id="dx-bay-source"
              aria-label="数据源"
              value={input.sourceId || undefined}
              placeholder="请选择数据源"
              onChange={sourceId => setInput(prev => ({ ...prev, sourceId }))}
              {...selectProps}
            />
          </div>

          <div className="dx-bay-field">
            <div className="dx-bay-field-head">
              <label htmlFor="dx-bay-prefix">字段前缀</label>
              {prefixManual ? (
                <button type="button" className="dx-bay-prefix-reset" onClick={resetPrefix}>
                  已手工覆盖 · 跟随编码
                </button>
              ) : (
                <span className="dx-bay-prefix-tag">随编码自动生成</span>
              )}
            </div>
            <Input
              id="dx-bay-prefix"
              value={input.prefix}
              onChange={event => updatePrefix(event.target.value)}
              placeholder="如 qf101"
              maxLength={128}
              autoComplete="off"
            />
          </div>
        </div>

        {!plan.ok && (
          <div className="dx-bay-error" role="alert">
            {plan.error}
          </div>
        )}

        <div className="dx-bay-preview">
          <div className="dx-bay-preview-head">
            <span>绑定与测点预览</span>
            <span className="dx-bay-preview-meta">
              {input.code.trim() || '未填编码'} · {meta.device} · {labels.get(input.sourceId) ?? '未选择数据源'}
            </span>
          </div>

          <div className="dx-bay-points" role="table" aria-label="预设测点列表">
            <div className="dx-bay-point-row is-head" role="row">
              <span role="columnheader">测点与路径</span>
              <span role="columnheader">类型 / 单位</span>
              <span role="columnheader">示例与限值</span>
              <span role="columnheader">联调绑定</span>
            </div>
            {previewRows.map(row => (
              <div className="dx-bay-point-row" role="row" key={row.name}>
                <div className="dx-bay-point-main" role="cell">
                  <b>{row.name}</b>
                  <code>{row.key}</code>
                </div>
                <div className="dx-bay-point-cell" role="cell">
                  <span>{row.typeLabel}</span>
                  <em>{row.unit}</em>
                </div>
                <div className="dx-bay-point-cell" role="cell">
                  <span>{row.sample}</span>
                  <em>{row.limit}</em>
                </div>
                <div className="dx-bay-point-effect" role="cell">
                  {row.effect}
                </div>
              </div>
            ))}
          </div>

          <p className="dx-bay-note">
            预设初值、波形与限值为联调示例，可在测点表中按工况修改；模拟覆盖仅用于预览，不发命令也不写入工程。
            {activeSource && activeSource.kind !== 'sim' && ' 当前为外部数据源，进入预览后需单独授权。'}
          </p>
        </div>
      </form>
    </Modal>
  )
}
