import { Popover, App as AntApp, Spin, Divider } from 'antd'
import { CodeOutlined, RightOutlined, DownOutlined } from '@ant-design/icons'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import FileSaver from 'file-saver'
import EditorContext from '@/dxEditor/context'
import { useCommandMenu, useShortcutHint } from '../../useShortcuts'
import { EditorEvent } from '@/dxEditor/event'
import LazyChunkBoundary, { lazyRecoverable } from '@/shared/components/LazyChunkBoundary'
const RecoveryDialog = lazyRecoverable(() => import('./RecoveryDialog'))
import { emptyProject } from '@/monitor/model'
import { extractImportDiagnostics, type ImportProblemDetail } from '@/monitor/openFile'
import { EditorImportErrorCard } from '@/monitor/ImportErrorPanel'
import { stationExample } from '@/monitor/example'
import { chengjiangStation } from '@/monitor/chengjiang/drawing'
import { buildDemoMultiPageDrawing } from '@/monitor/pages'

import 新建 from '@/dxEditor/components/toolbar/icons/新建.svg?react'
import 打开 from '@/dxEditor/components/toolbar/icons/打开.svg?react'
import 保存 from '@/dxEditor/components/toolbar/icons/保存.svg?react'
import 另存为 from '@/dxEditor/components/toolbar/icons/另存为.svg?react'
import 导入 from '@/dxEditor/components/toolbar/icons/导入.svg?react'
import 导出 from '@/dxEditor/components/toolbar/icons/导出.svg?react'

export type ImageExportMode = 'project' | 'white' | 'transparent' | 'viewport'

