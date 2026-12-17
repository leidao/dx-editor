import { useMemo, type ReactNode } from 'react'
import type { SourceConfig } from './model'
import { sourceLabels } from './rules'

// The suffix often holds the only distinguishing part of two gateway IDs.
export function compactSourceLabel(label: string) {
  const chars = Array.from(label)
  return chars.length <= 22 ? label : chars.slice(0, 10).join('') + '…' + chars.slice(-10).join('')
}

// Keep the choices and the selected source on a new bay or point in sync.
export function useSourceChoices(sources: SourceConfig[]) {
  return useMemo(() => {
    const labels = sourceLabels(sources)
    const options = Array.from(labels, ([value, label]) => ({
      value, label, search: value + ' ' + label
    }))
    return {
      labels,
      selectProps: {
        options, showSearch: true, optionFilterProp: 'search',
        optionRender: ({ label }: { label?: ReactNode }) => <span className="dx-source-choice">{label}</span>
      }
    }
  }, [sources])
}
