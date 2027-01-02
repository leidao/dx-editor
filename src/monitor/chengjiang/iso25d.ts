import type { IObject } from '@dx/canvas'
import { createBinding, type Binding, type Drawing, type Point, type Project } from '../model'
import { formatValue } from '../rules'
import { SCADA_HEADER_CROWN } from '../heatStation/symbols'
import { banks, chengjiangProject, feeders } from './plant'

function svgUri(svg: string): string {
  const cleaned = svg.replace(/<!--[\s\S]*?-->/g, '').trim().replace(/\s+/g, ' ')
  return 'data:image/svg+xml,' + encodeURIComponent(cleaned)
}

/* ══════════════════════ 澄江枢纽变电站 2.5D 等轴测专用电力设备图元库 ══════════════════════ */

/** 2.5D 110/35/10kV 枢纽变电站 30° 等轴测多层厚地台沙盘（含四大电压功能分区、主变事故油池与巡检道路，1436 × 836） */
const CJ_ISO_STAGE_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1436 836" fill="none">
  <defs>
    <linearGradient id="cjDeck" x1="0.15" y1="0.08" x2="0.85" y2="0.92">
      <stop offset="0" stop-color="#172B29"/>
      <stop offset="0.52" stop-color="#11201E"/>
      <stop offset="1" stop-color="#0C1615"/>
    </linearGradient>
    <radialGradient id="cjGlow" cx="0.5" cy="0.46" r="0.54">
      <stop offset="0" stop-color="#23524C" stop-opacity="0.24"/>
      <stop offset="1" stop-color="#0A1413" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="0.5" y="0.5" width="1435" height="835" fill="#0B1312" stroke="#1F3835" stroke-width="1.2"/>
  <rect x="1" y="1" width="1434" height="834" fill="url(#cjGlow)"/>
  <polygon points="724,54 1418,406 716,822 18,460" fill="#020505" fill-opacity="0.44"/>
  <polygon points="724,42 1408,394 716,808 28,448" fill="#030808" fill-opacity="0.72"/>
  <polygon points="34,410 716,768 716,798 34,440" fill="#11201E" stroke="#23403C" stroke-width="1"/>
  <polygon points="716,768 1398,368 1398,398 716,798" fill="#0A1413" stroke="#182D2B" stroke-width="1"/>
  <line x1="46" y1="427" x2="706" y2="774" stroke="#38BDF8" stroke-opacity="0.34" stroke-width="2"/>
  <line x1="726" y1="774" x2="1386" y2="387" stroke="#38BDF8" stroke-opacity="0.16" stroke-width="1.6"/>
  <polygon points="724,22 1398,368 716,768 34,410" fill="url(#cjDeck)" stroke="#2B524D" stroke-width="1.4"/>
  <polyline points="34,410 724,22 1398,368" stroke="#D4EFE9" stroke-opacity="0.24" stroke-width="1.3"/>
  <g stroke="#8EB8AE" stroke-opacity="0.075" stroke-width="1">
    <line x1="609" y1="86" x2="1283" y2="435"/><line x1="494" y1="151" x2="1168" y2="502"/>
    <line x1="379" y1="215" x2="1053" y2="568"/><line x1="264" y1="280" x2="938" y2="635"/>
    <line x1="149" y1="345" x2="823" y2="701"/>
    <line x1="836" y1="80" x2="148" y2="469"/><line x1="948" y1="138" x2="262" y2="528"/>
    <line x1="1061" y1="195" x2="375" y2="588"/><line x1="1173" y1="253" x2="489" y2="648"/>
    <line x1="1285" y1="310" x2="602" y2="708"/>
  </g>
  <polygon points="724,52 1068,228 920,316 576,138" fill="#3B1D16" fill-opacity="0.24" stroke="#E8955B" stroke-opacity="0.32" stroke-width="1.1" stroke-dasharray="5 4"/>
  <polygon points="552,158 902,338 732,438 382,256" fill="#1C3554" fill-opacity="0.26" stroke="#60A5FA" stroke-opacity="0.28" stroke-width="1.1" stroke-dasharray="5 4"/>
  <polygon points="944,244 1344,448 1176,548 776,342" fill="#2D2618" fill-opacity="0.24" stroke="#F59E0B" stroke-opacity="0.28" stroke-width="1.1" stroke-dasharray="5 4"/>
  <polygon points="348,284 1028,638 716,742 114,422" fill="#132D4A" fill-opacity="0.26" stroke="#38BDF8" stroke-opacity="0.28" stroke-width="1.1" stroke-dasharray="5 4"/>
  <polyline points="184,458 716,736 1310,388" stroke="#F59E0B" stroke-opacity="0.24" stroke-width="1.3" stroke-dasharray="6 5"/>
</svg>`)

/** 2.5D 110kV 钢结构进线门型构架塔（106 × 138） */
const GANTRY_TOWER_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 106 138" fill="none">
  <ellipse cx="56" cy="124" rx="42" ry="11" fill="#02050C" fill-opacity="0.45"/>
  <polygon points="18,116 28,111 32,123 22,128" fill="#25364D" stroke="#6488B0" stroke-width="1"/>
  <polygon points="74,88 84,83 88,95 78,100" fill="#25364D" stroke="#6488B0" stroke-width="1"/>
  <path d="M24,118 L28,32 L34,35 L30,121 Z" fill="#46688F" stroke="#93C5FD" stroke-opacity="0.65" stroke-width="0.9"/>
  <path d="M78,91 L82,8 L88,11 L84,94 Z" fill="#355375" stroke="#7BA4CC" stroke-opacity="0.65" stroke-width="0.9"/>
  <polygon points="22,36 86,4 94,9 30,41" fill="#5B82AB" stroke="#BAE6FD" stroke-opacity="0.75" stroke-width="1"/>
  <line x1="28" y1="32" x2="28" y2="14" stroke="#CBD5E1" stroke-width="1.6"/>
  <line x1="83" y1="8" x2="83" y2="0" stroke="#CBD5E1" stroke-width="1.6"/>
  <g stroke="#E8955B" stroke-width="2.2">
    <line x1="40" y1="34" x2="40" y2="52"/><line x1="56" y1="26" x2="56" y2="44"/><line x1="72" y1="18" x2="72" y2="36"/>
  </g>
  <g fill="#FDBA8C">
    <circle cx="40" cy="53" r="2.5"/><circle cx="56" cy="45" r="2.5"/><circle cx="72" cy="37" r="2.5"/>
  </g>
</svg>`)

