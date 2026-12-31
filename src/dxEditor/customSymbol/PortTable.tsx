import { useMemo, useRef, useState } from 'react'
import { Select } from 'antd'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import {
  MAX_PORT_NAME_LENGTH,
  MAX_SYMBOL_PORTS,
  MIN_PORT_DISTANCE_PX,
  isPortDir,
  type CustomSymbolPort,
  type PortDir
} from './schema'
import {
  allocateNextPortName,
  clamp01,
  findNearestOpenPortSlot,
  hasPortCollision,
  round4
} from './portOps'
import {
  PORT_LAYOUT_PRESETS,
  applyPortLayoutPreset,
  generatePortLayoutPreset,
  type PortLayoutPresetId
} from './templateSvg'
import { parsePastedPorts } from './portPasteParser'

export type PortTableProps = {
  ports: CustomSymbolPort[]
  baseSize: [number, number]
  selectedIndices: number[]
  portWarning: string | null
  locked?: boolean
  onSelectIndices: (indices: number[]) => void
  onCommitPorts: (
    nextPorts: CustomSymbolPort[],
    nextSelectedIndices?: number[]
  ) => void
  onWarning: (msg: string | null) => void
}

const PASTE_PLACEHOLDER = '左: IN1, IN2\n右: OUT1, OUT2\n或 IN1, left, 25%'

const PORT_DIR_OPTIONS = [
  { value: 'up', label: '向上 ↑' },
  { value: 'right', label: '向右 →' },
  { value: 'down', label: '向下 ↓' },
  { value: 'left', label: '向左 ←' },
  { value: '', label: '自由' }
]

function renderLayoutIcon(id: PortLayoutPresetId) {
  switch (id) {
    case 'lr2':
      return (
        <svg viewBox="0 0 28 20" aria-hidden="true">
          <rect x="6" y="4" width="16" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="6" cy="10" r="2.1" fill="currentColor" />
          <circle cx="22" cy="10" r="2.1" fill="currentColor" />
        </svg>
      )
    case 'tb2':
      return (
        <svg viewBox="0 0 28 20" aria-hidden="true">
          <rect x="7" y="4" width="14" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="14" cy="4" r="2.1" fill="currentColor" />
          <circle cx="14" cy="16" r="2.1" fill="currentColor" />
        </svg>
      )
    case 't3':
      return (
        <svg viewBox="0 0 28 20" aria-hidden="true">
          <rect x="6" y="4" width="16" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="6" cy="10" r="2" fill="currentColor" />
          <circle cx="22" cy="10" r="2" fill="currentColor" />
          <circle cx="14" cy="16" r="2" fill="currentColor" />
        </svg>
      )
    case 'cross4':
      return (
        <svg viewBox="0 0 28 20" aria-hidden="true">
          <rect x="7" y="4" width="14" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="14" cy="4" r="1.9" fill="currentColor" />
          <circle cx="21" cy="10" r="1.9" fill="currentColor" />
          <circle cx="14" cy="16" r="1.9" fill="currentColor" />
          <circle cx="7" cy="10" r="1.9" fill="currentColor" />
        </svg>
      )
    case 'lrSymmetric':
      return (
        <svg viewBox="0 0 28 20" aria-hidden="true">
          <rect x="6" y="3" width="16" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="6" cy="7" r="1.8" fill="currentColor" />
          <circle cx="6" cy="13" r="1.8" fill="currentColor" />
          <circle cx="22" cy="7" r="1.8" fill="currentColor" />
          <circle cx="22" cy="13" r="1.8" fill="currentColor" />
        </svg>
      )
    case 'singleRow':
      return (
        <svg viewBox="0 0 28 20" aria-hidden="true">
          <rect x="4" y="5" width="20" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="8" cy="5" r="1.7" fill="currentColor" />
          <circle cx="12" cy="5" r="1.7" fill="currentColor" />
          <circle cx="16" cy="5" r="1.7" fill="currentColor" />
          <circle cx="20" cy="5" r="1.7" fill="currentColor" />
        </svg>
      )
  }
}

