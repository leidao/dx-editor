import { useState } from 'react'
import { Button, ColorPicker } from 'antd'
import { AppstoreAddOutlined, GroupOutlined, UngroupOutlined, ArrowUpOutlined } from '@ant-design/icons'
import { Text, Line, Img, Box, Rect, Ellipse, Object2D, Group } from '@dx/canvas'
import { inspectSelectionForSymbol } from '@/dxEditor/customSymbol/selectionInspect'
import { updateNodesCommand } from '@/dxEditor/commands/editorCommands'
import { groupSelection, ungroupSelection } from '@/dxEditor/grouping'
import { EditorEvent } from '@/dxEditor/event'
import { useShortcutHint } from '@/dxEditor/components/toolbar/useShortcuts'
import LazyChunkBoundary, { lazyRecoverable } from '@/shared/components/LazyChunkBoundary'
import BindingEditor, { type BindingEditorProps } from '@/monitor/BindingEditor'
import { kindOf } from '@/monitor/references'
import ProjectSettings, { CommitInput, type ProjectSettingsProps } from './ProjectSettings'
import CanvasSettings from './canvasSetting'
import LineSetting from './line'
import TextSetting from './text'
import CircuitSetting from './circuit'
import GeometrySetting from './geometry'
import AnchorPositionSection from './AnchorPositionSection'
import Connections from './Connections'
import NumberInput from '@/shared/components/numberInput'
import { sharedValue } from './sharedValue'
import './index.scss'

const MotionEditor = lazyRecoverable(() => import('@/monitor/MotionEditor'))

