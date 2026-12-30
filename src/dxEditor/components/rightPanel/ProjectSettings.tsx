import { useRef, useState } from 'react'
import { Button, ColorPicker, Input, App as AntApp } from 'antd'
import {
  ApiOutlined, AppstoreOutlined, CheckCircleFilled, DatabaseOutlined, ExclamationCircleFilled, RightOutlined
} from '@ant-design/icons'
import type { EditorView } from '@/dxEditor'
import { setCanvasFollowTheme } from '@/dxEditor/canvasThemeAdapter'
import type { Inspection } from '@/monitor/inspection'
import type { ManagerTab } from '@/monitor/manager'
import { DEFAULT_BACKGROUND, type Project } from '@/monitor/model'

export type ProjectSettingsProps = {
  editor: EditorView
  inspection: Inspection
  onManage: (tab: ManagerTab, entityId?: string, pointId?: string) => void
  onCheck: () => void
}

export function CommitInput({ value, commit, label, multiline = false }: {
  value: string, commit: (next: string) => void, label: string, multiline?: boolean
}) {
  const [draft, setDraft] = useState<string>()
  const cancelled = useRef(false)
  const finish = () => {
    if (!cancelled.current && draft !== undefined && draft.trim() !== value && (multiline || draft.trim())) commit(draft.trim())
    cancelled.current = false
    setDraft(undefined)
  }
  const shared = {
    'aria-label': label, value: draft ?? value,
    onBlur: finish,
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.stopPropagation()
        cancelled.current = true
        event.currentTarget.blur()
      } else if (event.key === 'Enter' && !multiline) event.currentTarget.blur()
    },
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(event.target.value)
  }
  if (multiline) return <Input.TextArea {...shared} maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} placeholder="填写工程说明" />
  return <Input {...shared} maxLength={100} />
}

export default function ProjectSettings({ editor, inspection, onManage, onCheck }: ProjectSettingsProps) {
  const { project } = editor
  const { message } = AntApp.useApp()
  const update = (patch: Partial<Project>) => {
    try { editor.updateProject({ ...editor.project, ...patch }) }
    catch (error) { message.error((error as Error).message) }
  }
  const counts = [
    { key: 'entities', title: '设备实体', icon: <AppstoreOutlined /> },
    { key: 'points', title: '测点', icon: <DatabaseOutlined /> },
    { key: 'sources', title: '数据源', icon: <ApiOutlined /> }
  ] as const
  const count = inspection.findings.length
  return <>
    <section className="dx-property-section">
      <h3>工程信息</h3>
      <label className="dx-prop-label">工程名称
        <CommitInput value={project.name} label="工程名称" commit={name => update({ name })} />
      </label>
      <label className="dx-prop-label">说明
        <CommitInput value={project.description} label="工程说明" multiline commit={description => update({ description })} />
      </label>
      <div className="dx-prop-row">画布底色
        <ColorPicker key={project.background} showText disabledAlpha defaultValue={project.background}
          presets={[{ label: '常用底色', colors: [DEFAULT_BACKGROUND, '#FFFFFF', '#EFF5FB', '#10253F', '#0F141B'] }]}
          onChangeComplete={color => {
            setCanvasFollowTheme(false)
            update({ background: color.toHexString().toUpperCase() })
          }} />
      </div>
    </section>
    <section className="dx-property-section">
      <h3>监控配置</h3>
      {counts.map(item => <button key={item.key} className="dx-config-link" onClick={() => onManage(item.key)}>
        {item.icon}<span>{item.title}</span><strong>{project[item.key].length}</strong><RightOutlined />
      </button>)}
      <div className="dx-prop-row dx-prop-rule-total">
        <span>已绑定图形</span><b>{inspection.bound}</b><span>动效规则</span><b>{inspection.rules}</b>
      </div>
    </section>
    <section className="dx-property-section">
      <h3>工程检查</h3>
      <div className={'dx-check-result' + (count ? ' has-findings' : '')}>
        {count ? <ExclamationCircleFilled /> : <CheckCircleFilled />}
        <span>{count ? count + ' 项需要确认' : '检查通过'}</span>
        <Button type="link" size="small" onClick={onCheck}>查看详情</Button>
      </div>
      <p className="dx-helper">{project.points.length
        ? '进入运行预览可查看实时数据、动效和告警。外部数据源需在预览中确认连接。'
        : '添加设备实体和测点，选中图形后即可配置数据绑定与动效。'}</p>
    </section>
  </>
}
