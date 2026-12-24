import { CloseOutlined, CompassOutlined, FireOutlined, HighlightOutlined, SearchOutlined, SwapOutlined } from '@ant-design/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { GridNodeMapMeta } from '@/nodemap/dxDrawingCase'
import type { TideRegimeKey } from '@/nodemap/types'
import type { Project, RuntimeSnapshot } from '../model'
import { readingLabel } from './readout'
import { filterDeviceTagEntries, type DeviceTagEntry } from '../tagSearch'
import type { CoLocatedState, HoverPreviewInfo } from './board'

const QUICK_CHIPS = [
  { label: '燃机 (29)', query: '燃机' },
  { label: '换流站', query: '换流站' },
  { label: '过江通道', query: '过江' },
  { label: '1000kV', query: '1000kV' },
  { label: '江北 燃机', query: '江北 燃机' },
  { label: '海上风电', query: '海上风电' }
] as const

type Props = {
  project: Project
  meta?: GridNodeMapMeta
  regime: TideRegimeKey
  live: RuntimeSnapshot
  entries: DeviceTagEntry[]
  hoverInfo?: HoverPreviewInfo
  coLocated?: CoLocatedState
  focusLabel?: string
  focusCount: number
  onSelectEntry: (entry: DeviceTagEntry) => void
  onBatchHighlight: (entityIds: string[], label: string) => void
  onClearFocus: () => void
  onSelectCoLocated: (index: number) => void
}

