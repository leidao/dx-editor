import { AimOutlined, BranchesOutlined, FireOutlined, SwapRightOutlined } from '@ant-design/icons'
import type { GridNodeMapMeta } from '@/nodemap/dxDrawingCase'
import { TIDE_REGIMES, type TideRegimeKey } from '@/nodemap/types'
import type { RuntimeSnapshot } from '../model'

type Props = {
  entityId: string
  meta: GridNodeMapMeta
  regime: TideRegimeKey
  live: RuntimeSnapshot
  onRegimeChange?: (next: TideRegimeKey) => void
  onFlyToEntity: (entityId: string) => void
}

export default function GridEntityCard({
  entityId,
  meta,
  regime,
  live,
  onRegimeChange,
  onFlyToEntity
}: Props) {
  const insight = meta.entityInsightById.get(entityId)
  if (!insight) return null

  if (insight.kind === 'edge' && insight.edge) {
    const edge = insight.edge
    const sample = live.samples[`${edge.id}-flow`]
    const liveVal = typeof sample?.value === 'number' ? sample.value : edge.tide[regime]
    const reversed = liveVal !== null && liveVal < 0
    const maxAbs = Math.max(
      1,
      ...TIDE_REGIMES.map(r => Math.abs(edge.tide[r.key] ?? 0)),
      Math.abs(liveVal ?? 0)
    )
    const startNodeId = edge.resolvedStartNodeIds[0]
    const endNodeId = edge.resolvedEndNodeIds[0]

    return (
      <section className="dx-grid-card" aria-label="线路潮流与拓扑详情">
        <div className="dx-grid-card-badges">
          <span className="dx-grid-tag is-line">{edge.voltageLabel}</span>
          <span className="dx-grid-tag">{edge.zone}</span>
          {edge.circuits.length > 1 && <span className="dx-grid-tag">同廊 {edge.circuits.length} 回</span>}
        </div>

        <div className="dx-grid-direction-box">
          <div className="dx-grid-direction-caption">当前潮流方向（{TIDE_REGIMES.find(r => r.key === regime)?.shortLabel}）</div>
          {!edge.hasTide ? (
            <div className="dx-grid-direction-none">
              {edge.fromLabel} — {edge.toLabel} · <em>无历史工况记录（静止不跑粒子）</em>
            </div>
          ) : (
            <div className="dx-grid-direction-route">
              <b>{reversed ? edge.toLabel : edge.fromLabel}</b>
              <SwapRightOutlined aria-hidden />
              <b>{reversed ? edge.fromLabel : edge.toLabel}</b>
              <span className={reversed ? 'is-reverse' : ''}>
                {liveVal !== null ? `${liveVal > 0 ? '+' : ''}${liveVal.toFixed(1)} MW` : '—'}
              </span>
            </div>
          )}
          <div className="dx-grid-endpoint-btns">
            {startNodeId && (
              <button type="button" title={`飞往首端：${edge.fromLabel}`} onClick={() => onFlyToEntity(startNodeId)}>
                <AimOutlined aria-hidden /> <span>飞往首端：{edge.fromLabel}</span>
              </button>
            )}
            {endNodeId && endNodeId !== startNodeId && (
              <button type="button" title={`飞往末端：${edge.toLabel}`} onClick={() => onFlyToEntity(endNodeId)}>
                <AimOutlined aria-hidden /> <span>飞往末端：{edge.toLabel}</span>
              </button>
            )}
          </div>
        </div>

        <div className="dx-grid-regime-chart">
          <div className="dx-grid-section-title">
            六大典型工况潮流对比 {onRegimeChange && <small>点击柱条联动切换全网工况</small>}
          </div>
          {!edge.hasTide ? (
            <p className="dx-grid-muted">该通道未采集六工况历史断面数据。</p>
          ) : (
            <div className="dx-grid-bars" role="group" aria-label="六工况潮流对比柱状图">
              {TIDE_REGIMES.map(r => {
                const val = edge.tide[r.key]
                const ratio = val !== null ? Math.max(8, Math.round((Math.abs(val) / maxAbs) * 100)) : 0
                const neg = val !== null && val < 0
                return (
                  <button
                    key={r.key}
                    type="button"
                    aria-pressed={regime === r.key}
                    className={regime === r.key ? 'dx-grid-bar-col is-current' : 'dx-grid-bar-col'}
                    title={`${r.label}：${val !== null ? val.toFixed(1) + ' MW' : '无数据'}`}
                    onClick={() => onRegimeChange?.(r.key)}
                  >
                    <span className="dx-grid-bar-val">{val !== null ? Math.round(val) : '—'}</span>
                    <span className="dx-grid-bar-track">
                      {val !== null && (
                        <span
                          className={neg ? 'dx-grid-bar-fill is-neg' : 'dx-grid-bar-fill'}
                          style={{ height: `${ratio}%` }}
                        />
                      )}
                    </span>
                    <span className="dx-grid-bar-lbl">{r.shortLabel}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </section>
    )
  }

  if (insight.kind === 'node' && insight.node) {
    const node = insight.node
    return (
      <section className="dx-grid-card" aria-label="厂站拓扑与机组详情">
        <div className="dx-grid-card-badges">
          {node.isGasTurbine && (
            <span className="dx-grid-tag is-gas">
              <FireOutlined aria-hidden /> {node.rawBizType === 'substation' ? '燃机接入站' : '燃机电厂'}
            </span>
          )}
          <span className="dx-grid-tag">{node.zone}电网</span>
          {node.voltageLabel && <span className="dx-grid-tag">{node.voltageLabel}</span>}
          {(node.unitCapacity || node.transformerVolume) && (
            <span className="dx-grid-tag">
              {node.unitCapacity
                ? `装机 ${/\d$/.test(node.unitCapacity) ? node.unitCapacity + 'MW' : node.unitCapacity}`
                : `主变 ${/\d$/.test(node.transformerVolume) ? node.transformerVolume + 'MVA' : node.transformerVolume}`}
            </span>
          )}
        </div>

        {node.units.length > 0 && (
          <div className="dx-grid-units">
            <div className="dx-grid-section-title">在册机组 / 主设备 ({node.units.length})</div>
            <div className="dx-grid-unit-chips">
              {node.units.map(unit => (
                <span key={unit} className="dx-grid-unit-chip" title={unit}>{unit}</span>
              ))}
              {node.maintenanceTags.map(tag => (
                <span key={tag} className="dx-grid-unit-chip is-maint" title={`检修 · ${tag}`}>检修 · {tag}</span>
              ))}
            </div>
          </div>
        )}

        {insight.counterpart && (
          <button
            type="button"
            className="dx-grid-counterpart-btn"
            onClick={() => onFlyToEntity(insight.counterpart!.id)}
          >
            <AimOutlined aria-hidden />
            <span>跨江/跨区对端直达：<b>{insight.counterpart.name}</b>（{insight.counterpart.zone}）</span>
          </button>
        )}

        {insight.peerConnections.length > 0 && (
          <div className="dx-grid-peers">
            <div className="dx-grid-section-title">
              <BranchesOutlined aria-hidden /> 一度直连线路与对端站 ({insight.peerConnections.length})
            </div>
            <div className="dx-grid-peer-list">
              {insight.peerConnections.slice(0, 18).map(conn => {
                const sample = live.samples[`${conn.edgeId}-flow`]
                const mw = typeof sample?.value === 'number' ? sample.value : conn.tide[regime]
                return (
                  <div key={conn.edgeId} className="dx-grid-peer-row">
                    <button
                      type="button"
                      className="dx-grid-peer-line"
                      title={`飞往线路：${conn.edgeName}`}
                      onClick={() => onFlyToEntity(conn.edgeId)}
                    >
                      <b title={conn.edgeName}>{conn.edgeName}</b>
                      <small>{conn.voltageLabel}</small>
                    </button>
                    <span className="dx-grid-peer-mw">
                      {conn.hasTide && mw !== null ? `${mw > 0 ? '+' : ''}${mw.toFixed(0)} MW` : '无记录'}
                    </span>
                    {conn.peerId && (
                      <button
                        type="button"
                        className="dx-grid-peer-station"
                        title={`飞往对端厂站：${conn.peerName}`}
                        onClick={() => onFlyToEntity(conn.peerId!)}
                      >
                        → {conn.peerName}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </section>
    )
  }

  return null
}
