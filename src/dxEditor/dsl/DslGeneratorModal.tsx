import { App as AntApp, Modal } from 'antd'
import { CheckCircleOutlined, ExclamationCircleOutlined } from '@ant-design/icons'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { IObject } from '@/dxCanvas'
import type { EditorView } from '@/dxEditor'
import { EditorEvent } from '@/dxEditor/event'
import { getWorkbenchTheme, subscribeWorkbenchTheme } from '@/dxEditor/theme'
import { assertFileSize, assertObjectCount, normalizeDocument } from '@/monitor/document'
import {
  MAX_PAGE_NAME_LENGTH,
  MAX_PAGES,
  SCHEMA_VERSION,
  type Drawing,
  type DrawingPage
} from '@/monitor/model'
import {
  clonePageWithFreshUuids,
  DEFAULT_MAIN_PAGE_ID,
  DEFAULT_MAIN_PAGE_NAME,
  normalizePageName
} from '@/monitor/pages'
import { visitObjects } from '@/monitor/validation'
import {
  compileDslToDrawing,
  computeObjectAabb,
  DSL_PRESETS,
  type CompileDslSuccess
} from './index'
import './dslModal.scss'

export type DslTargetMode = 'current' | 'newPage' | 'replace'

const PRESET_CAPSULE_LABELS: Record<string, string> = {
  'dual-bus-10kv': '10kV 双母线配电室',
  'pv-ess-station': '光伏储能并网站',
  'water-dual-pump-hx': '水务双泵换热站'
}

function allocateUniqueDslPageName(
  desiredRaw: string,
  existingNames: readonly string[]
): string {
  const base = normalizePageName(desiredRaw) ?? 'DSL 接线图'
  const taken = new Set(existingNames.map(n => n.trim()))
  if (!taken.has(base)) return base

  let idx = 2
  while (true) {
    const suffix = ` ${idx}`
    const maxStem = Math.max(1, MAX_PAGE_NAME_LENGTH - suffix.length)
    const candidate = `${base.slice(0, maxStem).trimEnd()}${suffix}`
    if (!taken.has(candidate)) return candidate
    idx++
  }
}