/** 2.5D 110kV GIS 气体绝缘三相管母与断路器间隔（134 × 98） */
const GIS_BAY_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 134 98" fill="none">
  <polygon points="74,44 130,72 64,96 8,68" fill="#02050C" fill-opacity="0.52"/>
  <polygon points="68,42 122,68 62,92 10,66" fill="#24354D" stroke="#5B7DA6" stroke-width="1"/>
  <g stroke="#93C5FD" stroke-width="1">
    <line x1="24" y1="58" x2="82" y2="30" stroke="#94A8BF" stroke-width="5" stroke-linecap="round"/>
    <line x1="34" y1="64" x2="92" y2="36" stroke="#CBD5E1" stroke-width="5" stroke-linecap="round"/>
    <line x1="44" y1="70" x2="102" y2="42" stroke="#647D99" stroke-width="5" stroke-linecap="round"/>
  </g>
  <polygon points="48,24 66,16 80,23 62,31" fill="#5D84AD" stroke="#BAE6FD" stroke-width="1"/>
  <polygon points="48,24 62,31 62,68 48,61" fill="#2C496B" stroke="#7DD3FC" stroke-width="1"/>
  <polygon points="62,31 80,23 80,60 62,68" fill="#1A2E47" stroke="#52749C" stroke-width="1"/>
  <rect x="54" y="8" width="5" height="16" rx="2" fill="#B4532A" stroke="#FDBA8C" stroke-width="0.9"/>
  <rect x="66" y="4" width="5" height="16" rx="2" fill="#B4532A" stroke="#FDBA8C" stroke-width="0.9"/>
</svg>`)

/** 2.5D 50MVA 三绕组油浸式主变压器（含鹅卵石事故油池、防火隔墙、主油箱、左右六组风冷散热翅片、顶部圆柱油枕与高/中/低三色立体瓷套管，176 × 168） */
const MAIN_TRANSFORMER_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 176 168" fill="none">
  <defs>
    <linearGradient id="trTop" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#6488B0"/><stop offset="1" stop-color="#385578"/>
    </linearGradient>
    <linearGradient id="trLeft" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2D4A6E"/><stop offset="1" stop-color="#17283E"/>
    </linearGradient>
    <linearGradient id="trRight" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1C314B"/><stop offset="1" stop-color="#0E1A2B"/>
    </linearGradient>
  </defs>
  <polygon points="94,100 172,136 88,167 10,130" fill="#02050C" fill-opacity="0.5"/>
  <polygon points="88,98 162,132 86,162 12,127" fill="#1A2636" stroke="#4B688A" stroke-width="1.2"/>
  <polygon points="12,127 86,162 86,167 12,132" fill="#121B28"/>
  <polygon points="86,162 162,132 162,137 86,167" fill="#0B111B"/>
  <polygon points="24,70 48,82 48,132 24,120" fill="#233B59" stroke="#6488B0" stroke-width="0.9"/>
  <g stroke="#93C5FD" stroke-opacity="0.5" stroke-width="1.3">
    <line x1="28" y1="73" x2="28" y2="121"/><line x1="33" y1="76" x2="33" y2="123"/>
    <line x1="38" y1="78" x2="38" y2="126"/><line x1="43" y1="81" x2="43" y2="129"/>
  </g>
  <polygon points="44,54 90,34 134,54 88,74" fill="url(#trTop)" stroke="#BAE6FD" stroke-opacity="0.75" stroke-width="1.1"/>
  <polygon points="44,54 88,74 88,138 44,118" fill="url(#trLeft)" stroke="#7BA4CC" stroke-width="1.2"/>
  <polygon points="88,74 134,54 134,118 88,138" fill="url(#trRight)" stroke="#46688F" stroke-width="1.1"/>
  <polygon points="94,76 130,60 130,114 94,130" fill="#16283E" stroke="#52749C" stroke-width="0.9"/>
  <g stroke="#7DD3FC" stroke-opacity="0.45" stroke-width="1.4">
    <line x1="99" y1="75" x2="99" y2="126"/><line x1="105" y1="72" x2="105" y2="123"/>
    <line x1="111" y1="70" x2="111" y2="121"/><line x1="117" y1="67" x2="117" y2="118"/>
    <line x1="123" y1="64" x2="123" y2="115"/>
  </g>
  <path d="M56,28 L94,12 A7,11 0 0,1 102,28 L64,44 Z" fill="#4B6E96" stroke="#BAE6FD" stroke-width="1.1"/>
  <ellipse cx="60" cy="36" rx="5.5" ry="9" transform="rotate(-20 60 36)" fill="#2B486B" stroke="#93C5FD" stroke-width="1"/>
  <g>
    <rect x="64" y="34" width="5.5" height="20" rx="2" fill="#C45832" stroke="#FDBA8C" stroke-width="1"/>
    <rect x="74" y="30" width="5.5" height="20" rx="2" fill="#C45832" stroke="#FDBA8C" stroke-width="1"/>
    <rect x="92" y="38" width="5" height="17" rx="2" fill="#D97706" stroke="#FDE68A" stroke-width="1"/>
    <rect x="102" y="34" width="5" height="17" rx="2" fill="#D97706" stroke="#FDE68A" stroke-width="1"/>
    <rect x="78" y="48" width="5" height="15" rx="2" fill="#0284C7" stroke="#BAE6FD" stroke-width="1"/>
    <rect x="88" y="44" width="5" height="15" rx="2" fill="#0284C7" stroke="#BAE6FD" stroke-width="1"/>
  </g>
</svg>`)

