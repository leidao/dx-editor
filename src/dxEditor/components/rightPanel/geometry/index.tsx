import { Checkbox, Collapse } from 'antd'
import { useContext, useState } from 'react'
import { degToRad, Ellipse, getSymbolPorts, Img, radToDeg, Rect } from '@dx/canvas'
import { updateNodesCommand } from '@/dxEditor/commands/editorCommands'
import EditorContext from '@/dxEditor/context'
import { aspectScale } from '@/dxEditor/selector/resize'
import { MAX_DRAWING_NUMBER } from '@/monitor/model'
import NumberInput from '@/shared/components/numberInput'
import { sharedValue } from '../sharedValue'

type Graphic = Img | Rect | Ellipse
type Field = 'x' | 'y' | 'width' | 'height' | 'rotation'

const dimension = (item: Graphic, field: Field) => {
  if (field === 'x' || field === 'y') return item.position[field]
  if (field === 'rotation') return Math.round(radToDeg(item.rotate) * 100) / 100
  return item instanceof Img ? (field === 'width' ? item.size.x : item.size.y) : item[field]
}

const GeometrySetting = ({ selectList, title }: { selectList: Graphic[]; title: string }) => {
  const editor = useContext(EditorContext)
  const [, refresh] = useState(0)
  const selectionKey = selectList.map(item => item.uuid).join(',')
  const [lockState, setLockState] = useState<{ selKey: string; locked: boolean }>(() => ({
    selKey: selectionKey,
    locked: false
  }))
  const lockRatio = lockState.selKey === selectionKey ? lockState.locked : false
  const setLockRatio = (locked: boolean) => {
    setLockState({ selKey: selectionKey, locked })
  }
  const hasJunction = selectList.some(item => item.userData.junction)
  const fields: Field[] = hasJunction ? ['x', 'y'] : ['x', 'y', 'width', 'height', 'rotation']
  const change = (field: Field, value: number) => {
    if (!editor || !Number.isFinite(value)) return
    if (field === 'width' || field === 'height') {
      if (value < 1) return
      const sizes = selectList.map(item => {
        const w = dimension(item, 'width'), h = dimension(item, 'height')
        let width = field === 'width' ? value : w
        let height = field === 'height' ? value : h
        if (lockRatio && w > 0 && h > 0) {
          const requested = value / (field === 'width' ? w : h)
          const scale = aspectScale(w, h, requested)
          if (field === 'height' || scale !== requested) width = w * scale
          if (field === 'width' || scale !== requested) height = h * scale
        }
        return { item, width, height, changed: width !== w || height !== h }
      }).filter(size => size.changed)
      if (!sizes.length) return
      if (sizes.some(({ width, height }) => width > MAX_DRAWING_NUMBER || height > MAX_DRAWING_NUMBER)) {
        return editor.reportError('图形尺寸超出工程范围，请减小宽度或高度。')
      }
      const entries = sizes.map(({ item, width, height }) => {
        if (item instanceof Img) {
          const patch: Record<string, unknown> = { size: [width, height] }
          if (getSymbolPorts(item).length && !item.userData.portSize && item.size.x > 0 && item.size.y > 0) {
            patch.userData = { ...item.userData, portSize: item.size.toArray() }
          }
          return { uuid: item.uuid, patch }
        }
        return { uuid: item.uuid, patch: { width, height } }
      })
      updateNodesCommand(editor, entries, { label: '调整尺寸' })
    } else {
      const entries = selectList
        .filter(item => dimension(item, field) !== value)
        .map(item => {
          if (field === 'rotation') {
            return { uuid: item.uuid, patch: { rotate: degToRad(value) } }
          }
          return {
            uuid: item.uuid,
            patch: {
              position: field === 'x' ? [value, item.position.y] : [item.position.x, value]
            }
          }
        })
      if (!entries.length) return
      updateNodesCommand(editor, entries, { label: field === 'rotation' ? '旋转' : '移动' })
    }
    refresh(v => v + 1)
    editor.render()
  }

  return <Collapse defaultActiveKey={[title]} ghost expandIconPosition="end" items={[{
    key: title, label: title,
    children: <div className="dx-geometry-fields">
      {fields.map(field => {
        const value = sharedValue(selectList, item => dimension(item, field))
        const label = { x: 'X', y: 'Y', width: '宽度', height: '高度', rotation: '旋转°' }[field]
        const limit = field === 'rotation' ? radToDeg(MAX_DRAWING_NUMBER) : MAX_DRAWING_NUMBER
        return <div key={field} className="dx-geometry-row">
          <span className="dx-geometry-label">{label}</span>
          <NumberInput aria-label={label} resetKey={selectionKey} className="dx-prop-control" value={value} placeholder="混合"
            min={field === 'width' || field === 'height' ? 1 : -limit} max={limit}
            onChange={next => change(field, next)} />
        </div>
      })}
      {!hasJunction && <Checkbox checked={lockRatio} onChange={event => setLockRatio(event.target.checked)}>保持宽高比</Checkbox>}
    </div>
  }]} />
}

export default GeometrySetting
