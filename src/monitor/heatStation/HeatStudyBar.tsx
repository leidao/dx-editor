import { HEAT_SCENARIOS, type HeatScenarioKey } from './plant'
import '../chengjiang/study.scss'

export type HeatViewDimension = '2d' | '25d'

type Props = {
  scenario: HeatScenarioKey
  dimension: HeatViewDimension
  hasOverrides: boolean
  onScenarioChange: (next: HeatScenarioKey) => void
  onDimensionChange: (next: HeatViewDimension) => void
  onResetOverrides: () => void
}

export default function HeatStudyBar({
  scenario,
  dimension,
  hasOverrides,
  onScenarioChange,
  onDimensionChange,
  onResetOverrides
}: Props) {
  const current = HEAT_SCENARIOS.find(item => item.id === scenario) ?? HEAT_SCENARIOS[0]

  return (
    <section className="dx-study" aria-label="智慧换热站工况与视角切换">
      <div className="dx-study-controls">
        <strong>工艺工况</strong>
        <div className="dx-study-tabs" role="group" aria-label="换热站典型工况切换">
          {HEAT_SCENARIOS.map(item => (
            <button
              key={item.id}
              type="button"
              aria-pressed={scenario === item.id}
              onClick={() => onScenarioChange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <select
          className="dx-study-switch"
          aria-label="选择换热站工况"
          value={scenario}
          onChange={e => onScenarioChange(e.target.value as HeatScenarioKey)}
        >
          {HEAT_SCENARIOS.map(item => (
            <option key={item.id} value={item.id}>{item.label}</option>
          ))}
        </select>

        <div className="dx-study-tabs dx-heat-dim-tabs" role="group" aria-label="2D与2.5D组态视角切换">
          <button
            type="button"
            aria-pressed={dimension === '2d'}
            onClick={() => onDimensionChange('2d')}
          >
            2D 扁平组态
          </button>
          <button
            type="button"
            aria-pressed={dimension === '25d'}
            onClick={() => onDimensionChange('25d')}
          >
            2.5D 轴测立体
          </button>
        </div>
      </div>

      <div className="dx-study-hint">
        <span>{current.summary}</span>
        {hasOverrides && (
          <button type="button" onClick={onResetOverrides}>
            恢复工况默认泵态
          </button>
        )}
        <output aria-label="组态交互提示">
          视角：<b>{dimension === '2d' ? '2D 平面工艺大屏' : '2.5D 轴测立体工艺'}</b> · 可直点画布顶部「开 / 关」启停水泵
        </output>
      </div>
    </section>
  )
}
