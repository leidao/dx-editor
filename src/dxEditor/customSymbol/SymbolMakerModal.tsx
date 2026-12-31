import { useEffect, useMemo, useRef, useState } from 'react'
import { App as AntApp, AutoComplete, Button, Input, Modal, type InputRef } from 'antd'
import { UploadOutlined } from '@ant-design/icons'
import { encodeSvgDataUri } from './bakeSvg'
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
  undoMakerHistory,
  type QuarterTurns
} from './portOps'
import {
  DEFAULT_ENGINEERING_STROKE,
  MAX_EXTERNAL_SVG_RAW_BYTES,
  restylePureVectorSvg,
  sanitizeExternalSvg
} from './svgImportSanitizer'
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
      mode: 'fork'
      sourceSymbol: CustomSymbolDef
      defaultName: string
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

type CreateSourceTab = 'template' | 'svg'

const CYCLE_DIRS: readonly PortDir[] = ['up', 'right', 'down', 'left']

const SVG_IMPORT_PLACEHOLDER_SRC = encodeSvgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">' +
    '<rect x="6" y="6" width="84" height="84" rx="6" data-fill-role="surface" fill="#FBF9F4" stroke="#254F82" stroke-width="1.8" stroke-dasharray="5 4"/>' +
    '<path d="M48 30V62M36 42L48 30L60 42M30 66H66" fill="none" stroke="#254F82" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>'
)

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
  const svgFileInputRef = useRef<HTMLInputElement>(null)
  const savingRef = useRef(false)

  const editingId = request.mode === 'edit' ? request.symbol.id : undefined
  const isCreateEntry = request.mode === 'template'
  const isForkEntry = request.mode === 'fork'
  const initiallyTemplate =
    request.mode === 'template' ||
    (request.mode === 'edit' && Boolean(request.symbol.template))

  const [useTemplateMode, setUseTemplateMode] = useState<boolean>(initiallyTemplate)
  const [createTab, setCreateTab] = useState<CreateSourceTab>('template')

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

  // 外部导入 SVG 与内置图元定制（fork）专用状态
  const [svgCodeInput, setSvgCodeInput] = useState('')
  const [importedRawText, setImportedRawText] = useState('')
  const [importedCleanBaseSrc, setImportedCleanBaseSrc] = useState<string | null>(null)
  const [adaptDualTheme, setAdaptDualTheme] = useState(true)
  const [svgImportWarnings, setSvgImportWarnings] = useState<string[]>([])
  const [svgWarningsExpanded, setSvgWarningsExpanded] = useState(false)
  const [svgImportError, setSvgImportError] = useState<string | null>(null)
  const [svgDropHover, setSvgDropHover] = useState(false)

  const [vectorOverrideColor, setVectorOverrideColor] = useState<string | null>(null)
  const [vectorBadgeLabel, setVectorBadgeLabel] = useState('')

  // 试拉连线与旋转 90° 预览纯瞬态沙箱状态（永不入库）
  const [quarterTurns, setQuarterTurns] = useState<QuarterTurns>(0)
  const [wireTestMode, setWireTestMode] = useState(false)
  const sandboxLocked = wireTestMode || quarterTurns !== 0

  const initialBaseSize = useMemo<[number, number]>(() => {
    if (request.mode === 'edit') return request.symbol.baseSize
    if (request.mode === 'fork') return request.sourceSymbol.baseSize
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
    if (request.mode === 'fork') {
      return request.sourceSymbol.ports.map(p => ({ ...p }))
    }
    if (request.mode === 'template') {
      return generatePortLayoutPreset('lr2')
    }
    return buildSmartDefaultPorts(request.baseSize)
  }, [request])

  const [history, setHistory] = useState(() => createMakerHistory<CustomSymbolPort[]>(initialPorts))
  const [livePorts, setLivePorts] = useState<CustomSymbolPort[]>(initialPorts)
  const [portsCustomized, setPortsCustomized] = useState<boolean>(
    request.mode === 'edit' || request.mode === 'fork'
  )
  const [selectedIndices, setSelectedIndices] = useState<number[]>(
    initialPorts.length > 0 ? [0] : []
  )
  const [hoverGhost, setHoverGhost] = useState<HoverGhostState | null>(null)
  const [hoverDirOverride, setHoverDirOverride] = useState<PortDir | null>(null)

  const initialName = request.mode === 'edit' ? request.symbol.name : request.defaultName
  const initialCategory =
    request.mode === 'edit' ? request.symbol.category || '我的图元' : '我的图元'
  const initialKeywords =
    request.mode === 'edit'
      ? request.symbol.keywords.join(', ')
      : request.mode === 'fork'
        ? request.sourceSymbol.keywords.join(', ')
        : ''

  const [name, setName] = useState(initialName)
  const [category, setCategory] = useState(initialCategory)
  const [categoryFiltering, setCategoryFiltering] = useState(false)
  const [keywordsText, setKeywordsText] = useState(initialKeywords)
  const [portWarning, setPortWarning] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    candidate: CustomSymbolDef
    suggestedName: string
  } | null>(null)

  const resetSandbox = () => {
    setWireTestMode(false)
    setQuarterTurns(0)
  }

  // 新建态与内置定制态自动聚焦并全选默认图元名称，支持 Enter 1 秒入库
  useEffect(() => {
    if (request.mode === 'edit') return
    const timer = requestAnimationFrame(() => {
      nameInputRef.current?.focus({ cursor: 'all' })
      nameInputRef.current?.select?.()
    })
    return () => cancelAnimationFrame(timer)
  }, [request.mode])

  const isSvgImportActive = isCreateEntry && createTab === 'svg'

  const activeSvgSrc = useMemo(() => {
    if (isSvgImportActive) {
      if (!importedCleanBaseSrc) return SVG_IMPORT_PLACEHOLDER_SRC
      if (!vectorOverrideColor && !vectorBadgeLabel.trim()) return importedCleanBaseSrc
      return restylePureVectorSvg(importedCleanBaseSrc, {
        ...(vectorOverrideColor ? { strokeColor: vectorOverrideColor } : {}),
        ...(vectorBadgeLabel.trim() ? { badgeLabel: vectorBadgeLabel.trim() } : {})
      })
    }

    if (request.mode === 'fork') {
      const baseSrc = request.sourceSymbol.svgSrc
      if (!vectorOverrideColor && !vectorBadgeLabel.trim()) return baseSrc
      return restylePureVectorSvg(baseSrc, {
        ...(vectorOverrideColor ? { strokeColor: vectorOverrideColor } : {}),
        ...(vectorBadgeLabel.trim() ? { badgeLabel: vectorBadgeLabel.trim() } : {})
      })
    }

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
  }, [
    baseSize,
    fillColor,
    importedCleanBaseSrc,
    initialTemplateSpec,
    isSvgImportActive,
    request,
    strokeColor,
    templateKind,
    templateLabel,
    useTemplateMode,
    vectorBadgeLabel,
    vectorOverrideColor
  ])

  const existingCategories = useMemo(() => {
    const cats = new Set<string>(['我的图元'])
    for (const sym of listCustomSymbols()) {
      if (sym.category.trim()) cats.add(sym.category.trim())
    }
    return Array.from(cats)
  }, [])

  const categoryOptions = useMemo(
    () => existingCategories.map(cat => ({ value: cat, label: cat })),
    [existingCategories]
  )

  const initialSnapshot = useMemo(
    () =>
      JSON.stringify({
        useTemplateMode: initiallyTemplate,
        createTab: 'template',
        templateKind: initialTemplateSpec.kind,
        templateLabel: initialTemplateSpec.label ?? '',
        strokeColor: initialTemplateSpec.strokeColor,
        importedCleanBaseSrc: null,
        vectorOverrideColor: null,
        vectorBadgeLabel: '',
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
    createTab,
    templateKind,
    templateLabel,
    strokeColor,
    importedCleanBaseSrc,
    vectorOverrideColor,
    vectorBadgeLabel,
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

  const applyExternalSvgSource = (
    rawSvgText: string,
    nextAdapt: boolean,
    options: { suggestedName?: string; preserveCurrentPorts?: boolean } = {}
  ) => {
    const trimmed = rawSvgText.trim()
    if (!trimmed) {
      setSvgImportError(null)
      setSvgImportWarnings([])
      setSvgWarningsExpanded(false)
      return
    }
    try {
      const sanitized = sanitizeExternalSvg(trimmed, { adaptDualTheme: nextAdapt })
      resetSandbox()
      setImportedRawText(trimmed)
      setImportedCleanBaseSrc(sanitized.svgSrc)
      setSvgImportWarnings(sanitized.warnings)
      setSvgWarningsExpanded(false)
      setSvgImportError(null)
      setErrorMsg(null)
      setBaseSize(sanitized.baseSize)

      if (options.suggestedName && /^自定义图元 \d+$/.test(name.trim())) {
        setName(options.suggestedName.slice(0, MAX_SYMBOL_NAME_LENGTH))
      }

      if (!options.preserveCurrentPorts && !portsCustomized) {
        const nextPorts =
          sanitized.extractedPorts.length > 0
            ? sanitized.extractedPorts
            : buildSmartDefaultPorts(sanitized.baseSize)
        setHistory(createMakerHistory(nextPorts))
        setLivePorts(nextPorts)
        setSelectedIndices(nextPorts.length > 0 ? [0] : [])
      }
    } catch (err) {
      setSvgImportError(err instanceof Error ? err.message : 'SVG 净化未通过，请检查文件内容')
    }
  }

  const handleSvgFileSelected = async (file: File) => {
    if (file.size > MAX_EXTERNAL_SVG_RAW_BYTES) {
      setSvgImportError(
        `导入的 SVG 文件（${(file.size / 1024).toFixed(1)} KB）超过 ${MAX_EXTERNAL_SVG_RAW_BYTES / 1024} KB 上限，请先精简矢量路径`
      )
      return
    }
    try {
      const rawText = await file.text()
      const baseFileName = file.name.replace(/\.svg$/i, '').trim()
      setCreateTab('svg')
      setSvgCodeInput(rawText)
      setPortsCustomized(false)
      applyExternalSvgSource(rawText, adaptDualTheme, {
        suggestedName: baseFileName || undefined
      })
    } catch {
      setSvgImportError('读取 SVG 文件失败，请重试')
    }
  }

  const handleSwitchCreateTab = (nextTab: CreateSourceTab) => {
    if (nextTab === createTab) return
    resetSandbox()
    setErrorMsg(null)
    setCreateTab(nextTab)
    if (nextTab === 'template' && !portsCustomized) {
      const meta = SYMBOL_TEMPLATE_KINDS.find(k => k.kind === templateKind)
      if (meta) {
        const presetPorts = generatePortLayoutPreset(meta.defaultPortLayout)
        setBaseSize([96, 96])
        setHistory(createMakerHistory(presetPorts))
        setLivePorts(presetPorts)
        setSelectedIndices(presetPorts.length > 0 ? [0] : [])
      }
    } else if (nextTab === 'svg' && importedCleanBaseSrc && importedRawText) {
      applyExternalSvgSource(importedRawText, adaptDualTheme, { preserveCurrentPorts: true })
    }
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
    if (sandboxLocked) return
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
    if (sandboxLocked || selectedIndices.length < 3) return
    const next = distributeSelectedPorts(livePorts, selectedIndices, axis, baseSize)
    setPortWarning(null)
    commitPorts(next, selectedIndices)
  }

  const handleSelectTemplateKind = (nextKind: TemplateKind) => {
    resetSandbox()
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
    if (isSvgImportActive && !importedCleanBaseSrc) {
      setErrorMsg('请先选择 .svg 文件或粘贴有效的 <svg> 矢量代码')
      return null
    }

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
    const shouldSaveTemplateMeta = useTemplateMode && !isSvgImportActive && !isForkEntry
    const templateField: SymbolTemplateSpec | undefined = shouldSaveTemplateMeta
      ? {
          kind: templateKind,
          ...(templateLabel.trim()
            ? { label: templateLabel.trim().slice(0, MAX_TEMPLATE_LABEL_LENGTH) }
            : {}),
          strokeColor,
          fillColor
        }
      : undefined

    // 始终以 0° 标准基准的 baseSize、activeSvgSrc 与 livePorts 入库，绝不带入瞬态旋转或测试线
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
    resetSandbox()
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

  // 非文本输入控件焦点下支持直接 Cmd/Ctrl+V 粘贴 <svg>...</svg> 源码
  const handleMakerPaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable="true"], .ant-select')) return
    if (!isCreateEntry) return
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (!/<svg[\s>]/i.test(text)) return
    event.preventDefault()
    event.stopPropagation()
    setCreateTab('svg')
    setSvgCodeInput(text)
    applyExternalSvgSource(text, adaptDualTheme)
  }

  // 三级焦点隔离（弹窗根容器单点 onKeyDown，严禁无条件全局 window 监听）
  const handleMakerKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return

    const target = event.target as HTMLElement | null
    const inEditable = Boolean(
      target?.closest('input, textarea, select, [contenteditable="true"], .ant-select')
    )

    // 开启试拉连线或旋转预览态时按 Esc：优先清线退出预览归零 0°，不直接关闭弹窗
    if (!inEditable && event.key === 'Escape' && sandboxLocked) {
      event.preventDefault()
      event.stopPropagation()
      resetSandbox()
      return
    }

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

    if (sandboxLocked) return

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
      : request.mode === 'fork'
        ? `定制内置图元 · ${request.sourceSymbol.name}`
        : isSvgImportActive
          ? '导入外部 SVG 新建自定义图元'
          : useTemplateMode
            ? '从模板新建自定义图元'
            : '从画布选区制作自定义图元'

  const renderVectorRestyleRow = (showOriginalDefaultLabel: string) => (
    <div className="dx-sym-restyle-row" data-testid="vector-restyle-controls">
      <div className="dx-sym-tpl-label-field">
        <label htmlFor="dx-sym-vector-badge">位号标注</label>
        <Input
          id="dx-sym-vector-badge"
          aria-label="定制位号文字"
          size="small"
          maxLength={MAX_TEMPLATE_LABEL_LENGTH}
          placeholder="≤16 字，如 P-101"
          value={vectorBadgeLabel}
          onChange={e => setVectorBadgeLabel(e.target.value)}
        />
      </div>

      <div className="dx-sym-tpl-colors" role="group" aria-label="纯矢量主色调定制">
        <button
          type="button"
          aria-label={`主色调 ${showOriginalDefaultLabel}`}
          aria-pressed={vectorOverrideColor === null}
          title={showOriginalDefaultLabel}
          className={`dx-sym-color-reset${vectorOverrideColor === null ? ' is-active' : ''}`}
          onClick={() => setVectorOverrideColor(null)}
        >
          {isForkEntry ? (
            <span
              className="dx-sym-color-swatch"
              style={{ backgroundColor: DEFAULT_ENGINEERING_STROKE }}
            />
          ) : null}
          <span>{isForkEntry ? '工程蓝' : '原色'}</span>
        </button>

        {SYMBOL_COLOR_PRESETS.map(preset => {
          const active =
            vectorOverrideColor?.toUpperCase() === preset.strokeColor.toUpperCase()
          return (
            <button
              key={preset.id}
              type="button"
              aria-label={`主色调 ${preset.label}`}
              aria-pressed={active}
              title={`${preset.label} (${preset.strokeColor})`}
              className={`dx-sym-color-dot${active ? ' is-active' : ''}`}
              style={{ backgroundColor: preset.strokeColor }}
              onClick={() => setVectorOverrideColor(preset.strokeColor)}
            />
          )
        })}
      </div>
    </div>
  )

  return (
    <Modal
      title={modalTitle}
      open
      centered
      width={880}
      footer={null}
      maskClosable={false}
      keyboard={!sandboxLocked}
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
        onPaste={handleMakerPaste}
      >
        <div className="dx-sym-scroll-body">
          {stripNotice && (
            <div className="dx-sym-banner is-info" role="status" data-testid="symbol-strip-notice">
              <span>{stripNotice}</span>
            </div>
          )}

          {request.mode === 'fork' && (
            <div className="dx-sym-banner is-info" role="status" data-testid="symbol-fork-notice">
              <span>
                已克隆内置纯矢量图元「{request.sourceSymbol.name}」及 {request.sourceSymbol.ports.length} 个接线端口；保存后将存入「我的图元」，原内置库保持只读不变。
              </span>
            </div>
          )}

          {request.mode === 'edit' && (
            <div className="dx-sym-banner is-info" role="status">
              <span>仅更新个人图元库模板定义；当前图纸及历史工程中已放置的旧实例保持不变。</span>
              {!useTemplateMode && (
                <button
                  type="button"
                  className="dx-sym-switch-link"
                  onClick={() => {
                    resetSandbox()
                    setUseTemplateMode(true)
                  }}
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
              <AutoComplete
                id="dx-sym-category-input"
                className="dx-sym-category-select"
                popupMatchSelectWidth={false}
                maxLength={MAX_SYMBOL_CATEGORY_LENGTH}
                options={categoryOptions}
                value={category}
                filterOption={(inputValue, option) =>
                  !categoryFiltering ||
                  String(option?.value ?? '')
                    .toLowerCase()
                    .includes(inputValue.trim().toLowerCase())
                }
                onFocus={() => setCategoryFiltering(false)}
                onBlur={() => setCategoryFiltering(false)}
                onSelect={() => setCategoryFiltering(false)}
                onSearch={() => setCategoryFiltering(true)}
                onChange={val => setCategory(val.slice(0, MAX_SYMBOL_CATEGORY_LENGTH))}
              >
                <Input
                  type="text"
                  aria-label="图元分类"
                  size="small"
                  placeholder="例如：阀门/电动阀"
                />
              </AutoComplete>
            </div>

            {(!useTemplateMode || isSvgImportActive || isForkEntry) && (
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
                {isCreateEntry ? (
                  <div
                    className="dx-sym-seg-toggle is-mode-switch"
                    role="tablist"
                    aria-label="新建图元来源切换"
                    data-testid="maker-source-tabs"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={createTab === 'template'}
                      className={createTab === 'template' ? 'is-active' : ''}
                      onClick={() => handleSwitchCreateTab('template')}
                    >
                      模板新建
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={createTab === 'svg'}
                      className={createTab === 'svg' ? 'is-active' : ''}
                      onClick={() => handleSwitchCreateTab('svg')}
                    >
                      导入 SVG
                    </button>
                  </div>
                ) : (
                  <strong>
                    {isForkEntry
                      ? '内置纯矢量外观定制与端口舞台'
                      : useTemplateMode
                        ? '工业模板与交互舞台'
                        : '归一化烘焙外观与端口舞台'}
                  </strong>
                )}
                <span>
                  {round3(baseSize[0])} × {round3(baseSize[1])} px · {svgKb} KB
                </span>
              </div>

              {/* 模式 A：工业标准 8 底板模板控制区 */}
              {useTemplateMode && !isSvgImportActive && !isForkEntry && (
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

              {/* 模式 B：外部 SVG 净化导入控制区（紧凑三合一，不拉高弹窗） */}
              {isSvgImportActive && (
                <div
                  className={`dx-sym-svg-import-box${svgDropHover ? ' is-drag-over' : ''}`}
                  data-testid="svg-import-panel"
                  onDragOver={e => {
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'copy'
                    if (!svgDropHover) setSvgDropHover(true)
                  }}
                  onDragLeave={() => {
                    if (svgDropHover) setSvgDropHover(false)
                  }}
                  onDrop={e => {
                    e.preventDefault()
                    setSvgDropHover(false)
                    const file = e.dataTransfer.files?.[0]
                    if (file) void handleSvgFileSelected(file)
                  }}
                >
                  <input
                    ref={svgFileInputRef}
                    type="file"
                    accept=".svg,image/svg+xml"
                    data-testid="svg-import-file-input"
                    hidden
                    onChange={e => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) void handleSvgFileSelected(file)
                    }}
                  />

                  <div className="dx-sym-svg-import-top">
                    <button
                      type="button"
                      className="dx-sym-svg-pick-btn"
                      aria-label="选择 SVG 文件"
                      onClick={() => svgFileInputRef.current?.click()}
                    >
                      <UploadOutlined />
                      <span>选择或拖入 .svg（≤256KB）</span>
                    </button>

                    <label
                      className="dx-sym-dual-check"
                      title="自动将纯黑/无色图标归一为工程深蓝并为浅色壳体补齐夜间自适应标记"
                    >
                      <input
                        type="checkbox"
                        aria-label="双主题自适应"
                        checked={adaptDualTheme}
                        onChange={e => {
                          const nextVal = e.target.checked
                          setAdaptDualTheme(nextVal)
                          if (svgCodeInput.trim()) {
                            applyExternalSvgSource(svgCodeInput, nextVal, {
                              preserveCurrentPorts: true
                            })
                          }
                        }}
                      />
                      <span>双主题自适应</span>
                    </label>
                  </div>

                  <textarea
                    rows={2}
                    aria-label="粘贴 SVG 源码"
                    data-testid="svg-import-textarea"
                    className="dx-sym-svg-textarea"
                    placeholder="在此粘贴 <svg>...</svg> 源码（自动剥离脚本/外链并将渐变降级为高对比纯色）"
                    value={svgCodeInput}
                    onChange={e => {
                      const val = e.target.value
                      setSvgCodeInput(val)
                      applyExternalSvgSource(val, adaptDualTheme)
                    }}
                  />

                  {svgImportError && (
                    <div
                      className="dx-sym-import-msg is-error"
                      role="alert"
                      data-testid="svg-import-error"
                    >
                      {svgImportError}
                    </div>
                  )}

                  {!svgImportError && svgImportWarnings.length > 0 && (() => {
                    const collapsedLimit = 2
                    const hasMoreWarnings = svgImportWarnings.length > collapsedLimit
                    const visibleWarnings =
                      hasMoreWarnings && !svgWarningsExpanded
                        ? svgImportWarnings.slice(0, collapsedLimit)
                        : svgImportWarnings
                    return (
                      <div
                        className="dx-sym-import-msg is-warn"
                        role="status"
                        data-testid="svg-import-warnings"
                        title={svgImportWarnings.join('；')}
                      >
                        <strong>
                          已安全净化
                          {svgImportWarnings.length > 1
                            ? `（共处理 ${svgImportWarnings.length} 项）`
                            : ''}
                          ：
                        </strong>
                        <span>{visibleWarnings.join('；')}</span>
                        {hasMoreWarnings && (
                          <button
                            type="button"
                            className="dx-sym-import-toggle"
                            data-testid="svg-import-warnings-toggle"
                            aria-expanded={svgWarningsExpanded}
                            onClick={() => setSvgWarningsExpanded(prev => !prev)}
                          >
                            {svgWarningsExpanded
                              ? '收起'
                              : `展开全部 ${svgImportWarnings.length} 条`}
                          </button>
                        )}
                      </div>
                    )
                  })()}

                  {importedCleanBaseSrc && renderVectorRestyleRow('净化原色')}
                </div>
              )}

              {/* 模式 C：内置图元一键定制（fork）外观微调区 */}
              {isForkEntry && (
                <div className="dx-sym-template-controls" data-testid="symbol-fork-controls">
                  {renderVectorRestyleRow('工程深蓝 (#254F82)')}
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
                quarterTurns={quarterTurns}
                wireTestMode={wireTestMode}
                onRotateQuarter={() =>
                  setQuarterTurns(prev => (((prev + 1) % 4) as QuarterTurns))
                }
                onToggleWireTestMode={() => setWireTestMode(prev => !prev)}
                onResetSandbox={resetSandbox}
                onSvgFileDrop={
                  isCreateEntry
                    ? file => {
                        void handleSvgFileSelected(file)
                      }
                    : undefined
                }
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
                locked={sandboxLocked}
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