function filename(name: string) {
  const safe = name.trim().replace(/\.json$/i, '').replace(/[\\/:*?"<>|\p{Cc}\p{Cs}]/gu, '_').trim() || '未命名工程'
  // Leave room for ".json" on filesystems with a 255-byte component limit.
  const encoder = new TextEncoder()
  const budget = new Uint8Array(250)
  if (encoder.encodeInto(safe, budget).read === safe.length) return safe
  // Preserve trailing identifiers such as feeder numbers and revision labels.
  const suffix = '…' + Array.from(safe.slice(-32)).slice(-16).join('')
  const { read } = encoder.encodeInto(safe, budget.subarray(encoder.encode(suffix).length))
  return safe.slice(0, read) + suffix
}

export function useFileController() {
  const { message, modal } = AntApp.useApp()
  const editor = useContext(EditorContext)
  const inputRef = useRef<HTMLInputElement>(null)
  const reading = useRef<AbortController | null>(null)
  const pngExportAbortRef = useRef<AbortController | null>(null)
  const busyActionRef = useRef(false)
  const [spinning, setSpinning] = useState(false)
  const [pngProgress, setPngProgress] = useState<{ completed: number; total: number; ratio: number } | null>(null)
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  const [importError, setImportError] = useState<{ filename: string; detail: ImportProblemDetail } | null>(null)

  /** 串行防重入封装，避免切换示例/新建/导出期间重复点击触发双弹窗或并发覆盖。 */
  const runExclusive = useCallback(async (action: () => Promise<void>) => {
    if (busyActionRef.current) return
    busyActionRef.current = true
    setImportError(null)
    try {
      await action()
    } finally {
      busyActionRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!editor) return
    let active = true
    void editor.documentSession.otherDraftCount().then(count => {
      if (active && count) message.info(`发现 ${count} 份未保存的工程草稿，可从“工程菜单 → 文件 → 恢复本地草稿”找回`, 6)
    })
    return () => { active = false }
  }, [editor, message])

  const save = useCallback(async (name?: string) => {
    if (!editor) return
    editor.dispatchEvent(EditorEvent.CLEAR_INK_MARKUP, new EditorEvent('update'))
    const finalName = filename(name || editor.project.name) + '.json'
    try {
      if (editor.selector.editing) editor.selector.closeInnerEditor()
      const backedUp = await editor.documentSession.startDownload(snapshot => {
        const blob = new Blob([snapshot], { type: 'application/json' })
        FileSaver.saveAs(blob, finalName)
      })
      if (!backedUp) {
        message.warning('下载已发起，但本地备份失败。请确认文件已保存。')
      } else {
        editor.dispatchEvent(EditorEvent.SAVED, new EditorEvent('save'))
        message.success({ key: 'project-download', content: '已发起工程下载，并保留本地备份', duration: 1.8 })
      }
    } catch (error) {
      message.error(`保存失败，${error instanceof Error ? error.message : '请重试'}`)
    }
  }, [editor, message])

  useEffect(() => {
    if (!editor) return
    const onSave = () => { void save() }
    editor.addEventListener(EditorEvent.SAVE, onSave)
    return () => {
      editor.removeEventListener(EditorEvent.SAVE, onSave)
      reading.current?.abort()
      reading.current = null
      pngExportAbortRef.current?.abort()
      pngExportAbortRef.current = null
    }
  }, [editor, save])

  const saveAs = useCallback(() => {
    if (!editor) return
    const name = window.prompt('文件名', filename(editor.project.name) + '.json')
    if (name?.trim()) void save(name.trim())
  }, [editor, save])

  const createNew = useCallback(() => {
    void runExclusive(async () => {
      if (!editor || !await editor.documentSession.confirmDiscard()) return
      editor.importJson({ schemaVersion: 2, children: [], project: emptyProject() })
    })
  }, [editor, runExclusive])

  const triggerOpenDialog = useCallback(() => {
    inputRef.current?.click()
  }, [])

  const openExample = useCallback((key: string) => {
    void runExclusive(async () => {
      if (!editor || !await editor.documentSession.confirmDiscard()) return
      if (key === 'chengjiang') {
        editor.importJson(chengjiangStation())
        return
      }
      if (key === 'multipageDemo') {
        editor.importJson(buildDemoMultiPageDrawing())
        return
      }
      if (key === 'nodemapCase') {
        setSpinning(true)
        try {
          const { loadGridNodeMapDrawing } = await import('@/nodemap/dxDrawingCase')
          editor.importJson(await loadGridNodeMapDrawing())
        } catch (error) {
          message.error('无法打开节点地图示例。' + (error as Error).message)
        } finally {
          setSpinning(false)
        }
        return
      }
      if (key === 'heatStation') {
        setSpinning(true)
        try {
          const { heatStationDrawing } = await import('@/monitor/heatStation/drawing')
          editor.importJson(heatStationDrawing())
        } catch (error) {
          message.error('无法打开智慧换热站示例。' + (error as Error).message)
        } finally {
          setSpinning(false)
        }
        return
      }
      if (key === 'station') {
        editor.importJson(stationExample())
        return
      }
      if (key === 'renewable') {
        try {
          const { renewableStation } = await import('@/monitor/renewableStation')
          editor.importJson(renewableStation())
        } catch (error) {
          message.error('无法打开光储充示例。' + (error as Error).message)
        }
        return
      }
      if (key === 'feeder') {
        try {
          const { default: data } = await import('../../../../../../examples/10kV-feeder.json')
          editor.importJson(data)
        } catch {
          message.error('无法打开馈线示例')
        }
        return
      }
      if (key === 'legacy') {
        try {
          const { default: data } = await import('@/dxEditor/data.json')
          editor.importJson(data)
        } catch {
          message.error('无法打开旧版示例')
        }
      }
    })
  }, [editor, message, runExclusive])

  const cancelPngExport = useCallback(() => {
    pngExportAbortRef.current?.abort()
    pngExportAbortRef.current = null
  }, [])

  const downloadPng = useCallback(async (mode: ImageExportMode) => {
    if (!editor) return
    editor.dispatchEvent(EditorEvent.CLEAR_INK_MARKUP, new EditorEvent('update'))
    await runExclusive(async () => {
      const abortCtrl = new AbortController()
      pngExportAbortRef.current = abortCtrl
      setPngProgress({ completed: 0, total: 0, ratio: 0 })
      try {
        if (editor.selector.editing) editor.selector.closeInnerEditor()
        const drawing = editor.getDocument()
        const viewport = mode === 'viewport' ? {
          ...editor.tree.viewPort, dpr: editor.tree.dpr,
          x: editor.camera.position.x, y: editor.camera.position.y, zoom: editor.camera.zoom
        } : undefined
        const background = mode === 'viewport' ? 'white' : mode
        const initialScale = viewport ? 1 : 2
        const { exportPng, PngSizeError } = await import('@/monitor/exportPng')
        const saveImage = async (scale: number, signal: AbortSignal) => {
          const file = await exportPng(drawing, {
            background,
            scale,
            viewport,
            routing: editor.getRoutingConfig(),
            signal,
            onProgress: p => setPngProgress(p)
          })
          FileSaver.saveAs(file, filename(drawing.project.name) + '.png')
        }
        try {
          await saveImage(initialScale, abortCtrl.signal)
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') {
            message.info({ key: 'dx-png-cancelled', content: '已取消 PNG 导出' })
            return
          }
          if (!(error instanceof PngSizeError) || !error.fit) throw error
          const { scale, width, height } = error.fit
          modal.confirm({
            title: 'PNG 尺寸超出限制',
            content: <>
              <p>按 {initialScale} 倍导出需要 {error.width} × {error.height} 像素。单边上限为 8192 像素，总计最多 1677 万像素。</p>
              <p>可改用 <strong>{scale} 倍</strong>，导出 {width} × {height} 像素的{viewport ? '当前视图' : '完整图纸'}。细节清晰度会降低。</p>
            </>,
            centered: true, okText: '缩小并导出', cancelText: '取消',
            onOk: () => {
              void runExclusive(async () => {
                const retryAbort = new AbortController()
                pngExportAbortRef.current = retryAbort
                setPngProgress({ completed: 0, total: 0, ratio: 0 })
                try {
                  await saveImage(scale, retryAbort.signal)
                } catch (reason) {
                  if (reason instanceof Error && reason.name === 'AbortError') {
                    message.info({ key: 'dx-png-cancelled', content: '已取消 PNG 导出' })
                  } else {
                    message.error(reason instanceof Error ? reason.message : 'PNG 导出失败')
                  }
                } finally {
                  if (pngExportAbortRef.current === retryAbort) pngExportAbortRef.current = null
                  setPngProgress(null)
                }
              })
            }
          })
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          message.info({ key: 'dx-png-cancelled', content: '已取消 PNG 导出' })
        } else {
          message.error(error instanceof Error ? error.message : 'PNG 导出失败')
        }
      } finally {
        if (pngExportAbortRef.current === abortCtrl) pngExportAbortRef.current = null
        setPngProgress(null)
      }
    })
  }, [editor, message, modal, runExclusive])

  const downloadSvg = useCallback(async (mode: ImageExportMode) => {
    if (!editor) return
    editor.dispatchEvent(EditorEvent.CLEAR_INK_MARKUP, new EditorEvent('update'))
    await runExclusive(async () => {
      setSpinning(true)
      try {
        if (editor.selector.editing) editor.selector.closeInnerEditor()
        const drawing = editor.getDocument()
        const viewport = mode === 'viewport' ? {
          ...editor.tree.viewPort, dpr: editor.tree.dpr,
          x: editor.camera.position.x, y: editor.camera.position.y, zoom: editor.camera.zoom
        } : undefined
        const background = mode === 'viewport' ? 'white' : mode
        const { exportSvg } = await import('@/monitor/exportSvg')
        const { svg } = await exportSvg(drawing, { background, viewport, routing: editor.getRoutingConfig() })
        const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
        FileSaver.saveAs(blob, filename(drawing.project.name) + '.svg')
      } catch (error) {
        message.error(error instanceof Error ? error.message : 'SVG 导出失败')
      } finally {
        setSpinning(false)
      }
    })
  }, [editor, message, runExclusive])

  const readFile = useCallback(async (file: File) => {
    if (!editor) return
    reading.current?.abort()
    const request = new AbortController()
    reading.current = request
    setImportError(null)
    setSpinning(true)
    try {
      await editor.openFile(file, request.signal)
    } catch (error) {
      if (!request.signal.aborted) {
        const detail = extractImportDiagnostics(error)
        const showPanel = detail.issues.length > 1 ||
          detail.issues.some(issue => issue.line !== undefined || Boolean(issue.snippet))
        if (showPanel) {
          const toastText = detail.issues.length > 1
            ? `打开失败，共发现 ${detail.issues.length}${detail.truncated ? '+' : ''} 处工程文件问题，详见诊断面板`
            : `打开失败，文件不是有效的 JSON（第 ${detail.issues[0]?.line ?? '?'} 行，第 ${detail.issues[0]?.column ?? '?'} 列）`
          message.error(toastText)
          setImportError({ filename: file.name, detail })
        } else {
          message.error('打开失败，' + detail.summary)
        }
      }
    } finally {
      if (reading.current === request) {
        reading.current = null
        setSpinning(false)
      }
    }
  }, [editor, message])

  const hostElements = (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={event => {
          const file = event.target.files?.[0]
          if (file) void readFile(file)
          event.target.value = ''
        }}
      />
      <Spin spinning={spinning} fullscreen />
      {pngProgress && (
        <div
          className="dx-png-export-toast"
          role="status"
          aria-live="polite"
          data-testid="png-export-progress-card"
        >
          <span className="dx-png-export-text">
            正在导出高清 PNG… {Math.round(pngProgress.ratio * 100)}%
            {pngProgress.total > 0 ? ` (${pngProgress.completed}/${pngProgress.total})` : ''}
          </span>
          <button
            type="button"
            className="dx-png-export-cancel"
            data-testid="png-export-cancel-btn"
            onClick={cancelPngExport}
          >
            取消
          </button>
        </div>
      )}
      {editor && recoveryOpen && (
        <LazyChunkBoundary onError={() => setRecoveryOpen(false)}>
          <RecoveryDialog session={editor.documentSession} onClose={() => setRecoveryOpen(false)} />
        </LazyChunkBoundary>
      )}
      {importError && (
        <EditorImportErrorCard
          filename={importError.filename}
          detail={importError.detail}
          onClose={() => setImportError(null)}
        />
      )}
    </>
  )

  return {
    createNew,
    triggerOpenDialog,
    openExample,
    save,
    saveAs,
    downloadPng,
    downloadSvg,
    openRecovery: () => setRecoveryOpen(true),
    hostElements
  }
}

export type FileController = ReturnType<typeof useFileController>

const EXAMPLES = [
  { key: 'chengjiang', label: '澄江枢纽站 · 三电压等级与转供' },
  { key: 'multipageDemo', label: '东港配电示范 · 多画面下钻（2 页）' },
  { key: 'nodemapCase', label: '长洲主网节点地图 · 燃机 / 换流站 / 六工况潮流' },
  { key: 'heatStation', label: '长洲智慧换热站 · 2D / 2.5D 工艺组态' },
  { key: 'station', label: '东港配电室 · 实时监控' },
  { key: 'renewable', label: '云岚光储充站 · 双向功率' },
  { key: 'feeder', label: '10 kV 馈线 · T 接与图签' },
  { key: 'legacy', label: '旧版接线图' }
] as const

const BG_MODES: { key: 'project' | 'white' | 'transparent'; label: string }[] = [
  { key: 'project', label: '工程底色' },
  { key: 'white', label: '白色背景' },
  { key: 'transparent', label: '透明背景' }
]

export function FileMenuPanel({ controller, onDone }: { controller: FileController; onDone: () => void }) {
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)
  const [sub, setSub] = useState<'examples' | 'png' | 'svg' | null>(null)

  const run = (fn: () => void) => {
    onDone()
    fn()
  }

  const toggleSub = (key: 'examples' | 'png' | 'svg') => {
    setSub(prev => (prev === key ? null : key))
  }

  return (
    <div className="dx-menu-list">
      <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(controller.createNew)}>
        <span className="dx-menu-icon" aria-hidden="true"><新建 /></span>
        <span className="dx-menu-label">新建</span>
      </button>
      <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(controller.triggerOpenDialog)}>
        <span className="dx-menu-icon" aria-hidden="true"><打开 /></span>
        <span className="dx-menu-label">打开</span>
      </button>

      <button
        type="button"
        role="menuitem"
        aria-expanded={sub === 'examples'}
        className={'dx-menu-item dx-menu-sub-trigger' + (sub === 'examples' ? ' is-open' : '')}
        onClick={() => toggleSub('examples')}
      >
        <span className="dx-menu-icon-spacer" aria-hidden="true" />
        <span className="dx-menu-label">打开示例</span>
        <span className="dx-menu-caret" aria-hidden="true">
          {sub === 'examples' ? <DownOutlined /> : <RightOutlined />}
        </span>
      </button>
      {sub === 'examples' && (
        <div className="dx-menu-sublist" role="group" aria-label="内置示例列表">
          {EXAMPLES.map(item => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className="dx-menu-item is-sub"
              onClick={() => run(() => controller.openExample(item.key))}
            >
              <span className="dx-menu-label">{item.label}</span>
            </button>
          ))}
        </div>
      )}

      <button
        type="button"
        role="menuitem"
        className="dx-menu-item"
        onClick={() => run(() => {
          editor?.dispatchEvent(EditorEvent.OPEN_DSL, new EditorEvent('openDsl'))
        })}
      >
        <span className="dx-menu-icon" aria-hidden="true"><CodeOutlined /></span>
        <span className="dx-menu-label">智能出图</span>
        <span aria-hidden="true" className="dx-key-hint">{hint('智能出图')}</span>
      </button>

      <Divider className="dx-menu-divider" />

      <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.save() })}>
        <span className="dx-menu-icon" aria-hidden="true"><保存 /></span>
        <span className="dx-menu-label">保存</span>
        <span aria-hidden="true" className="dx-key-hint">{hint('保存')}</span>
      </button>
      <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(controller.saveAs)}>
        <span className="dx-menu-icon" aria-hidden="true"><另存为 /></span>
        <span className="dx-menu-label">另存为</span>
      </button>

      <Divider className="dx-menu-divider" />

      <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(controller.triggerOpenDialog)}>
        <span className="dx-menu-icon" aria-hidden="true"><导入 /></span>
        <span className="dx-menu-label">导入</span>
      </button>
      <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.save() })}>
        <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
        <span className="dx-menu-label">导出</span>
      </button>
      <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.downloadPng('viewport') })}>
        <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
        <span className="dx-menu-label">导出当前视图 PNG</span>
      </button>

      <button
        type="button"
        role="menuitem"
        aria-expanded={sub === 'png'}
        className={'dx-menu-item dx-menu-sub-trigger' + (sub === 'png' ? ' is-open' : '')}
        onClick={() => toggleSub('png')}
      >
        <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
        <span className="dx-menu-label">导出全图 PNG</span>
        <span className="dx-menu-caret" aria-hidden="true">
          {sub === 'png' ? <DownOutlined /> : <RightOutlined />}
        </span>
      </button>
      {sub === 'png' && (
        <div className="dx-menu-sublist" role="group" aria-label="全图 PNG 背景">
          {BG_MODES.map(m => (
            <button
              key={m.key}
              type="button"
              role="menuitem"
              className="dx-menu-item is-sub"
              onClick={() => run(() => { void controller.downloadPng(m.key) })}
            >
              <span className="dx-menu-label">{m.label}</span>
            </button>
          ))}
        </div>
      )}

      <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.downloadSvg('viewport') })}>
        <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
        <span className="dx-menu-label">导出当前视图 SVG</span>
      </button>

      <button
        type="button"
        role="menuitem"
        aria-expanded={sub === 'svg'}
        className={'dx-menu-item dx-menu-sub-trigger' + (sub === 'svg' ? ' is-open' : '')}
        onClick={() => toggleSub('svg')}
      >
        <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
        <span className="dx-menu-label">导出全图 SVG</span>
        <span className="dx-menu-caret" aria-hidden="true">
          {sub === 'svg' ? <DownOutlined /> : <RightOutlined />}
        </span>
      </button>
      {sub === 'svg' && (
        <div className="dx-menu-sublist" role="group" aria-label="全图 SVG 背景">
          {BG_MODES.map(m => (
            <button
              key={`svg-${m.key}`}
              type="button"
              role="menuitem"
              className="dx-menu-item is-sub"
              onClick={() => run(() => { void controller.downloadSvg(m.key) })}
            >
              <span className="dx-menu-label">{m.label}</span>
            </button>
          ))}
        </div>
      )}

      <Divider className="dx-menu-divider" />

      <button
        type="button"
        role="menuitem"
        className="dx-menu-item"
        data-testid="file-menu-open-delivery"
        onClick={() => run(() => {
          editor?.dispatchEvent(EditorEvent.OPEN_DELIVERY, new EditorEvent('openDelivery'))
        })}
      >
        <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
        <span className="dx-menu-label">工程交付（PDF / BOM / 接线表）...</span>
      </button>

      <Divider className="dx-menu-divider" />

      <button
        type="button"
        role="menuitem"
        className="dx-menu-item"
        onClick={() => run(() => { window.open('?mode=viewer', '_blank', 'noopener,noreferrer') })}
      >
        <span className="dx-menu-icon-spacer" aria-hidden="true" />
        <span className="dx-menu-label">打开运行查看器</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="dx-menu-item"
        onClick={() => run(() => { window.open('?mode=nodemap', '_blank', 'noopener,noreferrer') })}
      >
        <span className="dx-menu-icon-spacer" aria-hidden="true" />
        <span className="dx-menu-label">打开电网节点地图</span>
      </button>
      <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(controller.openRecovery)}>
        <span className="dx-menu-icon-spacer" aria-hidden="true" />
        <span className="dx-menu-label">恢复本地草稿</span>
      </button>
    </div>
  )
}