/** 2.5D 35kV / 10kV 户内铠装金属封闭中置开关柜列（142 × 98） */
const SWITCHGEAR_ROW_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 142 98" fill="none">
  <polygon points="86,44 140,70 58,97 4,70" fill="#02050C" fill-opacity="0.48"/>
  <polygon points="14,34 84,2 128,23 58,55" fill="#46688F" stroke="#BAE6FD" stroke-opacity="0.7" stroke-width="1.1"/>
  <polygon points="14,34 58,55 58,91 14,70" fill="#1E334D" stroke="#5B82AB" stroke-width="1.1"/>
  <polygon points="58,55 128,23 128,59 58,91" fill="#253E5E" stroke="#7BA4CC" stroke-width="1.1"/>
  <g stroke="#0A1424" stroke-width="1.3">
    <line x1="75" y1="47" x2="75" y2="83"/><line x1="93" y1="39" x2="93" y2="75"/><line x1="111" y1="31" x2="111" y2="67"/>
  </g>
  <g fill="#10B981">
    <circle cx="66" cy="58" r="1.8"/><circle cx="84" cy="50" r="1.8"/><circle cx="102" cy="42" r="1.8"/><circle cx="119" cy="34" r="1.8"/>
  </g>
  <g fill="#081424" stroke="#38BDF8" stroke-opacity="0.55" stroke-width="0.8">
    <polygon points="62,64 71,60 71,69 62,73"/><polygon points="80,56 89,52 89,61 80,65"/>
    <polygon points="98,48 107,44 107,53 98,57"/><polygon points="115,40 123,36 123,45 115,49"/>
  </g>
</svg>`)

/** 2.5D 风力发电机组塔筒与机舱底座（84 × 126，旋转中心对准 [42, 30]） */
const WIND_TOWER_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 84 126" fill="none">
  <ellipse cx="45" cy="116" rx="26" ry="8" fill="#02050C" fill-opacity="0.48"/>
  <ellipse cx="42" cy="114" rx="20" ry="6.5" fill="#1C2E47" stroke="#5B82AB" stroke-width="1.1"/>
  <polygon points="38,30 46,30 50,113 34,113" fill="#6488B0" stroke="#BAE6FD" stroke-opacity="0.65" stroke-width="1"/>
  <rect x="34" y="24" width="18" height="10" rx="4" fill="#8DAED1" stroke="#E0F2FE" stroke-width="1"/>
</svg>`)

/** 2.5D 三叶风力发电机旋转风轮（中心对称 56 × 56，绑定 rotate） */
const WIND_ROTOR_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" fill="none">
  <g fill="#BAE6FD" stroke="#E0F2FE" stroke-width="1">
    <path d="M28 28 L25 4 L29 2 L30 28 Z"/>
    <path d="M28 28 L50 38 L50 42 L27 30 Z"/>
    <path d="M28 28 L8 42 L6 38 L27 26 Z"/>
  </g>
  <circle cx="28" cy="28" r="3.6" fill="#38BDF8" stroke="#FFFFFF" stroke-width="1.2"/>
</svg>`)

/** 2.5D 单晶硅双排立体光伏方阵（108 × 78） */
const PV_ARRAY_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 78" fill="none">
  <polygon points="58,36 104,58 52,77 8,55" fill="#02050C" fill-opacity="0.48"/>
  <polygon points="18,32 62,10 98,28 54,50" fill="#1D4ED8" stroke="#7DD3FC" stroke-width="1.2"/>
  <g stroke="#93C5FD" stroke-opacity="0.45" stroke-width="0.8">
    <line x1="33" y1="25" x2="69" y2="43"/><line x1="48" y1="17" x2="84" y2="35"/>
    <line x1="36" y1="41" x2="80" y2="19"/>
  </g>
  <line x1="26" y1="36" x2="26" y2="54" stroke="#6482A6" stroke-width="2.2"/>
  <line x1="54" y1="50" x2="54" y2="68" stroke="#6482A6" stroke-width="2.2"/>
  <line x1="88" y1="34" x2="88" y2="52" stroke="#6482A6" stroke-width="2.2"/>
</svg>`)

/** 2.5D 预制舱式锂电储能集装箱（126 × 92，侧面预留 SOC 动态能量柱窗口） */
const BESS_CONTAINER_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 126 92" fill="none">
  <polygon points="74,40 124,64 54,91 6,66" fill="#02050C" fill-opacity="0.48"/>
  <polygon points="12,34 74,4 116,24 54,54" fill="#3B6896" stroke="#BAE6FD" stroke-opacity="0.75" stroke-width="1.1"/>
  <polygon points="12,34 54,54 54,85 12,65" fill="#1C3959" stroke="#64EDC6" stroke-opacity="0.55" stroke-width="1.1"/>
  <polygon points="54,54 116,24 116,55 54,85" fill="#152A45" stroke="#5B82AB" stroke-width="1.1"/>
  <g stroke="#0B1626" stroke-width="1.2">
    <line x1="66" y1="49" x2="66" y2="78"/><line x1="78" y1="43" x2="78" y2="72"/>
    <line x1="90" y1="37" x2="90" y2="66"/><line x1="102" y1="31" x2="102" y2="60"/>
  </g>
  <circle cx="24" cy="48" r="2.2" fill="#64EDC6"/>
</svg>`)

/** 2.5D 城市负荷箱变 / 超充站立体舱（86 × 68） */
const FEEDER_POD_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 86 68" fill="none">
  <polygon points="48,30 84,48 42,67 6,49" fill="#02050C" fill-opacity="0.45"/>
  <polygon points="12,24 46,8 76,22 42,38" fill="#3E618A" stroke="#93C5FD" stroke-opacity="0.7" stroke-width="1"/>
  <polygon points="12,24 42,38 42,61 12,47" fill="#1E3450" stroke="#5B82AB" stroke-width="1"/>
  <polygon points="42,38 76,22 76,45 42,61" fill="#14243A" stroke="#46688F" stroke-width="1"/>
  <circle cx="24" cy="38" r="2" fill="#38BDF8"/>
</svg>`)

const FONT = '"Inter", "PingFang SC", "Microsoft YaHei", sans-serif'
const NUM_FONT = '"JetBrains Mono", "SF Mono", "DIN Alternate", "Inter", monospace'

