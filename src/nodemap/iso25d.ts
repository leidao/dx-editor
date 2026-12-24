import type { IObject } from '@/dxCanvas'
import { createBinding, type Binding, type Drawing, type Project } from '@/monitor/model'
import type { GridLabelLodEntry } from './dxDrawingCase'
import { TIDE_REGIMES, type EdgeCategory, type GridDataset, type GridEdgeRecord, type GridNodeRecord } from './types'

/**
 * 省级主干电网 2.5D 赛博全息数字孪生沙盘（大倾角轴测台地 + 高空光弧飞线垂幕 + 动态功率全息光柱）：
 * - 采用 -16° 方位旋转 + 54° 大俯仰立体指挥台投影，露出厚达 96 单位的双立面装甲底座、全息激光刻线与下陷式发光长江能量河谷；
 * - 三层空间海拔彻底拉开与 2D 平面图的视觉代差，同时保持 220kV 密集区清爽可读：
 *   1. Z = 0（全息电路底网层）：1,328 条 220kV 细线化作微光蚀刻电路迹线，800+ 座 220kV 站化作贴地菱形微晶焊盘，零遮挡、零图元膨胀；
 *   2. Z = 24（中层骨干走廊 + 动态旋转风机群）：500kV 主干网悬浮走线，东部沿海海上风电群配备实时旋转的发光风轮；
 *   3. Z = 150~235（高空霓虹飞线 + 全息垂幕 + 动态功率光柱）：特高压/直流/跨江大通道以百米级空间高度飞越全省与长江断面，
 *      由 MonitorBoard 单次合批 additive ('lighter') 叠加渲染垂直激光能量垂幕、流光彗星尾迹、地面旋转雷达环及随实时 MW 出力升降的立式全息能量光柱。
 */

const SLAB_THICK = 96
const CANYON_DROP = 26

export type Grid25DBeaconMeta = {
  entityId: string
  pointId: string
  name: string
  kind: 'gas' | 'converter' | 'uhv' | 'plant' | 'storage'
  gx: number
  gy: number
  baseRadius: number
  minPillarWorld: number
  maxPillarWorld: number
  refMw: number
  glowRgb: string
  coreHex: string
}

export type Grid25DWindRotorMeta = {
  entityId: string
  pointId: string
  hubX: number
  hubY: number
  bladeWorld: number
  offshore: boolean
  phaseOffset: number
}

export type Grid25DFlylineMeta = {
  entityId: string
  pointId: string
  category: EdgeCategory
  hasTide: boolean
  glowRgb: string
  coreHex: string
  widthWorld: number
  speed: number
  elevatedPts: [number, number][]
  groundPts: [number, number][]
}

export type Grid25DVfxMeta = {
  beacons: Grid25DBeaconMeta[]
  windRotors: Grid25DWindRotorMeta[]
  flylines: Grid25DFlylineMeta[]
}

type Projector25D = {
  cx: number
  cy: number
  rawMinX: number
  rawMaxX: number
  rawMinY: number
  rawMaxY: number
  riverY: number
  project: (x: number, y: number, z?: number) => [number, number]
  riverCenterYAtX: (x: number) => number
  isInRiverCanyon: (x: number, y: number) => boolean
}

function createProjector(dataset: GridDataset): Projector25D {
  const padX = 160
  const padY = 140
  const rawMinX = Math.floor(dataset.bounds.minX - padX)
  const rawMaxX = Math.ceil(dataset.bounds.maxX + padX)
  const rawMinY = Math.floor(dataset.bounds.minY - padY)
  const rawMaxY = Math.ceil(dataset.bounds.maxY + padY)
  const cx = (rawMinX + rawMaxX) / 2
  const cy = (rawMinY + rawMaxY) / 2
  const riverY = Math.round(dataset.riverY)
  const spanW = Math.max(1, rawMaxX - rawMinX - 48)

  const riverCenterYAtX = (x: number): number => {
    const t = Math.max(0, Math.min(1, (x - (rawMinX + 24)) / spanW))
    return riverY + Math.sin(t * Math.PI * 2.15 - 0.35) * 22 - t * 28
  }

  const isInRiverCanyon = (x: number, y: number): boolean => {
    return Math.abs(y - riverCenterYAtX(x)) <= 42
  }

  // 大倾角轴测指挥台投影：既保留“北上南下、长江横贯东西”的宏观方位，又呈现强烈的 3D 斜向透视纵深与双侧厚装甲立面
  const project = (x: number, y: number, z = 0): [number, number] => {
    const dx = x - cx
    const dy = y - cy
    const gx = cx + dx * 0.96 - dy * 0.27
    const gy = cy + (dx * 0.135 + dy * 0.96) * 0.54 - z
    return [Number(gx.toFixed(1)), Number(gy.toFixed(1))]
  }

  return {
    cx,
    cy,
    rawMinX,
    rawMaxX,
    rawMinY,
    rawMaxY,
    riverY,
    project,
    riverCenterYAtX,
    isInRiverCanyon
  }
}

