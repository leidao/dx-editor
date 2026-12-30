import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { App as AntApp, Button, Input, Modal } from 'antd'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { resolveCanvasThemeProfile, rewriteSvgDataUri } from '@/dxEditor/canvasThemeAdapter'
import { getWorkbenchTheme, subscribeWorkbenchTheme } from '@/dxEditor/theme'
import {
  MAX_PORT_NAME_LENGTH,
  MAX_SYMBOL_CATEGORY_LENGTH,
  MAX_SYMBOL_KEYWORDS,
  MAX_SYMBOL_KEYWORD_LENGTH,
  MAX_SYMBOL_NAME_LENGTH,
  MAX_SYMBOL_PORTS,
  MIN_PORT_DISTANCE_PX,
  createCustomSymbolId,
  isPortDir,
  round3,
  utf8ByteLength,
  validateCustomSymbolDef,
  type CustomSymbolDef,
  type CustomSymbolPort,
  type PortDir
} from './schema'
import {
  allocateUniqueSymbolName,
  listCustomSymbols,
  upsertCustomSymbol,
  type SymbolConflictStrategy
} from './store'
import {
  allocateNextPortName,
  formatSelectionStripNotice,
  hasPortCollision,
  round4,
  snapPortOnPreview
} from './makerMath'
import './symbolMaker.scss'

export { allocateNextPortName, formatSelectionStripNotice, hasPortCollision, snapPortOnPreview }