function DslLiveSvgPreview({
  compiled,
  theme
}: {
  compiled: CompileDslSuccess
  theme: 'light' | 'dark'
}) {
  const { viewBox, wires, busbars, images, texts } = useMemo(() => {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity

    const wireList: IObject[] = []
    const busList: IObject[] = []
    const imgList: IObject[] = []
    const textList: IObject[] = []

    for (const item of compiled.children) {
      const box = computeObjectAabb(item)
      if (box) {
        minX = Math.min(minX, box.minX)
        minY = Math.min(minY, box.minY)
        maxX = Math.max(maxX, box.maxX)
        maxY = Math.max(maxY, box.maxY)
      }
      if (item.tag === 'Line') {
        if (item.userData?.role === 'busbar') busList.push(item)
        else wireList.push(item)
      } else if (item.tag === 'Img') {
        imgList.push(item)
      } else if (item.tag === 'Text') {
        textList.push(item)
      }
    }

    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
      minX = 0
      minY = 0
      maxX = 600
      maxY = 400
    }

    const pad = 36
    const vx = Math.floor(minX - pad)
    const vy = Math.floor(minY - pad)
    const vw = Math.max(240, Math.ceil(maxX - minX + pad * 2))
    const vh = Math.max(180, Math.ceil(maxY - minY + pad * 2))

    return {
      viewBox: `${vx} ${vy} ${vw} ${vh}`,
      wires: wireList,
      busbars: busList,
      images: imgList,
      texts: textList
    }
  }, [compiled])

  return (
    <svg
      className={`dx-dsl-preview-svg${theme === 'dark' ? ' is-dark' : ''}`}
      data-testid="dsl-live-preview-svg"
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`DSL 实时拓扑预览：${compiled.pageName}`}
    >
      {wires.map(wire => {
        const [ox, oy] = wire.position ?? [0, 0]
        const pts: [number, number][] = Array.isArray(wire.points) ? wire.points : []
        const worldPts = pts.map(([lx, ly]) => [ox + lx, oy + ly] as const)
        const pointsAttr = worldPts.map(([x, y]) => `${x},${y}`).join(' ')
        const first = worldPts[0]
        const last = worldPts[worldPts.length - 1]
        return (
          <g key={wire.uuid}>
            <polyline className="dx-dsl-svg-wire" points={pointsAttr} strokeWidth={2.8} />
            {first && <circle className="dx-dsl-svg-tap" cx={first[0]} cy={first[1]} r={2.6} />}
            {last && <circle className="dx-dsl-svg-tap" cx={last[0]} cy={last[1]} r={2.6} />}
          </g>
        )
      })}

      {busbars.map(bus => {
        const [ox, oy] = bus.position ?? [0, 0]
        const pts: [number, number][] = Array.isArray(bus.points) ? bus.points : []
        if (pts.length < 2) return null
        const x1 = ox + pts[0][0]
        const y1 = oy + pts[0][1]
        const x2 = ox + pts[pts.length - 1][0]
        const y2 = oy + pts[pts.length - 1][1]
        return (
          <line
            key={bus.uuid}
            className="dx-dsl-svg-bus"
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            strokeWidth={6.5}
          />
        )
      })}

      {images.map(img => {
        const [px, py] = img.position ?? [0, 0]
        const [w, h] = img.size ?? [40, 40]
        const rotDeg = ((typeof img.rotate === 'number' ? img.rotate : 0) * 180) / Math.PI
        const transform =
          Math.abs(rotDeg) > 1e-4
            ? `translate(${px} ${py}) rotate(${rotDeg})`
            : `translate(${px} ${py})`
        return (
          <g key={img.uuid} transform={transform} className="dx-dsl-svg-img">
            <image href={img.src} x={0} y={0} width={w} height={h} />
          </g>
        )
      })}

      {texts.map(txt => {
        const [tx, ty] = txt.position ?? [0, 0]
        const fontSize = typeof txt.style?.fontSize === 'number' ? txt.style.fontSize : 14
        const align = txt.style?.textAlign ?? 'left'
        const baseline = txt.style?.textBaseline ?? 'middle'
        const anchor =
          align === 'center' ? 'middle' : align === 'right' || align === 'end' ? 'end' : 'start'
        const domBaseline =
          baseline === 'bottom'
            ? 'auto'
            : baseline === 'top'
              ? 'hanging'
              : 'central'
        const isBusLabel = typeof txt.style?.fontWeight === 'number' && txt.style.fontWeight >= 700
        return (
          <text
            key={txt.uuid}
            className={isBusLabel ? 'dx-dsl-svg-bus-text' : 'dx-dsl-svg-text'}
            x={tx}
            y={ty}
            fontSize={fontSize}
            textAnchor={anchor}
            dominantBaseline={domBaseline}
          >
            {txt.text}
          </text>
        )
      })}
    </svg>
  )
}