function Appearance({ editor, selected, revision }: { editor: ProjectSettingsProps['editor'], selected: Object2D[], revision: number }) {
  const hint = useShortcutHint(editor)
  const canBakeSymbol = inspectSelectionForSymbol(selected).ok
  const makeSymbolHint = hint('制作自定义图元') || '⌘⌥K'
  const parent = selected[0].parent
  const sameGroup = parent?.tag === 'Group' && selected.every(item => item.parent === parent)
  const properties = () => {
    const [first] = selected
    if (selected.length === 1 && first instanceof Group && first.tag === 'Group') {
      return <section className="dx-property-section">
        <h3>组合内容</h3>
        <div className="dx-prop-row">{first.children.length} 个子图形
          <Button size="small" icon={<UngroupOutlined />} aria-label="取消组合"
            onClick={() => ungroupSelection(editor)}>取消组合</Button>
        </div>
        <p className="dx-helper">{first.hitChildren ? '拖动选中的组合可整体移动。单击内部图形可分别编辑。' : '此图元作为整体响应点击。'}</p>
      </section>
    }
    if (selected.every((item): item is Line => item instanceof Line)) {
      return <LineSetting selectList={selected} />
    }
    if (selected.every((item): item is Text => item instanceof Text)) return <TextSetting texts={selected} />
    if (selected.every((item): item is Img => item instanceof Img)) return <CircuitSetting selectList={selected} />
    if (selected.every((item): item is Box => item instanceof Box && item.children[0] instanceof Text)) {
      return <TextSetting texts={selected.map(item => item.children[0] as Text)} labels={selected} />
    }
    if (selected.every((item): item is Rect | Ellipse => item instanceof Rect || item instanceof Ellipse)) {
      const shapes = selected
      const stroked = shapes.filter(shape => shape.style.strokeStyle)
      const width = sharedValue(stroked, shape => shape.style.lineWidth ?? 1)
      const colorRow = (key: 'fillStyle' | 'strokeStyle', label: string) => {
        const value = sharedValue(shapes, shape => shape.style[key]?.toString() || null)
        return <div className="dx-prop-row">{label}
          <ColorPicker value={value ?? null} size="small" className="dx-prop-control"
            showText={value ? true : () => value === null ? '无' + label : '混合'}
            onChangeComplete={color => {
              const next = color.toRgbString()
              updateNodesCommand(
                editor,
                shapes.map(shape => ({
                  uuid: shape.uuid,
                  patch: { style: { ...shape.style, [key]: next } }
                })),
                { label: '修改外观' }
              )
              editor.render()
            }} />
        </div>
      }
      return <>
        {shapes.length === 1 && first.userData.table && <section className="dx-property-section">
          <h3>表格</h3>
          <div className="dx-prop-row">
            <span>{first.userData.table.cells.length} 行 × {first.userData.table.cells[0].length} 列</span>
            <Button size="small" disabled={!first.editable} onClick={() => {
              editor.dispatchEvent(EditorEvent.EDIT_TABLE, new EditorEvent('editTable', { target: first }))
            }}>编辑表格</Button>
          </div>
          <p className="dx-helper">双击单元格编辑，可从电子表格粘贴或填入设备清册。</p>
        </section>}
        <GeometrySetting selectList={shapes} title="位置与尺寸" />
        <section className="dx-property-section">
          <h3>形状样式</h3>
          {colorRow('fillStyle', '填充')}
          {colorRow('strokeStyle', '描边')}
          <div className="dx-prop-row">线宽
            <NumberInput aria-label="形状线宽" resetKey={shapes.map(s => s.uuid).join(',')} min={0.1} max={100} className="dx-prop-control"
              disabled={!stroked.length} value={width} placeholder={stroked.length ? '混合' : '无描边'}
              onChange={next => {
                updateNodesCommand(
                  editor,
                  stroked.map(shape => ({
                    uuid: shape.uuid,
                    patch: { style: { ...shape.style, lineWidth: next } }
                  })),
                  { label: '修改外观' }
                )
                editor.render()
              }} />
          </div>
          {stroked.length < shapes.length && <p className="dx-helper">
            {stroked.length ? `线宽只应用于有描边的 ${stroked.length} 个图形。` : '先选择描边颜色，再设置线宽。'}
          </p>}
        </section>
      </>
    }
    return <p className="dx-helper dx-property-section">不同类型的图形可使用工具栏对齐、分布或移动。选择同类图形可批量设置外观。</p>
  }
  return <div className="dx-appearance">
    <section className="dx-property-section">
      {selected.length === 1 ? <label className="dx-prop-label">图形名称
        <CommitInput key={selected[0].uuid} label="图形名称" value={selected[0].name} commit={name => {
          updateNodesCommand(editor, [{ uuid: selected[0].uuid, patch: { name } }], { label: '重命名' })
          editor.render()
        }} />
      </label> : <div className="dx-prop-row">已选择 {selected.length} 个图形
        <Button size="small" icon={<GroupOutlined />} aria-label="组合" onClick={() => groupSelection(editor)}>组合</Button>
      </div>}
      {canBakeSymbol && (
        <div className="dx-prop-make-symbol">
          <button
            type="button"
            className="dx-make-symbol-btn"
            aria-label="制作自定义图元"
            title={`制作自定义图元 (${makeSymbolHint})`}
            onClick={() =>
              editor.dispatchEvent(
                EditorEvent.MAKE_SYMBOL,
                new EditorEvent('makeSymbol', { makerSource: 'selection' })
              )
            }
          >
            <AppstoreAddOutlined className="dx-make-symbol-ico" />
            <span className="dx-make-symbol-text">制作自定义图元</span>
            <kbd aria-hidden="true">{makeSymbolHint}</kbd>
          </button>
        </div>
      )}
      {sameGroup && <div className="dx-prop-row">
        <Button type="link" size="small" icon={<ArrowUpOutlined />} aria-label="选择上级组合"
          onClick={() => editor.selector.select(parent)}>选择上级组合</Button>
      </div>}
    </section>
    {selected.length === 1 && <Connections key={selected[0].uuid} editor={editor} item={selected[0]} revision={revision} />}
    {selected.length === 1 && <AnchorPositionSection editor={editor} item={selected[0]} />}
    {properties()}
  </div>
}

export function resolveRightPanelTab(params: {
  selectedCount: number
  singleUuid?: string
  singleHasWidget?: boolean
  bindingFor?: string
  showCanvas: boolean
  labelCount: number
  storedSelKey: string | null
  currentSelKey: string
  storedTab: number
}): number {
  const defaultTab = Number(
    params.selectedCount > 0
      ? Boolean(
          params.selectedCount === 1 &&
            params.singleUuid &&
            (params.singleHasWidget || params.singleUuid === params.bindingFor)
        )
      : params.showCanvas
  )
  const rawTab = params.storedSelKey === params.currentSelKey ? params.storedTab : defaultTab
  if (rawTab < 0 || rawTab >= params.labelCount) return 0
  if (params.selectedCount > 1 && rawTab === 1) return 0
  return rawTab
}

