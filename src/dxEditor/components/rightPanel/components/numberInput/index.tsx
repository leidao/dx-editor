/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-08-30 16:23:14
 * @LastEditors: ldx
 * @LastEditTime: 2024-10-11 17:15:46
 */

import { useRef } from 'react'
import { InputNumber, type InputNumberProps } from 'antd'
import { TriangleDown, TriangleUp } from './icons'
import './index.scss'

type Props = Pick<InputNumberProps<number>, 'value' | 'placeholder' | 'min' | 'max' | 'size' | 'step'
  | 'addonAfter' | 'className' | 'disabled' | 'aria-label'> & {
  onChange: (value: number) => void
  resetKey?: string
}

const controls = { upIcon: <TriangleUp />, downIcon: <TriangleDown /> }
const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i

export default function NumberInput({ value, min, max, onChange, resetKey, ...props }: Props) {
  // InputNumber also formats its DOM value on blur. Only user input may change the drawing.
  const draft = useRef<string>()
  const prevValue = useRef(value)
  const prevResetKey = useRef(resetKey)
  if (prevValue.current !== value || prevResetKey.current !== resetKey) {
    prevValue.current = value
    prevResetKey.current = resetKey
    draft.current = undefined
  }
  const commit = (next: number) => {
    draft.current = undefined
    if (!Number.isFinite(next) || next === value || (min != null && next < min) || (max != null && next > max)) return
    onChange(next)
  }
  const finish = () => {
    const text = draft.current?.trim()
    draft.current = undefined
    if (text && decimal.test(text)) commit(Number(text))
  }

  return <div className="panel_input_number">
    <InputNumber<number>
      size="small" controls={controls} {...props}
      value={value ?? null} min={min} max={max} title={value?.toString()}
      onInput={text => { draft.current = text }}
      onStep={commit}
      onBlur={finish}
      onPressEnter={event => {
        if (!event.nativeEvent.isComposing && event.keyCode !== 229) finish()
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.keyCode === 229) return
        draft.current = undefined
        event.stopPropagation()
        event.currentTarget.blur()
      }}
    />
  </div>
}
