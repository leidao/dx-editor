import type { IObject } from '@/dxCanvas'
import { createBinding, type Binding, type Drawing, type Project } from '@/monitor/model'
import type { GridLabelLodEntry } from './dxDrawingCase'
import { TIDE_REGIMES, type EdgeCategory, type GridDataset, type GridEdgeRecord, type GridNodeRecord } from './types'

/**
 * 省级主干电网 2.5D 立体沙盘构建器（正北微俯仰台地投影 + 三层电压海拔分层）：
 * - 保留“上北下南、长江横贯东西”调度空间直觉，采用 47° 正北俯仰 + 轻度斜切立体台地投影，展现正面与东侧双立体断面厚度及下陷式长江河槽；
 * - 严格执行三层空间海拔分层，彻底解决 2,500+ 密集图元在 2.5D 下的遮挡与性能瓶颈：
 *   1. Z = 0（沙盘地表层）：1,300+ 条 220kV 输电细线与 800+ 座 220kV 变电站扁平圆盘紧贴台地表面，零立柱、零落影、零图元膨胀；
 *   2. Z = 10（中层骨干层）：500kV 主干网、主力火电、抽蓄及风光新能源采用轻量 2.5D 立体微缩图元；
 *   3. Z = 22~48（高空动脉层）：29 座燃机、换流站、1000kV 特高压站采用醒目 2.5D 立体沙盘地标，特高压/直流/跨江大通道采用 Z 轴拱形架空飞线 + 地表/河谷落影 + 输电高塔立柱；
 * - 全部 12 类 2.5D 场站 SVG 与立体沙盘底板均由 MonitorBoard 一次性预烘焙为共享 2× 离屏位图，文字采用 order=0 矢量描边替代高斯模糊，稳守 60fps 漫游。
 */