export default function DslGeneratorModal({
  editor,
  onClose
}: {
  editor: EditorView
  onClose: () => void
}) {
  const { message, modal } = AntApp.useApp()
  const theme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  const gutterRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const pageSummaries = useMemo(() => editor.getPageSummaries(), [editor])
  const activePageId = editor.getActivePageId()
  const activeSummary =
    pageSummaries.find(p => p.id === activePageId) ?? pageSummaries[0]
  const activeObjectCount = activeSummary?.objectCount ?? 0
  const isCurrentPageEmpty = activeObjectCount === 0
  const atPageLimit = pageSummaries.length >= MAX_PAGES

  const [activePresetId, setActivePresetId] = useState<string>(DSL_PRESETS[0].id)
  const [source, setSource] = useState<string>(DSL_PRESETS[0].source)
  const [targetMode, setTargetMode] = useState<DslTargetMode>(() =>
    isCurrentPageEmpty ? 'current' : atPageLimit ? 'replace' : 'newPage'
  )
  const [commitError, setCommitError] = useState<string | null>(null)
  const [previewReady, setPreviewReady] = useState(false)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const raf = requestAnimationFrame(() => {
      timer = setTimeout(() => setPreviewReady(true), 0)
    })
    return () => {
      cancelAnimationFrame(raf)
      if (timer !== null) clearTimeout(timer)
    }
  }, [])

  const compiled = useMemo(
    () => (previewReady ? compileDslToDrawing(source, editor.project) : null),
    [previewReady, source, editor.project]
  )

  const lineCount = useMemo(() => {
    let count = 1
    for (let i = 0; i < source.length; i++) {
      if (source.charCodeAt(i) === 0x0a) count++
    }
    return count
  }, [source])

  const errorLineSet = useMemo(() => {
    if (!compiled || compiled.ok) return new Set<number>()
    return new Set(compiled.issues.map(iss => iss.line))
  }, [compiled])

  const syncGutterScroll = () => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop
    }
  }

  const handleSelectPreset = (presetId: string) => {
    const preset = DSL_PRESETS.find(p => p.id === presetId)
    if (!preset) return
    setActivePresetId(preset.id)
    setSource(preset.source)
    setCommitError(null)
  }

  const executeCommit = () => {
    setCommitError(null)
    const latestCompiled = compileDslToDrawing(source, editor.project)
    if (!latestCompiled.ok) {
      setCommitError(latestCompiled.issues[0]?.message ?? 'DSL 校验未通过')
      return
    }

    try {
      const allPages = editor.getPages()
      const currentActiveId = editor.getActivePageId()

      if (targetMode === 'newPage') {
        if (allPages.length >= MAX_PAGES) {
          setCommitError(`工程页面数量已达 ${MAX_PAGES} 页上限，请改选「替换当前页」或先删除旧页`)
          return
        }

        const existingUuids = new Set<string>()
        let existingTotalObjects = 0
        for (const page of allPages) {
          visitObjects(page.children, item => {
            existingTotalObjects++
            if (typeof item.uuid === 'string' && item.uuid) existingUuids.add(item.uuid)
          })
        }

        const nextPageName = allocateUniqueDslPageName(
          latestCompiled.pageName,
          allPages.map(p => p.name)
        )
        const freshPage = clonePageWithFreshUuids(
          { id: 'dsl-temp', name: nextPageName, children: latestCompiled.children },
          existingUuids,
          'page-dsl-preflight',
          nextPageName
        )

        // 离屏沙箱预检：对象总数 + 16MB 体积 + normalizeDocument 完整多页 schema 校验
        assertObjectCount(freshPage.children, existingTotalObjects)
        const preflightPages: DrawingPage[] = [
          ...allPages,
          { id: 'page-dsl-preflight', name: nextPageName, children: freshPage.children }
        ]
        const preflightDoc: Drawing = {
          schemaVersion: SCHEMA_VERSION,
          project: editor.project,
          children: freshPage.children,
          pages: preflightPages,
          activePageId: 'page-dsl-preflight'
        }
        const snapshotJson = JSON.stringify(preflightDoc)
        assertFileSize(snapshotJson)
        normalizeDocument(preflightDoc)

        // 预检全部通过后原子落盘并自动居中视口
        editor.finishTool()
        editor.addPage(nextPageName)
        editor.exportJson(freshPage.children)
        editor.history.change(
          new EditorEvent('add', { historyLabel: `DSL 生成 · ${nextPageName}` })
        )
        editor.keybord.hotkeys.showAll()
        editor.render()
        message.success(`已新建子页「${nextPageName}」并生成接线图`)
        onClose()
        return
      }

      // targetMode === 'current'（空页直生）或 'replace'（替换当前页）
      const otherPageUuids = new Set<string>()
      let inactiveObjectCount = 0
      for (const page of allPages) {
        if (page.id === currentActiveId) continue
        visitObjects(page.children, item => {
          inactiveObjectCount++
          if (typeof item.uuid === 'string' && item.uuid) otherPageUuids.add(item.uuid)
        })
      }

      const freshPage = clonePageWithFreshUuids(
        {
          id: currentActiveId,
          name: latestCompiled.pageName,
          children: latestCompiled.children
        },
        otherPageUuids,
        currentActiveId,
        latestCompiled.pageName
      )

      // 离屏沙箱预检（空单页严格保持三键纯净单页格式）
      assertObjectCount(freshPage.children, inactiveObjectCount)
      const isDefaultSinglePage =
        allPages.length === 1 &&
        allPages[0].id === DEFAULT_MAIN_PAGE_ID &&
        allPages[0].name === DEFAULT_MAIN_PAGE_NAME

      const preflightDoc: Drawing = isDefaultSinglePage
        ? {
            schemaVersion: SCHEMA_VERSION,
            project: editor.project,
            children: freshPage.children
          }
        : {
            schemaVersion: SCHEMA_VERSION,
            project: editor.project,
            children: freshPage.children,
            pages: allPages.map(p =>
              p.id === currentActiveId ? { ...p, children: freshPage.children } : p
            ),
            activePageId: currentActiveId
          }

      const snapshotJson = JSON.stringify(preflightDoc)
      assertFileSize(snapshotJson)
      normalizeDocument(preflightDoc)

      // 打包为 1 步 HistoryManager 撤销记录，Ctrl/Cmd+Z 一次完整恢复原页全部图元与连线
      editor.finishTool()
      editor.selector.cancel()
      editor.exportJson(freshPage.children)
      editor.history.change(
        new EditorEvent('add', {
          historyLabel:
            targetMode === 'replace'
              ? `DSL 替换当前页 · ${latestCompiled.pageName}`
              : `DSL 生成 · ${latestCompiled.pageName}`
        })
      )
      editor.keybord.hotkeys.showAll()
      editor.render()
      message.success(
        targetMode === 'replace'
          ? `已替换当前页并生成「${latestCompiled.pageName}」（可按 Ctrl/⌘+Z 一步撤回）`
          : `已在当前页生成「${latestCompiled.pageName}」`
      )
      onClose()
    } catch (error) {
      setCommitError(error instanceof Error ? error.message : '生成预检未通过，当前画布未受影响')
    }
  }

  const handleGenerateClick = () => {
    if (compiled && !compiled.ok) return
    if (!isCurrentPageEmpty && targetMode === 'replace') {
      modal.confirm({
        title: '确认替换当前页图形？',
        content: `当前页已有 ${activeObjectCount} 个图形，生成后将替换为新拓扑图（支持按一次 Ctrl/⌘+Z 完整恢复原页面）。`,
        okText: '确认替换',
        cancelText: '取消',
        centered: true,
        onOk: () => {
          executeCommit()
        }
      })
      return
    }
    executeCommit()
  }

  const firstIssue = compiled && !compiled.ok ? compiled.issues[0] : null
  const extraIssueCount = compiled && !compiled.ok ? Math.max(0, compiled.issues.length - 1) : 0
  const effectiveErrorText =
    commitError ??
    (firstIssue
      ? `${firstIssue.message}${extraIssueCount > 0 ? `（另有 ${extraIssueCount} 处问题）` : ''}`
      : null)

  return (
    <Modal
      open
      width={920}
      centered
      transitionName=""
      maskTransitionName=""
      className="dx-dsl-modal"
      title="从文本 DSL 生成接线图"
      footer={null}
      onCancel={onClose}
      destroyOnClose
    >
      <div className="dx-dsl-shell" data-testid="dsl-generator-modal">
        <div className="dx-dsl-grid">
          <div className="dx-dsl-editor-col">
            <div className="dx-dsl-presets-row" role="group" aria-label="内置行业模板">
              <span className="dx-dsl-presets-label">示例模板</span>
              {DSL_PRESETS.map(preset => {
                const active = activePresetId === preset.id && source === preset.source
                const shortLabel = PRESET_CAPSULE_LABELS[preset.id] ?? preset.name
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`dsl-preset-${preset.id}`}
                    className={`dx-dsl-preset-pill${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    title={preset.description}
                    onClick={() => handleSelectPreset(preset.id)}
                  >
                    {shortLabel}
                  </button>
                )
              })}
            </div>

            <div className={`dx-dsl-code-box${effectiveErrorText ? ' has-error' : ''}`}>
              <div className="dx-dsl-gutter" ref={gutterRef} aria-hidden="true">
                {Array.from({ length: lineCount }, (_, idx) => {
                  const ln = idx + 1
                  return (
                    <div
                      key={ln}
                      className={`dx-dsl-gutter-line${errorLineSet.has(ln) ? ' is-error' : ''}`}
                    >
                      {ln}
                    </div>
                  )
                })}
              </div>
              <textarea
                ref={textareaRef}
                className="dx-dsl-textarea"
                aria-label="DSL 文本输入"
                data-testid="dsl-source-input"
                spellCheck={false}
                value={source}
                placeholder={'示例：\n电源 S1 "1#进线"\n断路器 QF1 "QF101" [合闸]\n母线 B1 "10kV 母线"\nS1 -> QF1 -> B1'}
                onScroll={syncGutterScroll}
                onChange={e => {
                  setSource(e.target.value)
                  setCommitError(null)
                }}
              />
            </div>

            {effectiveErrorText ? (
              <div
                className="dx-dsl-status-bar is-error"
                role="alert"
                data-testid="dsl-validation-bar"
              >
                <div className="dx-dsl-status-main" title={effectiveErrorText}>
                  <ExclamationCircleOutlined aria-hidden />
                  <span>{effectiveErrorText}</span>
                </div>
              </div>
            ) : (
              compiled?.ok && (
                <div
                  className="dx-dsl-status-bar is-ok"
                  role="status"
                  data-testid="dsl-validation-bar"
                >
                  <div className="dx-dsl-status-main" title="语法与连接预检通过">
                    <CheckCircleOutlined aria-hidden />
                    <strong>校验通过</strong>
                  </div>
                  <span className="dx-dsl-status-stats" data-testid="dsl-stats-summary">
                    节点 {compiled.ast.devices.length} · 母线 {compiled.ast.buses.length} · 连线 {compiled.ast.edges.length}
                  </span>
                </div>
              )
            )}
          </div>

          <div className="dx-dsl-preview-col">
            <div className="dx-dsl-preview-head">
              <div
                className="dx-dsl-preview-title"
                title={compiled?.ok ? compiled.pageName : '实时拓扑结构预览'}
              >
                <strong>{compiled?.ok ? compiled.pageName : '实时拓扑结构预览'}</strong>
              </div>
              <span className="dx-dsl-dir-tag">
                {compiled?.ok && compiled.direction === 'lr' ? '左右工艺流' : '上下主接线'}
              </span>
            </div>

            <div className="dx-dsl-preview-stage">
              {!compiled ? (
                <div className="dx-dsl-preview-empty" aria-busy="true">
                  <span>正在渲染矢量预览…</span>
                </div>
              ) : compiled.ok ? (
                <DslLiveSvgPreview compiled={compiled} theme={theme} />
              ) : (
                <div className="dx-dsl-preview-empty" data-testid="dsl-preview-error-placeholder">
                  <strong>等待修正 DSL 语法问题</strong>
                  <span>{firstIssue?.message ?? '请按左侧行号提示修正声明或连线语句，原画布不会受到任何影响。'}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="dx-dsl-footer" data-testid="dsl-modal-footer">
          <div className="dx-dsl-target-wrap">
            <span className="dx-dsl-target-label">生成位置</span>
            <div className="dx-dsl-target-radios" role="radiogroup" aria-label="生成位置" data-testid="dsl-target-group">
              {isCurrentPageEmpty ? (
                <>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={targetMode === 'current'}
                    data-testid="dsl-target-current"
                    className={`dx-dsl-target-option${targetMode === 'current' ? ' is-selected' : ''}`}
                    onClick={() => setTargetMode('current')}
                  >
                    生成到当前页
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={targetMode === 'newPage'}
                    disabled={atPageLimit}
                    data-testid="dsl-target-newpage"
                    className={`dx-dsl-target-option${targetMode === 'newPage' ? ' is-selected' : ''}`}
                    title={atPageLimit ? '已达 20 页上限' : '保留当前空白页并新建独立子画面'}
                    onClick={() => setTargetMode('newPage')}
                  >
                    生成到新建子页
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={targetMode === 'newPage'}
                    disabled={atPageLimit}
                    data-testid="dsl-target-newpage"
                    className={`dx-dsl-target-option${targetMode === 'newPage' ? ' is-selected' : ''}`}
                    title={
                      atPageLimit
                        ? '工程已达 20 页上限，请改选替换当前页或删除旧页'
                        : '新建独立子页承接生成图形，不改动当前页原有内容'
                    }
                    onClick={() => setTargetMode('newPage')}
                  >
                    生成到新建子页（推荐）
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={targetMode === 'replace'}
                    data-testid="dsl-target-replace"
                    className={`dx-dsl-target-option${targetMode === 'replace' ? ' is-selected' : ''}`}
                    title="替换当前页图形（支持 Ctrl/⌘+Z 一步撤回恢复原页）"
                    onClick={() => setTargetMode('replace')}
                  >
                    替换当前页
                  </button>
                </>
              )}
            </div>
            {atPageLimit && (
              <span className="dx-dsl-limit-hint" data-testid="dsl-page-limit-hint">
                已达 20 页上限，请改选替换或先删旧页
              </span>
            )}
          </div>

          <div className="dx-dsl-footer-actions">
            <button type="button" className="dx-dsl-btn" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="dx-dsl-btn is-primary"
              data-testid="dsl-generate-submit"
              disabled={Boolean(compiled && !compiled.ok)}
              onClick={handleGenerateClick}
            >
              立即生成
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
