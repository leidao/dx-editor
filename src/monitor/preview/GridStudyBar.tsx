import { AimOutlined, BulbOutlined, EyeOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { GRID_PRESETS, gridNodeMapSampler, type GridNodeMapMeta, type GridPresetKey } from '@/nodemap/dxDrawingCase'
import { TIDE_REGIMES, type TideRegimeKey } from '@/nodemap/types'
import type { RuntimeSnapshot } from '../model'
import type { MonitorRuntime } from '../runtime'

type Props = {
  meta: GridNodeMapMeta
  regime: TideRegimeKey
  preset: GridPresetKey
  dimension: '2d' | '25d'
  theme: 'dark' | 'light'
  show220Lines: boolean
  full220Flow: boolean
  showLabels: boolean
  live: RuntimeSnapshot
  runtime: MonitorRuntime
  onRegimeChange: (next: TideRegimeKey) => void
  onPresetChange: (preset: GridPresetKey) => void
  onDimensionChange: (next: '2d' | '25d') => void
  onToggle220Lines: () => void
  onToggleFull220Flow: () => void
  onToggleLabels: () => void
  onToggleTheme: () => void
  onLocateEntity: (entityId: string) => void
}

export default function GridStudyBar({
  meta,
  regime,
  preset,
  dimension,
  theme,
  show220Lines,
  full220Flow,
  showLabels,
  live,
  runtime,
  onRegimeChange,
  onPresetChange,
  onDimensionChange,
  onToggle220Lines,
  onToggleFull220Flow,
  onToggleLabels,
  onToggleTheme,
  onLocateEntity
}: Props) {
  const summary = meta.summaryByRegime[regime]
  const manual = Object.keys(live.overrides).length
  const crossDir = summary.crossRiverMw >= 0 ? '北电南送' : '南电北送'

  return (
    <section className="dx-study dx-grid-study" aria-label="长洲电网运行工况">
      <div className="dx-study-controls">
        <strong>六大工况</strong>
        <div className="dx-study-tabs" role="group" aria-label="六大典型工况切换">
          {TIDE_REGIMES.map(item => (
            <button
              key={item.key}
              type="button"
              aria-pressed={regime === item.key}
              title={item.label}
              onClick={() => onRegimeChange(item.key)}
            >
              {item.shortLabel}
            </button>
          ))}
        </div>
        <select
          aria-label="切换工况"
          className="dx-study-switch"
          value={regime}
          onChange={e => onRegimeChange(e.target.value as TideRegimeKey)}
        >
          {TIDE_REGIMES.map(item => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </select>

        <select
          aria-label="专题与分区聚焦"
          className="dx-grid-preset-select"
          value={preset}
          onChange={e => onPresetChange(e.target.value as GridPresetKey)}
        >
          {GRID_PRESETS.map(p => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>

        <div className="dx-grid-layer-pills" role="group" aria-label="图层与潮流开关">
          <button
            type="button"
            aria-pressed={show220Lines}
            title="显示或隐藏 1328 条 220kV 输电底网"
            onClick={onToggle220Lines}
          >
            <EyeOutlined aria-hidden />
            <span>220kV网</span>
          </button>
          <button
            type="button"
            aria-pressed={full220Flow}
            title="默认仅激活主干网与当前聚焦支路潮流；开启后全网 220kV 有功支路同步流动"
            onClick={onToggleFull220Flow}
          >
            <ThunderboltOutlined aria-hidden />
            <span>220kV潮流</span>
          </button>
          <button
            type="button"
            aria-pressed={showLabels}
            title="开关厂站名称智能抽稀标注"
            onClick={onToggleLabels}
          >
            <span>站名</span>
          </button>
          <button
            type="button"
            aria-pressed={theme === 'dark'}
            title={theme === 'light' ? '切换至深色夜间调度主题' : '切换至明亮清透白昼主题'}
            onClick={onToggleTheme}
          >
            <BulbOutlined aria-hidden />
            <span>{theme === 'light' ? '深色' : '亮色'}</span>
          </button>
        </div>

        {summary.peakEdgeId && (
          <button
            type="button"
            className="dx-study-focus"
            title={`定位当前最大功率断面：${summary.peakEdgeName}`}
            onClick={() => onLocateEntity(summary.peakEdgeId)}
          >
            <AimOutlined aria-hidden />
            <span>重载断面</span>
          </button>
        )}

        <div className="dx-dim-tabs" role="group" aria-label="切换节点地图 2D 与 2.5D 视图">
          <button
            type="button"
            aria-pressed={dimension === '2d'}
            onClick={() => onDimensionChange('2d')}
          >
            2D 平面拓扑
          </button>
          <button
            type="button"
            aria-pressed={dimension === '25d'}
            onClick={() => onDimensionChange('25d')}
          >
            2.5D 立体沙盘
          </button>
        </div>
      </div>

      <div className="dx-study-hint">
        <span role="status">
          {manual ? `已叠加 ${manual} 项手动模拟调试值。` : summary.tip}
        </span>
        {manual > 0 && (
          <button type="button" onClick={() => runtime.setSimulation(gridNodeMapSampler(regime, meta), true)}>
            清除 {manual} 项手动值
          </button>
        )}
        <output aria-label="工况读数" aria-live="off">
          跨江断面({crossDir}) <b>{Math.abs(summary.crossRiverMw).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} MW</b>
          <span className="dx-grid-metric-sep">·</span>
          29座燃机 <b>{summary.gasOutputMw.toLocaleString('zh-CN', { maximumFractionDigits: 0 })} MW</b>
        </output>
      </div>
    </section>
  )
}