function encodeSvgRect(body: string, w: number, h: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`
  return 'data:image/svg+xml,' + encodeURIComponent(svg)
}

/** 跨江高空大跨越全息钢构悬索高塔 SVG */
const RIVER_PYLON_25D_SVG = encodeSvgRect(
  '<defs>' +
    '<linearGradient id="rpGlow" x1="0" y1="1" x2="0" y2="0"><stop offset="0%" stop-color="#0284C7"/><stop offset="55%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#E0F2FE"/></linearGradient>' +
  '</defs>' +
  '<ellipse cx="22" cy="70" rx="16" ry="6.2" fill="#00F0FF" fill-opacity="0.22"/>' +
  '<polygon points="22,63.5 35,69.5 22,75.5 9,69.5" fill="#0C2542" stroke="#38BDF8" stroke-width="1.4"/>' +
  '<path d="M13 69.5L19.8 8H24.2L31 69.5M15 52H29M17.2 35H26.8M13.6 68.5L28.4 52M30.4 68.5L15.6 52M15.4 52L26.5 35M28.6 52L17.5 35" fill="none" stroke="url(#rpGlow)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<path d="M7 17H37L30 12.5H14ZM10 26.5H34" fill="none" stroke="#7DD3FC" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<circle cx="22" cy="7" r="3.2" fill="#FFFFFF" stroke="#00F0FF" stroke-width="1.5"/>',
  44,
  78
)

/** 12 类赛博全息 2.5D 立体场站地标 SVG（内置等轴测三面发光棱镜与能量底座，由 MonitorBoard 一次性预烘焙为 12 张共享位图） */
const GRID_SYMBOLS_25D = {
  gasTurbine: {
    size: [74, 84] as [number, number],
    baseAnchor: [37, 68] as [number, number],
    anchorZ: 34,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="gtPad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FDE047"/><stop offset="100%" stop-color="#EA580C"/></linearGradient>' +
        '<linearGradient id="gtLeft" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#FBBF24"/><stop offset="100%" stop-color="#B45309"/></linearGradient>' +
        '<linearGradient id="gtRight" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#D97706"/><stop offset="100%" stop-color="#451A03"/></linearGradient>' +
        '<linearGradient id="gtStack" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#92400E"/><stop offset="42%" stop-color="#FEF08A"/><stop offset="100%" stop-color="#78350F"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="25" cy="48.5" rx="23" ry="9" fill="#F59E0B" fill-opacity="0.28"/>' +
      '<polygon points="25,35.5 48,46.5 25,56 2,46.5" fill="#1C1408" stroke="url(#gtPad)" stroke-width="2" stroke-linejoin="round"/>' +
      '<polygon points="25,38.2 43.5,46.5 25,53.5 6.5,46.5" fill="#F59E0B" fill-opacity="0.28" stroke="#FDE047" stroke-width="1"/>' +
      '<polygon points="10.5,24.5 25,32 25,50 10.5,42.5" fill="url(#gtLeft)" stroke="#FEF08A" stroke-width="1" stroke-linejoin="round"/>' +
      '<polygon points="39.5,24.5 25,32 25,50 39.5,42.5" fill="url(#gtRight)" stroke="#F59E0B" stroke-width="0.9" stroke-linejoin="round"/>' +
      '<polygon points="25,17.2 39.5,24.5 25,32 10.5,24.5" fill="#FEF08A" stroke="#FFFFFF" stroke-width="1.3" stroke-linejoin="round"/>' +
      '<rect x="16" y="6" width="6.5" height="18.5" rx="3" fill="url(#gtStack)" stroke="#FEF9C3" stroke-width="0.7"/>' +
      '<ellipse cx="19.2" cy="6.5" rx="3.2" ry="1.6" fill="#FFFFFF" stroke="#F59E0B" stroke-width="1"/>' +
      '<rect x="27.2" y="8" width="6.5" height="17.5" rx="3" fill="url(#gtStack)" stroke="#FEF9C3" stroke-width="0.7"/>' +
      '<ellipse cx="30.4" cy="8.5" rx="3.2" ry="1.6" fill="#FFFFFF" stroke="#F59E0B" stroke-width="1"/>' +
      '<path d="M18 34.8C20.4 37.8 21.6 39.8 21.6 42.1C21.6 44.4 19.9 46 18 46C16.1 46 14.5 44.4 14.5 42.1C14.5 40 15.8 37.8 18 34.8Z" fill="#FFFFFF"/>',
      50,
      58
    )
  },
  converterStation: {
    size: [82, 86] as [number, number],
    baseAnchor: [41, 70] as [number, number],
    anchorZ: 38,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="cvLeft" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#22D3EE"/><stop offset="100%" stop-color="#0369A1"/></linearGradient>' +
        '<linearGradient id="cvRight" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0284C7"/><stop offset="100%" stop-color="#082F49"/></linearGradient>' +
        '<linearGradient id="cvTop" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="#22D3EE"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="27" cy="48.5" rx="25" ry="9.5" fill="#00F0FF" fill-opacity="0.32"/>' +
      '<polygon points="27,34.5 52,46.5 27,56.5 2,46.5" fill="#061A2E" stroke="#22D3EE" stroke-width="2" stroke-linejoin="round"/>' +
      '<polygon points="27,37.2 47.5,46.5 27,53.8 6.5,46.5" fill="#00F0FF" fill-opacity="0.2" stroke="#A5F3FC" stroke-width="1.2"/>' +
      '<polygon points="9.5,22.5 27,31 27,49.8 9.5,41.2" fill="url(#cvLeft)" stroke="#A5F3FC" stroke-width="1.1" stroke-linejoin="round"/>' +
      '<polygon points="44.5,22.5 27,31 27,49.8 44.5,41.2" fill="url(#cvRight)" stroke="#0EA5E9" stroke-width="1" stroke-linejoin="round"/>' +
      '<polygon points="27,14.2 44.5,22.5 27,31 9.5,22.5" fill="url(#cvTop)" stroke="#FFFFFF" stroke-width="1.4" stroke-linejoin="round"/>' +
      '<line x1="18.5" y1="21.5" x2="13.5" y2="8" stroke="#A5F3FC" stroke-width="2.8" stroke-linecap="round"/>' +
      '<circle cx="13.5" cy="7.5" r="2.6" fill="#FFFFFF" stroke="#00F0FF" stroke-width="1.2"/>' +
      '<line x1="27" y1="19.5" x2="27" y2="5" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round"/>' +
      '<circle cx="27" cy="4.5" r="2.8" fill="#FFFFFF" stroke="#00F0FF" stroke-width="1.3"/>' +
      '<line x1="35.5" y1="21.5" x2="40.5" y2="8" stroke="#A5F3FC" stroke-width="2.8" stroke-linecap="round"/>' +
      '<circle cx="40.5" cy="7.5" r="2.6" fill="#FFFFFF" stroke="#00F0FF" stroke-width="1.2"/>' +
      '<path d="M13.5 35.5Q16.8 32.2 20.2 35.5T24.5 35.5M13.5 40.2H24.5" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/>',
      54,
      58
    )
  },
  substation1000: {
    size: [62, 68] as [number, number],
    baseAnchor: [31, 55] as [number, number],
    anchorZ: 30,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="uLeft" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#A855F7"/><stop offset="100%" stop-color="#4338CA"/></linearGradient>' +
        '<linearGradient id="uRight" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#6366F1"/><stop offset="100%" stop-color="#1E1B4B"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="21" cy="38" rx="19" ry="7.4" fill="#A855F7" fill-opacity="0.28"/>' +
      '<polygon points="21,26.5 40,36 21,44.5 2,36" fill="#130F2E" stroke="#A855F7" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<polygon points="8.5,19 21,25.2 21,39.5 8.5,33.2" fill="url(#uLeft)" stroke="#E9D5FF" stroke-width="1"/>' +
      '<polygon points="33.5,19 21,25.2 21,39.5 33.5,33.2" fill="url(#uRight)" stroke="#818CF8" stroke-width="0.9"/>' +
      '<polygon points="21,12.8 33.5,19 21,25.2 8.5,19" fill="#E9D5FF" stroke="#FFFFFF" stroke-width="1.3"/>' +
      '<line x1="15" y1="18" x2="15" y2="6.5" stroke="#F3E8FF" stroke-width="2.4" stroke-linecap="round"/>' +
      '<circle cx="15" cy="6" r="2.1" fill="#FFFFFF" stroke="#A855F7" stroke-width="1"/>' +
      '<line x1="21" y1="19.5" x2="21" y2="4.8" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round"/>' +
      '<circle cx="21" cy="4.4" r="2.3" fill="#FFFFFF" stroke="#A855F7" stroke-width="1.1"/>' +
      '<line x1="27" y1="18" x2="27" y2="6.5" stroke="#F3E8FF" stroke-width="2.4" stroke-linecap="round"/>' +
      '<circle cx="27" cy="6" r="2.1" fill="#FFFFFF" stroke="#A855F7" stroke-width="1"/>',
      42,
      46
    )
  },
  powerPlant: {
    size: [50, 58] as [number, number],
    baseAnchor: [25, 47] as [number, number],
    anchorZ: 18,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="ppTower" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#B91C1C"/><stop offset="42%" stop-color="#FCA5A5"/><stop offset="100%" stop-color="#7F1D1D"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="18" cy="35" rx="16" ry="6.2" fill="#EF4444" fill-opacity="0.22"/>' +
      '<ellipse cx="18" cy="34" rx="14.8" ry="5.6" fill="#1F0B10" stroke="#F87171" stroke-width="1.5"/>' +
      '<polygon points="7,22.5 17,27.2 17,36.8 7,32" fill="#EF4444" stroke="#FECACA" stroke-width="0.8"/>' +
      '<polygon points="26,23 17,27.2 17,36.8 26,32.5" fill="#991B1B"/>' +
      '<polygon points="16.5,18.5 26,23 17,27.2 7,22.5" fill="#FECACA" stroke="#FFFFFF" stroke-width="1"/>' +
      '<path d="M19.2 9.8C20.3 16.5 20.6 21.8 18.5 31.2H30C27.9 21.8 28.2 16.5 29.3 9.8Z" fill="url(#ppTower)" stroke="#FEE2E2" stroke-width="1" stroke-linejoin="round"/>' +
      '<ellipse cx="24.3" cy="9.8" rx="5" ry="1.9" fill="#FFFFFF" stroke="#EF4444" stroke-width="0.9"/>',
      36,
      42
    )
  },
  storageStation: {
    size: [50, 56] as [number, number],
    baseAnchor: [25, 45] as [number, number],
    anchorZ: 18,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="stLeft" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#34D399"/><stop offset="100%" stop-color="#047857"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="18" cy="33" rx="16" ry="6" fill="#10B981" fill-opacity="0.26"/>' +
      '<polygon points="18,23.5 33.5,31 18,38 2.5,31" fill="#06221B" stroke="#34D399" stroke-width="1.6"/>' +
      '<polygon points="7.5,15.5 18,20.8 18,34 7.5,28.5" fill="url(#stLeft)" stroke="#A7F3D0" stroke-width="0.9"/>' +
      '<polygon points="28.5,15.5 18,20.8 18,34 28.5,28.5" fill="#065F46" stroke="#10B981" stroke-width="0.7"/>' +
      '<polygon points="18,10.5 28.5,15.5 18,20.8 7.5,15.5" fill="#D1FAE5" stroke="#FFFFFF" stroke-width="1.1"/>' +
      '<path d="M19.2 12.8L15 17.5H18.4L17.2 20.4L21.5 15.6H18.1Z" fill="#064E3B"/>',
      36,
      40
    )
  },
  offshoreWind: {
    size: [48, 64] as [number, number],
    baseAnchor: [24, 55] as [number, number],
    rotorHub: [24, 21.5] as [number, number],
    anchorZ: 16,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="owTower" x1="0" y1="1" x2="0" y2="0"><stop offset="0%" stop-color="#0D9488"/><stop offset="100%" stop-color="#E0F2FE"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="16" cy="36.5" rx="13.5" ry="5.2" fill="#2DD4BF" fill-opacity="0.24" stroke="#2DD4BF" stroke-width="1.5"/>' +
      '<ellipse cx="16" cy="36.5" rx="8.2" ry="3" fill="none" stroke="#99F6E4" stroke-width="1"/>' +
      '<path d="M14.5 35.8L15.3 14.5H16.7L17.5 35.8Z" fill="url(#owTower)" stroke="#CCFBF1" stroke-width="0.8"/>' +
      '<circle cx="16" cy="14.3" r="2.4" fill="#FFFFFF" stroke="#14B8A6" stroke-width="1.2"/>',
      32,
      42
    )
  },
  onshoreWind: {
    size: [40, 54] as [number, number],
    baseAnchor: [20, 47] as [number, number],
    rotorHub: [20, 18.5] as [number, number],
    anchorZ: 14,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="nwTower" x1="0" y1="1" x2="0" y2="0"><stop offset="0%" stop-color="#0284C7"/><stop offset="100%" stop-color="#F0F9FF"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="14" cy="33" rx="11.2" ry="4.4" fill="#38BDF8" fill-opacity="0.22" stroke="#38BDF8" stroke-width="1.4"/>' +
      '<path d="M12.7 32.2L13.4 13.8H14.6L15.3 32.2Z" fill="url(#nwTower)"/>' +
      '<circle cx="14" cy="13.8" r="2.1" fill="#FFFFFF" stroke="#0EA5E9" stroke-width="1.1"/>',
      28,
      38
    )
  },
  solarStation: {
    size: [40, 34] as [number, number],
    baseAnchor: [20, 26] as [number, number],
    anchorZ: 12,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="pvFace" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#1D4ED8"/></linearGradient>' +
      '</defs>' +
      '<polygon points="4.5,19 25.5,19 27.5,23.2 2.5,23.2" fill="#0EA5E9" fill-opacity="0.22"/>' +
      '<line x1="9" y1="15" x2="9" y2="21.5" stroke="#93C5FD" stroke-width="1.8"/>' +
      '<line x1="21" y1="15" x2="21" y2="21.5" stroke="#93C5FD" stroke-width="1.8"/>' +
      '<polygon points="6.5,6.5 23.5,6.5 26.5,17.5 3.5,17.5" fill="url(#pvFace)" stroke="#FDE047" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<line x1="5" y1="12" x2="25" y2="12" stroke="#E0F2FE" stroke-width="0.9"/>' +
      '<line x1="12" y1="6.8" x2="10.8" y2="17.2" stroke="#E0F2FE" stroke-width="0.9"/>' +
      '<line x1="18" y1="6.8" x2="19.2" y2="17.2" stroke="#E0F2FE" stroke-width="0.9"/>',
      30,
      26
    )
  },
  substation500: {
    size: [34, 28] as [number, number],
    baseAnchor: [17, 20] as [number, number],
    anchorZ: 18,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="s5Side" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#C2410C"/><stop offset="48%" stop-color="#FB923C"/><stop offset="100%" stop-color="#7C2D12"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="14" cy="18.2" rx="12.6" ry="5" fill="#FB923C" fill-opacity="0.25"/>' +
      '<path d="M2.8 11.2V16.5A11.2 4.6 0 0 0 25.2 16.5V11.2Z" fill="url(#s5Side)" stroke="#FED7AA" stroke-width="0.9"/>' +
      '<ellipse cx="14" cy="11.2" rx="11.2" ry="4.8" fill="#1F1209" stroke="#FB923C" stroke-width="1.9"/>' +
      '<ellipse cx="14" cy="11.2" rx="5.6" ry="2.4" fill="#FDBA74"/>',
      28,
      24
    )
  },
  switchStation: {
    size: [22, 18] as [number, number],
    baseAnchor: [11, 13] as [number, number],
    anchorZ: 8,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="swSide" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#6366F1"/><stop offset="100%" stop-color="#312E81"/></linearGradient>' +
      '</defs>' +
      '<polygon points="3,10 11,14 19,10 19,14 11,17.5 3,14" fill="url(#swSide)"/>' +
      '<polygon points="11,5.5 19,10 11,14 3,10" fill="#1E1B4B" stroke="#818CF8" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<circle cx="11" cy="9.8" r="2.2" fill="#C7D2FE"/>',
      22,
      18
    )
  },
  linkPoint: {
    size: [30, 36] as [number, number],
    baseAnchor: [15, 29] as [number, number],
    anchorZ: 28,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="lpCol" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#0284C7"/><stop offset="48%" stop-color="#A5F3FC"/><stop offset="100%" stop-color="#0C4A6E"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="13" cy="24.5" rx="11" ry="4.4" fill="#082F49" stroke="#38BDF8" stroke-width="1.5"/>' +
      '<rect x="9.5" y="8.5" width="7" height="15.5" rx="2.2" fill="url(#lpCol)" stroke="#E0F2FE" stroke-width="0.9"/>' +
      '<ellipse cx="13" cy="8.5" rx="4.8" ry="2.2" fill="#FFFFFF" stroke="#00F0FF" stroke-width="1.2"/>',
      26,
      30
    )
  },
  substation220: {
    size: [13, 9.5] as [number, number],
    baseAnchor: [6.5, 5.2] as [number, number],
    anchorZ: 0,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="s2Pad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#7DD3FC"/><stop offset="100%" stop-color="#1E40AF"/></linearGradient>' +
      '</defs>' +
      '<polygon points="7,1.2 13,5.2 7,9.2 1,5.2" fill="#0B1D36" stroke="url(#s2Pad)" stroke-width="1.4" stroke-linejoin="round"/>' +
      '<circle cx="7" cy="5.2" r="1.8" fill="#BAE6FD"/>',
      14,
      10.5
    )
  }
} as const

function symbol25DForNode(node: GridNodeRecord) {
  switch (node.category) {
    case 'gasTurbine':
      return GRID_SYMBOLS_25D.gasTurbine
    case 'converterStation':
      return GRID_SYMBOLS_25D.converterStation
    case 'powerPlant':
      return GRID_SYMBOLS_25D.powerPlant
    case 'storageStation':
      return GRID_SYMBOLS_25D.storageStation
    case 'offshoreWind':
      return GRID_SYMBOLS_25D.offshoreWind
    case 'onshoreWind':
      return GRID_SYMBOLS_25D.onshoreWind
    case 'solarStation':
      return GRID_SYMBOLS_25D.solarStation
    case 'switchStation':
      return GRID_SYMBOLS_25D.switchStation
    case 'linkPoint':
      return GRID_SYMBOLS_25D.linkPoint
    default:
      if (node.voltage === '1000' || node.voltage.includes('800')) {
        return GRID_SYMBOLS_25D.substation1000
      }
      if (node.voltage === '500' || node.voltage.includes('500')) {
        return GRID_SYMBOLS_25D.substation500
      }
      return GRID_SYMBOLS_25D.substation220
  }
}

function anchorZForNode(node?: GridNodeRecord): number {
  if (!node || node.virtual) return 0
  if (node.category === 'externalNode') return 42
  return symbol25DForNode(node).anchorZ
}

const EDGE_VISUALS_25D: Record<
  EdgeCategory,
  {
    stroke: string
    width: number
    flowColor: string
    glowRgb: string
    coreHex: string
    variant: 'arrows' | 'particles'
    minSpeed: number
    maxSpeed: number
    elevated: boolean
    cruiseZ: number
    archBoost: number
  }
> = {
  uhv1000: {
    stroke: '#8B5CF6',
    width: 8.6,
    flowColor: '#FFFFFF',
    glowRgb: '168, 85, 247',
    coreHex: '#F3E8FF',
    variant: 'arrows',
    minSpeed: 0.65,
    maxSpeed: 1.65,
    elevated: true,
    cruiseZ: 36,
    archBoost: 145
  },
  hvdc1011: {
    stroke: '#06B6D4',
    width: 6.8,
    flowColor: '#FFFFFF',
    glowRgb: '0, 240, 255',
    coreHex: '#ECFEFF',
    variant: 'particles',
    minSpeed: 0.75,
    maxSpeed: 1.85,
    elevated: true,
    cruiseZ: 42,
    archBoost: 175
  },
  riverRed1012: {
    stroke: '#F43F5E',
    width: 9.8,
    flowColor: '#FFFFFF',
    glowRgb: '251, 113, 133',
    coreHex: '#FFE4E6',
    variant: 'arrows',
    minSpeed: 0.65,
    maxSpeed: 1.75,
    elevated: true,
    cruiseZ: 42,
    archBoost: 185
  },
  riverPurple1013: {
    stroke: '#D946EF',
    width: 10.6,
    flowColor: '#FFFFFF',
    glowRgb: '232, 121, 249',
    coreHex: '#FAE8FF',
    variant: 'arrows',
    minSpeed: 0.75,
    maxSpeed: 1.85,
    elevated: true,
    cruiseZ: 46,
    archBoost: 205
  },
  keyChannel1014: {
    stroke: '#3B82F6',
    width: 6.2,
    flowColor: '#FFFFFF',
    glowRgb: '56, 189, 248',
    coreHex: '#E0F2FE',
    variant: 'particles',
    minSpeed: 0.65,
    maxSpeed: 1.6,
    elevated: true,
    cruiseZ: 36,
    archBoost: 135
  },
  main500: {
    stroke: '#FB7185',
    width: 4.8,
    flowColor: '#FFF1F2',
    glowRgb: '251, 113, 133',
    coreHex: '#FFE4E6',
    variant: 'arrows',
    minSpeed: 0.45,
    maxSpeed: 1.32,
    elevated: false,
    cruiseZ: 22,
    archBoost: 0
  },
  sub220: {
    stroke: '#254C78',
    width: 1.65,
    flowColor: '#7DD3FC',
    glowRgb: '56, 189, 248',
    coreHex: '#BAE6FD',
    variant: 'particles',
    minSpeed: 0.38,
    maxSpeed: 1.1,
    elevated: false,
    cruiseZ: 0,
    archBoost: 0
  }
}

function labelStyle25D(node: GridNodeRecord): {
  color: string
  fontSize: number
  fontWeight: number
  priority: number
  minZoom: number
} {
  if (node.category === 'gasTurbine') {
    return { color: '#FDE047', fontSize: 16, fontWeight: 700, priority: 100, minZoom: 0.08 }
  }
  if (node.category === 'converterStation') {
    return { color: '#67E8F9', fontSize: 16.5, fontWeight: 700, priority: 99, minZoom: 0.08 }
  }
  if (node.voltage === '1000' || node.voltage.includes('800')) {
    return { color: '#E9D5FF', fontSize: 15, fontWeight: 700, priority: 93, minZoom: 0.1 }
  }
  if (node.category === 'powerPlant' || node.category === 'storageStation') {
    return { color: '#FECDD3', fontSize: 13.5, fontWeight: 600, priority: 84, minZoom: 0.16 }
  }
  if (node.category === 'offshoreWind' || node.category === 'onshoreWind' || node.category === 'solarStation') {
    return { color: '#5EEAD4', fontSize: 13, fontWeight: 600, priority: 75, minZoom: 0.19 }
  }
  if (node.voltage === '500' || node.voltage.includes('500')) {
    return { color: '#F1F5F9', fontSize: 13, fontWeight: 600, priority: 78, minZoom: 0.19 }
  }
  if (node.category === 'switchStation' || node.category === 'linkPoint') {
    return { color: '#CBD5E1', fontSize: 12, fontWeight: 500, priority: 60, minZoom: 0.3 }
  }
  return { color: '#94A3B8', fontSize: 11.5, fontWeight: 500, priority: 40, minZoom: 0.44 }
}

function computeEdgePeakAbsMw(edge: GridEdgeRecord): number {
  let peak = 0
  for (const r of TIDE_REGIMES) {
    const v = edge.tide[r.key]
    if (v !== null && Math.abs(v) > peak) peak = Math.abs(v)
  }
  return peak
}

function flowSpeed25D(edge: GridEdgeRecord): number {
  const cfg = EDGE_VISUALS_25D[edge.category]
  const peak = computeEdgePeakAbsMw(edge)
  const scaleRef = edge.category === 'sub220' ? 320 : edge.category === 'main500' ? 1400 : 3200
  const ratio = Math.min(1, Math.sqrt(Math.max(0, peak) / scaleRef))
  return Number((cfg.minSpeed + (cfg.maxSpeed - cfg.minSpeed) * ratio).toFixed(2))
}

function offsetPolyline2D(points: [number, number][], offset: number): [number, number][] {
  if (points.length < 2 || offset === 0) return points
  const out: [number, number][] = []
  for (let i = 0; i < points.length; i++) {
    let nx = 0
    let ny = 0
    if (i > 0) {
      const dx = points[i][0] - points[i - 1][0]
      const dy = points[i][1] - points[i - 1][1]
      const len = Math.hypot(dx, dy) || 1
      nx += -dy / len
      ny += dx / len
    }
    if (i < points.length - 1) {
      const dx = points[i + 1][0] - points[i][0]
      const dy = points[i + 1][1] - points[i][1]
      const len = Math.hypot(dx, dy) || 1
      nx += -dy / len
      ny += dx / len
    }
    const nlen = Math.hypot(nx, ny) || 1
    out.push([
      Number((points[i][0] + (nx / nlen) * offset).toFixed(1)),
      Number((points[i][1] + (ny / nlen) * offset).toFixed(1))
    ])
  }
  return out
}

/**
 * 构建赛博全息 3D 多阶装甲沙盘底座与发光长江下陷能量河槽 SVG（默认深色全息科技态 + 可切冰钛亮色态，一次性预烘焙位图）
 */
function build25DSlabBackdropGroup(proj: Projector25D): IObject {
  const { rawMinX, rawMaxX, rawMinY, rawMaxY, cx, project, riverCenterYAtX } = proj
  const nw = project(rawMinX, rawMinY, 0)
  const ne = project(rawMaxX, rawMinY, 0)
  const se = project(rawMaxX, rawMaxY, 0)
  const sw = project(rawMinX, rawMaxY, 0)

  const minCornerX = Math.min(nw[0], ne[0], se[0], sw[0])
  const maxCornerX = Math.max(nw[0], ne[0], se[0], sw[0])
  const minCornerY = Math.min(nw[1], ne[1], se[1], sw[1])
  const maxCornerY = Math.max(nw[1], ne[1], se[1], sw[1])

  // 顶部预留 280 世界单位空间，容纳高空 Z=230 的拱形霓虹飞线与燃机/换流站全息光柱
  const svgMinX = Math.floor(minCornerX - 90)
  const svgMaxX = Math.ceil(maxCornerX + 100)
  const svgMinY = Math.floor(minCornerY - 260)
  const svgMaxY = Math.ceil(maxCornerY + SLAB_THICK + 95)
  const svgW = svgMaxX - svgMinX
  const svgH = svgMaxY - svgMinY

  const loc = (pt: [number, number], dx = 0, dy = 0): string =>
    `${Number((pt[0] - svgMinX + dx).toFixed(1))},${Number((pt[1] - svgMinY + dy).toFixed(1))}`

  // 采样长江下陷河谷与等离子河道流线
  const steps = 30
  const northRim: [number, number][] = []
  const northWater: [number, number][] = []
  const southRim: [number, number][] = []
  const centerWake: [number, number][] = []
  const upperWake: [number, number][] = []
  const lowerWake: [number, number][] = []

  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const x = rawMinX + 4 + (rawMaxX - rawMinX - 8) * t
    const ry = riverCenterYAtX(x)
    const nRim = project(x, ry - 42, 0)
    const sRim = project(x, ry + 42, 0)
    const mid = project(x, ry + 3, -CANYON_DROP * 0.55)
    const up = project(x, ry - 11, -CANYON_DROP * 0.62)
    const low = project(x, ry + 17, -CANYON_DROP * 0.42)
    northRim.push(nRim)
    northWater.push([nRim[0], Number((nRim[1] + CANYON_DROP).toFixed(1))])
    southRim.push(sRim)
    centerWake.push(mid)
    upperWake.push(up)
    lowerWake.push(low)
  }

  // 双级全息透视战术网格 + 十字准星锚点
  const minorGrid: Array<[[number, number], [number, number]]> = []
  const majorGrid: Array<[[number, number], [number, number]]> = []
  const crosshairs: [number, number][] = []
  const cols = 16
  const rows = 12
  for (let c = 1; c < cols; c++) {
    const x = rawMinX + ((rawMaxX - rawMinX) * c) / cols
    const pair: [[number, number], [number, number]] = [project(x, rawMinY, 0), project(x, rawMaxY, 0)]
    if (c % 2 === 0) majorGrid.push(pair)
    else minorGrid.push(pair)
  }
  for (let r = 1; r < rows; r++) {
    const y = rawMinY + ((rawMaxY - rawMinY) * r) / rows
    const pair: [[number, number], [number, number]] = [project(rawMinX, y, 0), project(rawMaxX, y, 0)]
    if (r % 2 === 0) majorGrid.push(pair)
    else minorGrid.push(pair)
  }
  for (let c = 2; c < cols; c += 2) {
    for (let r = 2; r < rows; r += 2) {
      const x = rawMinX + ((rawMaxX - rawMinX) * c) / cols
      const y = rawMinY + ((rawMaxY - rawMinY) * r) / rows
      crosshairs.push(project(x, y, 0))
    }
  }

  // 江北与江南双战术扇区同心透视光环
  const buildProjectedRing = (centerX: number, centerY: number, radius: number): string => {
    const pts: string[] = []
    const segs = 36
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2
      const p = project(centerX + Math.cos(a) * radius, centerY + Math.sin(a) * radius, 0)
      pts.push(loc(p))
    }
    return pts.join(' ')
  }
  const northHubRingOuter = buildProjectedRing(cx + 120, (rawMinY + proj.riverY) / 2, 680)
  const northHubRingInner = buildProjectedRing(cx + 120, (rawMinY + proj.riverY) / 2, 420)
  const southHubRingOuter = buildProjectedRing(cx - 80, (proj.riverY + rawMaxY) / 2, 740)
  const southHubRingInner = buildProjectedRing(cx - 80, (proj.riverY + rawMaxY) / 2, 460)

  // 正面与东侧双装甲悬崖密集全息遥测条码刻度
  const cliffTicks: string[] = []
  for (const [a, b, count] of [
    [sw, se, 32] as const,
    [se, ne, 24] as const
  ]) {
    for (let k = 1; k < count; k++) {
      const u = k / count
      const tx = a[0] + (b[0] - a[0]) * u - svgMinX
      const ty = a[1] + (b[1] - a[1]) * u - svgMinY
      const h = k % 4 === 0 ? 22 : k % 2 === 0 ? 14 : 8
      cliffTicks.push(
        `<line x1="${tx.toFixed(1)}" y1="${(ty + 44).toFixed(1)}" x2="${tx.toFixed(1)}" y2="${(ty + 44 + h).toFixed(1)}"/>`
      )
    }
  }

  // 下陷长江北岸垂直地质光栅肋条
  const canyonRibs: string[] = []
  for (let i = 1; i < northRim.length; i += 2) {
    const top = northRim[i]
    const bot = northWater[i]
    canyonRibs.push(
      `<line x1="${(top[0] - svgMinX).toFixed(1)}" y1="${(top[1] - svgMinY).toFixed(1)}" x2="${(bot[0] - svgMinX).toFixed(1)}" y2="${(bot[1] - svgMinY).toFixed(1)}"/>`
    )
  }

  const renderThemeSvg = (mode: 'dark' | 'light'): string => {
    const isDark = mode === 'dark'
    const topStart = isDark ? '#0B1D36' : '#EDF4FC'
    const topMid = isDark ? '#081529' : '#E4EEF9'
    const topEnd = isDark ? '#050E1D' : '#DAE7F5'

    const frontUpperTop = isDark ? '#153158' : '#CBD5E1'
    const frontUpperBot = isDark ? '#0B1C36' : '#94A3B8'
    const frontPlinth = isDark ? '#040B16' : '#475569'

    const eastUpperTop = isDark ? '#0D213D' : '#94A3B8'
    const eastUpperBot = isDark ? '#071326' : '#64748B'
    const eastPlinth = isDark ? '#02060D' : '#334155'

    const neonTrim = isDark ? '#00F0FF' : '#0284C7'
    const subTrim = isDark ? '#3B82F6' : '#2563EB'
    const minorStroke = isDark ? '#122B4A' : '#D5E2F0'
    const majorStroke = isDark ? '#1D4675' : '#BDD0E4'
    const reticleStroke = isDark ? '#38BDF8' : '#3B82F6'
    const rimBright = isDark ? '#38BDF8' : '#FFFFFF'

    const cliffWallTop = isDark ? '#040B17' : '#64748B'
    const cliffWallBot = isDark ? '#0D2847' : '#94A3B8'
    const waterStart = isDark ? '#072A4F' : '#38BDF8'
    const waterMid = isDark ? '#0369A1' : '#7DD3FC'
    const waterCore = isDark ? '#06B6D4' : '#BAE6FD'
    const wakeColor = isDark ? '#A5F3FC' : '#FFFFFF'

    const topPoly = `${loc(nw)} ${loc(ne)} ${loc(se)} ${loc(sw)}`
    const frontUpperPoly = `${loc(sw)} ${loc(se)} ${loc(se, 0, 36)} ${loc(sw, 0, 36)}`
    const frontBeltPoly = `${loc(sw, 0, 36)} ${loc(se, 0, 36)} ${loc(se, 0, 44)} ${loc(sw, 0, 44)}`
    const frontLowerPoly = `${loc(sw, 0, 44)} ${loc(se, 0, 44)} ${loc(se, 0, SLAB_THICK)} ${loc(sw, 0, SLAB_THICK)}`

    const eastUpperPoly = `${loc(se)} ${loc(ne)} ${loc(ne, 0, 36)} ${loc(se, 0, 36)}`
    const eastBeltPoly = `${loc(se, 0, 36)} ${loc(ne, 0, 36)} ${loc(ne, 0, 44)} ${loc(se, 0, 44)}`
    const eastLowerPoly = `${loc(se, 0, 44)} ${loc(ne, 0, 44)} ${loc(ne, 0, SLAB_THICK)} ${loc(se, 0, SLAB_THICK)}`

    // 底部悬浮全息能量底座投影环
    const holoBaseOuter = `${loc(sw, -18, SLAB_THICK + 30)} ${loc(se, 10, SLAB_THICK + 36)} ${loc(ne, 28, SLAB_THICK + 18)} ${loc(nw, -6, 18)}`
    const holoBaseInner = `${loc(sw, 6, SLAB_THICK + 14)} ${loc(se, 10, SLAB_THICK + 16)} ${loc(ne, 14, SLAB_THICK + 10)} ${loc(nw, 4, 10)}`

    const canyonWallPts = [
      ...northRim.map(p => loc(p)),
      ...[...northWater].reverse().map(p => loc(p))
    ].join(' ')
    const waterPolyPts = [
      ...northWater.map(p => loc(p)),
      ...[...southRim].reverse().map(p => loc(p))
    ].join(' ')

    const minorGridSvg = minorGrid
      .map(([a, b]) => `<line x1="${(a[0] - svgMinX).toFixed(1)}" y1="${(a[1] - svgMinY).toFixed(1)}" x2="${(b[0] - svgMinX).toFixed(1)}" y2="${(b[1] - svgMinY).toFixed(1)}"/>`)
      .join('')
    const majorGridSvg = majorGrid
      .map(([a, b]) => `<line x1="${(a[0] - svgMinX).toFixed(1)}" y1="${(a[1] - svgMinY).toFixed(1)}" x2="${(b[0] - svgMinX).toFixed(1)}" y2="${(b[1] - svgMinY).toFixed(1)}"/>`)
      .join('')
    const crosshairSvg = crosshairs
      .map(([px, py]) => {
        const x = px - svgMinX
        const y = py - svgMinY
        return `<path d="M${(x - 6).toFixed(1)} ${y.toFixed(1)}H${(x + 6).toFixed(1)}M${x.toFixed(1)} ${(y - 4).toFixed(1)}V${(y + 4).toFixed(1)}"/>`
      })
      .join('')

    const body =
      '<defs>' +
        `<linearGradient id="slTop" x1="0.1" y1="0" x2="0.85" y2="1"><stop offset="0%" stop-color="${topStart}"/><stop offset="50%" stop-color="${topMid}"/><stop offset="100%" stop-color="${topEnd}"/></linearGradient>` +
        `<radialGradient id="slCore" cx="52%" cy="54%" r="54%"><stop offset="0%" stop-color="${neonTrim}" stop-opacity="${isDark ? '0.13' : '0.08'}"/><stop offset="65%" stop-color="${subTrim}" stop-opacity="${isDark ? '0.05' : '0.02'}"/><stop offset="100%" stop-color="${topEnd}" stop-opacity="0"/></radialGradient>` +
        `<linearGradient id="slFront" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${frontUpperTop}"/><stop offset="100%" stop-color="${frontUpperBot}"/></linearGradient>` +
        `<linearGradient id="slEast" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${eastUpperTop}"/><stop offset="100%" stop-color="${eastUpperBot}"/></linearGradient>` +
        `<linearGradient id="rvWall" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${cliffWallTop}"/><stop offset="100%" stop-color="${cliffWallBot}"/></linearGradient>` +
        `<linearGradient id="rvWater" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${waterStart}"/><stop offset="50%" stop-color="${waterMid}"/><stop offset="100%" stop-color="${waterStart}"/></linearGradient>` +
      '</defs>' +
      // 1. 底部全息悬浮能量投影盘与激光外廓框
      `<polygon points="${holoBaseOuter}" fill="${isDark ? '#00050E' : '#0F172A'}" fill-opacity="${isDark ? '0.68' : '0.14'}" stroke="${neonTrim}" stroke-width="1.8" stroke-opacity="${isDark ? '0.32' : '0.22'}" stroke-dasharray="22 14"/>` +
      `<polygon points="${holoBaseInner}" fill="${isDark ? '#00F0FF' : '#0284C7'}" fill-opacity="${isDark ? '0.07' : '0.05'}"/>` +
      // 2. 双侧 96 单位厚重三阶装甲悬崖 + 霓虹激光腰线 + 遥测刻度条码
      `<polygon points="${eastLowerPoly}" fill="${eastPlinth}"/>` +
      `<polygon points="${eastUpperPoly}" fill="url(#slEast)"/>` +
      `<polygon points="${eastBeltPoly}" fill="${neonTrim}" fill-opacity="${isDark ? '0.28' : '0.35'}"/>` +
      `<polygon points="${frontLowerPoly}" fill="${frontPlinth}"/>` +
      `<polygon points="${frontUpperPoly}" fill="url(#slFront)"/>` +
      `<polygon points="${frontBeltPoly}" fill="${neonTrim}" fill-opacity="${isDark ? '0.52' : '0.45'}"/>` +
      `<polyline points="${loc(sw, 0, 36)} ${loc(se, 0, 36)} ${loc(ne, 0, 36)}" fill="none" stroke="${isDark ? '#A5F3FC' : '#FFFFFF'}" stroke-width="2.2" stroke-opacity="0.9"/>` +
      `<polyline points="${loc(sw, 0, SLAB_THICK)} ${loc(se, 0, SLAB_THICK)} ${loc(ne, 0, SLAB_THICK)}" fill="none" stroke="${neonTrim}" stroke-width="2" stroke-opacity="${isDark ? '0.55' : '0.35'}"/>` +
      `<g stroke="${neonTrim}" stroke-width="1.4" stroke-opacity="${isDark ? '0.42' : '0.32'}">${cliffTicks.join('')}</g>` +
      `<line x1="${(se[0] - svgMinX).toFixed(1)}" y1="${(se[1] - svgMinY).toFixed(1)}" x2="${(se[0] - svgMinX).toFixed(1)}" y2="${(se[1] - svgMinY + SLAB_THICK).toFixed(1)}" stroke="${neonTrim}" stroke-width="2.6" stroke-opacity="0.8"/>` +
      // 3. 沙盘顶面全息甲板 + 战术网格 + 十字准星 + 区域雷达环
      `<polygon points="${topPoly}" fill="url(#slTop)"/>` +
      `<polygon points="${topPoly}" fill="url(#slCore)"/>` +
      `<g stroke="${minorStroke}" stroke-width="1" stroke-opacity="0.72">${minorGridSvg}</g>` +
      `<g stroke="${majorStroke}" stroke-width="1.35" stroke-opacity="0.88">${majorGridSvg}</g>` +
      `<g stroke="${reticleStroke}" stroke-width="1.35" stroke-opacity="${isDark ? '0.55' : '0.38'}">${crosshairSvg}</g>` +
      `<polyline points="${northHubRingOuter}" fill="none" stroke="${neonTrim}" stroke-width="1.4" stroke-opacity="${isDark ? '0.2' : '0.16'}" stroke-dasharray="16 12"/>` +
      `<polyline points="${northHubRingInner}" fill="none" stroke="${neonTrim}" stroke-width="1.2" stroke-opacity="${isDark ? '0.15' : '0.12'}"/>` +
      `<polyline points="${southHubRingOuter}" fill="none" stroke="${isDark ? '#F59E0B' : '#EA580C'}" stroke-width="1.4" stroke-opacity="${isDark ? '0.2' : '0.14'}" stroke-dasharray="16 12"/>` +
      `<polyline points="${southHubRingInner}" fill="none" stroke="${isDark ? '#F59E0B' : '#EA580C'}" stroke-width="1.2" stroke-opacity="${isDark ? '0.15' : '0.1'}"/>` +
      // 4. 下陷 26 单位发光长江能量河谷 + 垂直岸壁光栅肋条
      `<polygon points="${canyonWallPts}" fill="url(#rvWall)"/>` +
      `<g stroke="${neonTrim}" stroke-width="1.2" stroke-opacity="${isDark ? '0.32' : '0.22'}">${canyonRibs.join('')}</g>` +
      `<polygon points="${waterPolyPts}" fill="url(#rvWater)"/>` +
      `<polyline points="${centerWake.map(p => loc(p)).join(' ')}" fill="none" stroke="${waterCore}" stroke-width="15" stroke-opacity="${isDark ? '0.45' : '0.5'}" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<polyline points="${upperWake.map(p => loc(p)).join(' ')}" fill="none" stroke="${wakeColor}" stroke-width="2.6" stroke-opacity="${isDark ? '0.72' : '0.8'}" stroke-dasharray="28 18" stroke-linecap="round"/>` +
      `<polyline points="${lowerWake.map(p => loc(p)).join(' ')}" fill="none" stroke="${neonTrim}" stroke-width="2" stroke-opacity="${isDark ? '0.5' : '0.45'}" stroke-dasharray="16 22" stroke-linecap="round"/>` +
      `<polyline points="${northRim.map(p => loc(p)).join(' ')}" fill="none" stroke="${neonTrim}" stroke-width="2" stroke-opacity="${isDark ? '0.65' : '0.45'}"/>` +
      `<polyline points="${southRim.map(p => loc(p)).join(' ')}" fill="none" stroke="${isDark ? '#BAE6FD' : '#FFFFFF'}" stroke-width="2.6" stroke-opacity="0.9"/>` +
      // 5. 甲板四周霓虹激光倒角围框
      `<polyline points="${loc(nw)} ${loc(ne)} ${loc(se)} ${loc(sw)} ${loc(nw)}" fill="none" stroke="${rimBright}" stroke-width="2.8" stroke-opacity="${isDark ? '0.82' : '0.95'}" stroke-linejoin="round"/>`

    return encodeSvgRect(body, svgW, svgH)
  }

  const darkSrc = renderThemeSvg('dark')
  const lightSrc = renderThemeSvg('light')

  const northTitlePos = project(rawMinX + 95, rawMinY + 84, 8)
  const riverTitlePos = project(rawMinX + 95, proj.riverY - 82, 8)
  const southTitlePos = project(rawMinX + 95, rawMaxY - 72, 8)

  const children: IObject[] = [
    {
      tag: 'Rect',
      uuid: 'nm-bg-frame',
      name: '省网 2.5D 全息沙盘视口边界框',
      index: 0,
      position: [svgMinX, svgMinY],
      scale: [1, 1],
      rotate: 0,
      width: svgW,
      height: svgH,
      locked: true,
      hittable: false,
      style: {
        globalAlpha: 0,
        fillStyle: '#06101F'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    },
    {
      tag: 'Img',
      uuid: 'nm-25d-slab-dark',
      name: '长洲省域 2.5D 赛博全息立体沙盘底座',
      index: 1,
      visible: true,
      position: [svgMinX, svgMinY],
      scale: [1, 1],
      rotate: 0,
      size: [svgW, svgH],
      src: darkSrc,
      locked: true,
      hittable: false,
      style: {},
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    },
    {
      tag: 'Img',
      uuid: 'nm-25d-slab-light',
      name: '长洲省域 2.5D 冰钛亮色立体沙盘底座',
      index: 2,
      visible: false,
      position: [svgMinX, svgMinY],
      scale: [1, 1],
      rotate: 0,
      size: [svgW, svgH],
      src: lightSrc,
      locked: true,
      hittable: false,
      style: {},
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    },
    {
      tag: 'Text',
      uuid: 'nm-zone-north',
      name: '江北电网分区标题',
      index: 3,
      position: northTitlePos,
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      locked: true,
      hittable: false,
      text: 'SECTOR-N · 江北清洁能源基地与特高压送端沙盘',
      style: {
        fillStyle: '#7DD3FC',
        strokeStyle: '#040B16',
        lineWidth: 4.5,
        order: 0,
        fontSize: 26,
        fontWeight: 700,
        fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
        textAlign: 'left',
        textBaseline: 'middle'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    },
    {
      tag: 'Text',
      uuid: 'nm-zone-river',
      name: '长江断面标注',
      index: 4,
      position: riverTitlePos,
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      locked: true,
      hittable: false,
      text: 'YANGTZE TRENCH · 长江跨江高空光弧飞线走廊',
      style: {
        fillStyle: '#38BDF8',
        strokeStyle: '#040B16',
        lineWidth: 4,
        order: 0,
        fontSize: 20,
        fontWeight: 700,
        fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
        textAlign: 'left',
        textBaseline: 'middle'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    },
    {
      tag: 'Text',
      uuid: 'nm-zone-south',
      name: '江南电网分区标题',
      index: 5,
      position: southTitlePos,
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      locked: true,
      hittable: false,
      text: 'SECTOR-S · 江南高密负荷中心与 29 座燃机全息光柱群',
      style: {
        fillStyle: '#FDE68A',
        strokeStyle: '#040B16',
        lineWidth: 4.5,
        order: 0,
        fontSize: 26,
        fontWeight: 700,
        fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
        textAlign: 'left',
        textBaseline: 'middle'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    }
  ]

  return {
    tag: 'Group',
    uuid: 'layer-backdrop',
    name: '2.5D 赛博全息沙盘底座与长江能量河谷',
    index: 0,
    position: [0, 0],
    scale: [1, 1],
    rotate: 0,
    locked: true,
    hittable: false,
    style: {},
    hoverStyle: {},
    selectStyle: {},
    userData: {},
    children
  }
}

type Sampled3DVertex = {
  rawX: number
  rawY: number
  u: number
  z: number
  elevatedPt: [number, number]
  groundPt: [number, number]
}

/** 生成高空 Z=150~235 立体抛物线光弧飞线与甲板直投垂足点列 */
function buildElevatedCorridorGeometry(
  rawPoints: [number, number][],
  zStart: number,
  zEnd: number,
  archBoost: number,
  proj: Projector25D
): {
  samples: Sampled3DVertex[]
  crest: Sampled3DVertex
} {
  const dense: [number, number][] = [rawPoints[0]]
  for (let i = 0; i < rawPoints.length - 1; i++) {
    const a = rawPoints[i]
    const b = rawPoints[i + 1]
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1])
    const steps = Math.max(2, Math.min(10, Math.ceil(segLen / 95)))
    for (let s = 1; s <= steps; s++) {
      const k = s / steps
      dense.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k])
    }
  }

  const cum: number[] = [0]
  for (let i = 1; i < dense.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]))
  }
  const total = Math.max(1, cum[cum.length - 1])
  // 根据通道总长自适应调节拱高，避免极短联络段突兀冲顶，同时让主力长走廊拉出饱满大气的空间飞弧
  const spanScale = Math.min(1.15, Math.max(0.52, total / 560))

  const samples: Sampled3DVertex[] = []
  let crestIdx = 0
  let maxZ = -1

  for (let i = 0; i < dense.length; i++) {
    const [rx, ry] = dense[i]
    const u = cum[i] / total
    const baseZ = zStart * (1 - u) + zEnd * u
    const arch = Math.sin(u * Math.PI) * archBoost * spanScale
    const riverLift = proj.isInRiverCanyon(rx, ry) ? 24 * Math.sin(u * Math.PI) : 0
    const z = Number((baseZ + arch + riverLift).toFixed(1))
    const groundZ = proj.isInRiverCanyon(rx, ry) ? -CANYON_DROP * 0.7 : 0
    const elevatedPt = proj.project(rx, ry, z)
    const groundPt = proj.project(rx, ry, groundZ)
    const v: Sampled3DVertex = { rawX: rx, rawY: ry, u, z, elevatedPt, groundPt }
    samples.push(v)
    if (z > maxZ) {
      maxZ = z
      crestIdx = i
    }
  }

  return {
    samples,
    crest: samples[crestIdx] ?? samples[Math.floor(samples.length / 2)]
  }
}