const C = {
  stageBg: '#0E1716',
  panelBg: '#152523',
  panelPlot: '#0B1312',
  border: '#233D3A',
  borderSubtle: '#1A2F2C',
  text: '#EFECE4',
  muted: '#8BA8A2',
  kv110: '#E07A48',
  kv35: '#EAB308',
  kv10: '#38BDF8',
  green: '#34D399',
  off: '#263836'
}

type Align = 'left' | 'center' | 'right'

/**
 * 构建澄江枢纽站（110 / 35 / 10 kV）原生 2.5D 等轴测数字孪生沙盘视图：
 * 100% 绑定原工程 29 个设备实体与 91 个实时测点（支持全部 7 种运行工况、潮流自动反向、断路器跳闸、遥测中断及分区定位）。
 */
export function chengjiang25DDrawing(baseProject?: Project): Drawing {
  const project = baseProject ?? chengjiangProject()
  const pointMap = new Map<string, Point>(project.points.map(p => [p.id, p]))
  let seq = 1
  const nextOrder = () => seq++
  const children: IObject[] = []

  const mkRect = (
    uuid: string,
    name: string,
    pos: [number, number],
    w: number,
    h: number,
    style: Record<string, unknown>,
    userData: Record<string, unknown> = {},
    hittable = false
  ): IObject => ({
    tag: 'Rect',
    uuid,
    name,
    index: nextOrder(),
    position: pos,
    scale: [1, 1],
    rotate: 0,
    width: w,
    height: h,
    hittable,
    style,
    hoverStyle: {},
    selectStyle: {},
    userData
  })

  const mkLine = (
    uuid: string,
    name: string,
    pts: [number, number][],
    style: Record<string, unknown>,
    userData: Record<string, unknown> = { role: 'busbar' },
    hittable = false
  ): IObject => {
    const [x0, y0] = pts[0]
    const localPts: [number, number][] = pts.map(([x, y]) => [Number((x - x0).toFixed(1)), Number((y - y0).toFixed(1))])
    return {
      tag: 'Line',
      uuid,
      name,
      index: nextOrder(),
      position: [x0, y0],
      scale: [1, 1],
      rotate: 0,
      hittable,
      points: localPts,
      style,
      hoverStyle: {},
      selectStyle: {},
      userData
    }
  }

  const mkText = (
    uuid: string,
    name: string,
    text: string,
    pos: [number, number],
    fontSize: number,
    fillStyle = C.text,
    textAlign: Align = 'left',
    fontWeight = 600,
    userData: Record<string, unknown> = {},
    hittable = false,
    numeric = false
  ): IObject => ({
    tag: 'Text',
    uuid,
    name,
    index: nextOrder(),
    position: pos,
    offset: [0, 0],
    scale: [1, 1],
    rotate: 0,
    text,
    hittable,
    style: {
      fillStyle,
      fontSize,
      fontWeight,
      fontFamily: numeric ? NUM_FONT : FONT,
      textAlign,
      textBaseline: 'middle'
    },
    hoverStyle: {},
    selectStyle: {},
    userData
  })

  const mkReadout = (
    uuid: string,
    pointId: string,
    pos: [number, number],
    fontSize = 13.5,
    color = C.text,
    align: Align = 'right'
  ): IObject => {
    const pt = pointMap.get(pointId)!
    const bindings: Binding[] = [createBinding(pointId, 'value', { activeColor: color })]
    if (pt.type === 'boolean') {
      bindings.push(createBinding(pointId, 'color', { activeColor: C.green, inactiveColor: '#F59E0B' }))
    } else if (pt.high !== undefined || pt.low !== undefined) {
      bindings.push(createBinding(pointId, 'color', { when: 'alarm', activeColor: '#FB7185', inactiveColor: color }))
    }
    return mkText(
      uuid,
      pt.name,
      formatValue(pt, pt.simulation.value),
      pos,
      fontSize,
      color,
      align,
      700,
      {
        entityId: pt.entityId,
        widget: 'readout',
        bindings
      },
      true,
      true
    )
  }

  const mkImg = (
    uuid: string,
    name: string,
    src: string,
    pos: [number, number],
    size: [number, number],
    entityId: string,
    bindings: Binding[] = [],
    hittable = true
  ): IObject => ({
    tag: 'Img',
    uuid,
    name,
    index: nextOrder(),
    position: pos,
    scale: [1, 1],
    rotate: 0,
    hittable,
    size,
    src,
    style: {},
    hoverStyle: {},
    selectStyle: {},
    userData: {
      entityId,
      ...(bindings.length ? { bindings } : {})
    }
  })

  const mkPowerCable = (
    uuid: string,
    name: string,
    pts: [number, number][],
    entityId: string,
    powerPointId: string,
    closedPointId: string,
    kvColor: string,
    width = 6.5,
    zDrop = 14
  ) => {
    if (zDrop > 0) {
      children.push(
        mkLine(
          `${uuid}-shd`,
          `${name}落影`,
          pts.map(([px, py]) => [px + 2, py + zDrop]),
          { strokeStyle: '#02050B', lineWidth: width + 2.5, lineCap: 'round', lineJoin: 'round', globalAlpha: 0.44 }
        )
      )
    }
    children.push(
      mkLine(`${uuid}-occ`, `${name}外廓`, pts, {
        strokeStyle: '#050A12',
        lineWidth: width + 3.6,
        lineCap: 'round',
        lineJoin: 'round'
      }),
      mkLine(
        uuid,
        name,
        pts,
        {
          strokeStyle: kvColor,
          lineWidth: width,
          lineCap: 'round',
          lineJoin: 'round'
        },
        {
          role: 'busbar',
          entityId,
          bindings: [
            createBinding(closedPointId, 'color', { when: 'on', activeColor: kvColor, inactiveColor: C.off }),
            createBinding(powerPointId, 'flow', {
              when: 'always',
              followSign: true,
              closedPointId,
              activeColor: '#F8FAFC',
              speed: 0.92
            })
          ]
        },
        true
      )
    )
  }

  const mkCallout = (
    uuid: string,
    anchor: [number, number],
    rise: number,
    dir: 'left' | 'right',
    w: number,
    title: string,
    rows: Array<{ label: string; pointId: string; color?: string }>,
    stripeColor: string
  ) => {
    const [ax, ay] = anchor
    const topY = ay - rise
    const elbowX = dir === 'right' ? ax + 12 : ax - 12
    const cardH = 22 + rows.length * 19
    const cardX = dir === 'right' ? elbowX : elbowX - w
    const cardY = Math.round(topY - cardH / 2)
    const firstPt = pointMap.get(rows[0].pointId)!

    children.push(
      mkLine(`${uuid}-ldr`, `${title}引线`, [[ax, ay], [ax, topY], [elbowX, topY]], {
        strokeStyle: stripeColor,
        lineWidth: 1.15,
        globalAlpha: 0.6
      }),
      {
        tag: 'Ellipse',
        uuid: `${uuid}-dot`,
        name: `${title}锚点`,
        index: nextOrder(),
        position: [ax - 2.5, ay - 2.5],
        scale: [1, 1],
        rotate: 0,
        width: 5,
        height: 5,
        hittable: false,
        style: { fillStyle: '#E0F2FE', strokeStyle: stripeColor, lineWidth: 1 },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      },
      mkRect(
        `${uuid}-card`,
        `${title}标牌`,
        [cardX, cardY],
        w,
        cardH,
        { fillStyle: '#12201E', strokeStyle: '#2A4F4A', lineWidth: 1.1 },
        { entityId: firstPt.entityId },
        true
      ),
      mkRect(`${uuid}-bar`, '色条', [cardX, cardY + 1], 2.6, cardH - 2, { fillStyle: stripeColor }),
      mkText(`${uuid}-hd`, title, title, [cardX + 9, cardY + 12], 11, stripeColor, 'left', 700)
    )
    rows.forEach((r, idx) => {
      const ry = cardY + 28 + idx * 18
      children.push(
        mkText(`${uuid}-l-${idx}`, r.label, r.label, [cardX + 9, ry], 11.5, C.muted, 'left', 500),
        mkReadout(`${uuid}-v-${idx}`, r.pointId, [cardX + w - 8, ry], 12.5, r.color ?? C.text, 'right')
      )
    })
  }

  /* ── 1. 顶部金属冠冕与左侧全站综合调度看板（保留 meter-panel ID 以兼容「全站统计」分区查看） ── */
  children.push(
    mkRect('cj-25d-stage-bg', '澄江2.5D大屏底板', [12, 12], 1896, 1056, {
      fillStyle: C.stageBg,
      strokeStyle: '#1E3633',
      lineWidth: 1.6
    }),
    mkImg('cj-25d-crown', '大屏冠冕', SCADA_HEADER_CROWN, [28, 18], [1864, 58], 'station', [], false),
    mkText('cj-25d-title', '主标题', '澄江 110 / 35 / 10 kV 枢纽变电站 · 2.5D 立体沙盘', [960, 45], 22.5, '#F1F5F9', 'center', 800),
    mkText('cj-25d-sub', '副标题', '两台 50 MVA 三绕组主变  |  支持 7 种电网转供与故障工况同源仿真', [52, 46], 12.5, '#7DD3FC', 'left', 600),
    mkText('cj-25d-hz-lbl', '系统频率标签', '电网频率', [1736, 46], 12.5, C.muted, 'right', 500),
    mkReadout('cj-25d-hz-val', 'station-hz', [1846, 46], 15, C.green, 'right')
  )

  // 左侧全站功率平衡与主变负载看板（UUID: meter-panel）
  children.push(
    mkRect(
      'meter-panel',
      '全站功率与主变监测看板',
      [34, 92],
      400,
      956,
      { fillStyle: C.panelBg, strokeStyle: C.border, lineWidth: 1.2 },
      { entityId: 'station' },
      true
    ),
    mkRect('cj-mp-accent', '色标', [48, 110], 3.5, 16, { fillStyle: C.green }),
    mkText('cj-mp-t1', '净受电标题', '全站净受电实时趋势', [60, 118], 14.5, C.text, 'left', 700),
    mkReadout('cj-mp-net', 'station-power', [418, 118], 16, C.green, 'right'),
    mkRect(
      'net-trend',
      '全站净受电趋势',
      [48, 142],
      372,
      148,
      { fillStyle: C.panelPlot, strokeStyle: C.borderSubtle, lineWidth: 1 },
      {
        entityId: 'station',
        widget: 'trend',
        bindings: [createBinding('station-power', 'value', { activeColor: C.green })]
      },
      true
    )
  )

  const summaryTiles: Array<{ id: string; label: string; pt: string; color: string; x: number; y: number }> = [
    { id: 'gen', label: '风光新能源总出力', pt: 'station-generation', color: C.green, x: 48, y: 308 },
    { id: 'dem', label: '全站馈线总负荷', pt: 'station-demand', color: C.text, x: 240, y: 308 },
    { id: 'sto', label: '储能净充放功率', pt: 'station-storage', color: C.kv10, x: 48, y: 392 },
    { id: 'q100', label: '110kV 分段 QF100', pt: 'q100-closed', color: C.green, x: 240, y: 392 }
  ]
  for (const st of summaryTiles) {
    children.push(
      mkRect(`cj-tile-${st.id}`, st.label, [st.x, st.y], 180, 70, {
        fillStyle: '#0E1918',
        strokeStyle: C.borderSubtle,
        lineWidth: 1
      }),
      mkText(`cj-tile-l-${st.id}`, st.label, st.label, [st.x + 12, st.y + 20], 12, C.muted, 'left', 500),
      mkReadout(`cj-tile-v-${st.id}`, st.pt, [st.x + 12, st.y + 47], 18, st.color, 'left')
    )
  }

  // 主变负载率与油温监测卡
  children.push(
    mkRect('cj-tr-accent', '色标', [48, 486], 3.5, 16, { fillStyle: C.kv110 }),
    mkText('cj-tr-head', '主变工况标题', '双主变负载率与油温在线监测（90% 告警线）', [60, 494], 14, C.text, 'left', 700)
  )
  for (const bank of banks) {
    const tid = `t${bank}`
    const by = bank === 1 ? 524 : 656
    children.push(
      mkRect(
        `cj-tr-card-${bank}`,
        `${bank}号主变监测卡`,
        [48, by],
        372,
        116,
        { fillStyle: '#0E1918', strokeStyle: C.borderSubtle, lineWidth: 1 },
        { entityId: tid },
        true
      ),
      mkText(`cj-tr-name-${bank}`, '主变名', `${bank} 号主变 (50 MVA)`, [62, by + 22], 14.5, '#F1F5F9', 'left', 700),
      mkReadout(`cj-tr-mw-${bank}`, `${tid}-power`, [276, by + 22], 14.5, C.green, 'right'),
      mkReadout(`cj-tr-ld-${bank}`, `${tid}-load`, [406, by + 22], 14.5, C.kv10, 'right'),
      mkRect(
        `cj-tr-bar-${bank}`,
        `${bank}号主变负载条`,
        [62, by + 44],
        344,
        10,
        { fillStyle: '#182D2A' },
        {
          entityId: tid,
          widget: 'bar',
          bindings: [
            createBinding(`${tid}-load`, 'bar', { activeColor: C.green, inactiveColor: '#182D2A' }),
            createBinding(`${tid}-load`, 'color', { when: 'alarm', activeColor: '#FB7185', inactiveColor: C.green })
          ]
        },
        true
      ),
      mkText(`cj-tr-oil-l-${bank}`, '油温', '顶层油温', [62, by + 84], 12.5, C.muted, 'left', 500),
      mkReadout(`cj-tr-oil-v-${bank}`, `${tid}-oil`, [174, by + 84], 13.5, C.text, 'right'),
      mkText(`cj-tr-tap-l-${bank}`, '档位', '有载分接', [254, by + 84], 12.5, C.muted, 'left', 500),
      mkReadout(`cj-tr-tap-v-${bank}`, `${tid}-tap`, [406, by + 84], 13.5, C.text, 'right')
    )
  }

  // 储能与母线电压速览
  children.push(
    mkRect('cj-bus-accent', '色标', [48, 796], 3.5, 16, { fillStyle: C.kv10 }),
    mkText('cj-bus-head', '各级母线线电压与分段状态', '各级母线电压与母联开关', [60, 804], 14, C.text, 'left', 700)
  )
  const busRows: Array<{ label: string; pt: string; color: string; y: number }> = [
    { label: '110 kV Ⅰ 段 GIS 母线', pt: 'b110-1-voltage', color: C.kv110, y: 840 },
    { label: '110 kV Ⅱ 段 GIS 母线', pt: 'b110-2-voltage', color: C.kv110, y: 874 },
    { label: '35 kV Ⅰ / Ⅱ 段中压母线', pt: 'b35-1-voltage', color: C.kv35, y: 908 },
    { label: '10 kV Ⅰ 段配电母线', pt: 'b10-1-voltage', color: C.kv10, y: 942 },
    { label: '10 kV 分段断路器 QF900', pt: 'q900-closed', color: C.green, y: 976 },
    { label: '轨交牵引 QF913 保护状态', pt: 'q913-relay', color: C.green, y: 1010 }
  ]
  for (const [idx, br] of busRows.entries()) {
    children.push(
      mkText(`cj-br-l-${idx}`, br.label, br.label, [54, br.y], 12.5, C.muted, 'left', 500),
      mkReadout(`cj-br-v-${idx}`, br.pt, [414, br.y], 13.5, br.color, 'right')
    )
  }

  /* ── 2. 右侧 30° 等轴测变电站厚重地台沙盘（[454, 92], 1436 × 956 视区） ── */
  children.push(
    mkImg('25d-cj-stage', '澄江变电站三维地台', CJ_ISO_STAGE_25D, [454, 156], [1436, 836], 'station', [], false),
    mkText('25d-cj-hint', '沙盘说明', '2.5D 等轴测枢纽变电站沙盘  ·  支持午间风光反送潮流倒向、主变过载告警与母联转供实时联动', [476, 122], 14, '#7DD3FC', 'left', 700),
    mkText('25d-cj-leg1', '110kV图例', '● 110 kV 高压构架/GIS', [1388, 122], 12.5, C.kv110, 'left', 600),
    mkText('25d-cj-leg2', '35kV图例', '● 35 kV 风光中压汇集', [1554, 122], 12.5, C.kv35, 'left', 600),
    mkText('25d-cj-leg3', '10kV图例', '● 10 kV 城市配电与储能', [1718, 122], 12.5, C.kv10, 'left', 600)
  )

  /* ── 3. 架空母线与高/中/低压三维电力电缆管廊（全部支持 followSign 双向潮流反转） ── */
  // 110kV 进线 -> GIS 母线 -> 分段 QF100 -> 双主变高压套管
  mkPowerCable('25d-c-q101', '江北线110kV架空进线', [[1036, 250], [1110, 290], [1038, 332]], 'q101', 'q101-power', 'q101-closed', C.kv110, 7.5, 18)
  mkPowerCable('25d-c-q102', '南岭线110kV架空进线', [[1314, 392], [1386, 430], [1312, 472]], 'q102', 'q102-power', 'q102-closed', C.kv110, 7.5, 18)
  mkPowerCable('25d-c-q100', '110kV分段联络GIS母线', [[1048, 336], [1178, 404], [1306, 470]], 'q100', 'q100-power', 'q100-closed', C.kv110, 7, 14)
  mkPowerCable('25d-c-t1-hv', '1号主变110kV高压引线', [[1032, 338], [932, 392]], 't1', 't1-power', 't1-hv', C.kv110, 7.5, 16)
  mkPowerCable('25d-c-t2-hv', '2号主变110kV高压引线', [[1302, 474], [1202, 530]], 't2', 't2-power', 't2-hv', C.kv110, 7.5, 16)

  // 35kV 主变中压侧 -> 35kV 开关柜室 -> 6 路风光与工业专线
  mkPowerCable('25d-c-t1-mv', '1号主变35kV中压母线桥', [[906, 436], [1024, 496], [1132, 438]], 't1', 't1-medium', 't1-mv', C.kv35, 6.8, 14)
  mkPowerCable('25d-c-t2-mv', '2号主变35kV中压母线桥', [[1212, 566], [1356, 638], [1484, 572]], 't2', 't2-medium', 't2-mv', C.kv35, 6.8, 14)

  const mvCoords: Record<string, { bus: [number, number]; dev: [number, number] }> = {
    q311: { bus: [1134, 428], dev: [1258, 356] },
    q312: { bus: [1162, 442], dev: [1348, 412] },
    q313: { bus: [1190, 456], dev: [1438, 462] },
    q321: { bus: [1486, 564], dev: [1614, 496] },
    q322: { bus: [1514, 578], dev: [1698, 554] },
    q323: { bus: [1542, 592], dev: [1768, 616] }
  }
  for (const f of feeders.filter(item => item.kv === 35)) {
    const pos = mvCoords[f.id]
    mkPowerCable(`25d-c-${f.id}`, `${f.name}35kV电缆`, [pos.bus, pos.dev], f.id, `${f.id}-power`, `${f.id}-closed`, C.kv35, 5.8, 10)
  }

  // 10kV 主变低压侧 -> 10kV Ⅰ/Ⅱ 段开关柜室 -> QF900 母联 -> 10 路城市配电/储能/充电支路
  mkPowerCable('25d-c-t1-lv', '1号主变10kV低压共箱母线', [[844, 456], [732, 518]], 't1', 't1-low', 't1-lv', C.kv10, 7, 14)
  mkPowerCable('25d-c-t2-lv', '2号主变10kV低压共箱母线', [[1118, 592], [1006, 654]], 't2', 't2-low', 't2-lv', C.kv10, 7, 14)
  mkPowerCable('25d-c-q900', '10kV分段母联电缆', [[746, 532], [876, 598], [1002, 662]], 'q900', 'q900-power', 'q900-closed', C.kv10, 6.5, 12)

  const lv10Targets: Record<string, { bus: [number, number]; dev: [number, number] }> = {
    q911: { bus: [676, 518], dev: [538, 592] },
    q912: { bus: [700, 530], dev: [614, 636] },
    q913: { bus: [724, 542], dev: [692, 680] },
    q914: { bus: [748, 554], dev: [774, 724] },
    q915: { bus: [772, 566], dev: [856, 768] },
    q921: { bus: [956, 658], dev: [962, 818] },
    q922: { bus: [980, 670], dev: [1048, 862] },
    q923: { bus: [1004, 682], dev: [1138, 902] },
    q924: { bus: [1028, 694], dev: [1242, 856] },
    q925: { bus: [1052, 706], dev: [1346, 796] }
  }
  for (const f of feeders.filter(item => item.kv === 10)) {
    const pos = lv10Targets[f.id]
    mkPowerCable(`25d-c-${f.id}`, `${f.name}10kV馈线`, [pos.bus, pos.dev], f.id, `${f.id}-power`, `${f.id}-closed`, C.kv10, 5.4, 8)
  }

  /* ── 4. 按画家算法由后至前排布 2.5D 变电站立体设备群 ── */
  // 110kV 进线门型塔与 GIS 配电装置
  children.push(
    mkImg('25d-tower-q101', '江北线110kV门型构架塔', GANTRY_TOWER_25D, [982, 152], [106, 138], 'q101'),
    mkImg('25d-gis-b110-1', '110kV Ⅰ段 GIS 母线间隔', GIS_BAY_25D, [974, 274], [134, 98], 'b110-1'),
    mkImg('25d-gis-q100', '110kV 分段断路器 QF100', GIS_BAY_25D, [1114, 344], [124, 92], 'q100'),
    mkImg('25d-tower-q102', '南岭线110kV门型构架塔', GANTRY_TOWER_25D, [1262, 294], [106, 138], 'q102'),
    mkImg('25d-gis-b110-2', '110kV Ⅱ段 GIS 母线间隔', GIS_BAY_25D, [1244, 412], [134, 98], 'b110-2')
  )

  // 35kV 开关柜室与 6 路风光/专线立体设备（含旋转风机叶片！）
  children.push(
    mkImg('25d-sw-b35-1', '35kV Ⅰ段户内开关柜列', SWITCHGEAR_ROW_25D, [1068, 378], [136, 94], 'b35-1'),
    mkImg('25d-wind-tw-311', '临江风场风机塔筒', WIND_TOWER_25D, [1226, 254], [84, 126], 'q311'),
    mkImg(
      '25d-wind-rt-311',
      '临江风场风轮',
      WIND_ROTOR_25D,
      [1240, 256],
      [56, 56],
      'q311',
      [createBinding('q311-closed', 'rotate', { when: 'on', speed: 0.85 })],
      false
    ),
    mkImg('25d-pv-312', '江滩光伏立体方阵', PV_ARRAY_25D, [1308, 362], [108, 78], 'q312'),
    mkImg('25d-load-313', '钢厂35kV专线站房', FEEDER_POD_25D, [1406, 422], [86, 68], 'q313'),

    mkImg('25d-sw-b35-2', '35kV Ⅱ段户内开关柜列', SWITCHGEAR_ROW_25D, [1422, 514], [136, 94], 'b35-2'),
    mkImg('25d-wind-tw-321', '云岭风场风机塔筒', WIND_TOWER_25D, [1582, 392], [84, 126], 'q321'),
    mkImg(
      '25d-wind-rt-321',
      '云岭风场风轮',
      WIND_ROTOR_25D,
      [1596, 394],
      [56, 56],
      'q321',
      [createBinding('q321-closed', 'rotate', { when: 'on', speed: 0.78 })],
      false
    ),
    mkImg('25d-pv-322', '东湖光伏立体方阵', PV_ARRAY_25D, [1658, 504], [108, 78], 'q322'),
    mkImg('25d-load-323', '港区35kV专线站房', FEEDER_POD_25D, [1734, 578], [86, 68], 'q323')
  )

  // 中央两台 50MVA 三绕组油浸式主变压器
  children.push(
    mkImg('25d-main-t1', '1号主变 (50MVA 三绕组)', MAIN_TRANSFORMER_25D, [816, 326], [176, 168], 't1'),
    mkImg('25d-main-t2', '2号主变 (50MVA 三绕组)', MAIN_TRANSFORMER_25D, [1090, 464], [176, 168], 't2')
  )

  // 10kV Ⅰ/Ⅱ 段开关柜室与 QF900 母联柜
  children.push(
    mkImg('25d-sw-b10-1', '10kV Ⅰ段配电开关柜列', SWITCHGEAR_ROW_25D, [646, 468], [142, 98], 'b10-1'),
    mkImg('25d-sw-q900', '10kV 分段母联柜 QF900', FEEDER_POD_25D, [834, 558], [86, 68], 'q900'),
    mkImg('25d-sw-b10-2', '10kV Ⅱ段配电开关柜列', SWITCHGEAR_ROW_25D, [928, 608], [142, 98], 'b10-2')
  )

  // 前排 10 路 10kV 城市配电箱变、超充站与预制舱锂电储能集装箱（含 SOC 实时能量条！）
  for (const f of feeders.filter(item => item.kv === 10)) {
    const pos = lv10Targets[f.id].dev
    if (f.kind === 'storage') {
      const bx = pos[0] - 58
      const by = pos[1] - 46
      children.push(
        mkImg(`25d-bess-${f.id}`, `${f.name}预制舱储能箱`, BESS_CONTAINER_25D, [bx, by], [126, 92], f.id),
        mkRect(
          `25d-soc-${f.id}`,
          `${f.name} SOC 能量条`,
          [bx + 18, by + 56],
          30,
          7,
          { fillStyle: '#102321', strokeStyle: '#38BDF8', lineWidth: 0.8 },
          {
            entityId: f.id,
            widget: 'bar',
            bindings: [createBinding(`${f.id}-soc`, 'bar', { activeColor: C.green, inactiveColor: '#102321' })]
          },
          true
        )
      )
    } else {
      const px = pos[0] - 43
      const py = pos[1] - 36
      const bindings: Binding[] =
        f.id === 'q913'
          ? [createBinding('q913-trip', 'blink', { when: 'above', threshold: 0, variant: 'breathe', activeColor: '#FB7185', speed: 1.3 })]
          : []
      children.push(mkImg(`25d-pod-${f.id}`, `${f.name}配电终端`, FEEDER_POD_25D, [px, py], [86, 68], f.id, bindings))
    }
    children.push(
      mkText(`25d-flbl-${f.id}`, f.name, f.name, [pos[0], pos[1] + 38], 11.5, '#CBD5E1', 'center', 600, { entityId: f.id }),
      mkReadout(`25d-fmw-${f.id}`, `${f.id}-power`, [pos[0], pos[1] + 53], 11.5, C.kv10, 'center')
    )
  }

  // 35kV 远端风光与工业站标签读数
  for (const f of feeders.filter(item => item.kv === 35)) {
    const pos = mvCoords[f.id].dev
    const offsetX = f.kind === 'pv' ? 28 : 12
    children.push(
      mkText(`25d-mvlbl-${f.id}`, f.name, f.name, [pos[0] + offsetX, pos[1] + 34], 11.5, '#FDE68A', 'center', 600, { entityId: f.id }),
      mkReadout(`25d-mvmw-${f.id}`, `${f.id}-power`, [pos[0] + offsetX, pos[1] + 49], 11.5, C.green, 'center')
    )
  }

  /* ── 5. 关键主设备空间垂直引线悬浮标牌 ── */
  mkCallout(
    '25d-cj-call-q101',
    [1002, 214],
    26,
    'left',
    168,
    'QF101 江北线 110kV',
    [
      { label: '进线有功', pointId: 'q101-power', color: C.green },
      { label: '开关状态', pointId: 'q101-closed' }
    ],
    C.kv110
  )
  mkCallout(
    '25d-cj-call-q102',
    [1315, 314],
    44,
    'right',
    168,
    'QF102 南岭线 110kV',
    [
      { label: '进线有功', pointId: 'q102-power', color: C.green },
      { label: '开关状态', pointId: 'q102-closed' }
    ],
    C.kv110
  )
  mkCallout(
    '25d-cj-call-t1',
    [892, 344],
    56,
    'left',
    176,
    'T1 1号主变 (50MVA)',
    [
      { label: '高压有功', pointId: 't1-power', color: C.green },
      { label: '实时负载率', pointId: 't1-load', color: C.kv10 }
    ],
    C.kv110
  )
  mkCallout(
    '25d-cj-call-t2',
    [1168, 482],
    54,
    'left',
    176,
    'T2 2号主变 (50MVA)',
    [
      { label: '高压有功', pointId: 't2-power', color: C.green },
      { label: '实时负载率', pointId: 't2-load', color: C.kv10 }
    ],
    C.kv110
  )
  mkCallout(
    '25d-cj-call-bess1',
    [884, 748],
    68,
    'right',
    166,
    'QF915 储能一站预制舱',
    [
      { label: '电池 SOC', pointId: 'q915-soc', color: C.green },
      { label: '充放功率', pointId: 'q915-power', color: C.kv10 }
    ],
    C.green
  )
  mkCallout(
    '25d-cj-call-bess2',
    [1346, 758],
    44,
    'right',
    166,
    'QF925 储能二站预制舱',
    [
      { label: '电池 SOC', pointId: 'q925-soc', color: C.green },
      { label: '充放功率', pointId: 'q925-power', color: C.kv10 }
    ],
    C.green
  )

  // 隐式挂载每一段母线电压读数节点，确保按母线检索和分区定位 100% 命中对应开关柜区
  const busAnchors: Array<{ id: string; pt: string; pos: [number, number] }> = [
    { id: 'b35-1', pt: 'b35-1-voltage', pos: [1136, 482] },
    { id: 'b35-2', pt: 'b35-2-voltage', pos: [1490, 618] },
    { id: 'b10-1', pt: 'b10-1-voltage', pos: [656, 456] },
    { id: 'b10-2', pt: 'b10-2-voltage', pos: [940, 596] }
  ]
  for (const ba of busAnchors) {
    children.push(mkReadout(`25d-busv-${ba.id}`, ba.pt, ba.pos, 11.5, '#93C5FD', 'left'))
  }

  return {
    schemaVersion: 2,
    project,
    children
  }
}