function isInteriorPort(port: CustomSymbolPort): boolean {
  const onEdge =
    port.rx <= 1e-4 ||
    port.rx >= 1 - 1e-4 ||
    port.ry <= 1e-4 ||
    port.ry >= 1 - 1e-4
  return !onEdge
}

function formatPortPositionPct(port: CustomSymbolPort): string {
  if (isInteriorPort(port)) {
    return `${Math.round(port.rx * 100)},${Math.round(port.ry * 100)}`
  }
  const onVerticalEdge = port.rx <= 1e-4 || port.rx >= 1 - 1e-4
  const tangent = onVerticalEdge ? port.ry : port.rx
  const pct = Math.round(tangent * 1000) / 10
  return String(pct)
}

export default function PortTable({
  ports,
  baseSize,
  selectedIndices,
  portWarning,
  locked = false,
  onSelectIndices,
  onCommitPorts,
  onWarning
}: PortTableProps) {
  const [activeLayout, setActiveLayout] = useState<PortLayoutPresetId | null>(null)
  const [layoutMode, setLayoutMode] = useState<'replace' | 'append'>('replace')
  const [symLeftCount, setSymLeftCount] = useState(2)
  const [symRightCount, setSymRightCount] = useState(2)
  const [rowSide, setRowSide] = useState<'up' | 'down'>('up')
  const [rowCount, setRowCount] = useState(4)

  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteMode, setPasteMode] = useState<'replace' | 'append'>('replace')
  const [pasteText, setPasteText] = useState('')
  const [editingPct, setEditingPct] = useState<Record<number, string>>({})

  const nameInputRefs = useRef<Array<HTMLInputElement | null>>([])
  const selectedSet = useMemo(() => new Set(selectedIndices), [selectedIndices])

  const pastePreview = useMemo(() => {
    if (!pasteText.trim()) return null
    return parsePastedPorts(pasteText, {
      existingPorts: pasteMode === 'append' ? ports : [],
      baseSize
    })
  }, [baseSize, pasteMode, pasteText, ports])

  const triggerApplyLayout = (
    presetId: PortLayoutPresetId,
    overrides?: {
      leftCount?: number
      rightCount?: number
      side?: 'up' | 'down'
      count?: number
    }
  ) => {
    setActiveLayout(presetId)
    const generated = generatePortLayoutPreset(presetId, {
      leftCount: overrides?.leftCount ?? symLeftCount,
      rightCount: overrides?.rightCount ?? symRightCount,
      side: overrides?.side ?? rowSide,
      count: overrides?.count ?? rowCount
    })
    const effectiveMode = ports.length > 0 ? layoutMode : 'replace'
    const nextPorts = applyPortLayoutPreset(ports, generated, effectiveMode, baseSize)
    onWarning(null)
    onCommitPorts(
      nextPorts,
      nextPorts.length > 0 ? [0] : []
    )
  }

  const addOnePortRow = (focusNew = false) => {
    if (ports.length >= MAX_SYMBOL_PORTS) {
      onWarning(`单个自定义图元最多添加 ${MAX_SYMBOL_PORTS} 个端口`)
      return
    }
    const candidates: Array<{ rx: number; ry: number; dir: PortDir }> = [
      { rx: 0, ry: 0.5, dir: 'left' },
      { rx: 1, ry: 0.5, dir: 'right' },
      { rx: 0.5, ry: 0, dir: 'up' },
      { rx: 0.5, ry: 1, dir: 'down' }
    ]
    let chosen: { rx: number; ry: number; dir: PortDir } | null = null
    for (const cand of candidates) {
      if (!hasPortCollision(ports, cand, baseSize)) {
        chosen = cand
        break
      }
    }
    if (!chosen) {
      for (const side of ['left', 'right', 'up', 'down'] as const) {
        const seed =
          side === 'left'
            ? { rx: 0, ry: 0.5, dir: side }
            : side === 'right'
              ? { rx: 1, ry: 0.5, dir: side }
              : side === 'up'
                ? { rx: 0.5, ry: 0, dir: side }
                : { rx: 0.5, ry: 1, dir: side }
        const slot = findNearestOpenPortSlot(ports, seed, baseSize, 32)
        if (slot && !hasPortCollision(ports, slot, baseSize)) {
          chosen = { rx: slot.rx, ry: slot.ry, dir: side }
          break
        }
      }
    }
    if (!chosen) {
      onWarning('边缘点位已满，请在左侧舞台按住 Alt 于内部空白处添加')
      return
    }

    const nextPorts: CustomSymbolPort[] = [
      ...ports,
      {
        rx: chosen.rx,
        ry: chosen.ry,
        name: allocateNextPortName(ports),
        dir: chosen.dir
      }
    ]
    const newIdx = nextPorts.length - 1
    onWarning(null)
    onCommitPorts(nextPorts, [newIdx])
    if (focusNew) {
      requestAnimationFrame(() => {
        nameInputRefs.current[newIdx]?.focus()
        nameInputRefs.current[newIdx]?.select()
      })
    }
  }

  const updatePortName = (index: number, rawName: string) => {
    const next = ports.map((item, idx) =>
      idx === index ? { ...item, name: rawName || undefined } : item
    )
    onWarning(null)
    onCommitPorts(next, [index])
  }

  const updatePortDir = (index: number, rawDir: string) => {
    const current = ports[index]
    if (!current) return
    const nextDir = isPortDir(rawDir) ? rawDir : undefined
    let nextRx = current.rx
    let nextRy = current.ry

    // 边缘端口切换方向时同步迁移到对应目标边（保持沿边比例）；Alt 内部端口仅更新出线方向
    if (nextDir && !isInteriorPort(current)) {
      const wasVertical = current.rx <= 1e-4 || current.rx >= 1 - 1e-4
      const tangent = wasVertical ? current.ry : current.rx
      const target =
        nextDir === 'left'
          ? { rx: 0, ry: tangent }
          : nextDir === 'right'
            ? { rx: 1, ry: tangent }
            : nextDir === 'up'
              ? { rx: tangent, ry: 0 }
              : { rx: tangent, ry: 1 }
      const otherPorts = ports.filter((_, i) => i !== index)
      const slot = findNearestOpenPortSlot(otherPorts, { ...target, dir: nextDir }, baseSize, 32)
      if (slot && !hasPortCollision(ports, slot, baseSize, index)) {
        nextRx = slot.rx
        nextRy = slot.ry
      }
    }

    const next = ports.map((item, idx) =>
      idx === index
        ? {
            ...item,
            rx: nextRx,
            ry: nextRy,
            dir: nextDir
          }
        : item
    )
    onWarning(null)
    onCommitPorts(next, [index])
  }

  const commitPortPositionPct = (index: number, rawText: string) => {
    const current = ports[index]
    if (!current) return
    const trimmed = rawText.replace(/%/g, '').trim()
    if (!trimmed) return

    let candRx = current.rx
    let candRy = current.ry

    if (trimmed.includes(',') || trimmed.includes('，')) {
      const parts = trimmed.split(/[,，]/).map(s => Number(s.trim()))
      if (parts.length === 2 && parts.every(Number.isFinite)) {
        candRx = round4(clamp01(parts[0] > 1 ? parts[0] / 100 : parts[0]))
        candRy = round4(clamp01(parts[1] > 1 ? parts[1] / 100 : parts[1]))
      } else {
        return
      }
    } else {
      const num = Number(trimmed)
      if (!Number.isFinite(num)) return
      const ratio = round4(clamp01(num > 1 || rawText.includes('%') ? num / 100 : num < 0 ? 0 : num / 100))
      if (isInteriorPort(current)) {
        if (current.dir === 'left' || current.dir === 'right') candRy = ratio
        else candRx = ratio
      } else if (current.rx <= 1e-4 || current.rx >= 1 - 1e-4) {
        candRy = ratio
      } else {
        candRx = ratio
      }
    }

    if (hasPortCollision(ports, { rx: candRx, ry: candRy }, baseSize, index)) {
      onWarning(`两端口间距不能小于 ${MIN_PORT_DISTANCE_PX} px`)
      return
    }

    onWarning(null)
    const next = ports.map((item, idx) =>
      idx === index ? { ...item, rx: candRx, ry: candRy } : item
    )
    onCommitPorts(next, [index])
  }

  const removePortAt = (index: number) => {
    const next = ports.filter((_, idx) => idx !== index)
    const nextSel =
      next.length === 0 ? [] : [Math.min(index, next.length - 1)]
    onWarning(null)
    onCommitPorts(next, nextSel)
  }

  const handleCellEnter = (rowIndex: number, event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key !== 'Enter') return
    event.preventDefault()
    event.stopPropagation()
    if (rowIndex + 1 < ports.length) {
      onSelectIndices([rowIndex + 1])
      nameInputRefs.current[rowIndex + 1]?.focus()
      nameInputRefs.current[rowIndex + 1]?.select()
    } else {
      addOnePortRow(true)
    }
  }

  const handleApplyPaste = () => {
    if (!pastePreview || pastePreview.addedCount === 0) return
    onWarning(
      pastePreview.warnings.length > 0
        ? `已生成 ${pastePreview.ports.length} 个端口（提示：${pastePreview.warnings[0]}）`
        : null
    )
    onCommitPorts(
      pastePreview.ports,
      pastePreview.ports.length > 0 ? [pastePreview.ports.length - 1] : []
    )
    setPasteText('')
    setPasteOpen(false)
  }

  return (
    <div className="dx-sym-port-panel">
      {/* 6 选 1 端口布局模板区 */}
      <section className="dx-sym-layout-box" aria-label="端口布局模板">
        <div className="dx-sym-sec-head">
          <strong>端口布局模板</strong>
          {ports.length > 0 && (
            <div className="dx-sym-seg-toggle" role="group" aria-label="布局套用方式">
              <button
                type="button"
                className={layoutMode === 'replace' ? 'is-active' : ''}
                aria-pressed={layoutMode === 'replace'}
                onClick={() => setLayoutMode('replace')}
              >
                替换现有
              </button>
              <button
                type="button"
                className={layoutMode === 'append' ? 'is-active' : ''}
                aria-pressed={layoutMode === 'append'}
                onClick={() => setLayoutMode('append')}
              >
                叠加追加
              </button>
            </div>
          )}
        </div>

        <div className="dx-sym-layout-grid" role="group" aria-label="端口布局预设">
          {PORT_LAYOUT_PRESETS.map(preset => (
            <button
              key={preset.id}
              type="button"
              aria-label={`端口布局 ${preset.label}`}
              aria-pressed={activeLayout === preset.id}
              title={preset.description}
              disabled={locked}
              className={`dx-sym-layout-card${activeLayout === preset.id ? ' is-active' : ''}`}
              onClick={() => triggerApplyLayout(preset.id)}
            >
              {renderLayoutIcon(preset.id)}
              <span>{preset.label}</span>
            </button>
          ))}
        </div>

        {activeLayout === 'lrSymmetric' && (
          <div className="dx-sym-layout-params" data-testid="layout-params-lrSymmetric">
            <label>
              <span>左侧口数</span>
              <input
                type="number"
                aria-label="左侧端口数量"
                className="dx-sym-native-input is-compact"
                min={0}
                max={16}
                value={symLeftCount}
                onChange={e => {
                  const nextL = Math.max(0, Math.min(16, Math.round(e.target.valueAsNumber || 0)))
                  setSymLeftCount(nextL)
                  triggerApplyLayout('lrSymmetric', { leftCount: nextL })
                }}
              />
            </label>
            <label>
              <span>右侧口数</span>
              <input
                type="number"
                aria-label="右侧端口数量"
                className="dx-sym-native-input is-compact"
                min={0}
                max={16}
                value={symRightCount}
                onChange={e => {
                  const nextR = Math.max(0, Math.min(16, Math.round(e.target.valueAsNumber || 0)))
                  setSymRightCount(nextR)
                  triggerApplyLayout('lrSymmetric', { rightCount: nextR })
                }}
              />
            </label>
          </div>
        )}

        {activeLayout === 'singleRow' && (
          <div className="dx-sym-layout-params" data-testid="layout-params-singleRow">
            <div className="dx-sym-seg-toggle" role="group" aria-label="单排所在边">
              <button
                type="button"
                className={rowSide === 'up' ? 'is-active' : ''}
                aria-pressed={rowSide === 'up'}
                onClick={() => {
                  setRowSide('up')
                  triggerApplyLayout('singleRow', { side: 'up' })
                }}
              >
                顶部
              </button>
              <button
                type="button"
                className={rowSide === 'down' ? 'is-active' : ''}
                aria-pressed={rowSide === 'down'}
                onClick={() => {
                  setRowSide('down')
                  triggerApplyLayout('singleRow', { side: 'down' })
                }}
              >
                底部
              </button>
            </div>
            <label>
              <span>数量</span>
              <input
                type="number"
                aria-label="单排端口数量"
                className="dx-sym-native-input is-compact"
                min={1}
                max={16}
                value={rowCount}
                onChange={e => {
                  const nextC = Math.max(1, Math.min(16, Math.round(e.target.valueAsNumber || 1)))
                  setRowCount(nextC)
                  triggerApplyLayout('singleRow', { count: nextC })
                }}
              />
            </label>
          </div>
        )}
      </section>

      {/* 4 列实时端口表 + 粘贴批量建口面板 */}
      <section className="dx-sym-ports-box" aria-label="接线端口表">
        <div className="dx-sym-ports-head">
          <strong>
            接线端口 <small>({ports.length} / {MAX_SYMBOL_PORTS})</small>
          </strong>
          <div className="dx-sym-ports-head-actions">
            <button
              type="button"
              data-testid="toggle-port-paste"
              aria-expanded={pasteOpen}
              disabled={locked}
              className={`dx-sym-paste-toggle${pasteOpen ? ' is-open' : ''}`}
              onClick={() => setPasteOpen(prev => !prev)}
            >
              粘贴批量建口
            </button>
          </div>
        </div>

        {pasteOpen && (
          <div className="dx-sym-paste-panel" data-testid="port-paste-panel">
            <div className="dx-sym-paste-bar">
              <span>支持方向分组或 CSV / TSV 粘贴</span>
              <div className="dx-sym-seg-toggle" role="group" aria-label="粘贴应用方式">
                <button
                  type="button"
                  className={pasteMode === 'replace' ? 'is-active' : ''}
                  aria-pressed={pasteMode === 'replace'}
                  onClick={() => setPasteMode('replace')}
                >
                  替换现有
                </button>
                <button
                  type="button"
                  className={pasteMode === 'append' ? 'is-active' : ''}
                  aria-pressed={pasteMode === 'append'}
                  onClick={() => setPasteMode('append')}
                >
                  叠加追加
                </button>
              </div>
            </div>

            <textarea
              rows={3}
              aria-label="批量粘贴端口文本"
              data-testid="port-paste-textarea"
              className="dx-sym-paste-textarea"
              placeholder={PASTE_PLACEHOLDER}
              value={pasteText}
              onChange={e => setPasteText(e.target.value)}
            />

            {pastePreview && (
              <div className="dx-sym-paste-preview" data-testid="port-paste-preview">
                <div className="dx-sym-paste-summary">
                  <span>
                    可生成 <b>{pastePreview.ports.length}</b> 个端口（新增 {pastePreview.addedCount}
                    {pastePreview.skippedCount > 0 ? ` · 跳过 ${pastePreview.skippedCount}` : ''}）
                  </span>
                  <button
                    type="button"
                    className="dx-sym-paste-apply"
                    aria-label="应用批量端口"
                    disabled={pastePreview.addedCount === 0}
                    onClick={handleApplyPaste}
                  >
                    应用到图元
                  </button>
                </div>
                {pastePreview.warnings.length > 0 && (
                  <ul className="dx-sym-paste-warnings" data-testid="port-paste-warnings" role="alert">
                    {pastePreview.warnings.slice(0, 4).map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {portWarning && (
          <div className="dx-sym-banner is-warn" role="alert">
            <span>{portWarning}</span>
          </div>
        )}

        {ports.length === 0 ? (
          <div className="dx-sym-banner is-warn" role="status" data-testid="symbol-zero-port-hint">
            <span>未添加端口，拖出后无法吸附导线。可在左侧舞台点击边缘或点下方「+ 添加端口」，也可直接保存为纯装饰图元。</span>
          </div>
        ) : (
          <div className="dx-sym-table-wrap">
            <div className="dx-sym-table-header" aria-hidden="true">
              <span>名称</span>
              <span>方向</span>
              <span>位置%</span>
              <span>操作</span>
            </div>
            <div className="dx-sym-ports-list" role="list" aria-label="端口配置列表">
              {ports.map((port, idx) => {
                const isSelected = selectedSet.has(idx)
                const displayPct = editingPct[idx] ?? formatPortPositionPct(port)
                return (
                  <div
                    key={idx}
                    role="listitem"
                    className={`dx-sym-port-row${isSelected ? ' is-selected' : ''}`}
                    onClick={e => {
                      if (e.shiftKey) {
                        const next = isSelected
                          ? selectedIndices.filter(i => i !== idx)
                          : [...selectedIndices, idx]
                        onSelectIndices(next)
                      } else {
                        onSelectIndices([idx])
                      }
                    }}
                  >
                    <input
                      ref={el => {
                        nameInputRefs.current[idx] = el
                      }}
                      type="text"
                      className="dx-sym-native-input"
                      aria-label={`端口 ${idx + 1} 名称`}
                      maxLength={MAX_PORT_NAME_LENGTH}
                      placeholder={`P${idx + 1}`}
                      disabled={locked}
                      value={port.name ?? ''}
                      onChange={e => updatePortName(idx, e.target.value)}
                      onKeyDown={e => handleCellEnter(idx, e)}
                    />
                    <Select
                      size="small"
                      className="dx-sym-dir-select"
                      data-value={port.dir ?? ''}
                      aria-label={`端口 ${idx + 1} 方向`}
                      popupMatchSelectWidth={false}
                      disabled={locked}
                      value={port.dir ?? ''}
                      options={PORT_DIR_OPTIONS}
                      onChange={val => updatePortDir(idx, val)}
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      className="dx-sym-native-input is-num"
                      aria-label={`端口 ${idx + 1} 位置百分比`}
                      disabled={locked}
                      title={
                        isInteriorPort(port)
                          ? `内部坐标 X%,Y% (${port.rx}, ${port.ry})`
                          : `沿边位置百分比 (${port.rx}, ${port.ry})`
                      }
                      value={displayPct}
                      onChange={e => {
                        const val = e.target.value
                        setEditingPct(prev => ({ ...prev, [idx]: val }))
                        commitPortPositionPct(idx, val)
                      }}
                      onBlur={() => {
                        setEditingPct(prev => {
                          if (!(idx in prev)) return prev
                          const copy = { ...prev }
                          delete copy[idx]
                          return copy
                        })
                      }}
                      onKeyDown={e => handleCellEnter(idx, e)}
                    />
                    <button
                      type="button"
                      className="dx-sym-port-del"
                      aria-label={`删除端口 ${idx + 1}`}
                      title={`删除端口 ${idx + 1}`}
                      disabled={locked}
                      onClick={e => {
                        e.stopPropagation()
                        removePortAt(idx)
                      }}
                    >
                      <DeleteOutlined />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        <button
          type="button"
          className="dx-sym-add-row-btn"
          aria-label="添加端口"
          disabled={locked || ports.length >= MAX_SYMBOL_PORTS}
          onClick={() => addOnePortRow(true)}
        >
          <PlusOutlined />
          <span>添加端口</span>
        </button>
      </section>
    </div>
  )
}