export function ExportQuickButton({ controller }: { controller: FileController }) {
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)
  const [open, setOpen] = useCommandMenu()

  const run = (fn: () => void) => {
    setOpen(false)
    fn()
  }

  return (
    <Popover
      trigger="click"
      open={open}
      onOpenChange={setOpen}
      placement="bottomRight"
      overlayClassName="dx-menu-popover"
      arrow={false}
      transitionName=""
      content={
        <div className="dx-menu-list" role="menu" aria-label="快捷导出菜单">
          <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.save() })}>
            <span className="dx-menu-icon" aria-hidden="true"><保存 /></span>
            <span className="dx-menu-label">保存工程 JSON</span>
            <span aria-hidden="true" className="dx-key-hint">{hint('保存')}</span>
          </button>
          <Divider className="dx-menu-divider" />
          <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.downloadPng('project') })}>
            <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
            <span className="dx-menu-label">导出全图 PNG (工程底色)</span>
          </button>
          <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.downloadPng('white') })}>
            <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
            <span className="dx-menu-label">导出全图 PNG (白色背景)</span>
          </button>
          <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.downloadPng('transparent') })}>
            <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
            <span className="dx-menu-label">导出全图 PNG (透明背景)</span>
          </button>
          <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.downloadPng('viewport') })}>
            <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
            <span className="dx-menu-label">导出当前视图 PNG</span>
          </button>
          <Divider className="dx-menu-divider" />
          <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.downloadSvg('project') })}>
            <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
            <span className="dx-menu-label">导出全图 SVG (工程底色)</span>
          </button>
          <button type="button" role="menuitem" className="dx-menu-item" onClick={() => run(() => { void controller.downloadSvg('transparent') })}>
            <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
            <span className="dx-menu-label">导出全图 SVG (透明背景)</span>
          </button>
          <Divider className="dx-menu-divider" />
          <button
            type="button"
            role="menuitem"
            className="dx-menu-item"
            data-testid="quick-export-open-delivery"
            onClick={() => run(() => {
              editor?.dispatchEvent(EditorEvent.OPEN_DELIVERY, new EditorEvent('openDelivery'))
            })}
          >
            <span className="dx-menu-icon" aria-hidden="true"><导出 /></span>
            <span className="dx-menu-label">工程交付（PDF / BOM / 接线表）...</span>
          </button>
        </div>
      }
    >
      <button
        type="button"
        className="dx-topbar-ghost-btn"
        aria-label="导出图纸"
        aria-expanded={open}
        title="导出 JSON / PNG / SVG"
      >
        <svg className="dx-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        <span className="dx-topbar-btn-label">导出</span>
      </button>
    </Popover>
  )
}