export function buildGridNodeMap25DDrawing(
  dataset: GridDataset,
  baseProject: Project
): { drawing: Drawing; labelLodEntries: GridLabelLodEntry[]; vfx25d: Grid25DVfxMeta } {
  const proj = createProjector(dataset)

  const lines220: IObject[] = []
  const lines500: IObject[] = []
  const uhvShadowsAndPylons: IObject[] = []
  const linesUhvAndRiver: IObject[] = []
  const beacons: Grid25DBeaconMeta[] = []
  const windRotors: Grid25DWindRotorMeta[] = []
  const flylines: Grid25DFlylineMeta[] = []

  // 预先定位长江南北两岸跨江大跨越铁塔门户，使两岸引流段平滑爬升衔接塔顶（消除多重波浪起伏，形成一跨过江的宏伟单拱飞桥）
  const RIVER_TOWER_TOP_Z = 76
  const preRiverTowerIds = new Set<string>()
  for (const node of dataset.renderableNodes) {
    if (node.category !== 'externalNode') continue
    const ry = proj.riverCenterYAtX(node.x)
    if (Math.abs(node.y - ry) > 240) continue
    const hasRiverEdge = node.connectedEdgeIds.some(id => {
      const e = dataset.edgeById.get(id)
      return Boolean(e && (e.category === 'riverRed1012' || e.category === 'riverPurple1013'))
    })
    if (hasRiverEdge) preRiverTowerIds.add(node.id)
  }

  let order = 1

  for (const edge of dataset.edges) {
    const cfg = EDGE_VISUALS_25D[edge.category]
    const speed = flowSpeed25D(edge)
    const bindings: Binding[] = edge.hasTide
      ? [
          createBinding(`${edge.id}-flow`, 'flow', {
            when: 'always',
            followSign: true,
            variant: cfg.variant,
            speed,
            activeColor: cfg.flowColor
          })
        ]
      : []

    if (!cfg.elevated) {
      const startNode = dataset.nodeById.get(edge.startId)
      const endNode = dataset.nodeById.get(edge.endId)
      const projPts: [number, number][] = edge.points.map(([rx, ry], idx) => {
        if (edge.category === 'sub220') {
          return proj.project(rx, ry, 0)
        }
        const z =
          idx === 0
            ? Math.min(26, Math.max(14, anchorZForNode(startNode) || cfg.cruiseZ))
            : idx === edge.points.length - 1
              ? Math.min(26, Math.max(14, anchorZForNode(endNode) || cfg.cruiseZ))
              : cfg.cruiseZ
        return proj.project(rx, ry, z)
      })

      const [x0, y0] = projPts[0]
      const localPoints = projPts.map(([px, py]) => [Number((px - x0).toFixed(1)), Number((py - y0).toFixed(1))])
      const lineObj: IObject = {
        tag: 'Line',
        uuid: `line-${edge.id}`,
        name: edge.name,
        index: order++,
        position: [x0, y0],
        scale: [1, 1],
        rotate: 0,
        points: localPoints,
        style: {
          strokeStyle: cfg.stroke,
          lineWidth: cfg.width,
          ...(edge.category === 'sub220' ? { globalAlpha: 0.72 } : {}),
          lineCap: 'round',
          lineJoin: 'round'
        },
        hoverStyle: {
          strokeStyle: '#38BDF8',
          lineWidth: Math.max(5.2, cfg.width + 2.2)
        },
        selectStyle: {
          strokeStyle: '#00F0FF',
          lineWidth: Math.max(5.8, cfg.width + 2.6)
        },
        userData: {
          role: 'busbar',
          entityId: edge.id,
          ...(bindings.length ? { bindings } : {})
        }
      }

      if (edge.category === 'sub220') lines220.push(lineObj)
      else lines500.push(lineObj)
      continue
    }

    // 高空特高压 / ±800kV 直流 / 跨江大动脉：Z=140~230 空间光弧飞线 + 地面荧光投影轨迹
    const startNode = dataset.nodeById.get(edge.startId) ?? dataset.nodeById.get(edge.resolvedStartNodeIds[0] ?? '')
    const endNode = dataset.nodeById.get(edge.endId) ?? dataset.nodeById.get(edge.resolvedEndNodeIds[0] ?? '')
    const startIsRiverTower = preRiverTowerIds.has(edge.startId)
    const endIsRiverTower = preRiverTowerIds.has(edge.endId)
    const zStart = startIsRiverTower ? RIVER_TOWER_TOP_Z : Math.max(26, anchorZForNode(startNode) || cfg.cruiseZ)
    const zEnd = endIsRiverTower ? RIVER_TOWER_TOP_Z : Math.max(26, anchorZForNode(endNode) || cfg.cruiseZ)
    const effectiveArchBoost = startIsRiverTower !== endIsRiverTower ? 26 : cfg.archBoost
    const { samples, crest } = buildElevatedCorridorGeometry(
      edge.points,
      zStart,
      zEnd,
      effectiveArchBoost,
      proj
    )

    // 1. 沙盘甲板正下方荧光投影轨线
    const [sx0, sy0] = samples[0].groundPt
    uhvShadowsAndPylons.push({
      tag: 'Line',
      uuid: `shadow-${edge.id}`,
      name: `${edge.name} · 甲板全息投影轨`,
      index: order++,
      position: [sx0, sy0],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      points: samples.map(s => [
        Number((s.groundPt[0] - sx0).toFixed(1)),
        Number((s.groundPt[1] - sy0).toFixed(1))
      ]),
      style: {
        strokeStyle: cfg.stroke,
        globalAlpha: 0.24,
        lineWidth: 2.6,
        lineDash: [12, 10],
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'drawing', pathKind: 'curve' }
    })

    // 2. 1011 直流联络与 1014 重点通道的架空平行双护线
    if (edge.category === 'hvdc1011' || edge.category === 'keyChannel1014') {
      const railColor = edge.category === 'hvdc1011' ? '#22D3EE' : '#60A5FA'
      for (const side of [-1, 1] as const) {
        const shiftedRaw = offsetPolyline2D(edge.points, side * 7.2)
        const railGeom = buildElevatedCorridorGeometry(shiftedRaw, zStart, zEnd, effectiveArchBoost, proj)
        const [rx0, ry0] = railGeom.samples[0].elevatedPt
        linesUhvAndRiver.push({
          tag: 'Line',
          uuid: `rail-${edge.id}-${side > 0 ? 'r' : 'l'}-0`,
          name: `${edge.name} · 高空走廊护线`,
          index: order++,
          position: [rx0, ry0],
          scale: [1, 1],
          rotate: 0,
          hittable: false,
          points: railGeom.samples.map(s => [
            Number((s.elevatedPt[0] - rx0).toFixed(1)),
            Number((s.elevatedPt[1] - ry0).toFixed(1))
          ]),
          style: {
            strokeStyle: railColor,
            globalAlpha: 0.65,
            lineWidth: 1.9,
            lineCap: 'round',
            lineJoin: 'round'
          },
          hoverStyle: {},
          selectStyle: {},
          userData: { role: 'drawing', pathKind: railGeom.samples.length === 2 ? 'straight' : 'curve' }
        })
      }
    }

    // 3. 架空高空飞线主导体（承载拾取与潮流绑定）
    const [ex0, ey0] = samples[0].elevatedPt
    linesUhvAndRiver.push({
      tag: 'Line',
      uuid: `line-${edge.id}`,
      name: edge.name,
      index: order++,
      position: [ex0, ey0],
      scale: [1, 1],
      rotate: 0,
      points: samples.map(s => [
        Number((s.elevatedPt[0] - ex0).toFixed(1)),
        Number((s.elevatedPt[1] - ey0).toFixed(1))
      ]),
      style: {
        strokeStyle: cfg.stroke,
        lineWidth: cfg.width,
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {
        strokeStyle: '#00F0FF',
        lineWidth: cfg.width + 2.6
      },
      selectStyle: {
        strokeStyle: '#FFFFFF',
        lineWidth: cfg.width + 3
      },
      userData: {
        role: 'busbar',
        entityId: edge.id,
        ...(bindings.length ? { bindings } : {})
      }
    })

    // 注册到 MonitorBoard 合批全息特效层（绘制垂直激光能量垂幕 + additive 霓虹辉光 + 高速流光彗星）
    flylines.push({
      entityId: edge.id,
      pointId: `${edge.id}-flow`,
      category: edge.category,
      hasTide: edge.hasTide,
      glowRgb: cfg.glowRgb,
      coreHex: cfg.coreHex,
      widthWorld: cfg.width,
      speed,
      elevatedPts: samples.map(s => s.elevatedPt),
      groundPts: samples.map(s => s.groundPt)
    })

    // 4. 飞线拱顶悬浮全息通道铭牌
    if (!edge.inferredName) {
      const calloutColor =
        edge.category === 'riverRed1012'
          ? '#FDA4AF'
          : edge.category === 'riverPurple1013'
            ? '#F5D0FE'
            : edge.category === 'uhv1000'
              ? '#DDD6FE'
              : '#A5F3FC'
      linesUhvAndRiver.push({
        tag: 'Text',
        uuid: `corridor-title-${edge.id}`,
        name: `${edge.name} · 通道铭牌`,
        index: order++,
        position: [
          Number(crest.elevatedPt[0].toFixed(1)),
          Number((crest.elevatedPt[1] - 15).toFixed(1))
        ],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        hittable: false,
        text: edge.name,
        style: {
          fillStyle: calloutColor,
          strokeStyle: '#040B16',
          lineWidth: 4,
          lineJoin: 'round',
          order: 0,
          fontSize: 15,
          fontWeight: 700,
          fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
          textAlign: 'center',
          textBaseline: 'middle'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    }
  }

  // 长江南北两岸跨江门户配对：立起跨江全息钢构悬索高塔，并以 Z=235 超高空光弧飞桥跨越下陷长江能量河谷
  type RiverPortalInfo = {
    node: GridNodeRecord
    edge: GridEdgeRecord
    bank: 'north' | 'south'
  }
  const northRiverPortals: RiverPortalInfo[] = []
  const southRiverPortals: RiverPortalInfo[] = []
  for (const node of dataset.renderableNodes) {
    if (node.category !== 'externalNode') continue
    const ry = proj.riverCenterYAtX(node.x)
    if (Math.abs(node.y - ry) > 240) continue
    const riverEdge = node.connectedEdgeIds
      .map(id => dataset.edgeById.get(id))
      .find(e => e && (e.category === 'riverRed1012' || e.category === 'riverPurple1013'))
    if (!riverEdge) continue
    const bank = node.y < ry ? 'north' : 'south'
    const entry: RiverPortalInfo = { node, edge: riverEdge, bank }
    if (bank === 'north') northRiverPortals.push(entry)
    else southRiverPortals.push(entry)
  }

  const usedSouthPortals = new Set<string>()
  const riverPortalIds = new Set<string>()
  for (const np of northRiverPortals) {
    riverPortalIds.add(np.node.id)
    let bestSouth: RiverPortalInfo | undefined
    let bestDist = Infinity
    for (const sp of southRiverPortals) {
      riverPortalIds.add(sp.node.id)
      if (usedSouthPortals.has(sp.node.id)) continue
      const topologyMatch =
        Boolean(np.node.counterpartNodeId) &&
        (sp.edge.resolvedStartNodeIds.includes(np.node.counterpartNodeId!) ||
          sp.edge.resolvedEndNodeIds.includes(np.node.counterpartNodeId!))
      const dx = Math.abs(sp.node.x - np.node.x)
      const score = topologyMatch ? dx * 0.15 : dx
      if (dx <= 300 && score < bestDist) {
        bestDist = score
        bestSouth = sp
      }
    }
    if (!bestSouth) continue
    usedSouthPortals.add(bestSouth.node.id)

    const isUHV = np.edge.category === 'riverPurple1013' || bestSouth.edge.category === 'riverPurple1013'
    const spanColor = isUHV ? '#D946EF' : '#F43F5E'
    const spanGlow = isUHV ? '232, 121, 249' : '251, 113, 133'
    const spanCore = isUHV ? '#FAE8FF' : '#FFE4E6'
    const spanWidth = isUHV ? 9.2 : 8.4
    const steps = 12
    const spanElevated: [number, number][] = []
    const spanGround: [number, number][] = []
    for (let s = 0; s <= steps; s++) {
      const u = s / steps
      const rx = np.node.x + (bestSouth.node.x - np.node.x) * u
      const ry = np.node.y + (bestSouth.node.y - np.node.y) * u
      const z = RIVER_TOWER_TOP_Z + Math.sin(u * Math.PI) * 145
      const groundZ = proj.isInRiverCanyon(rx, ry) ? -CANYON_DROP * 0.72 : 0
      spanElevated.push(proj.project(rx, ry, z))
      spanGround.push(proj.project(rx, ry, groundZ))
    }

    const [sx0, sy0] = spanGround[0]
    uhvShadowsAndPylons.push({
      tag: 'Line',
      uuid: `shadow-${np.edge.id}-river`,
      name: `${np.edge.name} · 跨江江面激光轨`,
      index: order++,
      position: [sx0, sy0],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      points: spanGround.map(p => [Number((p[0] - sx0).toFixed(1)), Number((p[1] - sy0).toFixed(1))]),
      style: {
        strokeStyle: spanColor,
        globalAlpha: 0.3,
        lineWidth: 2.6,
        lineDash: [10, 8],
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'drawing', pathKind: 'curve' }
    })

    const [bx0, by0] = spanElevated[0]
    linesUhvAndRiver.push({
      tag: 'Line',
      uuid: `river-span-${np.edge.id}`,
      name: `${np.edge.name} · 跨江超高空光弧飞桥`,
      index: order++,
      position: [bx0, by0],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      points: spanElevated.map(p => [Number((p[0] - bx0).toFixed(1)), Number((p[1] - by0).toFixed(1))]),
      style: {
        strokeStyle: spanColor,
        globalAlpha: 0.94,
        lineWidth: spanWidth,
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'drawing', pathKind: 'curve' }
    })

    flylines.push({
      entityId: np.edge.id,
      pointId: `${np.edge.id}-flow`,
      category: np.edge.category,
      hasTide: np.edge.hasTide,
      glowRgb: spanGlow,
      coreHex: spanCore,
      widthWorld: spanWidth,
      speed: flowSpeed25D(np.edge),
      elevatedPts: spanElevated,
      groundPts: spanGround
    })
  }
  for (const sp of southRiverPortals) riverPortalIds.add(sp.node.id)

  // 按投影后的地面 Y 轴从北向南（由远及近）做画家算法排序
  const sortedNodes = [...dataset.renderableNodes].sort((a, b) => {
    const ay = proj.project(a.x, a.y, 0)[1]
    const by = proj.project(b.x, b.y, 0)[1]
    return ay - by
  })

  const substationNodes: IObject[] = []
  const renewableNodes: IObject[] = []
  const converterAndPortalNodes: IObject[] = []
  const gasAndMainPlants: IObject[] = []
  const backboneLabels: IObject[] = []
  const sub220Labels: IObject[] = []
  const labelLodEntries: GridLabelLodEntry[] = []

  let windIdx = 0
  for (const node of sortedNodes) {
    const [gx, gy] = proj.project(node.x, node.y, 0)

    if (node.category === 'externalNode') {
      const verticalText = Array.from(node.name).slice(0, 8).join('\n')
      const isRiverBankTower = riverPortalIds.has(node.id)
      if (isRiverBankTower) {
        uhvShadowsAndPylons.push({
          tag: 'Img',
          uuid: `portal-mast-${node.id}`,
          name: `${node.name} · 跨江大跨越全息铁塔`,
          index: order++,
          position: [Number((gx - 22).toFixed(1)), Number((gy - 70).toFixed(1))],
          scale: [1, 1],
          rotate: 0,
          hittable: false,
          size: [44, 78],
          src: RIVER_PYLON_25D_SVG,
          style: {},
          hoverStyle: {},
          selectStyle: {},
          userData: {}
        })
      } else {
        uhvShadowsAndPylons.push({
          tag: 'Line',
          uuid: `portal-mast-${node.id}`,
          name: `${node.name} · 门户激光立柱`,
          index: order++,
          position: [gx, gy],
          scale: [1, 1],
          rotate: 0,
          hittable: false,
          points: [
            [0, 0],
            [0, -42]
          ],
          style: {
            strokeStyle: '#38BDF8',
            globalAlpha: 0.78,
            lineWidth: 2.4,
            lineCap: 'round'
          },
          hoverStyle: {},
          selectStyle: {},
          userData: { role: 'drawing', pathKind: 'straight' }
        })
      }

      const portalOffsetY = isRiverBankTower ? -64 : -42
      converterAndPortalNodes.push({
        tag: 'Box',
        uuid: `portal-${node.id}`,
        name: node.name,
        index: order++,
        position: [gx, Number((gy + portalOffsetY).toFixed(1))],
        scale: [1, 1],
        rotate: 0,
        hitChildren: false,
        padding: [8, 10],
        cornerRadius: 8,
        style: {
          fillStyle: '#0D223D',
          strokeStyle: '#38BDF8',
          lineWidth: 2
        },
        hoverStyle: {
          fillStyle: '#1E3A5F',
          strokeStyle: '#00F0FF'
        },
        selectStyle: {
          fillStyle: '#1E3A5F',
          strokeStyle: '#FFFFFF'
        },
        userData: { entityId: node.id },
        children: [
          {
            tag: 'Text',
            uuid: `portal-text-${node.id}`,
            name: `${node.name} · 文字`,
            index: 1,
            position: [0, 0],
            offset: [0, 0],
            scale: [1, 1],
            rotate: 0,
            text: verticalText,
            style: {
              fillStyle: '#E0F2FE',
              fontSize: 11.5,
              fontWeight: 700,
              fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
              textAlign: 'center',
              textBaseline: 'middle'
            },
            hoverStyle: {},
            selectStyle: {},
            userData: {}
          }
        ]
      })
      continue
    }

    const sym = symbol25DForNode(node)
    const [w, h] = sym.size
    const [ax, ay] = sym.baseAnchor

    const imgX = Number((gx - ax).toFixed(1))
    const imgY = Number((gy - ay).toFixed(1))
    const imgObj: IObject = {
      tag: 'Img',
      uuid: `25d-node-${node.id}`,
      name: node.name,
      index: order++,
      position: [imgX, imgY],
      scale: [1, 1],
      rotate: 0,
      size: [w, h],
      src: sym.src,
      style: {},
      hoverStyle: {},
      selectStyle: {},
      userData: {
        entityId: node.id
      }
    }

    // 注册全息动态能量光柱与地面旋转雷达环（燃机 / 换流站 / 1000kV 特高压站 / 主力电源与抽蓄）
    if (node.isGasTurbine) {
      beacons.push({
        entityId: node.id,
        pointId: `${node.id}-power`,
        name: node.name,
        kind: 'gas',
        gx,
        gy,
        baseRadius: 36,
        minPillarWorld: 95,
        maxPillarWorld: 205,
        refMw: 950,
        glowRgb: '245, 158, 11',
        coreHex: '#FEF08A'
      })
    } else if (node.category === 'converterStation') {
      beacons.push({
        entityId: node.id,
        pointId: `${node.id}-power`,
        name: node.name,
        kind: 'converter',
        gx,
        gy,
        baseRadius: 46,
        minPillarWorld: 145,
        maxPillarWorld: 245,
        refMw: 3600,
        glowRgb: '0, 240, 255',
        coreHex: '#ECFEFF'
      })
    } else if (node.voltage === '1000' || node.voltage.includes('800')) {
      beacons.push({
        entityId: node.id,
        pointId: `${node.id}-power`,
        name: node.name,
        kind: 'uhv',
        gx,
        gy,
        baseRadius: 34,
        minPillarWorld: 105,
        maxPillarWorld: 185,
        refMw: 2400,
        glowRgb: '168, 85, 247',
        coreHex: '#F3E8FF'
      })
    } else if (node.category === 'powerPlant') {
      beacons.push({
        entityId: node.id,
        pointId: `${node.id}-power`,
        name: node.name,
        kind: 'plant',
        gx,
        gy,
        baseRadius: 24,
        minPillarWorld: 55,
        maxPillarWorld: 118,
        refMw: 1400,
        glowRgb: '244, 63, 94',
        coreHex: '#FFE4E6'
      })
    } else if (node.category === 'storageStation') {
      beacons.push({
        entityId: node.id,
        pointId: `${node.id}-power`,
        name: node.name,
        kind: 'storage',
        gx,
        gy,
        baseRadius: 25,
        minPillarWorld: 60,
        maxPillarWorld: 125,
        refMw: 1100,
        glowRgb: '16, 185, 129',
        coreHex: '#D1FAE5'
      })
    }

    // 注册沿海海上风电与陆上风电实时动态旋转叶轮
    if (node.category === 'offshoreWind' || node.category === 'onshoreWind') {
      const windSym = node.category === 'offshoreWind' ? GRID_SYMBOLS_25D.offshoreWind : GRID_SYMBOLS_25D.onshoreWind
      windRotors.push({
        entityId: node.id,
        pointId: `${node.id}-power`,
        hubX: Number((imgX + windSym.rotorHub[0]).toFixed(1)),
        hubY: Number((imgY + windSym.rotorHub[1]).toFixed(1)),
        bladeWorld: node.category === 'offshoreWind' ? 17 : 14,
        offshore: node.category === 'offshoreWind',
        phaseOffset: (windIdx++ * 1.37) % (Math.PI * 2)
      })
    }

    if (node.isGasTurbine || node.category === 'powerPlant' || node.category === 'storageStation') {
      gasAndMainPlants.push(imgObj)
    } else if (node.category === 'converterStation' || node.category === 'linkPoint') {
      converterAndPortalNodes.push(imgObj)
    } else if (node.category === 'offshoreWind' || node.category === 'onshoreWind' || node.category === 'solarStation') {
      renewableNodes.push(imgObj)
    } else {
      substationNodes.push(imgObj)
    }

    const lbl = labelStyle25D(node)
    const bottomDrop = h - ay
    const labelY = Number((gy + bottomDrop + lbl.fontSize * 0.68 + 3).toFixed(1))

    const labelObj: IObject = {
      tag: 'Text',
      uuid: `label-${node.id}`,
      name: `${node.name} · 站名`,
      index: order++,
      position: [gx, labelY],
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      text: node.name,
      style: {
        fillStyle: lbl.color,
        strokeStyle: '#040B16',
        lineWidth: 3.6,
        lineJoin: 'round',
        order: 0,
        fontSize: lbl.fontSize,
        fontWeight: lbl.fontWeight,
        fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
        textAlign: 'center',
        textBaseline: 'middle'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    }

    if (lbl.priority >= 65) backboneLabels.push(labelObj)
    else sub220Labels.push(labelObj)

    labelLodEntries.push({
      uuid: `label-${node.id}`,
      entityId: node.id,
      text: node.name,
      x: gx,
      y: labelY,
      fontSize: lbl.fontSize,
      priority: lbl.priority,
      minZoom: lbl.minZoom
    })
  }

  labelLodEntries.sort((a, b) => b.priority - a.priority)

  const makeLayer = (uuid: string, name: string, layerIndex: number, items: IObject[], extra: Partial<IObject> = {}): IObject => ({
    tag: 'Group',
    uuid,
    name,
    index: layerIndex,
    position: [0, 0],
    scale: [1, 1],
    rotate: 0,
    style: {},
    hoverStyle: {},
    selectStyle: {},
    userData: {},
    ...extra,
    children: items
  })

  const children: IObject[] = [
    build25DSlabBackdropGroup(proj),
    makeLayer('layer-220kv-lines', '220kV 全息蚀刻电路底网', 1, lines220),
    makeLayer('layer-uhv-shadows', '高空飞线甲板投影轨与跨江塔', 2, uhvShadowsAndPylons, { hittable: false }),
    makeLayer('layer-500kv-lines', '500kV 中层悬浮主干网', 3, lines500),
    makeLayer('layer-substations', '变电站与开关站微晶地标', 4, substationNodes),
    makeLayer('layer-renewables', '沿海风光新能源动态场站', 5, renewableNodes),
    makeLayer('layer-uhv-river-lines', '特高压交直流与跨江高空光弧飞线', 6, linesUhvAndRiver),
    makeLayer('layer-converters-portals', '换流站与跨江门户全息地标', 7, converterAndPortalNodes),
    makeLayer('layer-gas-main-plants', '29 座燃机与主力电源全息底座', 8, gasAndMainPlants),
    makeLayer('layer-backbone-labels', '主网与电源正交站名标注', 9, backboneLabels, { hittable: false }),
    makeLayer('layer-220kv-labels', '220kV 智能抽稀站名标注', 10, sub220Labels, { visible: false, hittable: false })
  ]

  return {
    drawing: {
      schemaVersion: 2,
      project: baseProject,
      children
    },
    labelLodEntries,
    vfx25d: {
      beacons,
      windRotors,
      flylines
    }
  }
}
