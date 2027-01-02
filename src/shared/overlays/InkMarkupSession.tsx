import {
  loadInkMarkupOverlay,
  type Camera,
  type InkMarkupOverlay,
  type InkPresetColor,
  type InkToolKind,
  type Scene
} from '@dx/canvas'
import { type MutableRefObject, useEffect, useRef, useState } from 'react'
import './overlays.scss'

export interface InkMarkupHandle {
  readonly strokeCount: number
  clear(): number
  paintToContext(ctx: CanvasRenderingContext2D, camera?: Camera): void
}

export interface InkMarkupSessionProps {
  scene: Scene | null | undefined
  active: boolean
  handleRef?: MutableRefObject<InkMarkupHandle | null>
  onExitActive: () => void
  onStrokeCountChange?: (count: number) => void
}

const COLOR_PRESETS: ReadonlyArray<{ color: InkPresetColor; label: string; testId: string }> = [
  { color: '#D93829', label: '朱红', testId: 'ink-color-vermilion' },
  { color: '#D97706', label: '琥珀', testId: 'ink-color-amber' },
  { color: '#0E7C6B', label: '青绿', testId: 'ink-color-teal' }
]

/**
 * 纯会话内存手写圈画批注层 + 极简单行 4 组控件浮条：
 * - 激活期透明覆盖层拦截全部指针事件，彻底屏蔽底图误拖设备与误点开关；
 * - 浮条严格只放 4 组控件：① 画笔/箭头、② 3 色点、③ 撤销上笔与清空、④ 退出批注（兼支持 Esc 退出）。
 */
export default function InkMarkupSession({
  scene,
  active,
  handleRef,
  onExitActive,
  onStrokeCountChange
}: InkMarkupSessionProps) {
  const surfaceHostRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<InkMarkupOverlay | null>(null)
  const [tool, setTool] = useState<InkToolKind>('pen')
  const [color, setColor] = useState<InkPresetColor>('#D93829')
  const [strokeCount, setStrokeCount] = useState(0)
  const countCbRef = useRef(onStrokeCountChange)
  countCbRef.current = onStrokeCountChange
  const exitCbRef = useRef(onExitActive)
  exitCbRef.current = onExitActive
  const activeRef = useRef(active)
  activeRef.current = active
  const initSpecRef = useRef({ tool, color })
  initSpecRef.current = { tool, color }

  useEffect(() => {
    const hostEl = surfaceHostRef.current
    if (!scene || scene.isDisposed || !hostEl) return
    let cancelled = false
    let unmountOverlay: (() => void) | null = null
    let instance: InkMarkupOverlay | null = null

    void loadInkMarkupOverlay().then(({ InkMarkupOverlay: Ctor }) => {
      if (cancelled || scene.isDisposed || !surfaceHostRef.current) return
      instance = new Ctor({
        active: activeRef.current,
        tool: initSpecRef.current.tool,
        color: initSpecRef.current.color,
        onChange: next => {
          setTool(next.tool)
          setColor(next.color)
          setStrokeCount(next.strokeCount)
          countCbRef.current?.(next.strokeCount)
        }
      })
      overlayRef.current = instance
      // 挂载到独立兄弟舞台层 surfaceHostRef，不改动 #dx_container 内部既有 3 层 canvas 顺序
      const cleanup = instance.mount(scene, surfaceHostRef.current)
      const unsubDecor = scene.addDecorator({
        id: 'dx-ink-markup-sync-hook',
        afterFrame: s => instance?.sync(s)
      })
      unmountOverlay = () => {
        unsubDecor()
        if (typeof cleanup === 'function') cleanup()
      }
      if (handleRef) {
        handleRef.current = {
          get strokeCount() { return instance?.strokeCount ?? 0 },
          clear: () => instance?.clear() ?? 0,
          paintToContext: (ctx, cam) => instance?.paintToContext(ctx, cam)
        }
      }
    })

    return () => {
      cancelled = true
      if (handleRef) handleRef.current = null
      overlayRef.current = null
      unmountOverlay?.()
      instance?.destroy()
    }
  }, [scene, handleRef])

  useEffect(() => {
    overlayRef.current?.setActive(active)
  }, [active])

  useEffect(() => {
    if (!active) return
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !ev.isComposing) {
        ev.preventDefault()
        ev.stopPropagation()
        exitCbRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [active])

  return (
    <>
      <div
        ref={surfaceHostRef}
        className={`dx-ink-stage-layer${active ? ' is-active' : ''}`}
        data-testid="ink-markup-layer"
        aria-hidden={!active}
      />
      {active && (
        <div
          className="dx-ink-toolbar"
          role="toolbar"
          aria-label="临时手写批注"
          data-testid="ink-markup-toolbar"
          onPointerDown={e => e.stopPropagation()}
        >
          {/* 控件组 1：画笔 / 箭头 切换 */}
          <div className="dx-ink-group" role="group" aria-label="批注工具">
            <button
              type="button"
              className={`dx-ink-btn${tool === 'pen' ? ' is-active' : ''}`}
              data-testid="ink-tool-pen"
              aria-label="画笔"
              aria-pressed={tool === 'pen'}
              onClick={() => overlayRef.current?.setTool('pen')}
            >
              画笔
            </button>
            <button
              type="button"
              className={`dx-ink-btn${tool === 'arrow' ? ' is-active' : ''}`}
              data-testid="ink-tool-arrow"
              aria-label="箭头"
              aria-pressed={tool === 'arrow'}
              onClick={() => overlayRef.current?.setTool('arrow')}
            >
              箭头
            </button>
          </div>

          {/* 控件组 2：3 色点（朱红 / 琥珀 / 青绿） */}
          <div className="dx-ink-group dx-ink-colors" role="group" aria-label="批注颜色">
            {COLOR_PRESETS.map(item => (
              <button
                key={item.color}
                type="button"
                className={`dx-ink-swatch${color === item.color ? ' is-active' : ''}`}
                data-testid={item.testId}
                aria-label={item.label}
                aria-pressed={color === item.color}
                title={item.label}
                style={{ '--ink-dot': item.color } as React.CSSProperties}
                onClick={() => overlayRef.current?.setColor(item.color)}
              />
            ))}
          </div>

          {/* 控件组 3：撤销上笔 与 清空 */}
          <div className="dx-ink-group" role="group" aria-label="批注编辑">
            <button
              type="button"
              className="dx-ink-btn"
              data-testid="ink-undo-btn"
              aria-label="撤销上笔"
              disabled={strokeCount === 0}
              onClick={() => overlayRef.current?.undoStroke()}
            >
              撤销上笔
            </button>
            <button
              type="button"
              className="dx-ink-btn"
              data-testid="ink-clear-btn"
              aria-label="清空"
              disabled={strokeCount === 0}
              onClick={() => overlayRef.current?.clear()}
            >
              清空
            </button>
          </div>

          {/* 控件组 4：退出批注 */}
          <div className="dx-ink-group" role="group" aria-label="退出批注">
            <button
              type="button"
              className="dx-ink-btn dx-ink-exit"
              data-testid="ink-exit-btn"
              aria-label="退出批注"
              title="退出批注 (Esc)"
              onClick={onExitActive}
            >
              退出批注
            </button>
          </div>
        </div>
      )}
    </>
  )
}
