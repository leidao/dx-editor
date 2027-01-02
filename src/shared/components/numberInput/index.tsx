import React, { useRef } from 'react'
import { InputNumber, type InputNumberProps } from 'antd'
import './index.scss'

const TriangleUp = React.memo(() => (
  <svg width="6" height="4" viewBox="0 0 6 4" xmlns="http://www.w3.org/2000/svg">
    <path
      fill="#000"
      fillRule="evenodd"
      d="M2.62.43a.5.5 0 0 1 .76 0l2.4 2.74A.5.5 0 0 1 5.4 4H.6a.5.5 0 0 1-.37-.83L2.63.43Z"
      clipRule="evenodd"
    />
  </svg>
))

const TriangleDown = React.memo(() => (
  <svg width="6" height="4" viewBox="0 0 6 4" xmlns="http://www.w3.org/2000/svg">
    <path
      fill="#000"
      fillRule="evenodd"
      d="M2.62 3.57c.2.23.56.23.76 0L5.78.83A.5.5 0 0 0 5.4 0H.6a.5.5 0 0 0-.37.83l2.4 2.74Z"
      clipRule="evenodd"
    />
  </svg>
))

export type NumberInputProps = Pick<
  InputNumberProps<number>,
  | 'value'
  | 'placeholder'
  | 'min'
  | 'max'
  | 'size'
  | 'step'
  | 'addonAfter'
  | 'className'
  | 'disabled'
  | 'aria-label'
> & {
  onChange: (value: number) => void
  resetKey?: string
}

const controls = { upIcon: <TriangleUp />, downIcon: <TriangleDown /> }
const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i

export default function NumberInput({
  value,
  min,
  max,
  onChange,
  resetKey,
  ...props
}: NumberInputProps) {
  // InputNumber 失焦时也会格式化 DOM 值；只有真实用户输入才允许触发变更。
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
    if (
      !Number.isFinite(next) ||
      next === value ||
      (min != null && next < min) ||
      (max != null && next > max)
    ) {
      return
    }
    onChange(next)
  }
  const finish = () => {
    const text = draft.current?.trim()
    draft.current = undefined
    if (text && decimal.test(text)) commit(Number(text))
  }

  return (
    <div className="panel_input_number">
      <InputNumber<number>
        size="small"
        controls={controls}
        {...props}
        value={value ?? null}
        min={min}
        max={max}
        title={value?.toString()}
        onInput={text => {
          draft.current = text
        }}
        onStep={commit}
        onBlur={finish}
        onPressEnter={event => {
          if (!event.nativeEvent.isComposing && event.keyCode !== 229) finish()
        }}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.keyCode === 229) {
            return
          }
          draft.current = undefined
          event.stopPropagation()
          event.currentTarget.blur()
        }}
      />
    </div>
  )
}
