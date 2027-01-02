/*
 * @Description:
 * @Author: ldx
 * @Date: 2023-12-21 15:26:11
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 09:37:09
 */
import { Collapse, ColorPicker, Select } from 'antd'
import { useContext } from 'react'
import { type Box, type Text, TextStyle, type TextStyleType } from '@dx/canvas'
import { updateNodesCommand } from '@/dxEditor/commands/editorCommands'
import EditorContext from '@/dxEditor/context'
import { MAX_DRAWING_NUMBER } from '@/monitor/model'
import NumberInput from '@/shared/components/numberInput'
import { sharedValue } from '../sharedValue'
import FontSize from './fontSize'

const defaults = new TextStyle()
const fontWeightOptions = ([100, 200, 300, 400, 500, 600, 700, 800, 900] as const)
  .map(value => ({ value, label: value }))
const textStyleOptions = [
  { value: 'normal', label: '正常' },
  { value: 'italic', label: '斜体' }
]
const fontFamilyOptions = [
  { value: 'arial', label: '默认字体' },
  { value: 'AlimamaDaoLiTi', label: '刀隶体' },
  { value: 'AlimamaFangYuanTiVF', label: '方圆体' },
  { value: 'bailufeiyunshouxieti', label: '白路飞云手写体' }
]

type Props = { texts: Text[], labels?: Box[] }

export default function TextSetting({ texts, labels }: Props) {
  const editor = useContext(EditorContext)
  // The paint cache can still contain the previous frame or a selection override.
  const color = sharedValue(texts, item => item.style.fillStyle?.toString())
  const family = sharedValue(texts, item => item.style.fontFamily ?? defaults.fontFamily)
  const size = sharedValue(texts, item => item.style.fontSize ?? defaults.fontSize)
  const weight = sharedValue(texts, item => item.style.fontWeight ?? defaults.fontWeight)
  const style = sharedValue(texts, item => item.style.fontStyle ?? defaults.fontStyle)
  const background = labels && sharedValue(labels, box => box.style.fillStyle?.toString())
  const radius = labels && sharedValue(labels, box => box.cornerRadius)

  const selectionKey = (labels ?? texts).map(item => item.uuid).join(',')
  const update = (patch: TextStyleType) => {
    if (!editor) return
    updateNodesCommand(
      editor,
      texts.map(text => ({
        uuid: text.uuid,
        patch: { style: { ...text.style, ...patch } }
      })),
      { label: '修改外观' }
    )
    editor.render()
  }

  return <Collapse defaultActiveKey={['text']} ghost expandIconPosition="end" items={[{
    key: 'text', label: labels ? '标签' : '文本',
    children: <>
      {labels && <>
        <div className="dx-prop-row">背景颜色
          <ColorPicker className="dx-prop-control" size="small" value={background}
            showText={() => background || '混合'} onChangeComplete={next => {
              if (!editor) return
              const hex = next.toHexString()
              updateNodesCommand(
                editor,
                labels.map(box => ({
                  uuid: box.uuid,
                  patch: { style: { ...box.style, fillStyle: hex } }
                })),
                { label: '修改外观' }
              )
              editor.render()
            }} />
        </div>
        <div className="dx-prop-row">圆角大小
          <NumberInput aria-label="圆角大小" resetKey={selectionKey} className="dx-prop-control" min={0} max={MAX_DRAWING_NUMBER}
            value={radius} placeholder="混合" onChange={value => {
              if (!editor) return
              updateNodesCommand(
                editor,
                labels.map(box => ({
                  uuid: box.uuid,
                  patch: { cornerRadius: value }
                })),
                { label: '修改外观' }
              )
              editor.render()
            }} />
        </div>
      </>}
      <div className="dx-prop-row">颜色
        <ColorPicker className="dx-prop-control" size="small" value={color}
          showText={() => color || '混合'} onChangeComplete={next => update({ fillStyle: next.toHexString() })} />
      </div>
      <div className="dx-prop-row">字体
        <Select aria-label="字体" value={family} className="dx-prop-control" size="small" options={fontFamilyOptions}
          placeholder="混合" onChange={fontFamily => update({ fontFamily })} />
      </div>
      <div className="dx-prop-row">字体大小
        <FontSize resetKey={selectionKey} value={size} onChange={fontSize => update({ fontSize })} />
      </div>
      <div className="dx-prop-row">字体粗细
        <Select aria-label="字体粗细" className="dx-prop-control" size="small" value={weight} options={fontWeightOptions}
          placeholder="混合" onChange={fontWeight => update({ fontWeight })} />
      </div>
      <div className="dx-prop-row">样式
        <Select aria-label="文字样式" className="dx-prop-control" size="small" value={style} options={textStyleOptions}
          placeholder="混合" onChange={fontStyle => update({ fontStyle })} />
      </div>
    </>
  }]} />
}