export default function GridOverlay({
  project,
  meta,
  live,
  entries,
  hoverInfo,
  coLocated,
  focusLabel,
  focusCount,
  onSelectEntry,
  onBatchHighlight,
  onClearFocus,
  onSelectCoLocated
}: Props) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const composingRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const omniWrapRef = useRef<HTMLDivElement>(null)

  // 点击画布或其他控件时自动收起搜索下拉面板，避免遮挡左上角地图视野
  useEffect(() => {
    if (!open) return
    const onDocDown = (event: PointerEvent) => {
      if (omniWrapRef.current && !omniWrapRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onDocDown)
    return () => document.removeEventListener('pointerdown', onDocDown)
  }, [open])

  const pointById = useMemo(() => new Map(project.points.map(p => [p.id, p])), [project.points])

  const searchResult = useMemo(() => {
    const trimmed = query.trim()
    if (!trimmed) return { items: [] as DeviceTagEntry[], totalMatched: 0 }
    const res = filterDeviceTagEntries(entries, { query: trimmed })
    return {
      items: res.items.slice(0, 40),
      totalMatched: res.items.length,
      allEntityIds: [...new Set(res.items.map(item => item.entityId).filter((id): id is string => Boolean(id)))]
    }
  }, [entries, query])

  const grouped = useMemo(() => {
    const stations: DeviceTagEntry[] = []
    const lines: DeviceTagEntry[] = []
    for (const item of searchResult.items) {
      if (item.tag === 'Line') lines.push(item)
      else stations.push(item)
    }
    return { stations, lines, flat: [...stations, ...lines] }
  }, [searchResult.items])

  const pick = (entry: DeviceTagEntry) => {
    onSelectEntry(entry)
    setOpen(false)
    inputRef.current?.blur()
  }

  const hoverDetails = useMemo(() => {
    if (!hoverInfo) return undefined
    const entity = project.entities.find(e => e.id === hoverInfo.entityId)
    const insight = meta?.entityInsightById.get(hoverInfo.entityId)
    const pointId = hoverInfo.pointId || `${hoverInfo.entityId}-flow`
    const point = pointById.get(pointId) ?? pointById.get(`${hoverInfo.entityId}-power`)
    const sample = point ? live.samples[point.id] : undefined
    const reading = point ? readingLabel(point, sample) : ''

    let flowArrow = ''
    if (insight?.edge) {
      const val = typeof sample?.value === 'number' ? sample.value : null
      if (!insight.edge.hasTide) {
        flowArrow = `${insight.edge.fromLabel} — ${insight.edge.toLabel}（无历史潮流）`
      } else if (val !== null && val < 0) {
        flowArrow = `${insight.edge.toLabel} → ${insight.edge.fromLabel}（反向）`
      } else {
        flowArrow = `${insight.edge.fromLabel} → ${insight.edge.toLabel}`
      }
    }

    return {
      name: entity?.name || hoverInfo.objectName,
      kind: entity?.kind || hoverInfo.kind,
      voltage: entity?.voltage || '',
      zone: insight?.node?.zone || insight?.edge?.zone || '',
      units: insight?.node?.units.slice(0, 4) ?? [],
      reading,
      flowArrow,
      isGas: Boolean(insight?.node?.isGasTurbine)
    }
  }, [hoverInfo, project.entities, meta, pointById, live.samples])

  return (
    <>
      <div className="dx-grid-omni" ref={omniWrapRef} onKeyDown={e => e.stopPropagation()}>
        <div className="dx-grid-omni-box">
          <SearchOutlined className="dx-grid-omni-icon" aria-hidden />
          <input
            ref={inputRef}
            type="search"
            name="grid-omni-search"
            autoComplete="off"
            spellCheck={false}
            aria-label="全局搜索厂站、燃机、机组、线路或电压"
            placeholder="搜厂站 / 燃机 / #1机 / 线路 / 1000kV / 江北…"
            value={query}
            onFocus={() => setOpen(true)}
            onCompositionStart={() => { composingRef.current = true }}
            onCompositionEnd={e => {
              composingRef.current = false
              setQuery(e.currentTarget.value)
              setActiveIndex(0)
              setOpen(true)
            }}
            onChange={e => {
              setQuery(e.target.value)
              if (!composingRef.current) {
                setActiveIndex(0)
                setOpen(true)
              }
            }}
            onKeyDown={e => {
              if (composingRef.current) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                if (grouped.flat.length) setActiveIndex(i => (i + 1) % grouped.flat.length)
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                if (grouped.flat.length) setActiveIndex(i => (i - 1 + grouped.flat.length) % grouped.flat.length)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                const target = grouped.flat[activeIndex] ?? grouped.flat[0]
                if (target) pick(target)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                if (query) {
                  setQuery('')
                } else {
                  setOpen(false)
                  inputRef.current?.blur()
                }
              }
            }}
          />
          {query && (
            <button
              type="button"
              className="dx-grid-omni-clear"
              aria-label="清空搜索词"
              onClick={() => {
                setQuery('')
                setActiveIndex(0)
                inputRef.current?.focus()
              }}
            >
              <CloseOutlined aria-hidden />
            </button>
          )}
        </div>

        {open && (
          <div className="dx-grid-omni-panel" role="listbox" aria-label="电网全局搜索结果">
            <div className="dx-grid-omni-chips">
              {QUICK_CHIPS.map(chip => (
                <button
                  key={chip.label}
                  type="button"
                  className={query.trim() === chip.query ? 'is-active' : ''}
                  onClick={() => {
                    setQuery(chip.query)
                    setActiveIndex(0)
                  }}
                >
                  {chip.query.includes('燃机') && <FireOutlined aria-hidden />}
                  {chip.label}
                </button>
              ))}
            </div>

            {query.trim() ? (
              grouped.flat.length > 0 ? (
                <>
                  <div className="dx-grid-omni-summary">
                    <span>共命中 <b>{searchResult.totalMatched}</b> 个电网对象</span>
                    {searchResult.allEntityIds && searchResult.allEntityIds.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          onBatchHighlight(searchResult.allEntityIds!, `搜索「${query.trim()}」`)
                          setOpen(false)
                        }}
                      >
                        <HighlightOutlined aria-hidden /> 地图高亮全部 ({searchResult.allEntityIds.length})
                      </button>
                    )}
                  </div>
                  <div className="dx-grid-omni-list">
                    {grouped.stations.length > 0 && (
                      <div className="dx-grid-omni-group">厂站 / 燃机 / 电源 ({grouped.stations.length})</div>
                    )}
                    {grouped.stations.map(item => {
                      const idx = grouped.flat.indexOf(item)
                      return (
                        <button
                          key={item.uuid}
                          type="button"
                          role="option"
                          aria-selected={idx === activeIndex}
                          className={idx === activeIndex ? 'dx-grid-omni-item is-active' : 'dx-grid-omni-item'}
                          onMouseMove={() => { if (activeIndex !== idx) setActiveIndex(idx) }}
                          onClick={() => pick(item)}
                        >
                          <span className="dx-grid-omni-name">{item.entityName || item.name}</span>
                          <span className="dx-grid-omni-badge">{item.kind}</span>
                          {item.voltage && <small>{item.voltage}</small>}
                        </button>
                      )
                    })}
                    {grouped.lines.length > 0 && (
                      <div className="dx-grid-omni-group">输电线路 / 跨江与直流通道 ({grouped.lines.length})</div>
                    )}
                    {grouped.lines.map(item => {
                      const idx = grouped.flat.indexOf(item)
                      return (
                        <button
                          key={item.uuid}
                          type="button"
                          role="option"
                          aria-selected={idx === activeIndex}
                          className={idx === activeIndex ? 'dx-grid-omni-item is-active' : 'dx-grid-omni-item'}
                          onMouseMove={() => { if (activeIndex !== idx) setActiveIndex(idx) }}
                          onClick={() => pick(item)}
                        >
                          <span className="dx-grid-omni-name">{item.entityName || item.name}</span>
                          <span className="dx-grid-omni-badge is-line">{item.voltage || item.kind}</span>
                        </button>
                      )
                    })}
                  </div>
                </>
              ) : (
                <div className="dx-grid-omni-empty">未找到匹配「{query.trim()}」的厂站、机组或线路</div>
              )
            ) : (
              <div className="dx-grid-omni-tip">
                支持站名、拼音首字母、机组号（<code>#1机</code>）、多词组合（<code>江北 燃机</code>）检索；也可按 <kbd>⌘K</kbd> 打开完整测点表。
              </div>
            )}
          </div>
        )}
      </div>

      {(focusCount > 0 || (coLocated && coLocated.entities.length > 1)) && (
        <div className="dx-grid-status-pills">
          {focusCount > 0 && (
            <div className="dx-grid-focus-pill" role="status">
              <CompassOutlined aria-hidden />
              <span>{focusLabel || '一度拓扑聚焦'} · <b>{focusCount}</b> 个对象高亮</span>
              <button type="button" onClick={onClearFocus}>还原全景</button>
            </div>
          )}
          {coLocated && coLocated.entities.length > 1 && (
            <div className="dx-grid-colocated-pill" role="group" aria-label="同址重叠对象切换">
              <SwapOutlined aria-hidden />
              <span>同址重叠 ({coLocated.activeIndex + 1}/{coLocated.entities.length})：</span>
              {coLocated.entities.map((c, idx) => (
                <button
                  key={c.entityId}
                  type="button"
                  aria-pressed={idx === coLocated.activeIndex}
                  onClick={() => onSelectCoLocated(idx)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {hoverInfo && hoverDetails && (() => {
        const rightBound = hoverInfo.mapRight ?? window.innerWidth
        const bottomBound = hoverInfo.mapBottom ?? window.innerHeight
        const tooltipW = 236
        const preferLeft = hoverInfo.clientX + 16 + tooltipW > rightBound - 12
        const left = preferLeft
          ? Math.max(12, hoverInfo.clientX - tooltipW - 14)
          : Math.max(12, hoverInfo.clientX + 14)
        const top = Math.min(bottomBound - 96, Math.max(66, hoverInfo.clientY - 14))
        return (
          <div
            className="dx-grid-tooltip"
            role="tooltip"
            style={{ left, top }}
          >
            <div className="dx-grid-tooltip-head">
              <strong>{hoverDetails.name}</strong>
              <span className={hoverDetails.isGas ? 'is-gas' : ''}>{hoverDetails.kind}</span>
            </div>
            <div className="dx-grid-tooltip-meta">
              <span>{[hoverDetails.zone, hoverDetails.voltage].filter(Boolean).join(' · ')}</span>
              {hoverDetails.reading && <b>{hoverDetails.reading}</b>}
            </div>
            {hoverDetails.flowArrow && <div className="dx-grid-tooltip-flow">{hoverDetails.flowArrow}</div>}
            {hoverDetails.units.length > 0 && (
              <div className="dx-grid-tooltip-units">机组：{hoverDetails.units.join(' / ')}</div>
            )}
            {hoverInfo.candidateCount > 1 && (
              <div className="dx-grid-tooltip-hint">同址共 {hoverInfo.candidateCount} 座厂站，点击可切换</div>
            )}
          </div>
        )
      })()}
    </>
  )
}