const SCALE_X = 1.04
const TILT_Y = 0.68
const SHEAR_X = -0.125
const SLAB_THICK = 52
const CANYON_DROP = 15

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
  const padX = 148
  const padY = 128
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
    return riverY + Math.sin(t * Math.PI * 2.15 - 0.35) * 20 - t * 28
  }

  const isInRiverCanyon = (x: number, y: number): boolean => {
    return Math.abs(y - riverCenterYAtX(x)) <= 38
  }

  const project = (x: number, y: number, z = 0): [number, number] => {
    const gx = cx + (x - cx) * SCALE_X + (y - cy) * SHEAR_X
    const gy = cy + (y - cy) * TILT_Y - z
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

/** 12 类 2.5D 立体微缩沙盘场站地标 + 跨江输电高塔（内置三面明度阶梯线性渐变与贴地接触暗影，全图共用预烘焙离屏位图） */
const RIVER_PYLON_25D_SVG = encodeSvgRect(
  '<defs>' +
    '<linearGradient id="rpSteel" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#475569"/><stop offset="45%" stop-color="#E2E8F0"/><stop offset="100%" stop-color="#1E293B"/></linearGradient>' +
  '</defs>' +
  '<ellipse cx="18" cy="50" rx="11" ry="4.2" fill="#0F172A" fill-opacity="0.26"/>' +
  '<polygon points="18,45.5 27,49.5 18,53.5 9,49.5" fill="#CBD5E1" stroke="#FFFFFF" stroke-width="1"/>' +
  '<path d="M11 49.5L16.2 7.5H19.8L25 49.5M12.6 37H23.4M14 25.5H22M11.5 49L22.6 37M24.5 49L13.4 37M13 37L21.8 25.5M23 37L14.2 25.5" fill="none" stroke="url(#rpSteel)" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<path d="M7 14.5H29L23.5 11.5H12.5ZM9.5 21.5H26.5" fill="none" stroke="#94A3B8" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<circle cx="18" cy="6.8" r="2.2" fill="#38BDF8" stroke="#FFFFFF" stroke-width="0.9"/>',
  36,
  56
)

const GRID_SYMBOLS_25D = {
  gasTurbine: {
    size: [68, 78] as [number, number],
    baseAnchor: [34, 63] as [number, number],
    anchorZ: 28,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="gtPad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FEF3C7"/><stop offset="100%" stop-color="#F59E0B"/></linearGradient>' +
        '<linearGradient id="gtLeft" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#F97316"/><stop offset="100%" stop-color="#C2410C"/></linearGradient>' +
        '<linearGradient id="gtRight" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#B45309"/><stop offset="100%" stop-color="#7C2D12"/></linearGradient>' +
        '<linearGradient id="gtStack" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#78350F"/><stop offset="38%" stop-color="#FDE68A"/><stop offset="75%" stop-color="#D97706"/><stop offset="100%" stop-color="#451A03"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="26" cy="48.5" rx="22" ry="8.5" fill="#0F172A" fill-opacity="0.24"/>' +
      '<polygon points="25,36 47,46.5 25,55.5 3,46.5" fill="url(#gtPad)" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<polygon points="25,38.5 43,46.5 25,53.2 7,46.5" fill="#EA580C" fill-opacity="0.22" stroke="#B45309" stroke-width="1"/>' +
      '<polygon points="11,26 25,33 25,49.5 11,42.5" fill="url(#gtLeft)" stroke="#FFFBEB" stroke-width="0.8" stroke-linejoin="round"/>' +
      '<polygon points="39,26 25,33 25,49.5 39,42.5" fill="url(#gtRight)" stroke="#7C2D12" stroke-width="0.8" stroke-linejoin="round"/>' +
      '<polygon points="25,19 39,26 25,33 11,26" fill="#FDE68A" stroke="#FFFFFF" stroke-width="1.1" stroke-linejoin="round"/>' +
      '<rect x="16.5" y="7.5" width="6.2" height="17.5" rx="2.8" fill="url(#gtStack)"/>' +
      '<ellipse cx="19.6" cy="8" rx="3.1" ry="1.5" fill="#FEF3C7" stroke="#B45309" stroke-width="0.8"/>' +
      '<rect x="27.2" y="9.5" width="6.2" height="16.5" rx="2.8" fill="url(#gtStack)"/>' +
      '<ellipse cx="30.3" cy="10" rx="3.1" ry="1.5" fill="#FEF3C7" stroke="#B45309" stroke-width="0.8"/>' +
      '<path d="M18.5 35.5C20.6 38.2 21.8 40 21.8 42.2C21.8 44.3 20.2 45.8 18.4 45.8C16.6 45.8 15.1 44.3 15.1 42.2C15.1 40.3 16.4 38.2 18.5 35.5Z" fill="#FFFFFF"/>',
      50,
      58
    )
  },
  converterStation: {
    size: [74, 78] as [number, number],
    baseAnchor: [37, 63] as [number, number],
    anchorZ: 30,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="cvLeft" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0EA5E9"/><stop offset="100%" stop-color="#0369A1"/></linearGradient>' +
        '<linearGradient id="cvRight" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0284C7"/><stop offset="100%" stop-color="#0C4A6E"/></linearGradient>' +
        '<linearGradient id="cvTop" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#E0F2FE"/><stop offset="100%" stop-color="#38BDF8"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="28" cy="48.5" rx="24" ry="8.8" fill="#0F172A" fill-opacity="0.24"/>' +
      '<polygon points="27,35 51,46.5 27,56 3,46.5" fill="#E0F2FE" stroke="#FFFFFF" stroke-width="1.7" stroke-linejoin="round"/>' +
      '<polygon points="27,37.4 47,46.5 27,53.8 7,46.5" fill="none" stroke="#0284C7" stroke-width="1.3"/>' +
      '<polygon points="10,23.5 27,31.5 27,49.5 10,41.5" fill="url(#cvLeft)" stroke="#BAE6FD" stroke-width="0.9" stroke-linejoin="round"/>' +
      '<polygon points="44,23.5 27,31.5 27,49.5 44,41.5" fill="url(#cvRight)" stroke="#075985" stroke-width="0.9" stroke-linejoin="round"/>' +
      '<polygon points="27,15.5 44,23.5 27,31.5 10,23.5" fill="url(#cvTop)" stroke="#FFFFFF" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<line x1="19" y1="22" x2="14" y2="9.5" stroke="#E0F2FE" stroke-width="2.6" stroke-linecap="round"/>' +
      '<circle cx="14" cy="9" r="2.3" fill="#38BDF8" stroke="#FFFFFF" stroke-width="1"/>' +
      '<line x1="27" y1="20" x2="27" y2="6.5" stroke="#E0F2FE" stroke-width="2.6" stroke-linecap="round"/>' +
      '<circle cx="27" cy="6" r="2.3" fill="#38BDF8" stroke="#FFFFFF" stroke-width="1"/>' +
      '<line x1="35" y1="22" x2="40" y2="9.5" stroke="#E0F2FE" stroke-width="2.6" stroke-linecap="round"/>' +
      '<circle cx="40" cy="9" r="2.3" fill="#38BDF8" stroke="#FFFFFF" stroke-width="1"/>' +
      '<path d="M14 35.5Q17.2 32.5 20.5 35.5T24.5 35.5M14 40.2H24.5" fill="none" stroke="#FFFFFF" stroke-width="1.9" stroke-linecap="round"/>',
      54,
      58
    )
  },
  substation1000: {
    size: [56, 62] as [number, number],
    baseAnchor: [28, 50] as [number, number],
    anchorZ: 24,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="uLeft" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#6366F1"/><stop offset="100%" stop-color="#3730A3"/></linearGradient>' +
        '<linearGradient id="uRight" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#4338CA"/><stop offset="100%" stop-color="#1E1B4B"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="22" cy="38" rx="18.5" ry="7" fill="#0F172A" fill-opacity="0.22"/>' +
      '<polygon points="21,27 39,36 21,44 3,36" fill="#EEF2FF" stroke="#FFFFFF" stroke-width="1.5" stroke-linejoin="round"/>' +
      '<polygon points="9,19.5 21,25.5 21,39 9,33" fill="url(#uLeft)" stroke="#C7D2FE" stroke-width="0.8"/>' +
      '<polygon points="33,19.5 21,25.5 21,39 33,33" fill="url(#uRight)" stroke="#312E81" stroke-width="0.8"/>' +
      '<polygon points="21,13.5 33,19.5 21,25.5 9,19.5" fill="#C7D2FE" stroke="#FFFFFF" stroke-width="1.1"/>' +
      '<line x1="15.5" y1="18.5" x2="15.5" y2="7.5" stroke="#EEF2FF" stroke-width="2.2" stroke-linecap="round"/>' +
      '<circle cx="15.5" cy="7" r="1.9" fill="#6366F1" stroke="#FFFFFF" stroke-width="0.9"/>' +
      '<line x1="21" y1="20" x2="21" y2="6" stroke="#EEF2FF" stroke-width="2.2" stroke-linecap="round"/>' +
      '<circle cx="21" cy="5.5" r="1.9" fill="#6366F1" stroke="#FFFFFF" stroke-width="0.9"/>' +
      '<line x1="26.5" y1="18.5" x2="26.5" y2="7.5" stroke="#EEF2FF" stroke-width="2.2" stroke-linecap="round"/>' +
      '<circle cx="26.5" cy="7" r="1.9" fill="#6366F1" stroke="#FFFFFF" stroke-width="0.9"/>',
      42,
      46
    )
  },
  powerPlant: {
    size: [48, 56] as [number, number],
    baseAnchor: [24, 45] as [number, number],
    anchorZ: 14,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="ppTower" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#991B1B"/><stop offset="40%" stop-color="#FCA5A5"/><stop offset="100%" stop-color="#7F1D1D"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="18.8" cy="35" rx="15.5" ry="6" fill="#0F172A" fill-opacity="0.22"/>' +
      '<ellipse cx="18" cy="34" rx="14.5" ry="5.6" fill="#FEF2F2" stroke="#FFFFFF" stroke-width="1.4"/>' +
      '<polygon points="7.5,23 17,27.5 17,36.5 7.5,32" fill="#DC2626" stroke="#FECACA" stroke-width="0.7"/>' +
      '<polygon points="25.5,23.5 17,27.5 17,36.5 25.5,32.5" fill="#991B1B"/>' +
      '<polygon points="16.5,19 25.5,23.5 17,27.5 7.5,23" fill="#FCA5A5" stroke="#FFFFFF" stroke-width="0.9"/>' +
      '<path d="M19.5 10.5C20.5 17 20.8 22 18.8 31H29.8C27.8 22 28.1 17 29.1 10.5Z" fill="url(#ppTower)" stroke="#FFFFFF" stroke-width="0.9" stroke-linejoin="round"/>' +
      '<ellipse cx="24.3" cy="10.5" rx="4.8" ry="1.8" fill="#FEE2E2" stroke="#991B1B" stroke-width="0.8"/>',
      36,
      42
    )
  },
  storageStation: {
    size: [48, 54] as [number, number],
    baseAnchor: [24, 43] as [number, number],
    anchorZ: 14,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="stLeft" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#10B981"/><stop offset="100%" stop-color="#047857"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="18.8" cy="33" rx="15.5" ry="5.8" fill="#0F172A" fill-opacity="0.22"/>' +
      '<polygon points="18,24 33,31 18,37.5 3,31" fill="#ECFDF5" stroke="#FFFFFF" stroke-width="1.4"/>' +
      '<polygon points="8,16 18,21 18,33.5 8,28.5" fill="url(#stLeft)" stroke="#A7F3D0" stroke-width="0.8"/>' +
      '<polygon points="28,16 18,21 18,33.5 28,28.5" fill="#065F46"/>' +
      '<polygon points="18,11 28,16 18,21 8,16" fill="#A7F3D0" stroke="#FFFFFF" stroke-width="1"/>' +
      '<path d="M19 13.2L15.2 17.5H18.4L17.4 20.2L21.2 15.8H18Z" fill="#064E3B"/>',
      36,
      40
    )
  },
  offshoreWind: {
    size: [44, 58] as [number, number],
    baseAnchor: [22, 50] as [number, number],
    anchorZ: 12,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="owBase" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#CCFBF1"/><stop offset="100%" stop-color="#0D9488"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="16" cy="36.5" rx="13" ry="5" fill="url(#owBase)" stroke="#FFFFFF" stroke-width="1.5"/>' +
      '<ellipse cx="16" cy="36.5" rx="8.5" ry="3" fill="none" stroke="#0F766E" stroke-width="1"/>' +
      '<path d="M14.6 35.5L15.4 16H16.8L17.6 35.5Z" fill="#FFFFFF" stroke="#0F766E" stroke-width="1.1"/>' +
      '<path d="M16 16L16 4.5M16 16L7 22M16 16L25.2 21.5" stroke="#0F766E" stroke-width="2.5" stroke-linecap="round"/>' +
      '<path d="M16 16L16 4.5M16 16L7 22M16 16L25.2 21.5" stroke="#FFFFFF" stroke-width="1.1" stroke-linecap="round"/>' +
      '<circle cx="16" cy="16" r="2.4" fill="#0F766E" stroke="#FFFFFF" stroke-width="1"/>',
      32,
      42
    )
  },
  onshoreWind: {
    size: [36, 50] as [number, number],
    baseAnchor: [18, 43] as [number, number],
    anchorZ: 11,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="nwBase" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#E0F2FE"/><stop offset="100%" stop-color="#0284C7"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="14" cy="33" rx="11" ry="4.2" fill="url(#nwBase)" stroke="#FFFFFF" stroke-width="1.4"/>' +
      '<path d="M12.8 32L13.5 14.5H14.7L15.4 32Z" fill="#FFFFFF" stroke="#0284C7" stroke-width="1"/>' +
      '<path d="M14 14.5L14 4.2M14 14.5L6.2 19.8M14 14.5L22 19.5" stroke="#0284C7" stroke-width="2.3" stroke-linecap="round"/>' +
      '<circle cx="14" cy="14.5" r="2.1" fill="#0284C7" stroke="#FFFFFF" stroke-width="0.9"/>',
      28,
      38
    )
  },
  solarStation: {
    size: [38, 33] as [number, number],
    baseAnchor: [19, 25] as [number, number],
    anchorZ: 9,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="pvFace" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3B82F6"/><stop offset="100%" stop-color="#1E3A8A"/></linearGradient>' +
      '</defs>' +
      '<polygon points="5,19 25,19 27,23 3,23" fill="#0F172A" fill-opacity="0.22"/>' +
      '<line x1="9" y1="15" x2="9" y2="21.5" stroke="#78350F" stroke-width="1.8"/>' +
      '<line x1="21" y1="15" x2="21" y2="21.5" stroke="#78350F" stroke-width="1.8"/>' +
      '<polygon points="6.5,6.5 23.5,6.5 26.5,17.5 3.5,17.5" fill="url(#pvFace)" stroke="#FDE68A" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<line x1="5" y1="12" x2="25" y2="12" stroke="#93C5FD" stroke-width="0.9"/>' +
      '<line x1="12" y1="6.8" x2="10.8" y2="17.2" stroke="#93C5FD" stroke-width="0.9"/>' +
      '<line x1="18" y1="6.8" x2="19.2" y2="17.2" stroke="#93C5FD" stroke-width="0.9"/>',
      30,
      26
    )
  },
  substation500: {
    size: [34, 30] as [number, number],
    baseAnchor: [17, 21] as [number, number],
    anchorZ: 10,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="s5Side" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#9A3412"/><stop offset="45%" stop-color="#F97316"/><stop offset="100%" stop-color="#7C2D12"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="14.5" cy="18.2" rx="12.2" ry="4.8" fill="#0F172A" fill-opacity="0.2"/>' +
      '<path d="M3 11.5V16.5A11 4.6 0 0 0 25 16.5V11.5Z" fill="url(#s5Side)" stroke="#FFFFFF" stroke-width="1"/>' +
      '<ellipse cx="14" cy="11.5" rx="11" ry="4.8" fill="#FFF7ED" stroke="#EA580C" stroke-width="1.8"/>' +
      '<ellipse cx="14" cy="11.5" rx="5.5" ry="2.3" fill="#EA580C"/>',
      28,
      24
    )
  },
  switchStation: {
    size: [22, 18] as [number, number],
    baseAnchor: [11, 13] as [number, number],
    anchorZ: 4,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="swSide" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#3730A3"/><stop offset="100%" stop-color="#1E1B4B"/></linearGradient>' +
      '</defs>' +
      '<polygon points="3,10 11,14 19,10 19,14 11,17.5 3,14" fill="url(#swSide)"/>' +
      '<polygon points="11,5.5 19,10 11,14 3,10" fill="#EEF2FF" stroke="#4F46E5" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<circle cx="11" cy="9.8" r="2.1" fill="#4F46E5"/>',
      22,
      18
    )
  },
  linkPoint: {
    size: [26, 30] as [number, number],
    baseAnchor: [13, 24] as [number, number],
    anchorZ: 18,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="lpCol" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#0369A1"/><stop offset="45%" stop-color="#7DD3FC"/><stop offset="100%" stop-color="#0C4A6E"/></linearGradient>' +
      '</defs>' +
      '<ellipse cx="13" cy="24.5" rx="10.5" ry="4.2" fill="#E0F2FE" stroke="#FFFFFF" stroke-width="1.4"/>' +
      '<rect x="9.5" y="9" width="7" height="15" rx="2" fill="url(#lpCol)" stroke="#FFFFFF" stroke-width="0.9"/>' +
      '<ellipse cx="13" cy="9" rx="4.6" ry="2.2" fill="#38BDF8" stroke="#FFFFFF" stroke-width="1.1"/>',
      26,
      30
    )
  },
  substation220: {
    size: [14, 10.5] as [number, number],
    baseAnchor: [7, 6] as [number, number],
    anchorZ: 0,
    src: encodeSvgRect(
      '<defs>' +
        '<linearGradient id="s2Rim" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#334155"/><stop offset="50%" stop-color="#94A3B8"/><stop offset="100%" stop-color="#1E293B"/></linearGradient>' +
      '</defs>' +
      '<path d="M1.2 4.8V6.8A5.8 3.1 0 0 0 12.8 6.8V4.8Z" fill="url(#s2Rim)"/>' +
      '<ellipse cx="7" cy="4.8" rx="5.8" ry="3.2" fill="#FFFFFF" stroke="#64748B" stroke-width="1.5"/>' +
      '<ellipse cx="7" cy="4.8" rx="2.3" ry="1.3" fill="#475569"/>',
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
  if (node.category === 'externalNode') return 20
  return symbol25DForNode(node).anchorZ
}

const EDGE_VISUALS_25D: Record<
  EdgeCategory,
  {
    stroke: string
    width: number
    flowColor: string
    variant: 'arrows' | 'particles'
    minSpeed: number
    maxSpeed: number
    elevated: boolean
    cruiseZ: number
    archBoost: number
  }
> = {
  uhv1000: {
    stroke: '#4F46E5',
    width: 9.2,
    flowColor: '#FFFFFF',
    variant: 'arrows',
    minSpeed: 0.55,
    maxSpeed: 1.5,
    elevated: true,
    cruiseZ: 22,
    archBoost: 22
  },
  hvdc1011: {
    stroke: '#0284C7',
    width: 6.6,
    flowColor: '#FFFFFF',
    variant: 'particles',
    minSpeed: 0.65,
    maxSpeed: 1.65,
    elevated: true,
    cruiseZ: 24,
    archBoost: 24
  },
  riverRed1012: {
    stroke: '#DC2626',
    width: 10.6,
    flowColor: '#FFFFFF',
    variant: 'arrows',
    minSpeed: 0.55,
    maxSpeed: 1.55,
    elevated: true,
    cruiseZ: 24,
    archBoost: 30
  },
  riverPurple1013: {
    stroke: '#7C3AED',
    width: 11.0,
    flowColor: '#FFFFFF',
    variant: 'arrows',
    minSpeed: 0.65,
    maxSpeed: 1.6,
    elevated: true,
    cruiseZ: 26,
    archBoost: 32
  },
  keyChannel1014: {
    stroke: '#2563EB',
    width: 6.0,
    flowColor: '#FFFFFF',
    variant: 'particles',
    minSpeed: 0.55,
    maxSpeed: 1.45,
    elevated: true,
    cruiseZ: 20,
    archBoost: 20
  },
  main500: {
    stroke: '#E05D44',
    width: 5.4,
    flowColor: '#FFFBEB',
    variant: 'arrows',
    minSpeed: 0.42,
    maxSpeed: 1.25,
    elevated: false,
    cruiseZ: 9,
    archBoost: 0
  },
  sub220: {
    stroke: '#CBD5E1',
    width: 1.85,
    flowColor: '#475569',
    variant: 'particles',
    minSpeed: 0.35,
    maxSpeed: 1.05,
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
    return { color: '#9A3412', fontSize: 15.5, fontWeight: 700, priority: 100, minZoom: 0.08 }
  }
  if (node.category === 'converterStation') {
    return { color: '#0E7490', fontSize: 15.5, fontWeight: 700, priority: 98, minZoom: 0.08 }
  }
  if (node.voltage === '1000' || node.voltage.includes('800')) {
    return { color: '#3730A3', fontSize: 14.5, fontWeight: 700, priority: 92, minZoom: 0.1 }
  }
  if (node.category === 'powerPlant' || node.category === 'storageStation') {
    return { color: '#991B1B', fontSize: 13.5, fontWeight: 600, priority: 84, minZoom: 0.15 }
  }
  if (node.category === 'offshoreWind' || node.category === 'onshoreWind' || node.category === 'solarStation') {
    return { color: '#0F766E', fontSize: 12.5, fontWeight: 600, priority: 74, minZoom: 0.2 }
  }
  if (node.voltage === '500' || node.voltage.includes('500')) {
    return { color: '#1E293B', fontSize: 13, fontWeight: 600, priority: 78, minZoom: 0.18 }
  }
  if (node.category === 'switchStation' || node.category === 'linkPoint') {
    return { color: '#334155', fontSize: 12, fontWeight: 500, priority: 60, minZoom: 0.28 }
  }
  // 220kV 密集区标签在 2.5D 纵向俯仰压缩下略微提高揭示缩放阈值，保证鸟瞰与中景清爽不挤
  return { color: '#475569', fontSize: 11.5, fontWeight: 500, priority: 40, minZoom: 0.4 }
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
 * 构建 3D 省域立体沙盘底板与下陷式长江河槽 SVG（白昼 & 深色双主题版本，由 MonitorBoard 一次性光栅化缓存）
 */
function build25DSlabBackdropGroup(proj: Projector25D): IObject {
  const { rawMinX, rawMaxX, rawMinY, rawMaxY, project, riverCenterYAtX } = proj
  const nw = project(rawMinX, rawMinY, 0)
  const ne = project(rawMaxX, rawMinY, 0)
  const se = project(rawMaxX, rawMaxY, 0)
  const sw = project(rawMinX, rawMaxY, 0)

  const svgMinX = Math.floor(Math.min(nw[0], sw[0]) - 36)
  const svgMaxX = Math.ceil(Math.max(ne[0], se[0]) + 46)
  const svgMinY = Math.floor(Math.min(nw[1], ne[1]) - 56)
  const svgMaxY = Math.ceil(Math.max(sw[1], se[1]) + SLAB_THICK + 42)
  const svgW = svgMaxX - svgMinX
  const svgH = svgMaxY - svgMinY

  const loc = (pt: [number, number], dx = 0, dy = 0): string =>
    `${Number((pt[0] - svgMinX + dx).toFixed(1))},${Number((pt[1] - svgMinY + dy).toFixed(1))}`

  // 采样长江北岸、下陷河床岸壁、南岸及航道中泓线
  const steps = 26
  const northRim: [number, number][] = []
  const northWater: [number, number][] = []
  const southRim: [number, number][] = []
  const centerWake: [number, number][] = []
  const upperWake: [number, number][] = []

  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const x = rawMinX + 4 + (rawMaxX - rawMinX - 8) * t
    const ry = riverCenterYAtX(x)
    const nRim = project(x, ry - 38, 0)
    const sRim = project(x, ry + 38, 0)
    const mid = project(x, ry + 4, -CANYON_DROP * 0.55)
    const up = project(x, ry - 8, -CANYON_DROP * 0.65)
    northRim.push(nRim)
    northWater.push([nRim[0], Number((nRim[1] + CANYON_DROP).toFixed(1))])
    southRim.push(sRim)
    centerWake.push(mid)
    upperWake.push(up)
  }

  // 透视经纬网格线（严格贴合 3D 斜切台地平面）
  const gridLines: Array<[[number, number], [number, number]]> = []
  const cols = 10
  const rows = 8
  for (let c = 1; c < cols; c++) {
    const x = rawMinX + ((rawMaxX - rawMinX) * c) / cols
    gridLines.push([project(x, rawMinY, 0), project(x, rawMaxY, 0)])
  }
  for (let r = 1; r < rows; r++) {
    const y = rawMinY + ((rawMaxY - rawMinY) * r) / rows
    gridLines.push([project(rawMinX, y, 0), project(rawMaxX, y, 0)])
  }

  // 正面悬崖刻度线
  const cliffTicks: string[] = []
  const tickCount = 18
  for (let k = 1; k < tickCount; k++) {
    const u = k / tickCount
    const tx = sw[0] + (se[0] - sw[0]) * u - svgMinX
    const ty = sw[1] + (se[1] - sw[1]) * u - svgMinY
    const h = k % 3 === 0 ? 14 : 8
    cliffTicks.push(`<line x1="${tx.toFixed(1)}" y1="${(ty + 20).toFixed(1)}" x2="${tx.toFixed(1)}" y2="${(ty + 20 + h).toFixed(1)}"/>`)
  }

  const renderThemeSvg = (mode: 'light' | 'dark'): string => {
    const isLight = mode === 'light'
    const topStart = isLight ? '#F9FBFE' : '#192C47'
    const topMid = isLight ? '#F2F6FB' : '#14243B'
    const topEnd = isLight ? '#ECF2F9' : '#101E32'
    const frontTop = isLight ? '#CBD5E1' : '#101E33'
    const frontBot = isLight ? '#94A3B8' : '#091220'
    const plinthFront = isLight ? '#64748B' : '#050B14'
    const eastTop = isLight ? '#94A3B8' : '#0B1526'
    const eastBot = isLight ? '#64748B' : '#060C17'
    const plinthEast = isLight ? '#475569' : '#03070E'
    const gridStroke = isLight ? '#DDE6F0' : '#1F3657'
    const rimLight = isLight ? '#FFFFFF' : '#3B5E8C'
    const trimAccent = isLight ? '#3B82F6' : '#38BDF8'
    const cliffWallTop = isLight ? '#94A3B8' : '#0A1424'
    const cliffWallBot = isLight ? '#64748B' : '#10243E'
    const waterStart = isLight ? '#93C5FD' : '#123258'
    const waterMid = isLight ? '#BFDBFE' : '#1B497D'
    const waterEnd = isLight ? '#DBEAFE' : '#153A64'
    const thalwegStroke = isLight ? '#60A5FA' : '#2563EB'
    const wakeStroke = isLight ? '#FFFFFF' : '#7DD3FC'
    const shadowOuter = isLight ? '0.07' : '0.28'
    const shadowInner = isLight ? '0.14' : '0.48'

    const topPoly = `${loc(nw)} ${loc(ne)} ${loc(se)} ${loc(sw)}`
    const frontUpperPoly = `${loc(sw)} ${loc(se)} ${loc(se, 0, 36)} ${loc(sw, 0, 36)}`
    const frontPlinthPoly = `${loc(sw, 0, 36)} ${loc(se, 0, 36)} ${loc(se, 0, SLAB_THICK)} ${loc(sw, 0, SLAB_THICK)}`
    const eastUpperPoly = `${loc(se)} ${loc(ne)} ${loc(ne, 0, 36)} ${loc(se, 0, 36)}`
    const eastPlinthPoly = `${loc(se, 0, 36)} ${loc(ne, 0, 36)} ${loc(ne, 0, SLAB_THICK)} ${loc(se, 0, SLAB_THICK)}`

    const dropOuterPoly = `${loc(sw, 22, SLAB_THICK + 24)} ${loc(se, 26, SLAB_THICK + 24)} ${loc(ne, 26, SLAB_THICK + 18)} ${loc(nw, 16, 18)}`
    const dropInnerPoly = `${loc(sw, 10, SLAB_THICK + 11)} ${loc(se, 13, SLAB_THICK + 11)} ${loc(ne, 13, SLAB_THICK + 8)} ${loc(nw, 8, 8)}`

    const canyonWallPts = [
      ...northRim.map(p => loc(p)),
      ...[...northWater].reverse().map(p => loc(p))
    ].join(' ')
    const waterPolyPts = [
      ...northWater.map(p => loc(p)),
      ...[...southRim].reverse().map(p => loc(p))
    ].join(' ')
    const northRimLine = northRim.map(p => loc(p)).join(' ')
    const southRimLine = southRim.map(p => loc(p)).join(' ')
    const centerWakeLine = centerWake.map(p => loc(p)).join(' ')
    const upperWakeLine = upperWake.map(p => loc(p)).join(' ')

    const gridSvg = gridLines
      .map(([a, b]) => `<line x1="${(a[0] - svgMinX).toFixed(1)}" y1="${(a[1] - svgMinY).toFixed(1)}" x2="${(b[0] - svgMinX).toFixed(1)}" y2="${(b[1] - svgMinY).toFixed(1)}"/>`)
      .join('')

    const body =
      '<defs>' +
        `<linearGradient id="slTop" x1="0" y1="0" x2="0.3" y2="1"><stop offset="0%" stop-color="${topStart}"/><stop offset="52%" stop-color="${topMid}"/><stop offset="100%" stop-color="${topEnd}"/></linearGradient>` +
        `<linearGradient id="slFront" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${frontTop}"/><stop offset="100%" stop-color="${frontBot}"/></linearGradient>` +
        `<linearGradient id="slEast" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${eastTop}"/><stop offset="100%" stop-color="${eastBot}"/></linearGradient>` +
        `<linearGradient id="rvWall" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${cliffWallTop}"/><stop offset="100%" stop-color="${cliffWallBot}"/></linearGradient>` +
        `<linearGradient id="rvWater" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${waterStart}"/><stop offset="48%" stop-color="${waterMid}"/><stop offset="100%" stop-color="${waterEnd}"/></linearGradient>` +
      '</defs>' +
      `<polygon points="${dropOuterPoly}" fill="#020617" fill-opacity="${shadowOuter}"/>` +
      `<polygon points="${dropInnerPoly}" fill="#020617" fill-opacity="${shadowInner}"/>` +
      `<polygon points="${eastPlinthPoly}" fill="${plinthEast}"/>` +
      `<polygon points="${eastUpperPoly}" fill="url(#slEast)"/>` +
      `<polygon points="${frontPlinthPoly}" fill="${plinthFront}"/>` +
      `<polygon points="${frontUpperPoly}" fill="url(#slFront)"/>` +
      `<polyline points="${loc(sw, 0, 15)} ${loc(se, 0, 15)} ${loc(ne, 0, 15)}" fill="none" stroke="${trimAccent}" stroke-width="2.2" stroke-opacity="${isLight ? '0.52' : '0.68'}"/>` +
      `<g stroke="${isLight ? '#64748B' : '#38BDF8'}" stroke-width="1.2" stroke-opacity="${isLight ? '0.32' : '0.28'}">${cliffTicks.join('')}</g>` +
      `<polygon points="${topPoly}" fill="url(#slTop)"/>` +
      `<g stroke="${gridStroke}" stroke-width="1.15" stroke-opacity="${isLight ? '0.85' : '0.65'}">${gridSvg}</g>` +
      `<polygon points="${canyonWallPts}" fill="url(#rvWall)"/>` +
      `<polygon points="${waterPolyPts}" fill="url(#rvWater)"/>` +
      `<polyline points="${centerWakeLine}" fill="none" stroke="${thalwegStroke}" stroke-width="14" stroke-opacity="${isLight ? '0.32' : '0.38'}" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<polyline points="${upperWakeLine}" fill="none" stroke="${wakeStroke}" stroke-width="2.6" stroke-opacity="${isLight ? '0.65' : '0.45'}" stroke-dasharray="24 18" stroke-linecap="round"/>` +
      `<polyline points="${northRimLine}" fill="none" stroke="${isLight ? '#94A3B8' : '#334155'}" stroke-width="2"/>` +
      `<polyline points="${southRimLine}" fill="none" stroke="${rimLight}" stroke-width="2.4" stroke-opacity="0.9"/>` +
      `<polyline points="${loc(sw)} ${loc(nw)} ${loc(ne)}" fill="none" stroke="${rimLight}" stroke-width="3" stroke-linejoin="round"/>` +
      `<polyline points="${loc(nw)} ${loc(ne)} ${loc(se)} ${loc(sw)} ${loc(nw)}" fill="none" stroke="${isLight ? '#CBD5E1' : '#2A466E'}" stroke-width="2" stroke-linejoin="round"/>`

    return encodeSvgRect(body, svgW, svgH)
  }

  const lightSrc = renderThemeSvg('light')
  const darkSrc = renderThemeSvg('dark')

  const northTitlePos = project(rawMinX + 86, rawMinY + 74, 0)
  const riverTitlePos = project(rawMinX + 110, proj.riverY - 68, 0)
  const southTitlePos = project(rawMinX + 86, rawMaxY - 66, 0)

  const children: IObject[] = [
    {
      tag: 'Rect',
      uuid: 'nm-bg-frame',
      name: '省网 2.5D 沙盘视口边界框',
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
        fillStyle: '#F8FAFC'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    },
    {
      tag: 'Img',
      uuid: 'nm-25d-slab-light',
      name: '长洲省域 2.5D 白昼立体沙盘与长江下陷河槽',
      index: 1,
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
      tag: 'Img',
      uuid: 'nm-25d-slab-dark',
      name: '长洲省域 2.5D 深色立体沙盘与长江下陷河槽',
      index: 2,
      visible: false,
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
      tag: 'Text',
      uuid: 'nm-zone-north',
      name: '江北电网分区标题',
      index: 2,
      position: northTitlePos,
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      locked: true,
      hittable: false,
      text: '江北电网 · 立体新能源基地与特高压交直流送端沙盘',
      style: {
        fillStyle: '#64748B',
        strokeStyle: '#F8FAFC',
        lineWidth: 4,
        order: 0,
        fontSize: 27,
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
      index: 3,
      position: riverTitlePos,
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      locked: true,
      hittable: false,
      text: '长江下陷断面 · 500kV / 1000kV 架空跨江飞线走廊',
      style: {
        fillStyle: '#1D4ED8',
        strokeStyle: '#F8FAFC',
        lineWidth: 3.5,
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
      index: 4,
      position: southTitlePos,
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      locked: true,
      hittable: false,
      text: '江南电网 · 核心受端负荷中心与 29 座燃机调峰集群',
      style: {
        fillStyle: '#64748B',
        strokeStyle: '#F8FAFC',
        lineWidth: 4,
        order: 0,
        fontSize: 27,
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
    name: '2.5D 立体沙盘底座与长江河槽',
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

/** 对高空特高压/直流/跨江大通道进行轻量自适应细分，生成平滑 Z 轴立体拱形飞线、河谷地形落影及塔位 */
function buildElevatedCorridorGeometry(
  rawPoints: [number, number][],
  zStart: number,
  zEnd: number,
  archBoost: number,
  proj: Projector25D
): {
  samples: Sampled3DVertex[]
  crest: Sampled3DVertex
  pylonIndices: number[]
} {
  // 计算原始折线累计长度，长跨距自动加密 3~5 段以画出圆润的架空飞线弧度
  const dense: [number, number][] = [rawPoints[0]]
  for (let i = 0; i < rawPoints.length - 1; i++) {
    const a = rawPoints[i]
    const b = rawPoints[i + 1]
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1])
    const steps = Math.max(1, Math.min(6, Math.ceil(segLen / 110)))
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

  const samples: Sampled3DVertex[] = []
  let crestIdx = 0
  let maxZ = -1

  for (let i = 0; i < dense.length; i++) {
    const [rx, ry] = dense[i]
    const u = cum[i] / total
    const baseZ = zStart * (1 - u) + zEnd * u
    const overRiver = proj.isInRiverCanyon(rx, ry) ? 10 : 0
    const z = Number((baseZ + Math.sin(u * Math.PI) * archBoost + overRiver * Math.sin(u * Math.PI)).toFixed(1))
    const groundZ = proj.isInRiverCanyon(rx, ry) ? -CANYON_DROP * 0.75 : 0
    const elevatedPt = proj.project(rx, ry, z)
    const rawGround = proj.project(rx, ry, groundZ)
    // 左上方 45° 斜日照投影偏移：南北向高架线也能在沙盘地面清晰分离出立体悬空落影
    const groundPt: [number, number] = [
      Number((rawGround[0] + z * 0.44).toFixed(1)),
      Number((rawGround[1] + z * 0.14).toFixed(1))
    ]
    const v: Sampled3DVertex = { rawX: rx, rawY: ry, u, z, elevatedPt, groundPt }
    samples.push(v)
    if (z > maxZ) {
      maxZ = z
      crestIdx = i
    }
  }

  // 挑选 1~2 处最能体现立体高度差的支撑铁塔点位（避开首尾厂站本体与下陷江心水面）
  const pylonIndices: number[] = []
  if (total >= 140 && samples.length >= 4) {
    const candidates = [Math.floor(samples.length * 0.28), Math.floor(samples.length * 0.72)]
    for (const idx of candidates) {
      const s = samples[idx]
      if (!s || s.u < 0.14 || s.u > 0.86) continue
      if (proj.isInRiverCanyon(s.rawX, s.rawY)) continue
      if (pylonIndices.every(prev => Math.abs(prev - idx) >= 2)) {
        pylonIndices.push(idx)
      }
    }
    if (!pylonIndices.length) {
      const mid = samples[crestIdx]
      if (mid && !proj.isInRiverCanyon(mid.rawX, mid.rawY) && mid.u > 0.15 && mid.u < 0.85) {
        pylonIndices.push(crestIdx)
      }
    }
  }

  return {
    samples,
    crest: samples[crestIdx] ?? samples[Math.floor(samples.length / 2)],
    pylonIndices
  }
}

export function buildGridNodeMap25DDrawing(
  dataset: GridDataset,
  baseProject: Project
): { drawing: Drawing; labelLodEntries: GridLabelLodEntry[] } {
  const proj = createProjector(dataset)

  const lines220: IObject[] = []
  const lines500: IObject[] = []
  const uhvShadowsAndPylons: IObject[] = []
  const linesUhvAndRiver: IObject[] = []

  let order = 1

  for (const edge of dataset.edges) {
    const cfg = EDGE_VISUALS_25D[edge.category]
    const bindings: Binding[] = edge.hasTide
      ? [
          createBinding(`${edge.id}-flow`, 'flow', {
            when: 'always',
            followSign: true,
            variant: cfg.variant,
            speed: flowSpeed25D(edge),
            activeColor: cfg.flowColor
          })
        ]
      : []

    if (!cfg.elevated) {
      // 220kV 紧贴 Z=0 沙盘地台表面，500kV 沿 Z=9 中层骨干面平滑连接两端厂站
      const startNode = dataset.nodeById.get(edge.startId)
      const endNode = dataset.nodeById.get(edge.endId)
      const projPts: [number, number][] = edge.points.map(([rx, ry], idx) => {
        if (edge.category === 'sub220') {
          return proj.project(rx, ry, 0)
        }
        const z =
          idx === 0
            ? Math.min(12, Math.max(6, anchorZForNode(startNode) || cfg.cruiseZ))
            : idx === edge.points.length - 1
              ? Math.min(12, Math.max(6, anchorZForNode(endNode) || cfg.cruiseZ))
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
          lineCap: 'round',
          lineJoin: 'round'
        },
        hoverStyle: {
          strokeStyle: '#EA580C',
          lineWidth: Math.max(5.2, cfg.width + 2.2)
        },
        selectStyle: {
          strokeStyle: '#0284C7',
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

    // 特高压 / ±800kV 直流 / 跨江输电大通道：Z 轴立体架空飞线 + 地形落影 + 垂直钢构塔柱
    const startNode = dataset.nodeById.get(edge.startId) ?? dataset.nodeById.get(edge.resolvedStartNodeIds[0] ?? '')
    const endNode = dataset.nodeById.get(edge.endId) ?? dataset.nodeById.get(edge.resolvedEndNodeIds[0] ?? '')
    const zStart = Math.max(18, anchorZForNode(startNode) || cfg.cruiseZ)
    const zEnd = Math.max(18, anchorZForNode(endNode) || cfg.cruiseZ)
    const { samples, crest, pylonIndices } = buildElevatedCorridorGeometry(
      edge.points,
      zStart,
      zEnd,
      cfg.archBoost,
      proj
    )

    // 1. 沙盘地表/下陷江面同步投影线（不挂 entityId 避免检索/定位重复，由 MonitorBoard 按 uuid 关联一度拓扑降暗）
    const [sx0, sy0] = samples[0].groundPt
    uhvShadowsAndPylons.push({
      tag: 'Line',
      uuid: `shadow-${edge.id}`,
      name: `${edge.name} · 地面落影`,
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
        strokeStyle: '#0F172A',
        globalAlpha: 0.14,
        lineWidth: Number((cfg.width * 0.86).toFixed(1)),
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'drawing', pathKind: 'curve' }
    })

    // 2. 架空走廊关键跨江岸肩与转角垂直输电塔杆（连接真实地面塔基与架空导线悬点）
    for (let pIdx = 0; pIdx < pylonIndices.length; pIdx++) {
      const s = samples[pylonIndices[pIdx]]
      const [baseX, baseY] = proj.project(s.rawX, s.rawY, 0)
      const ey = s.elevatedPt[1]
      uhvShadowsAndPylons.push({
        tag: 'Line',
        uuid: `pylon-${edge.id}-${pIdx}`,
        name: `${edge.name} · 架空塔架`,
        index: order++,
        position: [baseX, baseY],
        scale: [1, 1],
        rotate: 0,
        hittable: false,
        points: [
          [0, 0],
          [0, Number((ey - baseY).toFixed(1))]
        ],
        style: {
          strokeStyle: '#64748B',
          globalAlpha: 0.65,
          lineWidth: 2.2,
          lineCap: 'round',
          lineJoin: 'round'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: { role: 'drawing', pathKind: 'straight' }
      })
    }

    // 3. 1011 直流联络与 1014 重点通道的架空平行双护线（同步沿 3D 拱形飞线爬升）
    if (edge.category === 'hvdc1011' || edge.category === 'keyChannel1014') {
      const railColor = edge.category === 'hvdc1011' ? '#38BDF8' : '#60A5FA'
      for (const side of [-1, 1] as const) {
        const shiftedRaw = offsetPolyline2D(edge.points, side * 6.5)
        const railGeom = buildElevatedCorridorGeometry(shiftedRaw, zStart, zEnd, cfg.archBoost, proj)
        const [rx0, ry0] = railGeom.samples[0].elevatedPt
        linesUhvAndRiver.push({
          tag: 'Line',
          uuid: `rail-${edge.id}-${side > 0 ? 'r' : 'l'}-0`,
          name: `${edge.name} · 架空走廊护线`,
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
            lineWidth: 2.0,
            lineCap: 'round',
            lineJoin: 'round'
          },
          hoverStyle: {},
          selectStyle: {},
          userData: { role: 'drawing', pathKind: railGeom.samples.length === 2 ? 'straight' : 'curve' }
        })
      }
    }

    // 4. 架空主导体折线（承载真实六工况潮流粒子与交互拾取）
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
        strokeStyle: '#EA580C',
        lineWidth: cfg.width + 2.4
      },
      selectStyle: {
        strokeStyle: '#0284C7',
        lineWidth: cfg.width + 2.8
      },
      userData: {
        role: 'busbar',
        entityId: edge.id,
        ...(bindings.length ? { bindings } : {})
      }
    })

    // 5. 架空飞线拱顶悬浮通道铭牌（order: 0 先描边再填充，零 shadowBlur 高斯开销）
    if (!edge.inferredName) {
      const calloutColor =
        edge.category === 'riverRed1012'
          ? '#B91C1C'
          : edge.category === 'riverPurple1013'
            ? '#6D28D9'
            : edge.category === 'uhv1000'
              ? '#3730A3'
              : '#1D4ED8'
      linesUhvAndRiver.push({
        tag: 'Text',
        uuid: `corridor-title-${edge.id}`,
        name: `${edge.name} · 通道铭牌`,
        index: order++,
        position: [
          Number(crest.elevatedPt[0].toFixed(1)),
          Number((crest.elevatedPt[1] - 13).toFixed(1))
        ],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        hittable: false,
        text: edge.name,
        style: {
          fillStyle: calloutColor,
          strokeStyle: '#F8FAFC',
          lineWidth: 3.4,
          lineJoin: 'round',
          order: 0,
          fontSize: 14.5,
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

  // 按投影后的地面 Y 轴从北向南（由远及近）做画家算法排序，确保近景 2.5D 立体塔楼自然遮挡远景地标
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

  // 识别长江南北两岸跨江通道门户节点，立起跨江输电高塔并在江面架设 3D 高空飞线跨度与江心落影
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
    if (Math.abs(node.y - ry) > 220) continue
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
    // 优先按对岸厂站拓扑配对，其次按同经度最近南岸跨江门户配对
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
      if (dx <= 280 && score < bestDist) {
        bestDist = score
        bestSouth = sp
      }
    }
    if (!bestSouth) continue
    usedSouthPortals.add(bestSouth.node.id)

    const isUHV = np.edge.category === 'riverPurple1013' || bestSouth.edge.category === 'riverPurple1013'
    const spanColor = isUHV ? '#7C3AED' : '#DC2626'
    const spanWidth = isUHV ? 8.2 : 7.6
    const steps = 8
    const spanElevated: [number, number][] = []
    const spanShadow: [number, number][] = []
    for (let s = 0; s <= steps; s++) {
      const u = s / steps
      const rx = np.node.x + (bestSouth.node.x - np.node.x) * u
      const ry = np.node.y + (bestSouth.node.y - np.node.y) * u
      const z = 42 + Math.sin(u * Math.PI) * 18
      const groundZ = proj.isInRiverCanyon(rx, ry) ? -CANYON_DROP * 0.8 : 0
      spanElevated.push(proj.project(rx, ry, z))
      const rawG = proj.project(rx, ry, groundZ)
      spanShadow.push([Number((rawG[0] + z * 0.44).toFixed(1)), Number((rawG[1] + z * 0.14).toFixed(1))])
    }

    const [sx0, sy0] = spanShadow[0]
    uhvShadowsAndPylons.push({
      tag: 'Line',
      uuid: `shadow-${np.edge.id}-river`,
      name: `${np.edge.name} · 跨江江面落影`,
      index: order++,
      position: [sx0, sy0],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      points: spanShadow.map(p => [Number((p[0] - sx0).toFixed(1)), Number((p[1] - sy0).toFixed(1))]),
      style: {
        strokeStyle: '#0F172A',
        globalAlpha: 0.18,
        lineWidth: spanWidth * 0.85,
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
      name: `${np.edge.name} · 跨江高空飞线`,
      index: order++,
      position: [bx0, by0],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      points: spanElevated.map(p => [Number((p[0] - bx0).toFixed(1)), Number((p[1] - by0).toFixed(1))]),
      style: {
        strokeStyle: spanColor,
        globalAlpha: 0.92,
        lineWidth: spanWidth,
        lineDash: [14, 7],
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'drawing', pathKind: 'curve' }
    })
  }
  for (const sp of southRiverPortals) riverPortalIds.add(sp.node.id)

  for (const node of sortedNodes) {
    const [gx, gy] = proj.project(node.x, node.y, 0)

    if (node.category === 'externalNode') {
      const verticalText = Array.from(node.name).slice(0, 8).join('\n')
      const isRiverBankTower = riverPortalIds.has(node.id)
      if (isRiverBankTower) {
        uhvShadowsAndPylons.push({
          tag: 'Img',
          uuid: `portal-mast-${node.id}`,
          name: `${node.name} · 跨江大跨越铁塔`,
          index: order++,
          position: [Number((gx - 18).toFixed(1)), Number((gy - 50).toFixed(1))],
          scale: [1, 1],
          rotate: 0,
          hittable: false,
          size: [36, 56],
          src: RIVER_PYLON_25D_SVG,
          style: {},
          hoverStyle: {},
          selectStyle: {},
          userData: {}
        })
      } else {
        // 省外联络门户立碑：抬升至 anchorZ = 20 并配立柱连接地面锚点
        uhvShadowsAndPylons.push({
          tag: 'Line',
          uuid: `portal-mast-${node.id}`,
          name: `${node.name} · 门户立柱`,
          index: order++,
          position: [gx, gy],
          scale: [1, 1],
          rotate: 0,
          hittable: false,
          points: [
            [0, 0],
            [0, -20]
          ],
          style: {
            strokeStyle: '#3B82F6',
            globalAlpha: 0.7,
            lineWidth: 2.2,
            lineCap: 'round'
          },
          hoverStyle: {},
          selectStyle: {},
          userData: { role: 'drawing', pathKind: 'straight' }
        })
      }

      const portalOffsetY = isRiverBankTower ? -44 : -20
      converterAndPortalNodes.push({
        tag: 'Box',
        uuid: `portal-${node.id}`,
        name: node.name,
        index: order++,
        position: [gx, Number((gy + portalOffsetY).toFixed(1))],
        scale: [1, 1],
        rotate: 0,
        hitChildren: false,
        padding: [9, 11],
        cornerRadius: 9,
        style: {
          fillStyle: '#FFFFFF',
          strokeStyle: '#3B82F6',
          lineWidth: 2.2
        },
        hoverStyle: {
          fillStyle: '#FFF7ED',
          strokeStyle: '#EA580C'
        },
        selectStyle: {
          fillStyle: '#EFF6FF',
          strokeStyle: '#0284C7'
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
              fillStyle: '#0F172A',
              fontSize: 12,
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
    const bindings: Binding[] = []
    if (node.isGasTurbine) {
      bindings.push(
        createBinding(`${node.id}-power`, 'blink', {
          when: 'positive',
          variant: 'ripple',
          activeColor: '#EA580C',
          speed: 0.52
        })
      )
    }

    const imgObj: IObject = {
      tag: 'Img',
      uuid: `25d-node-${node.id}`,
      name: node.name,
      index: order++,
      position: [Number((gx - ax).toFixed(1)), Number((gy - ay).toFixed(1))],
      scale: [1, 1],
      rotate: 0,
      size: [w, h],
      src: sym.src,
      style: {},
      hoverStyle: {},
      selectStyle: {},
      userData: {
        entityId: node.id,
        ...(bindings.length ? { bindings } : {})
      }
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
    const labelY = Number((gy + bottomDrop + lbl.fontSize * 0.66 + 2.5).toFixed(1))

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
        strokeStyle: '#F8FAFC',
        lineWidth: 3.2,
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
    makeLayer('layer-220kv-lines', '220kV 贴地输电底网', 1, lines220),
    makeLayer('layer-uhv-shadows', '架空走廊地形落影与塔架', 2, uhvShadowsAndPylons, { hittable: false }),
    makeLayer('layer-500kv-lines', '500kV 中层主干网', 3, lines500),
    makeLayer('layer-substations', '变电站与开关站地标', 4, substationNodes),
    makeLayer('layer-renewables', '沿海风光新能源立体场站', 5, renewableNodes),
    makeLayer('layer-uhv-river-lines', '特高压交直流与跨江架空飞线', 6, linesUhvAndRiver),
    makeLayer('layer-converters-portals', '换流站与跨江门户地标', 7, converterAndPortalNodes),
    makeLayer('layer-gas-main-plants', '29 座燃机与主力电源塔座', 8, gasAndMainPlants),
    makeLayer('layer-backbone-labels', '主网与电源正交站名标注', 9, backboneLabels, { hittable: false }),
    makeLayer('layer-220kv-labels', '220kV 智能抽稀站名标注', 10, sub220Labels, { visible: false, hittable: false })
  ]

  return {
    drawing: {
      schemaVersion: 2,
      project: baseProject,
      children
    },
    labelLodEntries
  }
}
