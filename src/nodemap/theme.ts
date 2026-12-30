import type { EdgeCategory, NodeCategory, NodeMapTheme } from './types'

export type ThemePalette = {
  background: string
  boardFill: string
  boardStroke: string
  zoneWatermark: string
  riverFill: string
  riverStroke: string
  riverWave: string
  dimAlpha: number
  textPrimary: string
  textSecondary: string
  textHalo: string
  externalPillFill: string
  externalPillStroke: string
  externalPillText: string
  selectedRing: string
  hoverRing: string
  batchRing: string
  edges: Record<EdgeCategory, { stroke: string; width: number; particle: string; glow: string }>
  nodes: Record<NodeCategory, { fill: string; stroke: string; labelColor: string; radius: number }>
}

export const NODE_MAP_THEMES: Record<NodeMapTheme, ThemePalette> = {
  light: {
    background: '#F3EFE6',
    boardFill: '#FBF9F4',
    boardStroke: '#D6D1C4',
    zoneWatermark: 'rgba(27, 46, 44, 0.055)',
    riverFill: 'rgba(167, 211, 204, 0.58)',
    riverStroke: 'rgba(44, 94, 88, 0.42)',
    riverWave: 'rgba(251, 249, 244, 0.76)',
    dimAlpha: 0.28,
    textPrimary: '#162423',
    textSecondary: '#4A625E',
    textHalo: 'rgba(251, 249, 244, 0.95)',
    externalPillFill: '#FFFFFF',
    externalPillStroke: '#506561',
    externalPillText: '#162423',
    selectedRing: '#2C5E58',
    hoverRing: '#4A625E',
    batchRing: '#B83B2A',
    edges: {
      // 220kV 采用清透冷银蓝退后做底网，让 500kV 珊瑚橙、特高压靛紫、跨江中国红与燃机琥珀金一眼跳出
      sub220: { stroke: '#C3D0E0', width: 2.6, particle: '#475569', glow: '#94A3B8' },
      main500: { stroke: '#E05D44', width: 7.8, particle: '#FFFBEB', glow: '#EA580C' },
      uhv1000: { stroke: '#4F46E5', width: 12, particle: '#FFFFFF', glow: '#4F46E5' },
      hvdc1011: { stroke: '#0284C7', width: 18, particle: '#FFFFFF', glow: '#0284C7' },
      riverRed1012: { stroke: '#DC2626', width: 12.2, particle: '#FFFFFF', glow: '#DC2626' },
      riverPurple1013: { stroke: '#7C3AED', width: 12.6, particle: '#FFFFFF', glow: '#7C3AED' },
      keyChannel1014: { stroke: '#2563EB', width: 18, particle: '#FFFFFF', glow: '#2563EB' }
    },
    nodes: {
      gasTurbine: { fill: '#F59E0B', stroke: '#FFFFFF', labelColor: '#9A3412', radius: 14 },
      powerPlant: { fill: '#DC2626', stroke: '#FFFFFF', labelColor: '#991B1B', radius: 12.5 },
      converterStation: { fill: '#0891B2', stroke: '#FFFFFF', labelColor: '#0E7490', radius: 15.5 },
      storageStation: { fill: '#059669', stroke: '#FFFFFF', labelColor: '#065F46', radius: 13 },
      substation: { fill: '#64748B', stroke: '#FFFFFF', labelColor: '#334155', radius: 8 },
      switchStation: { fill: '#4F46E5', stroke: '#FFFFFF', labelColor: '#3730A3', radius: 10 },
      offshoreWind: { fill: '#0D9488', stroke: '#FFFFFF', labelColor: '#0F766E', radius: 10 },
      onshoreWind: { fill: '#0284C7', stroke: '#FFFFFF', labelColor: '#0369A1', radius: 9.5 },
      solarStation: { fill: '#D97706', stroke: '#FFFFFF', labelColor: '#92400E', radius: 9.5 },
      externalNode: { fill: '#FFFFFF', stroke: '#3B82F6', labelColor: '#0F172A', radius: 14 },
      linkPoint: { fill: '#0284C7', stroke: '#FFFFFF', labelColor: '#0369A1', radius: 14 }
    }
  },
  dark: {
    background: '#0E1716',
    boardFill: '#13201F',
    boardStroke: '#263D3A',
    zoneWatermark: 'rgba(150, 210, 196, 0.08)',
    riverFill: 'rgba(34, 74, 69, 0.64)',
    riverStroke: 'rgba(107, 168, 154, 0.46)',
    riverWave: 'rgba(150, 210, 196, 0.24)',
    dimAlpha: 0.26,
    textPrimary: '#EFECE4',
    textSecondary: '#A2BBB6',
    textHalo: 'rgba(14, 23, 22, 0.92)',
    externalPillFill: '#1A2B29',
    externalPillStroke: '#6BA89A',
    externalPillText: '#EFECE4',
    selectedRing: '#96D2C4',
    hoverRing: '#8BA8A2',
    batchRing: '#E06250',
    edges: {
      sub220: { stroke: '#4A6991', width: 3.0, particle: '#94A3B8', glow: '#64748B' },
      main500: { stroke: '#F97316', width: 7.5, particle: '#FEF3C7', glow: '#FB923C' },
      uhv1000: { stroke: '#818CF8', width: 12, particle: '#FFFFFF', glow: '#818CF8' },
      hvdc1011: { stroke: '#38BDF8', width: 18, particle: '#FFFFFF', glow: '#0EA5E9' },
      riverRed1012: { stroke: '#F43F5E', width: 12, particle: '#FFFFFF', glow: '#F43F5E' },
      riverPurple1013: { stroke: '#C084FC', width: 12.5, particle: '#FFFFFF', glow: '#A855F7' },
      keyChannel1014: { stroke: '#3B82F6', width: 18, particle: '#FFFFFF', glow: '#3B82F6' }
    },
    nodes: {
      gasTurbine: { fill: '#F59E0B', stroke: '#FFFFFF', labelColor: '#FDE68A', radius: 13.5 },
      powerPlant: { fill: '#EF4444', stroke: '#FFFFFF', labelColor: '#FECACA', radius: 12 },
      converterStation: { fill: '#06B6D4', stroke: '#FFFFFF', labelColor: '#A5F3FC', radius: 15.5 },
      storageStation: { fill: '#10B981', stroke: '#FFFFFF', labelColor: '#A7F3D0', radius: 13 },
      substation: { fill: '#5B7BA6', stroke: '#E2E8F0', labelColor: '#CBD5E1', radius: 8.5 },
      switchStation: { fill: '#6366F1', stroke: '#FFFFFF', labelColor: '#C7D2FE', radius: 10 },
      offshoreWind: { fill: '#14B8A6', stroke: '#FFFFFF', labelColor: '#99F6E4', radius: 9.5 },
      onshoreWind: { fill: '#38BDF8', stroke: '#FFFFFF', labelColor: '#BAE6FD', radius: 9.5 },
      solarStation: { fill: '#EAB308', stroke: '#FFFFFF', labelColor: '#FEF08A', radius: 9.5 },
      externalNode: { fill: '#1E3350', stroke: '#60A5FA', labelColor: '#F1F5F9', radius: 14 },
      linkPoint: { fill: '#0284C7', stroke: '#FFFFFF', labelColor: '#BAE6FD', radius: 14 }
    }
  }
}

export function externalCapsuleSize(name: string): { width: number; height: number } {
  const chars = Math.max(2, Math.min(8, Array.from(name).length))
  return { width: 30, height: chars * 18 + 22 }
}

export function nodeVisualRadius(category: NodeCategory, voltage: string, baseRadius: number): number {
  if (category === 'substation') {
    if (voltage === '1000') return 14
    if (voltage === '500') return 10.5
    return baseRadius
  }
  if (category === 'powerPlant' && voltage === '500') return 13.5
  return baseRadius
}