export default function RightPanel(props: ProjectSettingsProps & {
  showCanvas: boolean, bindingFor?: string, initialEffect?: BindingEditorProps['initialEffect'],
  revision: number, suspended: boolean
}) {
  const { editor, inspection, onManage } = props
  const selected = editor.selector.list
  const single = selected.length === 1 ? selected[0] : undefined
  const labels = single ? ['外观', '数据绑定', '动效'] : selected.length ? ['外观', '数据绑定'] : ['工程', '画布']
  const selectionKey = selected.map(node => node.uuid).join(',')
  const [tabState, setTabState] = useState(() => ({
    selKey: selectionKey,
    tab: resolveRightPanelTab({
      selectedCount: selected.length,
      singleUuid: single?.uuid,
      singleHasWidget: Boolean(single?.userData?.widget),
      bindingFor: props.bindingFor,
      showCanvas: props.showCanvas,
      labelCount: labels.length,
      storedSelKey: null,
      currentSelKey: selectionKey,
      storedTab: 0
    })
  }))
  const safeTab = resolveRightPanelTab({
    selectedCount: selected.length,
    singleUuid: single?.uuid,
    singleHasWidget: Boolean(single?.userData?.widget),
    bindingFor: props.bindingFor,
    showCanvas: props.showCanvas,
    labelCount: labels.length,
    storedSelKey: tabState.selKey,
    currentSelKey: selectionKey,
    storedTab: tabState.tab
  })
  const setTab = (nextTab: number) => {
    setTabState({ selKey: selectionKey, tab: nextTab })
  }
  const [motionFocusState, setMotionFocusState] = useState<{
    uuid?: string
    effect?: BindingEditorProps['initialEffect']
  }>({})
  const motionFocus =
    single && motionFocusState.uuid === single.uuid ? motionFocusState.effect : undefined

  const linkedEntity = single && typeof single.userData?.entityId === 'string'
    ? editor.project.entities.find(entity => entity.id === single.userData.entityId)
    : undefined
  const singleKind = single ? kindOf(single) : ''
  const heroKicker = single
    ? singleKind
    : selected.length > 1
      ? '批量选区'
      : safeTab === 1
        ? '画布工作区'
        : '工程总览'
  const heroTitle = single
    ? (single.name?.trim() || singleKind)
    : selected.length > 1
      ? `已选 ${selected.length} 项图元`
      : editor.project.name
  const heroMeta = single
    ? (linkedEntity
        ? [linkedEntity.name, linkedEntity.voltage && linkedEntity.voltage !== '—' ? linkedEntity.voltage : ''].filter(Boolean).join(' · ')
        : Array.isArray(single.userData?.bindings) && single.userData.bindings.length > 0
          ? `已配置 ${single.userData.bindings.length} 条动态规则`
          : '')
    : !selected.length
      ? `${inspection.objects} 图元 · ${editor.project.entities.length} 设备 · ${editor.project.points.length} 测点`
      : ''

  return <div className="dx-inspector">
    <header className="dx-inspector-hero" aria-hidden="true">
      <div className="dx-inspector-hero-top">
        <span className="dx-inspector-kicker">{heroKicker}</span>
        {linkedEntity?.code && <code className="dx-inspector-entity-code" title={linkedEntity.code}>{linkedEntity.code}</code>}
      </div>
      <div className="dx-inspector-hero-title" title={heroTitle}>{heroTitle}</div>
      {heroMeta && <div className="dx-inspector-hero-meta" title={heroMeta}>{heroMeta}</div>}
    </header>
    <nav className="dx-inspector-tabs" aria-label="属性面板">
      {labels.map((label, index) => <button key={label} aria-label={label} disabled={index === 1 && selected.length > 1}
        aria-pressed={safeTab === index} onClick={() => setTab(index)}>{label}
        {single && index === 1 && !!single.userData.bindings?.length && <small>{single.userData.bindings.length}</small>}
      </button>)}
    </nav>
    <div className="dx-inspector-scroll" key={safeTab}>
      {!selected.length ? safeTab === 1 ? <CanvasSettings editor={editor} /> : <ProjectSettings {...props} />
        : safeTab === 2 && single ? <LazyChunkBoundary><MotionEditor key={single.uuid} editor={editor} target={single} onManage={onManage} initialEffect={motionFocus}
            revision={props.revision} suspended={props.suspended} /></LazyChunkBoundary>
        : safeTab === 1 && single ? <BindingEditor key={single.uuid} editor={editor} target={single} onManage={onManage}
            initialEffect={single.uuid === props.bindingFor ? props.initialEffect : undefined}
            onMotion={effect => { setMotionFocusState({ uuid: single.uuid, effect }); setTab(2) }} />
          : <Appearance editor={editor} selected={selected} revision={props.revision} />}
    </div>
  </div>
}
