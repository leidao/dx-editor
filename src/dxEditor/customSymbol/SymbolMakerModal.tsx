import { useEffect, useMemo, useRef, useState } from 'react'
import { App as AntApp, Button, Input, Modal, type InputRef } from 'antd'
import {
  MAX_SYMBOL_CATEGORY_LENGTH,
  MAX_SYMBOL_KEYWORDS,
  MAX_SYMBOL_KEYWORD_LENGTH,
  MAX_SYMBOL_NAME_LENGTH,
  MAX_TEMPLATE_LABEL_LENGTH,
  createCustomSymbolId,
  extractCategoryFromName,
  isPortDir,
  normalizeSymbolCategory,
  round3,
  utf8ByteLength,
  validateCustomSymbolDef,
  type CustomSymbolDef,
  type CustomSymbolPort,
  type PortDir,
  type SymbolTemplateSpec,
  type TemplateKind
} from './schema'
import {
  allocateUniqueSymbolName,
  listCustomSymbols,
  upsertCustomSymbol,
  type SymbolConflictStrategy
} from './store'
import {
  allocateNextPortName,
  buildSmartDefaultPorts,
  canRedoMakerHistory,
  canUndoMakerHistory,
  createMakerHistory,
  distributeSelectedPorts,
  duplicatePortOnSameEdge,
  formatSelectionStripNotice,
  hasPortCollision,
  nudgeSelectedPorts,
  pushMakerSnapshot,
  redoMakerHistory,
  snapPortOnPreview,
  undoMakerHistory
} from './portOps'
import {
  DEFAULT_TEMPLATE_SURFACE_COLOR,
  SYMBOL_COLOR_PRESETS,
  SYMBOL_SIZE_PRESETS,
  SYMBOL_TEMPLATE_KINDS,
  generatePortLayoutPreset,
  generateTemplateSvg,
  type SymbolSizePresetId
} from './templateSvg'
import SymbolPreviewStage, { type HoverGhostState } from './SymbolPreviewStage'
import PortTable from './PortTable'
import './symbolMaker.scss'

export { allocateNextPortName, formatSelectionStripNotice, hasPortCollision, snapPortOnPreview }

export type SymbolMakerRequest =
  | {
      mode: 'template'
      defaultName: string
    }
  | {
      mode: 'create' | 'selection'
      svgSrc: string
      baseSize: [number, number]
      defaultName: string
      stripNotice?: string
    }
  | {
      mode: 'edit'
      symbol: CustomSymbolDef
    }

export type SymbolMakerModalProps = {
  request: SymbolMakerRequest
  onClose: () => void
  onSaved?: (symbol: CustomSymbolDef) => void
}

const CYCLE_DIRS: readonly PortDir[] = ['up', 'right', 'down', 'left']

function parseKeywordsInput(raw: string): string[] {
  return raw
    .split(/[,，;；\s]+/)
    .map(item => item.trim())
    .filter(Boolean)
    .slice(0, MAX_SYMBOL_KEYWORDS)
    .map(item => item.slice(0, MAX_SYMBOL_KEYWORD_LENGTH))
}

function renderTemplateMiniIcon(kind: TemplateKind) {
  switch (kind) {
    case 'rect':
      return <rect x="4" y="5" width="16" height="14" rx="2" />
    case 'circle':
      return <circle cx="12" cy="12" r="7" />
    case 'meter':
      return (
        <>
          <circle cx="12" cy="12" r="7.5" />
          <path d="M12 13 L15.5 8.5 M8.5 9.5 L9.5 10.2 M15.5 9.5 L14.5 10.2" />
        </>
      )
    case 'busblock':
      return (
        <>
          <rect x="3" y="7" width="18" height="10" rx="1.8" />
          <path d="M6 12 H18 M8 7 V9 M12 7 V9 M16 7 V9" />
        </>
      )
    case 'breaker':
      return (
        <>
          <rect x="7" y="5" width="10" height="14" rx="1.5" />
          <path d="M12 2 V5 M12 19 V22 M10.5 8.5 L13.5 11.5 M13.5 8.5 L10.5 11.5 M12 16 L10 12.5" />
        </>
      )
    case 'transformer':
      return (
        <>
          <circle cx="12" cy="9" r="4.8" />
          <circle cx="12" cy="15" r="4.8" />
        </>
      )
    case 'valve':
      return <path d="M4 7 L12 12 L4 17 Z M20 7 L12 12 L20 17 Z M12 12 V5 M8.5 5 H15.5" />
    case 'pump':
      return (
        <>
          <circle cx="11.5" cy="12.5" r="6.5" />
          <path d="M11.5 6 H19.5 V9.5 H16.5 M10 10.5 L14 12.5 L10 14.5 Z" />
        </>
      )
  }
}

