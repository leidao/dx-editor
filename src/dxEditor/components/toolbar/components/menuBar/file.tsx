import { Button, Dropdown, MenuProps, App as AntApp, Spin } from 'antd'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import FileSaver from 'file-saver'
import EditorContext from '@/dxEditor/context'
import { useShortcutHint } from '../../useShortcuts'
import { EditorEvent } from '@/dxEditor/event'
import RecoveryDialog from './RecoveryDialog'
import { emptyProject } from '@/monitor/model'
import { extractImportDiagnostics, type ImportProblemDetail } from '@/monitor/openFile'
import { EditorImportErrorCard } from '@/monitor/ImportErrorPanel'
import { stationExample } from '@/monitor/example'
import { chengjiangStation } from '@/monitor/chengjiang/drawing'

import 新建 from '@/dxEditor/components/toolbar/icons/新建.svg?react'
import 打开 from '@/dxEditor/components/toolbar/icons/打开.svg?react'
import 保存 from '@/dxEditor/components/toolbar/icons/保存.svg?react'
import 另存为 from '@/dxEditor/components/toolbar/icons/另存为.svg?react'
import 导入 from '@/dxEditor/components/toolbar/icons/导入.svg?react'
import 导出 from '@/dxEditor/components/toolbar/icons/导出.svg?react'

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

