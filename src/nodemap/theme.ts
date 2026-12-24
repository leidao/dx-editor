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
  dark: {
    background: '#08101D',
    boardFill: '#0C1626',
    boardStroke: '#1B2D48',
    zoneWatermark: 'rgba(148, 179, 218, 0.07)',
    riverFill: 'rgba(20, 56, 98, 0.72)',
    riverStroke: 'rgba(56, 139, 219, 0.42)',
    riverWave: 'rgba(103, 184, 255, 0.22)',
    dimAlpha: 0.14,
    textPrimary: '#E6F0FF',
    textSecondary: '#97B0CE',
    textHalo: 'rgba(8, 16, 29, 0.88)',
    externalPillFill: '#122238',
    externalPillStroke: '#3B5B85',
    externalPillText: '#D8E8FF',
    selectedRing: '#38BDF8',
    hoverRing: '#FBBF24',
    batchRing: '#F59E0B',
    edges: {
      sub220: { stroke: '#355074', width: 3.4, particle: '#7DD3FC', glow: '#38BDF8' },
      main500: { stroke: '#E07460', width: 7.5, particle: '#FDE68A', glow: '#FB923C' },
      uhv1000: { stroke: '#818CF8', width: 12, particle: '#E0E7FF', glow: '#818CF8' },
      hvdc1011: { stroke: '#38BDF8', width: 18, particle: '#BAE6FD', glow: '#0EA5E9' },
      riverRed1012: { stroke: '#F43F5E', width: 12, particle: '#FECDD3', glow: '#F43F5E' },
      riverPurple1013: { stroke: '#A855F7', width: 12.5, particle: '#F3E8FF', glow: '#A855F7' },
      keyChannel1014: { stroke: '#3B82F6', width: 18, particle: '#BFDBFE', glow: '#3B82F6' }
    },
    nodes: {
      gasTurbine: { fill: '#F59E0B', stroke: '#FEF3C7', labelColor: '#FCD34D', radius: 13 },
      powerPlant: { fill: '#EF4444', stroke: '#FEE2E2', labelColor: '#FCA5A5', radius: 12 },
      converterStation: { fill: '#06B6D4', stroke: '#CFFAFE', labelColor: '#67E8F9', radius: 15 },
      storageStation: { fill: '#10B981', stroke: '#D1FAE5', labelColor: '#6EE7B7', radius: 13 },
      substation: { fill: '#4B6B94', stroke: '#B8CCE4', labelColor: '#9AB2CF', radius: 8.5 },
      switchStation: { fill: '#6366F1', stroke: '#E0E7FF', labelColor: '#A5B4FC', radius: 10 },
      offshoreWind: { fill: '#14B8A6', stroke: '#CCFBF1', labelColor: '#5EEAD4', radius: 9.5 },
      onshoreWind: { fill: '#38BDF8', stroke: '#E0F2FE', labelColor: '#7DD3FC', radius: 9.5 },
      solarStation: { fill: '#EAB308', stroke: '#FEF9C3', labelColor: '#FDE047', radius: 9.5 },
      externalNode: { fill: '#15263E', stroke: '#4A6E9B', labelColor: '#D8E8FF', radius: 14 },
      linkPoint: { fill: '#0284C7', stroke: '#BAE6FD', labelColor: '#7DD3FC', radius: 14 }
    }
  },
  light: {
    background: '#E3EAF3',
    boardFill: '#EEF3F9',
    boardStroke: '#C8D6E6',
    zoneWatermark: 'rgba(30, 64, 110, 0.055)',
    riverFill: 'rgba(167, 203, 238, 0.62)',
    riverStroke: 'rgba(99, 152, 209, 0.58)',
    riverWave: 'rgba(255, 255, 255, 0.55)',
    dimAlpha: 0.17,
    textPrimary: '#162B46',
    textSecondary: '#47617F',
    textHalo: 'rgba(244, 248, 253, 0.92)',
    externalPillFill: '#FFFFFF',
    externalPillStroke: '#8EA7C4',
    externalPillText: '#1E3A5F',
    selectedRing: '#0284C7',
    hoverRing: '#D97706',
    batchRing: '#EA580C',
    edges: {
      // 相比母舰原版浅灰底配 #F5F6F9 白线看不清，采用清晰蓝灰钢线保证高可读对比度
      sub220: { stroke: '#9DB2CA', width: 3.4, particle: '#0284C7', glow: '#0EA5E9' },
      main500: { stroke: '#D96B59', width: 7.8, particle: '#B42318', glow: '#EA580C' },
      uhv1000: { stroke: '#5F65D9', width: 12, particle: '#312E81', glow: '#4F46E5' },
      hvdc1011: { stroke: '#0284C7', width: 18, particle: '#075985', glow: '#0284C7' },
      riverRed1012: { stroke: '#DC2626', width: 12, particle: '#FFF1F2', glow: '#DC2626' },
      riverPurple1013: { stroke: '#7C3AED', width: 12.5, particle: '#F5F3FF', glow: '#7C3AED' },
      keyChannel1014: { stroke: '#2563EB', width: 18, particle: '#1E3A8A', glow: '#2563EB' }
    },
    nodes: {
      gasTurbine: { fill: '#D97706', stroke: '#FFFFFF', labelColor: '#9A3412', radius: 13 },
      powerPlant: { fill: '#DC2626', stroke: '#FFFFFF', labelColor: '#991B1B', radius: 12 },
      converterStation: { fill: '#0891B2', stroke: '#FFFFFF', labelColor: '#155E75', radius: 15 },
      storageStation: { fill: '#059669', stroke: '#FFFFFF', labelColor: '#065F46', radius: 13 },
      substation: { fill: '#4E6785', stroke: '#FFFFFF', labelColor: '#3B526E', radius: 8.5 },
      switchStation: { fill: '#4F46E5', stroke: '#FFFFFF', labelColor: '#3730A3', radius: 10 },
      offshoreWind: { fill: '#0D9488', stroke: '#FFFFFF', labelColor: '#115E59', radius: 9.5 },
      onshoreWind: { fill: '#0284C7', stroke: '#FFFFFF', labelColor: '#075985', radius: 9.5 },
      solarStation: { fill: '#CA8A04', stroke: '#FFFFFF', labelColor: '#854D0E', radius: 9.5 },
      externalNode: { fill: '#FFFFFF', stroke: '#7A95B5', labelColor: '#1E3A5F', radius: 14 },
      linkPoint: { fill: '#0284C7', stroke: '#FFFFFF', labelColor: '#0369A1', radius: 14 }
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
