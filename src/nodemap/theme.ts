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
    background: '#EDF2F7',
    boardFill: '#F8FAFC',
    boardStroke: '#CBD5E1',
    zoneWatermark: 'rgba(15, 23, 42, 0.055)',
    riverFill: 'rgba(191, 219, 254, 0.78)',
    riverStroke: 'rgba(96, 165, 250, 0.65)',
    riverWave: 'rgba(255, 255, 255, 0.72)',
    dimAlpha: 0.28,
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    textHalo: 'rgba(248, 250, 252, 0.95)',
    externalPillFill: '#FFFFFF',
    externalPillStroke: '#64748B',
    externalPillText: '#0F172A',
    selectedRing: '#334155',
    hoverRing: '#64748B',
    batchRing: '#B45309',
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
    background: '#111D2E',
    boardFill: '#16253B',
    boardStroke: '#2A4365',
    zoneWatermark: 'rgba(186, 214, 247, 0.09)',
    riverFill: 'rgba(30, 78, 136, 0.72)',
    riverStroke: 'rgba(96, 165, 250, 0.48)',
    riverWave: 'rgba(147, 197, 253, 0.28)',
    dimAlpha: 0.26,
    textPrimary: '#F1F5F9',
    textSecondary: '#B4C6DC',
    textHalo: 'rgba(17, 29, 46, 0.9)',
    externalPillFill: '#1E3350',
    externalPillStroke: '#64748B',
    externalPillText: '#F1F5F9',
    selectedRing: '#CBD5E1',
    hoverRing: '#94A3B8',
    batchRing: '#D97706',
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