export default function SymbolMakerModal({ request, onClose, onSaved }: SymbolMakerModalProps) {
  const { message } = AntApp.useApp()
  const makerRootRef = useRef<HTMLDivElement>(null)
  const nameInputRef = useRef<InputRef>(null)
  const savingRef = useRef(false)

  const editingId = request.mode === 'edit' ? request.symbol.id : undefined
  const initiallyTemplate =
    request.mode === 'template' ||
    (request.mode === 'edit' && Boolean(request.symbol.template))

  const [useTemplateMode, setUseTemplateMode] = useState<boolean>(initiallyTemplate)

  const initialTemplateSpec = useMemo<SymbolTemplateSpec>(() => {
    if (request.mode === 'edit' && request.symbol.template) {
      return { ...request.symbol.template }
    }
    return {
      kind: 'rect',
      label: '',
      strokeColor: SYMBOL_COLOR_PRESETS[0].strokeColor,
      fillColor: DEFAULT_TEMPLATE_SURFACE_COLOR
    }
  }, [request])

  const [templateKind, setTemplateKind] = useState<TemplateKind>(initialTemplateSpec.kind)
  const [templateLabel, setTemplateLabel] = useState<string>(initialTemplateSpec.label ?? '')
  const [strokeColor, setStrokeColor] = useState<string>(initialTemplateSpec.strokeColor)
  const [fillColor] = useState<string>(initialTemplateSpec.fillColor)

  const initialBaseSize = useMemo<[number, number]>(() => {
    if (request.mode === 'edit') return request.symbol.baseSize
    if (request.mode === 'template') return [96, 96]
    return request.baseSize
  }, [request])

  const [baseSize, setBaseSize] = useState<[number, number]>(initialBaseSize)

  const activeSizePreset = useMemo<SymbolSizePresetId | null>(() => {
    const matched = SYMBOL_SIZE_PRESETS.find(
      s => s.width === baseSize[0] && s.height === baseSize[1]
    )
    return matched ? matched.id : null
  }, [baseSize])

  const initialPorts = useMemo<CustomSymbolPort[]>(() => {
    if (request.mode === 'edit') {
      return request.symbol.ports.map(p => ({ ...p }))
    }
    if (request.mode === 'template') {
      return generatePortLayoutPreset('lr2')
    }
    return buildSmartDefaultPorts(request.baseSize)
  }, [request])

  const [history, setHistory] = useState(() => createMakerHistory<CustomSymbolPort[]>(initialPorts))
  const [livePorts, setLivePorts] = useState<CustomSymbolPort[]>(initialPorts)
  const [portsCustomized, setPortsCustomized] = useState<boolean>(request.mode === 'edit')
  const [selectedIndices, setSelectedIndices] = useState<number[]>(
    initialPorts.length > 0 ? [0] : []
  )
  const [hoverGhost, setHoverGhost] = useState<HoverGhostState | null>(null)
  const [hoverDirOverride, setHoverDirOverride] = useState<PortDir | null>(null)

  const initialName = request.mode === 'edit' ? request.symbol.name : request.defaultName
  const initialCategory =
    request.mode === 'edit' ? request.symbol.category || '我的图元' : '我的图元'
  const initialKeywords = request.mode === 'edit' ? request.symbol.keywords.join(', ') : ''

  const [name, setName] = useState(initialName)
  const [category, setCategory] = useState(initialCategory)
  const [keywordsText, setKeywordsText] = useState(initialKeywords)
  const [portWarning, setPortWarning] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    candidate: CustomSymbolDef
    suggestedName: string
  } | null>(null)

  // 新建态自动聚焦并全选默认图元名称，支持 Enter 1 秒入库
  useEffect(() => {
    if (request.mode === 'edit') return
    const timer = requestAnimationFrame(() => {
      nameInputRef.current?.focus({ cursor: 'all' })
      nameInputRef.current?.select?.()
    })
    return () => cancelAnimationFrame(timer)
  }, [request.mode])

  const activeSvgSrc = useMemo(() => {
    if (!useTemplateMode) {
      return request.mode === 'edit'
        ? request.symbol.svgSrc
        : request.mode === 'template'
          ? generateTemplateSvg(initialTemplateSpec, { width: 96, height: 96 })
          : request.svgSrc
    }
    return generateTemplateSvg(
      {
        kind: templateKind,
        ...(templateLabel.trim() ? { label: templateLabel.trim() } : {}),
        strokeColor,
        fillColor
      },
      { width: baseSize[0], height: baseSize[1] }
    )
  }, [baseSize, fillColor, initialTemplateSpec, request, strokeColor, templateKind, templateLabel, useTemplateMode])

  const existingCategories = useMemo(() => {
    const cats = new Set<string>(['我的图元'])
    for (const sym of listCustomSymbols()) {
      if (sym.category.trim()) cats.add(sym.category.trim())
    }
    return Array.from(cats)
  }, [])

  const initialSnapshot = useMemo(
    () =>
      JSON.stringify({
        useTemplateMode: initiallyTemplate,
        templateKind: initialTemplateSpec.kind,
        templateLabel: initialTemplateSpec.label ?? '',
        strokeColor: initialTemplateSpec.strokeColor,
        baseSize: initialBaseSize,
        name: initialName,
        category: initialCategory,
        keywordsText: initialKeywords,
        ports: initialPorts
      }),
    [
      initialBaseSize,
      initialCategory,
      initialKeywords,
      initialName,
      initialPorts,
      initialTemplateSpec,
      initiallyTemplate
    ]
  )

  const currentSnapshot = JSON.stringify({
    useTemplateMode,
    templateKind,
    templateLabel,
    strokeColor,
    baseSize,
    name,
    category,
    keywordsText,
    ports: livePorts
  })
  const isDirty = currentSnapshot !== initialSnapshot
  const svgKb = useMemo(() => (utf8ByteLength(activeSvgSrc) / 1024).toFixed(1), [activeSvgSrc])

  const commitPorts = (
    nextPorts: CustomSymbolPort[],
    nextSelected?: number[],
    markCustomized = true
  ) => {
    if (markCustomized) setPortsCustomized(true)
    setHistory(prev => pushMakerSnapshot(prev, nextPorts))
    setLivePorts(nextPorts)
    if (nextSelected !== undefined) {
      setSelectedIndices(nextSelected.filter(idx => idx >= 0 && idx < nextPorts.length))
    } else {
      setSelectedIndices(prev => prev.filter(idx => idx >= 0 && idx < nextPorts.length))
    }
    setDuplicatePrompt(null)
    setErrorMsg(null)
  }

  const handleUndo = () => {
    setHistory(prev => {
      if (!canUndoMakerHistory(prev)) return prev
      const next = undoMakerHistory(prev)
      setLivePorts(next.present)
      setSelectedIndices(sel => sel.filter(idx => idx < next.present.length))
      setPortWarning(null)
      return next
    })
  }

  const handleRedo = () => {
    setHistory(prev => {
      if (!canRedoMakerHistory(prev)) return prev
      const next = redoMakerHistory(prev)
      setLivePorts(next.present)
      setSelectedIndices(sel => sel.filter(idx => idx < next.present.length))
      setPortWarning(null)
      return next
    })
  }

  const handleDuplicateSelected = () => {
    const sourceIdx = selectedIndices[selectedIndices.length - 1]
    if (sourceIdx === undefined) return
    const res = duplicatePortOnSameEdge(livePorts, sourceIdx, baseSize)
    if (!res.ok) {
      setPortWarning(res.warning ?? '无法继续复制端口')
      return
    }
    setPortWarning(null)
    commitPorts(res.ports, [res.addedIndex])
  }

  const handleDistribute = (axis: 'horizontal' | 'vertical') => {
    if (selectedIndices.length < 3) return
    const next = distributeSelectedPorts(livePorts, selectedIndices, axis, baseSize)
    setPortWarning(null)
    commitPorts(next, selectedIndices)
  }

  const handleSelectTemplateKind = (nextKind: TemplateKind) => {
    setTemplateKind(nextKind)
    if (!portsCustomized) {
      const meta = SYMBOL_TEMPLATE_KINDS.find(k => k.kind === nextKind)
      if (meta) {
        const presetPorts = generatePortLayoutPreset(meta.defaultPortLayout)
        commitPorts(presetPorts, presetPorts.length > 0 ? [0] : [], false)
      }
    }
  }

  const requestClose = () => {
    if (savingRef.current) return
    if (duplicatePrompt) {
      setDuplicatePrompt(null)
      return
    }
    if (isDirty && !confirmDiscard) {
      setConfirmDiscard(true)
      return
    }
    onClose()
  }

  const buildCandidateDef = (): CustomSymbolDef | null => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      setErrorMsg('请输入自定义图元名称（1 ~ 64 个字符）')
      return null
    }
    const extracted = extractCategoryFromName(trimmedName, category)
    const finalName = extracted.displayName.slice(0, MAX_SYMBOL_NAME_LENGTH)
    const finalCategory =
      normalizeSymbolCategory(extracted.category) || '我的图元'

    const existingIds = new Set(listCustomSymbols().map(s => s.id))
    const templateField: SymbolTemplateSpec | undefined = useTemplateMode
      ? {
          kind: templateKind,
          ...(templateLabel.trim()
            ? { label: templateLabel.trim().slice(0, MAX_TEMPLATE_LABEL_LENGTH) }
            : {}),
          strokeColor,
          fillColor
        }
      : undefined

    const rawCandidate: CustomSymbolDef = {
      id: editingId ?? createCustomSymbolId(existingIds),
      name: finalName,
      category: finalCategory,
      keywords: parseKeywordsInput(keywordsText),
      baseSize,
      svgSrc: activeSvgSrc,
      ports: livePorts.map(p => ({
        rx: p.rx,
        ry: p.ry,
        ...(p.name?.trim() ? { name: p.name.trim() } : {}),
        ...(isPortDir(p.dir) ? { dir: p.dir } : {})
      })),
      ...(templateField ? { template: templateField } : {}),
      updatedAt: Date.now()
    }

    try {
      return validateCustomSymbolDef(rawCandidate)
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : '自定义图元校验未通过')
      return null
    }
  }

  const executeSave = (strategy?: SymbolConflictStrategy, explicitCandidate?: CustomSymbolDef) => {
    if (savingRef.current) return
    savingRef.current = true
    setErrorMsg(null)

    const candidate = explicitCandidate ?? buildCandidateDef()
    if (!candidate) {
      savingRef.current = false
      return
    }

    const result = upsertCustomSymbol(candidate, { editingId, strategy })
    if (!result.ok) {
      savingRef.current = false
      if (result.code === 'DUPLICATE_NAME' && !strategy) {
        const otherNames = listCustomSymbols()
          .filter(s => s.id !== editingId)
          .map(s => s.name)
        setDuplicatePrompt({
          candidate,
          suggestedName: allocateUniqueSymbolName(candidate.name, otherNames)
        })
        return
      }
      setErrorMsg(result.message)
      return
    }

    setDuplicatePrompt(null)
    const actionLabel =
      result.action === 'updated'
        ? `已更新自定义图元「${result.symbol.name}」`
        : result.action === 'overwritten'
          ? `已覆盖图元模板「${result.symbol.name}」`
          : `已保存自定义图元「${result.symbol.name}」到我的图元`
    message.success({ key: 'custom-symbol-saved', content: actionLabel, duration: 2.2 })
    onSaved?.(result.symbol)
    onClose()
  }

  // 三级焦点隔离（弹窗根容器单点 onKeyDown，严禁无条件全局 window 监听）
  const handleMakerKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return

    const target = event.target as HTMLElement | null
    const inEditable = Boolean(
      target?.closest('input, textarea, select, [contenteditable="true"], .ant-select')
    )

    // 一级豁免：表单编辑控件内除图元名 Enter 快捷提交外，其余按键（Space/Backspace/Arrows/Cmd+Z）100% 原生放行
    if (inEditable) {
      if (
        target?.id === 'dx-sym-name-input' &&
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault()
        event.stopPropagation()
        executeSave()
      }
      return
    }

    // 三级组合键拦截（非输入态下局部 Undo/Redo/复制/全选，绝不穿透主画布）
    const mod = event.metaKey || event.ctrlKey
    const lowerKey = event.key.toLowerCase()
    if (mod && !event.altKey && lowerKey === 'z') {
      event.preventDefault()
      event.stopPropagation()
      if (event.shiftKey) handleRedo()
      else handleUndo()
      return
    }
    if (mod && !event.altKey && !event.shiftKey && lowerKey === 'y') {
      event.preventDefault()
      event.stopPropagation()
      handleRedo()
      return
    }
    if (
      (mod && !event.altKey && !event.shiftKey && lowerKey === 'd') ||
      (!mod && !event.altKey && !event.shiftKey && event.key === 'Insert')
    ) {
      event.preventDefault()
      event.stopPropagation()
      handleDuplicateSelected()
      return
    }
    if (mod && !event.altKey && !event.shiftKey && lowerKey === 'a') {
      event.preventDefault()
      event.stopPropagation()
      setSelectedIndices(livePorts.map((_, idx) => idx))
      return
    }

    // 二级舞台作用域：焦点在普通按钮/选项卡片上时不抢占 Space/Enter
    const activeEl = document.activeElement as HTMLElement | null
    const onActionBtn = Boolean(
      activeEl &&
        activeEl.closest('button') &&
        !activeEl.classList.contains('dx-sym-port-pin')
    )
    if (onActionBtn) return

    const inStageOrBackdrop = Boolean(
      !activeEl ||
        activeEl === document.body ||
        activeEl === makerRootRef.current ||
        activeEl.closest('[data-testid="symbol-maker-stage"]') ||
        activeEl.classList.contains('ant-modal-wrap')
    )
    if (!inStageOrBackdrop) return

    if (event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      if (hoverGhost) {
        const base = hoverDirOverride ?? hoverGhost.autoDir
        const nextDir = CYCLE_DIRS[(CYCLE_DIRS.indexOf(base) + 1) % CYCLE_DIRS.length]
        setHoverDirOverride(nextDir)
      } else if (selectedIndices.length > 0) {
        const nextPorts = livePorts.map((p, idx) => {
          if (!selectedIndices.includes(idx)) return p
          const cur = p.dir ?? 'up'
          const nextDir = CYCLE_DIRS[(CYCLE_DIRS.indexOf(cur) + 1) % CYCLE_DIRS.length]
          return { ...p, dir: nextDir }
        })
        commitPorts(nextPorts, selectedIndices)
      }
      return
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (selectedIndices.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        const delSet = new Set(selectedIndices)
        const nextPorts = livePorts.filter((_, idx) => !delSet.has(idx))
        commitPorts(nextPorts, nextPorts.length > 0 ? [Math.min(selectedIndices[0], nextPorts.length - 1)] : [])
      }
      return
    }

    if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown'
    ) {
      if (selectedIndices.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        const step = event.shiftKey ? 5 : 1
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
        const nudged = nudgeSelectedPorts(livePorts, selectedIndices, dx, dy, baseSize)
        commitPorts(nudged, selectedIndices)
      }
    }
  }

  const stripNotice =
    request.mode === 'create' || request.mode === 'selection' ? request.stripNotice : undefined

  const modalTitle =
    request.mode === 'edit'
      ? `编辑自定义图元 · ${request.symbol.name}`
      : useTemplateMode
        ? '从模板新建自定义图元'
        : '从画布选区制作自定义图元'

  return (
    <Modal
      title={modalTitle}
      open
      centered
      width={880}
      footer={null}
      maskClosable={false}
      transitionName=""
      maskTransitionName=""
      className="dx-symbol-maker-modal dx-sym-modal"
      onCancel={requestClose}
    >
      <div
        ref={makerRootRef}
        tabIndex={-1}
        className="dx-sym-maker"
        onKeyDown={handleMakerKeyDown}
      >
        <div className="dx-sym-scroll-body">
        {stripNotice && (
          <div className="dx-sym-banner is-info" role="status" data-testid="symbol-strip-notice">
            <span>{stripNotice}</span>
          </div>
        )}

        {request.mode === 'edit' && (
          <div className="dx-sym-banner is-info" role="status">
            <span>仅更新个人图元库模板定义；当前图纸及历史工程中已放置的旧实例保持不变。</span>
            {!useTemplateMode && (
              <button
                type="button"
                className="dx-sym-switch-link"
                onClick={() => setUseTemplateMode(true)}
              >
                改为模板底图
              </button>
            )}
          </div>
        )}

        {confirmDiscard && (
          <div className="dx-sym-banner is-warn" role="alert">
            <div className="dx-sym-conflict-card">
              <strong>当前自定义图元有未保存的改动</strong>
              <p>放弃修改后将直接关闭弹窗，原画布选区与图形不会发生任何改变。</p>
              <div className="dx-sym-banner-actions">
                <Button size="small" onClick={() => setConfirmDiscard(false)}>
                  继续编辑
                </Button>
                <Button size="small" danger onClick={onClose}>
                  放弃修改
                </Button>
              </div>
            </div>
          </div>
        )}

        {duplicatePrompt && (
          <div className="dx-sym-banner is-warn" role="alert" data-testid="symbol-duplicate-prompt">
            <div className="dx-sym-conflict-card">
              <strong>本地图元库已存在同名图元「{duplicatePrompt.candidate.name}」</strong>
              <p>请选择另存为新图元或覆盖原模板（覆盖仅影响今后新拖出的图元，不影响已放置实例）：</p>
              <div className="dx-sym-banner-actions">
                <Button
                  size="small"
                  type="primary"
                  aria-label="另存为新图元"
                  onClick={() => executeSave('keepBoth', duplicatePrompt.candidate)}
                >
                  另存为新图元（{duplicatePrompt.suggestedName}）
                </Button>
                <Button
                  size="small"
                  danger
                  aria-label="覆盖原模板"
                  onClick={() => executeSave('overwrite', duplicatePrompt.candidate)}
                >
                  覆盖原模板（仅影响新拖出的图元）
                </Button>
                <Button size="small" onClick={() => setDuplicatePrompt(null)}>
                  返回修改名称
                </Button>
              </div>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="dx-sym-banner is-error" role="alert">
            <span>{errorMsg}</span>
          </div>
        )}

        {/* 顶部核心元数据：名称（支持 分类/名称）与分类 */}
        <div className="dx-sym-top-meta">
          <div className="dx-sym-field">
            <label htmlFor="dx-sym-name-input">图元名称 *（支持 分类/名称）</label>
            <Input
              ref={nameInputRef}
              id="dx-sym-name-input"
              aria-label="图元名称"
              size="small"
              maxLength={MAX_SYMBOL_NAME_LENGTH}
              placeholder="例如：阀门/电动调节阀 或 QF-01"
              value={name}
              onChange={e => {
                setName(e.target.value)
                setErrorMsg(null)
                setDuplicatePrompt(null)
              }}
            />
          </div>

          <div className="dx-sym-field">
            <label htmlFor="dx-sym-category-input">所属分类（支持两级 / 分组）</label>
            <Input
              id="dx-sym-category-input"
              aria-label="图元分类"
              size="small"
              list="dx-sym-category-datalist"
              maxLength={MAX_SYMBOL_CATEGORY_LENGTH}
              placeholder="例如：阀门/电动阀"
              value={category}
              onChange={e => setCategory(e.target.value)}
            />
            <datalist id="dx-sym-category-datalist">
              {existingCategories.map(cat => (
                <option key={cat} value={cat} />
              ))}
            </datalist>
          </div>

          {!useTemplateMode && (
            <div className="dx-sym-field">
              <label htmlFor="dx-sym-keywords-input">检索关键词（可选）</label>
              <Input
                id="dx-sym-keywords-input"
                aria-label="检索关键词"
                size="small"
                placeholder="例如：MVALVE 电动阀"
                value={keywordsText}
                onChange={e => setKeywordsText(e.target.value)}
              />
            </div>
          )}
        </div>

        <div className="dx-sym-maker-grid">
          <div className="dx-sym-preview-col">
            <div className="dx-sym-col-head">
              <strong>{useTemplateMode ? '工业模板与交互舞台' : '归一化烘焙外观与端口舞台'}</strong>
              <span>
                {round3(baseSize[0])} × {round3(baseSize[1])} px · {svgKb} KB
              </span>
            </div>

            {useTemplateMode && (
              <div className="dx-sym-template-controls" data-testid="symbol-template-controls">
                <div className="dx-sym-tpl-kinds" role="group" aria-label="工业底板选择">
                  {SYMBOL_TEMPLATE_KINDS.map(item => (
                    <button
                      key={item.kind}
                      type="button"
                      aria-label={`底板 ${item.label}`}
                      aria-pressed={templateKind === item.kind}
                      title={item.description}
                      className={`dx-sym-kind-tile${templateKind === item.kind ? ' is-active' : ''}`}
                      onClick={() => handleSelectTemplateKind(item.kind)}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        {renderTemplateMiniIcon(item.kind)}
                      </svg>
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>

                <div className="dx-sym-tpl-row">
                  <div className="dx-sym-tpl-label-field">
                    <label htmlFor="dx-sym-tpl-label">中心标注</label>
                    <Input
                      id="dx-sym-tpl-label"
                      aria-label="中心标注文字"
                      size="small"
                      maxLength={MAX_TEMPLATE_LABEL_LENGTH}
                      placeholder="≤16 字，如 HV-01"
                      value={templateLabel}
                      onChange={e => setTemplateLabel(e.target.value)}
                    />
                  </div>

                  <div className="dx-sym-tpl-colors" role="group" aria-label="宋韵主色调预设">
                    {SYMBOL_COLOR_PRESETS.map(preset => (
                      <button
                        key={preset.id}
                        type="button"
                        aria-label={`主色调 ${preset.label}`}
                        aria-pressed={strokeColor.toUpperCase() === preset.strokeColor.toUpperCase()}
                        title={`${preset.label} (${preset.strokeColor})`}
                        className={`dx-sym-color-dot${strokeColor.toUpperCase() === preset.strokeColor.toUpperCase() ? ' is-active' : ''}`}
                        style={{ backgroundColor: preset.strokeColor }}
                        onClick={() => setStrokeColor(preset.strokeColor)}
                      />
                    ))}
                  </div>

                  <div className="dx-sym-tpl-sizes" role="group" aria-label="尺寸比例预设">
                    {SYMBOL_SIZE_PRESETS.map(sz => (
                      <button
                        key={sz.id}
                        type="button"
                        aria-label={`尺寸 ${sz.label}`}
                        aria-pressed={activeSizePreset === sz.id}
                        className={`dx-sym-size-pill${activeSizePreset === sz.id ? ' is-active' : ''}`}
                        onClick={() => setBaseSize([sz.width, sz.height])}
                      >
                        {sz.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <SymbolPreviewStage
              svgSrc={activeSvgSrc}
              baseSize={baseSize}
              ports={livePorts}
              selectedIndices={selectedIndices}
              hoverDirOverride={hoverDirOverride}
              canUndo={canUndoMakerHistory(history)}
              canRedo={canRedoMakerHistory(history)}
              onHoverGhostChange={ghost => {
                setHoverGhost(ghost)
                if (!ghost) setHoverDirOverride(null)
              }}
              onSelectIndices={setSelectedIndices}
              onPreviewPorts={setLivePorts}
              onCommitPorts={(next, sel) => commitPorts(next, sel)}
              onWarning={setPortWarning}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onDuplicateSelected={handleDuplicateSelected}
              onDistribute={handleDistribute}
              onClearPorts={() => {
                setPortWarning(null)
                commitPorts([], [])
              }}
            />
          </div>

          <div className="dx-sym-config-col">
            <PortTable
              ports={livePorts}
              baseSize={baseSize}
              selectedIndices={selectedIndices}
              portWarning={portWarning}
              onSelectIndices={setSelectedIndices}
              onCommitPorts={(next, sel) => commitPorts(next, sel)}
              onWarning={setPortWarning}
            />
          </div>
        </div>
        </div>

        <div className="dx-sym-footer">
          <span className="dx-sym-footer-meta">
            纯矢量自包含 SVG · 双主题高对比度自适应 · 随工程 100% 离线携带
          </span>
          <div className="dx-sym-footer-btns">
            <Button onClick={requestClose}>取消</Button>
            <Button
              type="primary"
              aria-label="保存自定义图元"
              onClick={() => executeSave()}
            >
              {request.mode === 'edit' ? '保存修改' : '保存到我的图元'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
