import { useRef, useState } from 'react'
import LazyChunkBoundary, { lazyRecoverable } from '@/dxEditor/components/LazyChunkBoundary'
import type { CanvasRef } from './references'

const ReferencePickerModal = lazyRecoverable(() => import('./ReferencePickerModal'))

type ReferencePickerProps = {
  targets: CanvasRef[]
  entityId: string
  label: string
  onLocate: (uuid: string) => void
  className?: string
  children: React.ReactNode
}

export default function ReferencePicker({ targets, entityId, label, onLocate, className, children }: ReferencePickerProps) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  return <>
    <button type="button" ref={trigger} className={className} aria-label={label} title={label}
      aria-haspopup={targets.length > 1 ? 'dialog' : undefined} disabled={!targets.length}
      onClick={event => {
        event.stopPropagation()
        if (targets.length === 1) onLocate(targets[0].uuid)
        else setOpen(true)
      }}>
      {children}
    </button>
    {/* Portal 事件仍沿 React 树冒泡，在内层弹窗处理完 Tab 和 Esc 后拦截。 */}
    {open && (
      <LazyChunkBoundary onError={close}>
        <ReferencePickerModal targets={targets} entityId={entityId} onLocate={onLocate} onClose={close} />
      </LazyChunkBoundary>
    )}
  </>
}