export type SymbolMakerRequest =
  | {
      mode: 'create'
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

function parseKeywordsInput(raw: string): string[] {
  return raw
    .split(/[,，;；\s]+/)
    .map(item => item.trim())
    .filter(Boolean)
    .slice(0, MAX_SYMBOL_KEYWORDS)
    .map(item => item.slice(0, MAX_SYMBOL_KEYWORD_LENGTH))
}

function renderDirectionArrow(dir?: PortDir) {
  if (!dir) return null
  const pathByDir: Record<PortDir, string> = {
    up: 'M16 12 L16 2 M12.5 5.5 L16 2 L19.5 5.5',
    right: 'M20 16 L30 16 M26.5 12.5 L30 16 L26.5 19.5',
    down: 'M16 20 L16 30 M12.5 26.5 L16 30 L19.5 26.5',
    left: 'M12 16 L2 16 M5.5 12.5 L2 16 L5.5 19.5'
  }
  return (
    <svg className="dx-sym-port-arrow" viewBox="0 0 32 32" aria-hidden="true">
      <path
        d={pathByDir[dir]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export default function SymbolMakerModal({ request, onClose, onSaved }: SymbolMakerModalProps) {
  const { message } = AntApp.useApp()
  const theme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)

  const svgSrc = request.mode === 'edit' ? request.symbol.svgSrc : request.svgSrc
  const baseSize = request.mode === 'edit' ? request.symbol.baseSize : request.baseSize
  const editingId = request.mode === 'edit' ? request.symbol.id : undefined

  const initialName = request.mode === 'edit' ? request.symbol.name : request.defaultName
  const initialCategory = request.mode === 'edit' ? request.symbol.category || '我的图元' : '我的图元'
  const initialKeywords = request.mode === 'edit' ? request.symbol.keywords.join(', ') : ''
  const initialPorts = useMemo<CustomSymbolPort[]>(
    () => (request.mode === 'edit' ? request.symbol.ports.map(p => ({ ...p })) : []),
    [request]
  )

  const [name, setName] = useState(initialName)
  const [category, setCategory] = useState(initialCategory)
  const [keywordsText, setKeywordsText] = useState(initialKeywords)
  const [ports, setPorts] = useState<CustomSymbolPort[]>(initialPorts)
  const [selectedPort, setSelectedPort] = useState<number | null>(initialPorts.length > 0 ? 0 : null)
  const [activeSnapEdge, setActiveSnapEdge] = useState<PortDir | undefined>(undefined)
  const [portWarning, setPortWarning] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    candidate: CustomSymbolDef
    suggestedName: string
  } | null>(null)

  const savingRef = useRef(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const dragStateRef = useRef<{
    pointerId: number
    portIndex: number
    originPort: CustomSymbolPort
    moved: boolean
  } | null>(null)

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
        name: initialName,
        category: initialCategory,
        keywordsText: initialKeywords,
        ports: initialPorts
      }),
    [initialCategory, initialKeywords, initialName, initialPorts]
  )

  const currentSnapshot = JSON.stringify({ name, category, keywordsText, ports })
  const isDirty = currentSnapshot !== initialSnapshot

  const displaySize = useMemo<[number, number]>(() => {
    const [bw, bh] = baseSize
    const maxW = 280
    const maxH = 236
    const scale = Math.min(maxW / Math.max(1, bw), maxH / Math.max(1, bh), 3.2)
    return [Math.max(28, Math.round(bw * scale)), Math.max(28, Math.round(bh * scale))]
  }, [baseSize])

  const themedSvgSrc = useMemo(() => {
    const profile = resolveCanvasThemeProfile(undefined, theme, true)
    return rewriteSvgDataUri(svgSrc, profile)
  }, [svgSrc, theme])

  const svgKb = useMemo(() => (utf8ByteLength(svgSrc) / 1024).toFixed(1), [svgSrc])

  // 交互中断终态清理：blur / pointercancel / 组件卸载时复位拖拽态
  useEffect(() => {
    const clearDrag = () => {
      dragStateRef.current = null
      setActiveSnapEdge(undefined)
    }
    window.addEventListener('blur', clearDrag)
    return () => {
      window.removeEventListener('blur', clearDrag)
    }
  }, [])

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

  const handleStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('.dx-sym-port-pin')) return
    const box = boxRef.current
    if (!box) return
    const rect = box.getBoundingClientRect()
    // 允许在图形四周 14px 吸附带内点击直接落边
    const margin = 14
    if (
      event.clientX < rect.left - margin ||
      event.clientX > rect.right + margin ||
      event.clientY < rect.top - margin ||
      event.clientY > rect.bottom + margin
    ) {
      return
    }

    if (ports.length >= MAX_SYMBOL_PORTS) {
      setPortWarning(`单个自定义图元最多添加 ${MAX_SYMBOL_PORTS} 个端口`)
      return
    }

    const rxRaw = (event.clientX - rect.left) / Math.max(1, rect.width)
    const ryRaw = (event.clientY - rect.top) / Math.max(1, rect.height)
    const snapped = snapPortOnPreview(rxRaw, ryRaw, rect.width, rect.height, {
      altKey: event.altKey,
      snapThresholdPx: 8
    })

    if (hasPortCollision(ports, snapped, baseSize)) {
      setPortWarning(`两端口间距不能小于 ${MIN_PORT_DISTANCE_PX} px，请换个位置或微调已有端口`)
      return
    }

    const nextPort: CustomSymbolPort = {
      rx: snapped.rx,
      ry: snapped.ry,
      name: allocateNextPortName(ports),
      ...(snapped.snappedEdge ? { dir: snapped.snappedEdge } : {})
    }
    const nextPorts = [...ports, nextPort]
    setPorts(nextPorts)
    setSelectedPort(nextPorts.length - 1)
    setPortWarning(null)
    setErrorMsg(null)
    setDuplicatePrompt(null)
  }

  const handlePortPointerDown = (index: number, event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (event.button !== 0) return
    setSelectedPort(index)
    setPortWarning(null)
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragStateRef.current = {
      pointerId: event.pointerId,
      portIndex: index,
      originPort: { ...ports[index] },
      moved: false
    }
  }

  const handlePortPointerMove = (index: number, event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== event.pointerId || drag.portIndex !== index) return
    const box = boxRef.current
    if (!box) return
    const rect = box.getBoundingClientRect()
    const rxRaw = (event.clientX - rect.left) / Math.max(1, rect.width)
    const ryRaw = (event.clientY - rect.top) / Math.max(1, rect.height)
    const snapped = snapPortOnPreview(rxRaw, ryRaw, rect.width, rect.height, {
      altKey: event.altKey,
      snapThresholdPx: 8
    })
    setActiveSnapEdge(snapped.snappedEdge)

    if (hasPortCollision(ports, snapped, baseSize, index)) {
      setPortWarning(`两端口间距不能小于 ${MIN_PORT_DISTANCE_PX} px`)
      return
    }

    drag.moved = true
    setPortWarning(null)
    setPorts(prev =>
      prev.map((item, idx) => {
        if (idx !== index) return item
        return {
          ...item,
          rx: snapped.rx,
          ry: snapped.ry,
          dir: snapped.snappedEdge ?? (event.altKey ? item.dir : item.dir)
        }
      })
    )
  }

  const finishPortPointer = (event: React.PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (cancelled && drag.moved) {
      const restoreIdx = drag.portIndex
      const originPort = drag.originPort
      setPorts(prev => prev.map((p, idx) => (idx === restoreIdx ? originPort : p)))
    }
    dragStateRef.current = null
    setActiveSnapEdge(undefined)
  }

  const updatePortField = (index: number, patch: Partial<CustomSymbolPort>) => {
    setPorts(prev => {
      const current = prev[index]
      if (!current) return prev
      const candidate = { ...current, ...patch }
      if (
        (patch.rx !== undefined || patch.ry !== undefined) &&
        hasPortCollision(prev, candidate, baseSize, index)
      ) {
        setPortWarning(`两端口间距不能小于 ${MIN_PORT_DISTANCE_PX} px`)
        return prev
      }
      setPortWarning(null)
      setDuplicatePrompt(null)
      return prev.map((item, idx) => (idx === index ? candidate : item))
    })
  }

  const removePortAt = (index: number) => {
    setPorts(prev => prev.filter((_, idx) => idx !== index))
    setSelectedPort(prev => {
      if (prev === null) return null
      if (prev === index) return ports.length > 1 ? Math.max(0, index - 1) : null
      return prev > index ? prev - 1 : prev
    })
    setPortWarning(null)
    setDuplicatePrompt(null)
  }

  const addCenterPort = () => {
    if (ports.length >= MAX_SYMBOL_PORTS) {
      setPortWarning(`单个自定义图元最多添加 ${MAX_SYMBOL_PORTS} 个端口`)
      return
    }
    const candidates: Array<{ rx: number; ry: number; dir?: PortDir }> = [
      { rx: 0, ry: 0.5, dir: 'left' },
      { rx: 1, ry: 0.5, dir: 'right' },
      { rx: 0.5, ry: 0, dir: 'up' },
      { rx: 0.5, ry: 1, dir: 'down' },
      { rx: 0.5, ry: 0.5 }
    ]
    const slot = candidates.find(c => !hasPortCollision(ports, c, baseSize))
    if (!slot) {
      setPortWarning('预设点位已有端口，请在左侧预览图点击空白处添加')
      return
    }
    const nextPorts: CustomSymbolPort[] = [
      ...ports,
      { ...slot, name: allocateNextPortName(ports) }
    ]
    setPorts(nextPorts)
    setSelectedPort(nextPorts.length - 1)
    setPortWarning(null)
  }

  const buildCandidateDef = (): CustomSymbolDef | null => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      setErrorMsg('请输入自定义图元名称（1 ~ 64 个字符）')
      return null
    }
    if (trimmedName.length > MAX_SYMBOL_NAME_LENGTH) {
      setErrorMsg(`图元名称不能超过 ${MAX_SYMBOL_NAME_LENGTH} 个字符`)
      return null
    }
    const trimmedCategory = (category.trim() || '我的图元').slice(0, MAX_SYMBOL_CATEGORY_LENGTH)
    const existingIds = new Set(listCustomSymbols().map(s => s.id))
    const rawCandidate: CustomSymbolDef = {
      id: editingId ?? createCustomSymbolId(existingIds),
      name: trimmedName,
      category: trimmedCategory,
      keywords: parseKeywordsInput(keywordsText),
      baseSize,
      svgSrc,
      ports: ports.map(p => ({
        rx: p.rx,
        ry: p.ry,
        ...(p.name?.trim() ? { name: p.name.trim() } : {}),
        ...(isPortDir(p.dir) ? { dir: p.dir } : {})
      })),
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

    const result = upsertCustomSymbol(candidate, {
      editingId,
      strategy
    })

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

  const stripNotice = request.mode === 'create' ? request.stripNotice : undefined

  return (
    <Modal
      title={request.mode === 'edit' ? `编辑自定义图元 · ${request.symbol.name}` : '制作自定义图元与接线端口'}
      open
      centered
      width={780}
      footer={null}
      maskClosable={false}
      transitionName=""
      maskTransitionName=""
      className="dx-symbol-maker-modal"
      onCancel={requestClose}
    >
      <div className="dx-sym-maker">
        {stripNotice && (
          <div className="dx-sym-banner is-info" role="status" data-testid="symbol-strip-notice">
            <span>{stripNotice}</span>
          </div>
        )}

        {request.mode === 'edit' && (
          <div className="dx-sym-banner is-info" role="status">
            <span>仅更新个人图元库中的名称、分类、关键词与端口模板；当前图纸及历史工程中已放置的旧实例保持不变。</span>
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

        <div className="dx-sym-maker-grid">
          <div className="dx-sym-preview-col">
            <div className="dx-sym-col-head">
              <strong>归一化外观与端口点位</strong>
              <span>
                {round3(baseSize[0])} × {round3(baseSize[1])} px · {svgKb} KB
              </span>
            </div>

            <div
              className="dx-sym-stage"
              aria-label="图元端口预览画布"
              data-testid="symbol-maker-stage"
              onClick={handleStageClick}
            >
              <div
                ref={boxRef}
                data-testid="symbol-maker-box"
                className={`dx-sym-box${activeSnapEdge ? ` is-snap-${activeSnapEdge}` : ''}`}
                style={{ width: displaySize[0], height: displaySize[1] }}
              >
                <span className="dx-sym-guide-h" aria-hidden="true" />
                <span className="dx-sym-guide-v" aria-hidden="true" />
                <img
                  src={themedSvgSrc}
                  alt="自定义图元预览"
                  draggable={false}
                  className="dx-sym-svg-img"
                />

                {ports.map((port, idx) => {
                  const tagText = port.name ? `${idx + 1}·${port.name}` : `P${idx + 1}`
                  return (
                    <button
                      key={idx}
                      type="button"
                      data-port-index={idx}
                      aria-label={`预览端口 ${idx + 1}${port.name ? ` ${port.name}` : ''}`}
                      title={`端口 ${idx + 1}${port.name ? ` (${port.name})` : ''} · (${port.rx}, ${port.ry})`}
                      className={`dx-sym-port-pin${selectedPort === idx ? ' is-selected' : ''}`}
                      style={{ left: `${port.rx * 100}%`, top: `${port.ry * 100}%` }}
                      onClick={e => {
                        e.stopPropagation()
                        setSelectedPort(idx)
                      }}
                      onPointerDown={e => handlePortPointerDown(idx, e)}
                      onPointerMove={e => handlePortPointerMove(idx, e)}
                      onPointerUp={e => finishPortPointer(e, false)}
                      onPointerCancel={e => finishPortPointer(e, true)}
                    >
                      {renderDirectionArrow(port.dir)}
                      <span className="dx-sym-port-dot" />
                      <span className="dx-sym-port-tag" title={tagText}>
                        {tagText}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <p className="dx-sym-preview-hint">
              点击四边（8 px 内自动吸附并填入出线方向）或内部添加端口；按住 Alt 点击可跳过边缘吸附，拖动圆点可微调位置。
            </p>
          </div>

          <div className="dx-sym-config-col">
            <div className="dx-sym-fields">
              <div className="dx-sym-field">
                <label htmlFor="dx-sym-name-input">图元名称 *</label>
                <Input
                  id="dx-sym-name-input"
                  aria-label="图元名称"
                  size="small"
                  maxLength={MAX_SYMBOL_NAME_LENGTH}
                  placeholder="例如：高压隔离开关阀"
                  value={name}
                  onChange={e => {
                    setName(e.target.value)
                    setErrorMsg(null)
                    setDuplicatePrompt(null)
                  }}
                />
              </div>

              <div className="dx-sym-field">
                <label htmlFor="dx-sym-category-input">所属分类</label>
                <Input
                  id="dx-sym-category-input"
                  aria-label="图元分类"
                  size="small"
                  list="dx-sym-category-datalist"
                  maxLength={MAX_SYMBOL_CATEGORY_LENGTH}
                  placeholder="我的图元"
                  value={category}
                  onChange={e => setCategory(e.target.value)}
                />
                <datalist id="dx-sym-category-datalist">
                  {existingCategories.map(cat => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>

              <div className="dx-sym-field is-full">
                <label htmlFor="dx-sym-keywords-input">检索关键词（可选，逗号或空格分隔）</label>
                <Input
                  id="dx-sym-keywords-input"
                  aria-label="检索关键词"
                  size="small"
                  placeholder="例如：VALVE 阀门 旁路"
                  value={keywordsText}
                  onChange={e => setKeywordsText(e.target.value)}
                />
              </div>
            </div>

            <div className="dx-sym-ports-box">
              <div className="dx-sym-ports-head">
                <strong>
                  接线端口清单 <small>({ports.length} / {MAX_SYMBOL_PORTS})</small>
                </strong>
                <div className="dx-sym-ports-head-actions">
                  <Button
                    size="small"
                    icon={<PlusOutlined />}
                    disabled={ports.length >= MAX_SYMBOL_PORTS}
                    onClick={addCenterPort}
                  >
                    快速加端口
                  </Button>
                  {ports.length > 0 && (
                    <Button
                      size="small"
                      onClick={() => {
                        setPorts([])
                        setSelectedPort(null)
                        setPortWarning(null)
                      }}
                    >
                      清空
                    </Button>
                  )}
                </div>
              </div>

              {portWarning && (
                <div className="dx-sym-banner is-warn" role="alert">
                  <span>{portWarning}</span>
                </div>
              )}

              {ports.length === 0 ? (
                <div className="dx-sym-banner is-warn" role="status" data-testid="symbol-zero-port-hint">
                  <span>未添加端口，拖出后无法吸附导线。可在左侧预览框边缘点击打点，也可直接保存为纯装饰图元。</span>
                </div>
              ) : (
                <div className="dx-sym-ports-list" role="list" aria-label="端口配置列表">
                  {ports.map((port, idx) => (
                    <div
                      key={idx}
                      role="listitem"
                      className={`dx-sym-port-row${selectedPort === idx ? ' is-selected' : ''}`}
                      onClick={() => setSelectedPort(idx)}
                    >
                      <span className="dx-sym-port-idx">#{idx + 1}</span>
                      <input
                        type="text"
                        className="dx-sym-native-input"
                        aria-label={`端口 ${idx + 1} 名称`}
                        maxLength={MAX_PORT_NAME_LENGTH}
                        placeholder={`P${idx + 1}`}
                        value={port.name ?? ''}
                        onChange={e => updatePortField(idx, { name: e.target.value || undefined })}
                      />
                      <select
                        className="dx-sym-native-select"
                        aria-label={`端口 ${idx + 1} 方向`}
                        value={port.dir ?? ''}
                        onChange={e => {
                          const raw = e.target.value
                          updatePortField(idx, { dir: isPortDir(raw) ? raw : undefined })
                        }}
                      >
                        <option value="up">向上 ↑</option>
                        <option value="right">向右 →</option>
                        <option value="down">向下 ↓</option>
                        <option value="left">向左 ←</option>
                        <option value="">自由</option>
                      </select>
                      <input
                        type="number"
                        className="dx-sym-native-input"
                        aria-label={`端口 ${idx + 1} X 比例`}
                        title="归一化 X 坐标 (0 ~ 1)"
                        min={0}
                        max={1}
                        step={0.01}
                        value={port.rx}
                        onChange={e => {
                          const v = e.target.valueAsNumber
                          if (Number.isFinite(v)) {
                            updatePortField(idx, { rx: round4(Math.max(0, Math.min(1, v))) })
                          }
                        }}
                      />
                      <input
                        type="number"
                        className="dx-sym-native-input"
                        aria-label={`端口 ${idx + 1} Y 比例`}
                        title="归一化 Y 坐标 (0 ~ 1)"
                        min={0}
                        max={1}
                        step={0.01}
                        value={port.ry}
                        onChange={e => {
                          const v = e.target.valueAsNumber
                          if (Number.isFinite(v)) {
                            updatePortField(idx, { ry: round4(Math.max(0, Math.min(1, v))) })
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="dx-sym-port-del"
                        aria-label={`删除端口 ${idx + 1}`}
                        title={`删除端口 ${idx + 1}`}
                        onClick={e => {
                          e.stopPropagation()
                          removePortAt(idx)
                        }}
                      >
                        <DeleteOutlined />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="dx-sym-footer">
          <span className="dx-sym-footer-meta">
            纯矢量自包含 SVG · 随工程文件 100% 离线携带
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