const File = () => {
  const { message, modal } = AntApp.useApp()
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)
  const inputRef = useRef<HTMLInputElement>(null)
  const reading = useRef<AbortController | null>(null)
  const busyActionRef = useRef(false)
  const [spinning, setSpinning] = useState(false)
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
      if (active && count) message.info(`发现 ${count} 份未保存的工程草稿，可从“文件 → 恢复本地草稿”找回`, 6)
    })
    return () => { active = false }
  }, [editor, message])

  const save = useCallback(async (name?: string) => {
    if (!editor) return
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
    const onSave = () => save()
    editor.addEventListener(EditorEvent.SAVE, onSave)
    return () => {
      editor.removeEventListener(EditorEvent.SAVE, onSave)
      reading.current?.abort()
      reading.current = null
    }
  }, [editor, save])

  const downloadPng = async (mode: 'project' | 'white' | 'transparent' | 'viewport') => {
    if (!editor) return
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
      const initialScale = viewport ? 1 : 2
      const { exportPng, PngSizeError } = await import('@/monitor/exportPng')
      const saveImage = async (scale: number) => {
        const file = await exportPng(drawing, { background, scale, viewport, routing: editor.getRoutingConfig() })
        FileSaver.saveAs(file, filename(drawing.project.name) + '.png')
      }
      try {
        await saveImage(initialScale)
      } catch (error) {
        if (!(error instanceof PngSizeError) || !error.fit) throw error
        const { scale, width, height } = error.fit
        modal.confirm({
          title: 'PNG 尺寸超出限制',
          content: <>
            <p>按 {initialScale} 倍导出需要 {error.width} × {error.height} 像素。单边上限为 8192 像素，总计最多 1677 万像素。</p>
            <p>可改用 <strong>{scale} 倍</strong>，导出 {width} × {height} 像素的{viewport ? '当前视图' : '完整图纸'}。细节清晰度会降低。</p>
          </>,
          centered: true, okText: '缩小并导出', cancelText: '取消',
          onOk: async () => {
            try { await saveImage(scale) }
            catch (reason) { message.error(reason instanceof Error ? reason.message : 'PNG 导出失败') }
          }
        })
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'PNG 导出失败')
    } finally { setSpinning(false) }
    })
  }

  const downloadSvg = async (mode: 'project' | 'white' | 'transparent' | 'viewport') => {
    if (!editor) return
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
      } finally { setSpinning(false) }
    })
  }

  const readFile = async (file: File) => {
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
  }

  const items: MenuProps['items'] = [
    {
      key: 'new', label: <span className="text-12px ml-10px">新建</span>, icon: <新建 />,
      onClick: () => void runExclusive(async () => {
        if (!editor || !await editor.documentSession.confirmDiscard()) return
        editor.importJson({ schemaVersion: 2, children: [], project: emptyProject() })
      })
    },
    {
      key: 'open', label: <span className="text-12px ml-10px">打开</span>, icon: <打开 />,
      onClick: () => inputRef.current?.click()
    },
    {
      key: 'examples', label: '打开示例', children: [
        { key: 'chengjiang', label: '澄江枢纽站 · 三电压等级与转供', onClick: () => void runExclusive(async () => {
          if (editor && await editor.documentSession.confirmDiscard()) editor.importJson(chengjiangStation())
        }) },
        { key: 'nodemapCase', label: '长洲主网节点地图 · 燃机 / 换流站 / 六工况潮流', onClick: () => void runExclusive(async () => {
          if (!editor || !await editor.documentSession.confirmDiscard()) return
          setSpinning(true)
          try {
            const { loadGridNodeMapDrawing } = await import('@/nodemap/dxDrawingCase')
            editor.importJson(await loadGridNodeMapDrawing())
          } catch (error) {
            message.error('无法打开节点地图示例。' + (error as Error).message)
          } finally {
            setSpinning(false)
          }
        }) },
        { key: 'heatStation', label: '长洲智慧换热站 · 2D / 2.5D 工艺组态', onClick: () => void runExclusive(async () => {
          if (!editor || !await editor.documentSession.confirmDiscard()) return
          setSpinning(true)
          try {
            const { heatStationDrawing } = await import('@/monitor/heatStation/drawing')
            editor.importJson(heatStationDrawing())
          } catch (error) {
            message.error('无法打开智慧换热站示例。' + (error as Error).message)
          } finally {
            setSpinning(false)
          }
        }) },
        { key: 'station', label: '东港配电室 · 实时监控', onClick: () => void runExclusive(async () => {
          if (editor && await editor.documentSession.confirmDiscard()) editor.importJson(stationExample())
        }) },
        { key: 'renewable', label: '云岚光储充站 · 双向功率', onClick: () => void runExclusive(async () => {
          try {
            const { renewableStation } = await import('@/monitor/renewableStation')
            if (editor && await editor.documentSession.confirmDiscard()) editor.importJson(renewableStation())
          } catch (error) { message.error('无法打开光储充示例。' + (error as Error).message) }
        }) },
        { key: 'feeder', label: '10 kV 馈线 · T 接与图签', onClick: () => void runExclusive(async () => {
          try {
            const { default: data } = await import('../../../../../../examples/10kV-feeder.json')
            if (editor && await editor.documentSession.confirmDiscard()) editor.importJson(data)
          } catch { message.error('无法打开馈线示例') }
        }) },
        { key: 'legacy', label: '旧版接线图', onClick: () => void runExclusive(async () => {
          try {
            const { default: data } = await import('@/dxEditor/data.json')
            if (editor && await editor.documentSession.confirmDiscard()) editor.importJson(data)
          } catch { message.error('无法打开旧版示例') }
        }) }
      ]
    },
    { type: 'divider' },
    {
      key: 'save', label: <span className="text-12px ml-10px">保存<span aria-hidden="true" className="dx-key-hint">{hint('保存')}</span></span>, icon: <保存 />,
      onClick: () => save()
    },
    {
      key: 'saveAs', label: <span className="text-12px ml-10px">另存为</span>, icon: <另存为 />,
      onClick: () => {
        if (!editor) return
        const name = window.prompt('文件名', filename(editor.project.name) + '.json')
        if (name?.trim()) save(name.trim())
      }
    },
    { type: 'divider' },
    {
      key: 'import', label: <span className="text-12px ml-10px">导入</span>, icon: <导入 />,
      onClick: () => inputRef.current?.click()
    },
    {
      key: 'export', label: <span className="text-12px ml-10px">导出</span>, icon: <导出 />,
      onClick: () => save()
    },
    {
      key: 'exportViewportPng', label: <span className="text-12px ml-10px">导出当前视图 PNG</span>, icon: <导出 />,
      onClick: () => downloadPng('viewport')
    },
    {
      key: 'exportPng', label: <span className="text-12px ml-10px">导出全图 PNG</span>, icon: <导出 />,
      children: [
        { key: 'project', label: '工程底色', onClick: () => downloadPng('project') },
        { key: 'white', label: '白色背景', onClick: () => downloadPng('white') },
        { key: 'transparent', label: '透明背景', onClick: () => downloadPng('transparent') }
      ]
    },
    {
      key: 'exportViewportSvg', label: <span className="text-12px ml-10px">导出当前视图 SVG</span>, icon: <导出 />,
      onClick: () => downloadSvg('viewport')
    },
    {
      key: 'exportSvg', label: <span className="text-12px ml-10px">导出全图 SVG</span>, icon: <导出 />,
      children: [
        { key: 'svg-project', label: '工程底色', onClick: () => downloadSvg('project') },
        { key: 'svg-white', label: '白色背景', onClick: () => downloadSvg('white') },
        { key: 'svg-transparent', label: '透明背景', onClick: () => downloadSvg('transparent') }
      ]
    },
    { type: 'divider' },
    {
      key: 'viewer', label: <span className="text-12px ml-10px">打开运行查看器</span>,
      onClick: () => { window.open('?mode=viewer', '_blank', 'noopener,noreferrer') }
    },
    {
      key: 'nodemap', label: <span className="text-12px ml-10px">打开电网节点地图</span>,
      onClick: () => { window.open('?mode=nodemap', '_blank', 'noopener,noreferrer') }
    },
    {
      key: 'recovery', label: <span className="text-12px ml-10px">恢复本地草稿</span>,
      onClick: () => setRecoveryOpen(true)
    }
  ]

  return (
    <>
      <Dropdown menu={{ items, triggerSubMenuAction: 'click', onClick: () => {
        // An exiting menu still intercepts arrow keys after opening a drawing.
        const focus = document.activeElement
        if (focus instanceof HTMLElement && focus.closest('.ant-dropdown')) focus.blur()
      } }} trigger={['click']} placement="bottomLeft" overlayStyle={{ minWidth: '188px' }}>
        <Button type="text">文件</Button>
      </Dropdown>
      <input ref={inputRef} type="file" accept="application/json,.json" hidden onChange={event => {
        const file = event.target.files?.[0]
        if (file) void readFile(file)
        event.target.value = ''
      }} />
      <Spin spinning={spinning} fullscreen />
      {editor && recoveryOpen && <RecoveryDialog session={editor.documentSession} onClose={() => setRecoveryOpen(false)} />}
      {importError && (
        <EditorImportErrorCard
          filename={importError.filename}
          detail={importError.detail}
          onClose={() => setImportError(null)}
        />
      )}
    </>
  )
}

export default File
