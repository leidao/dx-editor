import {
  loadInkMarkupOverlay,
  type Camera,
  type InkMarkupOverlay,
  type InkPresetColor,
  type InkToolKind,
  type Scene
} from '@dx/canvas'
import { occupiedKey } from '@/shared/focus'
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

const FOREGROUND_OVERLAY_SELECTOR = [
  '.ant-modal-wrap',
  '.ant-drawer-open',
  '[role="alertdialog"]',
  '[role="dialog"]:not(.dx-run):not(.dx-nodemap-overlay)',
  '.ant-popover:not(.ant-popover-hidden)',
  '.ant-dropdown:not(.ant-dropdown-hidden)',
  '.dx-run-page-popover'
].join(', ')

function isElementVisible(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false
  const style = typeof window !== 'undefined' ? window.getComputedStyle(el) : null
  if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
  return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0
}

export type InkKeyAction = 'passthrough' | 'exit' | 'undo' | 'block'

/** 检测是否存在打开的前台弹窗/抽屉/菜单或输入框焦点（存在时放行键盘事件，绝不抢前台弹窗 Escape） */
export function hasForegroundDialogOrInput(ev: KeyboardEvent): boolean {
  if (occupiedKey(ev)) return true
  const target =
    typeof HTMLElement !== 'undefined' && ev.target instanceof HTMLElement ? ev.target : null
  if (target) {
    const host = target.closest(
      '[role="dialog"], [role="alertdialog"], .ant-modal-wrap, .ant-drawer-open, .ant-popover, .ant-dropdown'
    )
    if (host && !host.classList.contains('dx-run') && !host.classList.contains('dx-nodemap-overlay')) {
      return true
    }
  }
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    const nodes = document.querySelectorAll<HTMLElement>(FOREGROUND_OVERLAY_SELECTOR)
    for (let i = 0; i < nodes.length; i++) {
      if (isElementVisible(nodes[i])) return true
    }
  }
  return false
}

/** 批注激活态捕获阶段键盘分流：有前台弹窗/输入框时透传；Ctrl/Cmd+Z 撤销批注；其余编辑键彻底拦截 */
export function classifyInkMarkupKey(ev: KeyboardEvent): InkKeyAction {
  if (ev.isComposing || hasForegroundDialogOrInput(ev)) return 'passthrough'
  const key = ev.key
  const lower = key.toLowerCase()
  const mod = ev.ctrlKey || ev.metaKey
  if (key === 'Escape') return 'exit'
  if (mod && !ev.altKey && !ev.shiftKey && lower === 'z') return 'undo'
  const isBlockedShortcut =
    key === 'Delete' ||
    key === 'Backspace' ||
    key.startsWith('Arrow') ||
    (mod && /^[a-z0-9=-]$/.test(lower)) ||
    (!mod && !ev.altKey && key.length === 1)
  return isBlockedShortcut ? 'block' : 'passthrough'
}

/**
 * 纯会话内存手写圈画批注层 + 极简单行 4 组控件浮条：
 * - 激活期透明覆盖层拦截全部画布指针与底图快捷键，彻底屏蔽底图误拖、误删与撤销误触；
 * - 退出批注时彻底清空会话笔迹并卸载画布、DOM 监听与同步装饰器（0 残留）；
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
      const action = classifyInkMarkupKey(ev)
      if (action === 'passthrough') return
      ev.preventDefault()
      ev.stopPropagation()
      ev.stopImmediatePropagation()
      if (action === 'exit') exitCbRef.current()
      else if (action === 'undo') overlayRef.current?.undoStroke()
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
