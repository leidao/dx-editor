import type { IObject } from '@dx/canvas'
import { createBinding, type Binding, type Drawing, type Point } from '../model'
import { formatValue } from '../rules'
import { heatStationProject } from './plant'
import {
  BUFFER_TANK_FRAME_2D,
  BUFFER_TANK_ISO_BACK,
  BUFFER_TANK_ISO_FRONT,
  CONTROL_VALVE_2D,
  DIAL_GAUGE_2D,
  DIRT_SEPARATOR_25D,
  DIRT_STRAINER_2D,
  EXPANSION_VESSEL_25D,
  FLOW_METER_2D,
  HEADER_MANIFOLD_25D,
  ISO_PLATFORM_25D,
  PIPE_FLANGE_H,
  PLATE_HX_25D,
  PLATE_HX_2D,
  PLC_CABINET_BANK_25D,
  PUMP_HOUSING_2D,
  PUMP_IMPELLER,
  PUMP_SKID_25D,
  SCADA_HEADER_CROWN,
  SOFTENER_TWINS_25D,
  STAGE_AMBIENT_2D,
  VALVE_25D,
  WELL_VESSEL_25D,
  WELL_VESSEL_2D
} from './symbols'

const FONT = '"Inter", "PingFang SC", "Microsoft YaHei", sans-serif'
const NUM_FONT = '"JetBrains Mono", "SF Mono", "DIN Alternate", "Inter", monospace'

/**
 * ISA-101 高性能 HMI + 现代玻璃金属冷灰蓝色彩体系：
 * - 压低正常态背景与设备饱和度，严禁把告警红（#E11D48）用于常规健康读数；
 * - 一次高温热源采用工业红铜/暖琥珀（#C85A32 / #E8955B），二次供暖采用冷青蓝（#1488AD / #38BDF8），软化补水采用钢蓝（#1D5B86）。
 */
const C = {
  stageBg: '#0E1716',
  panelBg: '#162725',
  panelPlot: '#0C1514',
  cardBg: '#182A28',
  tagBg: '#12211F',
  border: '#243E3B',
  borderSubtle: '#1B302E',
  cornerAccent: '#7DD3FC',
  text: '#EFECE4',
  muted: '#8BA8A2',
  unit: '#7A9993',
  cyan: '#38BDF8',
  ice: '#BAE6FD',
  copper: '#E8955B',
  emerald: '#10B981',
  alarm: '#E11D48',

  // 四类工艺管路配色（外护套 + 管体 + 高光芯 + 流体色）
  hotSupCasing: '#3D1910',
  hotSupCore: '#C45832',
  hotSupFlow: '#FFEDD5',

  hotRetCasing: '#2E1B12',
  hotRetCore: '#965830',
  hotRetFlow: '#FDE68A',

  secSupCasing: '#092B42',
  secSupCore: '#1382A6',
  secSupFlow: '#E0F2FE',

  secRetCasing: '#0A2138',
  secRetCore: '#1D5B86',
  secRetFlow: '#BAE6FD'
}

type Align = 'left' | 'center' | 'right'

/**
 * 构建原生 DX v2「长洲智慧换热站 · 2D / 2.5D 远程工艺组态」工程：
 * - heat-scada-hud：精密斜切金属冠冕、四层玻璃金属质感左侧趋势/能耗/速览看板、顶部带状态灯与实时频率的 4 台水泵直控卡、低干扰故障闪光牌；
 * - heat-view-2d（默认激活）：四层环境光精密网格、4 层立体金属圆柱管道（遮挡暗边+护套+冷热管体+镜面高光芯）、法兰螺栓接头、卧式电机水泵撬块与透明视窗双波浪储水罐；
 * - heat-view-25d（一键切换）：30° 等轴测 30px 厚三维斜切工业地台、三大工艺分区地垫与下沉导流槽、架空管道地面落影与钢支架、前后夹层式透明立体玻璃液位储罐及垂直空间引线悬浮标牌。
 */
export function heatStationDrawing(): Drawing {
  const project = heatStationProject()
  const pointMap = new Map<string, Point>(project.points.map(p => [p.id, p]))
  let seq = 1
  const nextOrder = () => seq++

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
    userData: Record<string, unknown> = { role: 'drawing' },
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
    fontSize = 14.5,
    color = C.text,
    align: Align = 'right',
    prefix = ''
  ): IObject => {
    const pt = pointMap.get(pointId)!
    const bindings: Binding[] = [createBinding(pointId, 'value', { activeColor: color, prefix })]
    if (pt.high !== undefined || pt.low !== undefined) {
      bindings.push(createBinding(pointId, 'color', { when: 'alarm', activeColor: '#FB7185', inactiveColor: color }))
    }
    const initText = prefix + formatValue(pt, pt.simulation.value)
    return mkText(
      uuid,
      pt.name,
      initText,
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

  /** 玻璃金属质感 HUD 面板（双层精细边框 + 顶部流光线 + 四角 7px L 型精密折角） */
  const mkHudPanel = (
    target: IObject[],
    uuid: string,
    name: string,
    pos: [number, number],
    w: number,
    h: number,
    accentColor = C.cyan
  ) => {
    const [x, y] = pos
    const arm = 7
    target.push(
      mkRect(uuid, name, [x, y], w, h, {
        fillStyle: C.panelBg,
        strokeStyle: C.border,
        lineWidth: 1.15
      }),
      mkLine(`${uuid}-sheen`, `${name}顶部流光线`, [[x + Math.round(w * 0.16), y + 0.5], [x + Math.round(w * 0.84), y + 0.5]], {
        strokeStyle: accentColor,
        lineWidth: 1.3,
        globalAlpha: 0.48
      }),
      mkLine(`${uuid}-c-tl`, '左上角标', [[x, y + arm], [x, y], [x + arm, y]], {
        strokeStyle: C.cornerAccent,
        lineWidth: 1.5,
        globalAlpha: 0.62
      }),
      mkLine(`${uuid}-c-tr`, '右上角标', [[x + w - arm, y], [x + w, y], [x + w, y + arm]], {
        strokeStyle: C.cornerAccent,
        lineWidth: 1.5,
        globalAlpha: 0.62
      }),
      mkLine(`${uuid}-c-br`, '右下角标', [[x + w, y + h - arm], [x + w, y + h], [x + w - arm, y + h]], {
        strokeStyle: C.cornerAccent,
        lineWidth: 1.5,
        globalAlpha: 0.62
      }),
      mkLine(`${uuid}-c-bl`, '左下角标', [[x + arm, y + h], [x, y + h], [x, y + h - arm]], {
        strokeStyle: C.cornerAccent,
        lineWidth: 1.5,
        globalAlpha: 0.62
      })
    )
  }

  /**
   * 4 层立体圆柱金属工艺管道：
   * L1 交叉隔离黑边 (#050A12) -> L2 金属暗部护套 -> L3 流体与可点管体 -> L4 管壁镜面高光细芯
   */
  const mkPipe = (
    target: IObject[],
    uuid: string,
    name: string,
    pts: [number, number][],
    entityId: string,
    flowPointId: string,
    options: {
      closedPointId?: string
      coreColor?: string
      casingColor?: string
      flowColor?: string
      width?: number
      variant?: 'arrows' | 'particles'
      speed?: number
    } = {}
  ) => {
    const w = options.width ?? 8
    const coreColor = options.coreColor ?? C.secSupCore
    const casingColor = options.casingColor ?? C.secSupCasing

    // L1: 遮挡隔离深暗外廓（管路交叉时自动切出上下空间层次）
    target.push(
      mkLine(`${uuid}-occ`, `${name}隔离暗边`, pts, {
        strokeStyle: '#040810',
        lineWidth: w + 5.2,
        lineCap: 'round',
        lineJoin: 'round'
      })
    )

    // L2: 管道金属暗部外护套
    target.push(
      mkLine(`${uuid}-casing`, `${name}护套`, pts, {
        strokeStyle: casingColor,
        lineWidth: w + 2.6,
        lineCap: 'round',
        lineJoin: 'round'
      })
    )

    // L3: 主管体 + 克制胶囊脉冲流体绑定（默认使用无箭头平滑胶囊脉冲，不堆满屏刺眼大折角）
    const bindings: Binding[] = [
      createBinding(flowPointId, 'flow', {
        when: 'positive',
        ...(options.variant ? { variant: options.variant } : {}),
        activeColor: options.flowColor ?? C.secSupFlow,
        speed: options.speed ?? 1.0,
        ...(options.closedPointId ? { closedPointId: options.closedPointId } : {})
      })
    ]
    if (options.closedPointId) {
      bindings.push(
        createBinding(options.closedPointId, 'color', {
          when: 'on',
          activeColor: coreColor,
          inactiveColor: '#253347'
        })
      )
    }
    target.push(
      mkLine(
        uuid,
        name,
        pts,
        {
          strokeStyle: coreColor,
          lineWidth: w,
          lineCap: 'round',
          lineJoin: 'round'
        },
        {
          role: 'busbar',
          entityId,
          bindings
        },
        true
      )
    )

    // L4: 圆柱管壁偏上镜面反光细芯（营造立体金属折射质感）
    const sheenPts: [number, number][] = pts.map(([px, py]) => [px, Number((py - 1.1).toFixed(1))])
    target.push(
      mkLine(`${uuid}-sheen`, `${name}金属高光`, sheenPts, {
        strokeStyle: '#FFFFFF',
        lineWidth: Math.max(1.1, Number((w * 0.18).toFixed(1))),
        lineCap: 'round',
        lineJoin: 'round',
        globalAlpha: 0.24
      })
    )
  }

  /**
   * 2.5D 架空立体等轴测管道：
   * 在 4 层立体圆柱管体下方自动投射「地台同步落影线」与「垂直金属管托支架」，一眼呈现悬空高度。
   */
  const mkIsoPipe = (
    target: IObject[],
    uuid: string,
    name: string,
    pts: [number, number][],
    entityId: string,
    flowPointId: string,
    options: {
      zDrop?: number
      stanchionIndices?: number[]
      closedPointId?: string
      coreColor?: string
      casingColor?: string
      flowColor?: string
      width?: number
      speed?: number
    } = {}
  ) => {
    const zDrop = options.zDrop ?? 18
    const w = options.width ?? 8.5

    // 1. 地台同步落影线
    if (zDrop > 0) {
      const shadowPts: [number, number][] = pts.map(([px, py]) => [px + 2, py + zDrop])
      target.push(
        mkLine(`${uuid}-shadow`, `${name}地台投影`, shadowPts, {
          strokeStyle: '#02050B',
          lineWidth: w + 3,
          lineCap: 'round',
          lineJoin: 'round',
          globalAlpha: 0.46
        })
      )

      // 2. 架空管托垂直金属立柱支架
      const indices = options.stanchionIndices ?? (pts.length >= 3 ? [1] : [])
      for (const idx of indices) {
        const pt = pts[idx]
        if (!pt) continue
        target.push(
          mkRect(`${uuid}-pad-${idx}`, '管托地脚', [pt[0] - 4, pt[1] + zDrop - 2], 8, 4, {
            fillStyle: '#1E324D',
            strokeStyle: '#527196',
            lineWidth: 0.9
          }),
          mkLine(`${uuid}-post-${idx}`, '管托支架', [[pt[0], pt[1] + 2], [pt[0], pt[1] + zDrop - 1]], {
            strokeStyle: '#4B688A',
            lineWidth: 2.2,
            lineCap: 'round'
          })
        )
      }
    }

    // 3. 4 层立体圆柱管体
    mkPipe(target, uuid, name, pts, entityId, flowPointId, {
      closedPointId: options.closedPointId,
      coreColor: options.coreColor,
      casingColor: options.casingColor,
      flowColor: options.flowColor,
      width: w,
      speed: options.speed ?? 1.05
    })
  }

  /** 2D 精密暗色玻璃金属遥测铭牌（左侧 2.5px 语义竖条 + 降权灰蓝标题 + 等宽冷白读数） */
  const mkTelemetryTag = (
    target: IObject[],
    uuid: string,
    pos: [number, number],
    w: number,
    rows: Array<{ label: string; pointId: string; color?: string }>,
    stripeColor = C.cyan
  ) => {
    const h = rows.length === 1 ? 32 : 54
    const [x, y] = pos
    const firstPt = pointMap.get(rows[0].pointId)!
    target.push(
      mkRect(
        `${uuid}-bg`,
        `${rows[0].label}铭牌框`,
        [x, y],
        w,
        h,
        {
          fillStyle: C.tagBg,
          strokeStyle: '#24423E',
          lineWidth: 1.1
        },
        { entityId: firstPt.entityId },
        true
      ),
      mkRect(`${uuid}-stripe`, `${rows[0].label}状态条`, [x, y + 1], 2.6, h - 2, {
        fillStyle: stripeColor
      })
    )
    rows.forEach((r, idx) => {
      const ry = y + (rows.length === 1 ? 16 : 15 + idx * 23)
      target.push(
        mkText(`${uuid}-lbl-${idx}`, r.label, r.label, [x + 10, ry], 12, C.muted, 'left', 500),
        mkReadout(`${uuid}-val-${idx}`, r.pointId, [x + w - 9, ry], 13, r.color ?? C.text, 'right')
      )
    })
  }

  /**
   * 2.5D 空间垂直引线悬浮标牌（Callout Leader Line + Screen-Orthogonal HUD Badge）：
   * 底部双环发光锚点锁定设备顶部中心 -> 错高垂直细引线 + 45° 折角 -> 正交水平悬浮标牌，彻底消除压线与杂乱。
   */
  const mkIsoCallout = (
    target: IObject[],
    uuid: string,
    anchor: [number, number],
    riseHeight: number,
    dir: 'left' | 'right',
    w: number,
    title: string,
    rows: Array<{ label: string; pointId: string; color?: string }>,
    stripeColor = C.cyan
  ) => {
    const [ax, ay] = anchor
    const topY = ay - riseHeight
    const elbowX = dir === 'right' ? ax + 12 : ax - 12
    const cardH = 22 + rows.length * 20
    const cardX = dir === 'right' ? elbowX : elbowX - w
    const cardY = Math.round(topY - cardH / 2)
    const firstPt = pointMap.get(rows[0].pointId)!

    target.push(
      // 垂直引线 + 45° 折线
      mkLine(`${uuid}-leader`, `${title}空间引线`, [[ax, ay], [ax, topY], [elbowX, topY]], {
        strokeStyle: stripeColor,
        lineWidth: 1.15,
        globalAlpha: 0.58
      }),
      // 设备顶面锚点双环
      {
        tag: 'Ellipse',
        uuid: `${uuid}-ring`,
        name: `${title}锚点外环`,
        index: nextOrder(),
        position: [ax - 5.5, ay - 5.5],
        scale: [1, 1],
        rotate: 0,
        width: 11,
        height: 11,
        hittable: false,
        style: {
          fillStyle: 'rgba(14, 165, 233, 0.16)',
          strokeStyle: stripeColor,
          lineWidth: 1.1
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      },
      {
        tag: 'Ellipse',
        uuid: `${uuid}-dot`,
        name: `${title}锚点内核`,
        index: nextOrder(),
        position: [ax - 2.2, ay - 2.2],
        scale: [1, 1],
        rotate: 0,
        width: 4.4,
        height: 4.4,
        hittable: false,
        style: { fillStyle: '#E0F2FE' },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      },
      // 水平正交悬浮标牌本体
      mkRect(
        `${uuid}-card`,
        `${title}悬浮标牌`,
        [cardX, cardY],
        w,
        cardH,
        {
          fillStyle: '#12201E',
          strokeStyle: '#2A4F4A',
          lineWidth: 1.15
        },
        { entityId: firstPt.entityId },
        true
      ),
      mkRect(`${uuid}-stripe`, `${title}色条`, [cardX, cardY + 1], 2.8, cardH - 2, {
        fillStyle: stripeColor
      }),
      mkText(`${uuid}-head`, title, title, [cardX + 10, cardY + 12], 11, stripeColor, 'left', 700)
    )

    rows.forEach((r, idx) => {
      const ry = cardY + 29 + idx * 19
      target.push(
        mkText(`${uuid}-lbl-${idx}`, r.label, r.label, [cardX + 10, ry], 11.5, C.muted, 'left', 500),
        mkReadout(`${uuid}-val-${idx}`, r.pointId, [cardX + w - 9, ry], 12.5, r.color ?? C.text, 'right')
      )
    })
  }

  /** 画布内可直点控制按钮 Box（点击立即驱动 runtime.override 联动启停水泵/切换模式） */
  const mkActionBox = (
    uuid: string,
    name: string,
    text: string,
    centerPos: [number, number],
    entityId: string,
    pointId: string,
    mode: 'actionOn' | 'actionOff' | 'actionToggle',
    when: 'on' | 'off',
    activeColor: string,
    inactiveColor = '#162725',
    padding: [number, number] = [6, 18]
  ): IObject => ({
    tag: 'Box',
    uuid,
    name,
    index: nextOrder(),
    position: centerPos,
    scale: [1, 1],
    rotate: 0,
    hitChildren: false,
    padding,
    cornerRadius: 3,
    style: {
      fillStyle: inactiveColor,
      strokeStyle: '#2C4F4A',
      lineWidth: 1.2
    },
    hoverStyle: {
      strokeStyle: '#7DD3FC'
    },
    selectStyle: {
      strokeStyle: '#BAE6FD'
    },
    userData: {
      entityId,
      widget: mode,
      bindings: [
        createBinding(pointId, 'color', {
          when,
          activeColor,
          inactiveColor
        })
      ]
    },
    children: [
      {
        tag: 'Text',
        uuid: `${uuid}-txt`,
        name: `${name}文字`,
        index: 1,
        position: [0, 0],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text,
        style: {
          fillStyle: '#F1F5F9',
          fontSize: 14.5,
          fontWeight: 700,
          fontFamily: FONT,
          textAlign: 'center',
          textBaseline: 'middle'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      }
    ]
  })

  /* ══════════════════════════════════════════════════════════════════
   * 1. 共享科技深蓝组态大屏外框、左侧图表报表列与顶部直点控制栏
   * ══════════════════════════════════════════════════════════════════ */
  const hud: IObject[] = []

  // 主背景底板与顶部精密金属斜切冠冕
  hud.push(
    mkRect('scada-stage-bg', '组态大屏主底板', [12, 12], 1896, 1056, {
      fillStyle: C.stageBg,
      strokeStyle: '#1E3633',
      lineWidth: 1.6
    }),
    mkImg('scada-header-crown', '大屏冠冕横梁', SCADA_HEADER_CROWN, [28, 18], [1864, 58], 'plc', [], false),
    mkText('scada-main-title', '大屏标题', '长洲智慧换热站 · 远程工艺监控系统', [960, 45], 23.5, '#F1F5F9', 'center', 800),
    mkText('scada-sub-badge', '站控在线标识', 'PLC-01 实时遥测在线  |  支持画布直点启停水泵', [52, 46], 13, '#7DD3FC', 'left', 600),
    mkText('scada-legend-hot', '一次热源图例', '● 一次高温热网 110°C', [1458, 46], 12.5, C.copper, 'left', 600),
    mkText('scada-legend-sec', '二次供暖图例', '● 二次供暖循环 55°C', [1612, 46], 12.5, C.cyan, 'left', 600),
    mkText('scada-legend-mk', '软化补水图例', '● 软化定压补水', [1768, 46], 12.5, '#60A5FA', 'left', 600)
  )

  // 左侧看板卡片 1：一次网热功率实时趋势（含面积渐变曲线 + 3 条水平极细虚线参考轴）
  mkHudPanel(hud, 'card-trend-1', '历史曲线面板', [34, 88], 404, 222, C.cyan)
  hud.push(
    mkRect('card-trend-1-accent', '标题色标', [48, 104], 3.5, 16, { fillStyle: C.cyan }),
    mkText('card-trend-1-title', '历史曲线标题', '一次网热功率实时趋势', [60, 112], 14.5, C.text, 'left', 700),
    mkReadout('card-trend-1-val', 'trend-pri-heat', [422, 112], 15, C.cyan, 'right'),
    mkRect(
      'card-trend-1-plot',
      '一次热负荷趋势图',
      [48, 136],
      376,
      156,
      {
        fillStyle: C.panelPlot,
        strokeStyle: C.borderSubtle,
        lineWidth: 1
      },
      {
        entityId: 'plc',
        widget: 'trend',
        bindings: [createBinding('trend-pri-heat', 'value', { activeColor: '#38BDF8' })]
      },
      true
    ),
    mkLine('trend-1-grid-1', '趋势参考线1', [[54, 174], [418, 174]], {
      strokeStyle: '#8FB8E8',
      lineWidth: 1,
      lineDash: [2, 5],
      globalAlpha: 0.14
    }),
    mkLine('trend-1-grid-2', '趋势参考线2', [[54, 214], [418, 214]], {
      strokeStyle: '#8FB8E8',
      lineWidth: 1,
      lineDash: [2, 5],
      globalAlpha: 0.14
    }),
    mkLine('trend-1-grid-3', '趋势参考线3', [[54, 254], [418, 254]], {
      strokeStyle: '#8FB8E8',
      lineWidth: 1,
      lineDash: [2, 5],
      globalAlpha: 0.14
    })
  )

  // 左侧看板卡片 2：能耗实时监测（水 / 电 / 热）
  mkHudPanel(hud, 'card-kpi', '能耗统计面板', [34, 326], 404, 240, C.cyan)
  hud.push(
    mkRect('card-kpi-accent', '标题色标', [48, 342], 3.5, 16, { fillStyle: '#60A5FA' }),
    mkText('card-kpi-title', '能耗排名标题', '能耗实时监测 · 水 / 电 / 热', [60, 350], 14.5, C.text, 'left', 700)
  )
  const kpiRows: Array<{ id: string; label: string; pt: string; color: string; y: number }> = [
    { id: 'water', label: '日累计耗水', pt: 'kpi-water', color: '#22D3EE', y: 392 },
    { id: 'elec', label: '日累计耗电', pt: 'kpi-elec', color: '#60A5FA', y: 452 },
    { id: 'heat', label: '日累计供热', pt: 'kpi-heat', color: C.copper, y: 512 }
  ]
  for (const row of kpiRows) {
    hud.push(
      mkText(`kpi-lbl-${row.id}`, row.label, row.label, [52, row.y], 13, C.muted, 'left', 500),
      mkReadout(`kpi-val-${row.id}`, row.pt, [420, row.y], 14.5, row.color, 'right'),
      mkRect(
        `kpi-bar-${row.id}`,
        `${row.label}进度条`,
        [52, row.y + 16],
        368,
        9,
        {
          fillStyle: '#152826',
          strokeStyle: '#213B38',
          lineWidth: 0.8
        },
        {
          entityId: 'plc',
          widget: 'bar',
          bindings: [createBinding(row.pt, 'bar', { activeColor: row.color, inactiveColor: '#152826' })]
        },
        true
      )
    )
  }

  // 左侧看板卡片 3：核心运行参数 2×2 精密数字速览
  mkHudPanel(hud, 'card-matrix', '核心指标速览', [34, 582], 404, 218, C.cyan)
  hud.push(
    mkRect('card-matrix-accent', '标题色标', [48, 598], 3.5, 16, { fillStyle: C.ice }),
    mkText('card-matrix-title', '核心参数标题', '核心运行参数速览', [60, 606], 14.5, C.text, 'left', 700)
  )
  const tiles: Array<{ id: string; title: string; pt: string; color: string; x: number; y: number }> = [
    { id: 't1', title: '一次供水温度', pt: 'pri-sup-t', color: C.copper, x: 48, y: 632 },
    { id: 't2', title: '电动调节阀开度', pt: 'ev1-open', color: C.cyan, x: 244, y: 632 },
    { id: 't3', title: '1线二次供温', pt: 'hx1-sup-t', color: '#7DD3FC', x: 48, y: 716 },
    { id: 't4', title: '缓冲水箱液位', pt: 'tank-level', color: '#38BDF8', x: 244, y: 716 }
  ]
  for (const tile of tiles) {
    hud.push(
      mkRect(`tile-bg-${tile.id}`, tile.title, [tile.x, tile.y], 180, 70, {
        fillStyle: '#0E1918',
        strokeStyle: C.borderSubtle,
        lineWidth: 1
      }),
      mkRect(`tile-bar-${tile.id}`, '色条', [tile.x, tile.y], 180, 2, {
        fillStyle: tile.color,
        globalAlpha: 0.72
      }),
      mkText(`tile-lbl-${tile.id}`, tile.title, tile.title, [tile.x + 12, tile.y + 20], 12, C.muted, 'left', 500),
      mkReadout(`tile-val-${tile.id}`, tile.pt, [tile.x + 12, tile.y + 47], 19, tile.color, 'left')
    )
  }

  // 左侧看板卡片 4：二次网供热输出实时趋势（暖琥珀铜色，告别刺眼告警粉红）
  mkHudPanel(hud, 'card-trend-2', '数据报表面板', [34, 816], 404, 232, C.copper)
  hud.push(
    mkRect('card-trend-2-accent', '标题色标', [48, 832], 3.5, 16, { fillStyle: C.copper }),
    mkText('card-trend-2-title', '数据报表标题', '数据报表 · 二次网供热输出', [60, 840], 14.5, C.text, 'left', 700),
    mkReadout('card-trend-2-val', 'trend-sec-heat', [422, 840], 15, C.copper, 'right'),
    mkRect(
      'card-trend-2-plot',
      '二次供热输出趋势图',
      [48, 866],
      376,
      164,
      {
        fillStyle: C.panelPlot,
        strokeStyle: C.borderSubtle,
        lineWidth: 1
      },
      {
        entityId: 'plc',
        widget: 'trend',
        bindings: [createBinding('trend-sec-heat', 'value', { activeColor: C.copper })]
      },
      true
    ),
    mkLine('trend-2-grid-1', '趋势2参考线1', [[54, 906], [418, 906]], {
      strokeStyle: '#8FB8E8',
      lineWidth: 1,
      lineDash: [2, 5],
      globalAlpha: 0.14
    }),
    mkLine('trend-2-grid-2', '趋势2参考线2', [[54, 948], [418, 948]], {
      strokeStyle: '#8FB8E8',
      lineWidth: 1,
      lineDash: [2, 5],
      globalAlpha: 0.14
    }),
    mkLine('trend-2-grid-3', '趋势2参考线3', [[54, 990], [418, 990]], {
      strokeStyle: '#8FB8E8',
      lineWidth: 1,
      lineDash: [2, 5],
      globalAlpha: 0.14
    })
  )

  // 顶部控制栏：手动 / 自动切换 + 4 台水泵画布直点「开 / 关」控制卡 + 2 路变频故障闪烁告警牌
  hud.push(
    mkActionBox('btn-mode-manual', '切换手动控制', '手 动', [526, 118], 'plc', 'sys-auto', 'actionOff', 'off', '#0369A1', '#132321', [12, 28]),
    mkActionBox('btn-mode-auto', '切换自动联锁', '自 动', [526, 182], 'plc', 'sys-auto', 'actionOn', 'on', '#0284C7', '#132321', [12, 28])
  )

  const pumpCards: Array<{ entityId: string; title: string; runPt: string; freqPt: string; x: number }> = [
    { entityId: 'm1', title: 'NO.1补水泵', runPt: 'm1-run', freqPt: 'm1-freq', x: 608 },
    { entityId: 'm2', title: 'NO.2补水泵', runPt: 'm2-run', freqPt: 'm2-freq', x: 862 },
    { entityId: 'c1', title: 'NO.1循环泵', runPt: 'c1-run', freqPt: 'c1-freq', x: 1116 },
    { entityId: 'c2', title: 'NO.2循环泵', runPt: 'c2-run', freqPt: 'c2-freq', x: 1370 }
  ]
  for (const card of pumpCards) {
    mkHudPanel(hud, `pcard-${card.entityId}`, `${card.title}控制卡`, [card.x, 88], 238, 122, C.cyan)
    hud.push(
      {
        tag: 'Ellipse',
        uuid: `pcard-lamp-${card.entityId}`,
        name: `${card.title}运行灯`,
        index: nextOrder(),
        position: [card.x + 18, 116],
        scale: [1, 1],
        rotate: 0,
        width: 9,
        height: 9,
        hittable: false,
        style: { fillStyle: C.emerald, strokeStyle: '#071220', lineWidth: 1 },
        hoverStyle: {},
        selectStyle: {},
        userData: {
          entityId: card.entityId,
          widget: 'lamp',
          bindings: [createBinding(card.runPt, 'color', { when: 'on', activeColor: C.emerald, inactiveColor: '#334155' })]
        }
      },
      mkText(`pcard-title-${card.entityId}`, card.title, card.title, [card.x + 34, 120], 17, '#F1F5F9', 'left', 700),
      mkReadout(`pcard-hz-${card.entityId}`, card.freqPt, [card.x + 222, 120], 13, '#7DD3FC', 'right'),
      mkLine(`pcard-div-${card.entityId}`, '分隔线', [[card.x + 14, 141], [card.x + 224, 141]], {
        strokeStyle: '#1F3734',
        lineWidth: 1
      }),
      mkActionBox(
        `pcard-on-${card.entityId}`,
        `${card.title}启动`,
        '开',
        [card.x + 76, 174],
        card.entityId,
        card.runPt,
        'actionOn',
        'on',
        '#0369A1',
        '#162826',
        [7, 24]
      ),
      mkActionBox(
        `pcard-off-${card.entityId}`,
        `${card.title}停止`,
        '关',
        [card.x + 162, 174],
        card.entityId,
        card.runPt,
        'actionOff',
        'off',
        '#9F1239',
        '#162826',
        [7, 24]
      )
    )
  }

  // 右上变频故障闪烁告警光字牌（正常态深灰蓝静默不抢眼，故障态高对比红呼吸告警）
  const faultPlates: Array<{ id: string; title: string; pt: string; y: number }> = [
    { id: 'vfd', title: '循环变频故障', pt: 'vfd-fault', y: 118 },
    { id: 'mp', title: '补水变频故障', pt: 'mp-fault', y: 180 }
  ]
  for (const fp of faultPlates) {
    hud.push({
      tag: 'Box',
      uuid: `fault-box-${fp.id}`,
      name: fp.title,
      index: nextOrder(),
      position: [1754, fp.y],
      scale: [1, 1],
      rotate: 0,
      hitChildren: false,
      padding: [13, 28],
      cornerRadius: 4,
      style: {
        fillStyle: '#142422',
        strokeStyle: '#284440',
        lineWidth: 1.3
      },
      hoverStyle: { strokeStyle: '#FB7185' },
      selectStyle: { strokeStyle: '#F43F5E' },
      userData: {
        entityId: 'plc',
        widget: 'actionToggle',
        bindings: [
          createBinding(fp.pt, 'color', { when: 'on', activeColor: '#E11D48', inactiveColor: '#142422' }),
          createBinding(fp.pt, 'blink', { when: 'on', variant: 'breathe', activeColor: '#FB7185', speed: 1.3 })
        ]
      },
      children: [mkText(`fault-txt-${fp.id}`, fp.title, fp.title, [0, 0], 17.5, '#CBD5E1', 'center', 700)]
    })
  }

  /* ══════════════════════════════════════════════════════════════════
   * 2. 2D 精密工业组态主图层（heat-view-2d，默认激活）
   * ══════════════════════════════════════════════════════════════════ */
  const v2d: IObject[] = [
    mkImg('2d-stage-ambient', '2D四层环境光网格底板', STAGE_AMBIENT_2D, [468, 226], [1416, 822], 'plc', [], false)
  ]

  // 一次高温进站供水管（110°C 红铜金属管）与一次换热回水管（58°C 暗铜管）
  mkPipe(v2d, '2d-pri-sup-main', '一次高温供水总管', [[486, 326], [972, 326]], 'pri', 'pri-flow', {
    coreColor: C.hotSupCore,
    casingColor: C.hotSupCasing,
    flowColor: C.hotSupFlow,
    width: 10,
    speed: 1.2
  })
  mkPipe(v2d, '2d-pri-sup-branch2', '一次供水2线支管', [[744, 326], [744, 556], [972, 556]], 'pri', 'pri-flow', {
    coreColor: C.hotSupCore,
    casingColor: C.hotSupCasing,
    flowColor: C.hotSupFlow,
    width: 9,
    speed: 1.15
  })
  mkPipe(v2d, '2d-pri-ret-main', '一次换热回水总管', [[972, 428], [486, 428]], 'pri', 'pri-flow', {
    coreColor: C.hotRetCore,
    casingColor: C.hotRetCasing,
    flowColor: C.hotRetFlow,
    width: 9.5,
    speed: 1.05
  })
  mkPipe(v2d, '2d-pri-ret-branch2', '一次回水2线支管', [[972, 658], [684, 658], [684, 428]], 'pri', 'pri-flow', {
    coreColor: C.hotRetCore,
    casingColor: C.hotRetCasing,
    flowColor: C.hotRetFlow,
    width: 8.5,
    speed: 1.0
  })

  // 二次侧 1 线 / 2 线供暖供水与循环回水干管（克制胶囊流光，停泵即停流变灰钢色）
  mkPipe(v2d, '2d-sec1-sup', '1线二次供暖供水管', [[1088, 326], [1860, 326]], 'hx1', 'hx1-flow', {
    closedPointId: 'c1-run',
    coreColor: C.secSupCore,
    casingColor: C.secSupCasing,
    flowColor: C.secSupFlow,
    width: 10,
    speed: 1.25
  })
  mkPipe(v2d, '2d-sec1-ret', '1线二次循环回水管', [[1860, 428], [1088, 428]], 'hx1', 'hx1-flow', {
    closedPointId: 'c1-run',
    coreColor: C.secRetCore,
    casingColor: C.secRetCasing,
    flowColor: C.secRetFlow,
    width: 9.5,
    speed: 1.15
  })
  mkPipe(v2d, '2d-sec2-sup', '2线二次供暖供水管', [[1088, 556], [1860, 556]], 'hx2', 'hx2-flow', {
    closedPointId: 'c2-run',
    coreColor: C.secSupCore,
    casingColor: C.secSupCasing,
    flowColor: C.secSupFlow,
    width: 10,
    speed: 1.25
  })
  mkPipe(v2d, '2d-sec2-ret', '2线二次循环回水管', [[1860, 658], [1088, 658]], 'hx2', 'hx2-flow', {
    closedPointId: 'c2-run',
    coreColor: C.secRetCore,
    casingColor: C.secRetCasing,
    flowColor: C.secRetFlow,
    width: 9.5,
    speed: 1.15
  })

  // 底部自来水、深井提升与双路变频定压补水管网
  mkPipe(v2d, '2d-raw-tap', '自来水补水进水管', [[512, 782], [932, 782], [932, 916], [1024, 916]], 'sump', 'well-flow', {
    closedPointId: 'well-run',
    coreColor: C.secRetCore,
    casingColor: C.secRetCasing,
    flowColor: C.secRetFlow,
    width: 7.5,
    speed: 0.95
  })
  mkPipe(v2d, '2d-well-up', '深井泵提水管', [[610, 962], [774, 962], [774, 782]], 'sump', 'well-flow', {
    closedPointId: 'well-run',
    coreColor: C.secRetCore,
    casingColor: C.secRetCasing,
    flowColor: C.secRetFlow,
    width: 7.5,
    speed: 1.0
  })
  mkPipe(v2d, '2d-mp-suction', '水箱至补水泵母管', [[1184, 968], [1258, 968], [1258, 822], [1396, 822]], 'm1', 'm1-freq', {
    closedPointId: 'm1-run',
    coreColor: C.secRetCore,
    casingColor: C.secRetCasing,
    flowColor: C.secRetFlow,
    width: 8,
    speed: 1.05
  })
  mkPipe(v2d, '2d-mp2-suction', '2#补水泵吸入支管', [[1258, 968], [1396, 968]], 'm2', 'm2-freq', {
    closedPointId: 'm2-run',
    coreColor: C.secRetCore,
    casingColor: C.secRetCasing,
    flowColor: C.secRetFlow,
    width: 8,
    speed: 1.05
  })
  mkPipe(v2d, '2d-mp1-out', '1#补水泵定压注入管', [[1460, 822], [1602, 822], [1602, 428]], 'm1', 'm1-freq', {
    closedPointId: 'm1-run',
    coreColor: C.secSupCore,
    casingColor: C.secSupCasing,
    flowColor: C.secSupFlow,
    width: 8,
    speed: 1.15
  })
  mkPipe(v2d, '2d-mp2-out', '2#补水泵定压注入管', [[1460, 968], [1602, 968], [1602, 822]], 'm2', 'm2-freq', {
    closedPointId: 'm2-run',
    coreColor: C.secSupCore,
    casingColor: C.secSupCasing,
    flowColor: C.secSupFlow,
    width: 8,
    speed: 1.15
  })

  // 2D 关键阀门法兰环、除污器、双板式换热机组与不锈钢表计
  v2d.push(
    mkImg('2d-flange-hx1-a', '法兰', PIPE_FLANGE_H, [956, 314], [10, 24], 'hx1', [], false),
    mkImg('2d-flange-hx1-b', '法兰', PIPE_FLANGE_H, [1092, 314], [10, 24], 'hx1', [], false),
    mkImg('2d-flange-hx2-a', '法兰', PIPE_FLANGE_H, [956, 544], [10, 24], 'hx2', [], false),
    mkImg('2d-flange-hx2-b', '法兰', PIPE_FLANGE_H, [1092, 544], [10, 24], 'hx2', [], false),

    mkImg('2d-ev1-valve', '一次网电动调节阀', CONTROL_VALVE_2D, [626, 292], [56, 56], 'pri'),
    mkImg('2d-pri-strainer', '一次网Y型除污器', DIRT_STRAINER_2D, [576, 408], [54, 48], 'pri'),
    mkImg('2d-pri-fm', '一次网热量流量计', FLOW_METER_2D, [536, 298], [58, 40], 'pri'),
    mkImg('2d-g-pri-sp', '一次供压表', DIAL_GAUGE_2D, [792, 282], [34, 44], 'pri'),
    mkImg('2d-g-pri-st', '一次供温表', DIAL_GAUGE_2D, [872, 282], [34, 44], 'pri'),

    mkImg('2d-hx1-unit', '1线板式换热器', PLATE_HX_2D, [968, 286], [124, 184], 'hx1'),
    mkText('2d-hx1-title', '1线换热器标签', 'HX-101 板换机组', [1030, 480], 12, '#8EA8C7', 'center', 600),
    mkImg('2d-hx2-unit', '2线板式换热器', PLATE_HX_2D, [968, 516], [124, 184], 'hx2'),
    mkText('2d-hx2-title', '2线换热器标签', 'HX-102 板换机组', [1030, 710], 12, '#8EA8C7', 'center', 600),

    mkImg('2d-g-hx1-p', '1线供压表', DIAL_GAUGE_2D, [1132, 282], [34, 44], 'hx1'),
    mkImg('2d-g-hx1-t', '1线供温表', DIAL_GAUGE_2D, [1330, 282], [34, 44], 'hx1'),
    mkImg('2d-hx1-strainer', '1线回水除污器', DIRT_STRAINER_2D, [1666, 408], [54, 48], 'hx1'),
    mkImg('2d-fm-hx1', '1线出口流量计', FLOW_METER_2D, [1752, 298], [58, 40], 'hx1'),

    mkImg('2d-g-hx2-p', '2线供压表', DIAL_GAUGE_2D, [1132, 512], [34, 44], 'hx2'),
    mkImg('2d-g-hx2-t', '2线供温表', DIAL_GAUGE_2D, [1330, 512], [34, 44], 'hx2'),
    mkImg('2d-hx2-strainer', '2线回水除污器', DIRT_STRAINER_2D, [1666, 638], [54, 48], 'hx2'),
    mkImg('2d-fm-hx2', '2线出口流量计', FLOW_METER_2D, [1752, 528], [58, 40], 'hx2')
  )

  // 2D 卧式电机离心水泵撬装组（蜗壳视窗中心 [x + 32, y + 34]，叶轮 30×30 精准置于 [x + 17, y + 19]）
  const addPump2D = (id: string, name: string, entityId: string, runPt: string, x: number, y: number, speed = 1.45) => {
    v2d.push(
      mkImg(`2d-pump-${id}`, name, PUMP_HOUSING_2D, [x, y], [98, 68], entityId),
      mkImg(
        `2d-imp-${id}`,
        `${name}叶轮`,
        PUMP_IMPELLER,
        [x + 17, y + 19],
        [30, 30],
        entityId,
        [createBinding(runPt, 'rotate', { when: 'on', speed })],
        false
      )
    )
  }
  addPump2D('c1', 'NO.1 循环泵', 'c1', 'c1-run', 1364, 394, 1.55)
  addPump2D('c2', 'NO.2 循环泵', 'c2', 'c2-run', 1364, 624, 1.5)
  addPump2D('m1', 'NO.1 补水泵', 'm1', 'm1-run', 1392, 788, 1.4)
  addPump2D('m2', 'NO.2 补水泵', 'm2', 'm2-run', 1392, 934, 1.4)
  addPump2D('well', '深井提升泵', 'sump', 'well-run', 632, 928, 1.25)

  // 2D 底部自流井、补水调节阀、透明视窗双波浪缓冲储水罐 + 集水坑动态液位池
  v2d.push(
    mkText('2d-tap-lbl', '自来水入口', '市政生水入口', [514, 760], 12.5, C.ice, 'left', 600),
    mkText('2d-well-lbl', '自流井标签', '自流井压力罐', [564, 860], 12.5, C.muted, 'center', 600),
    mkImg('2d-well-tank', '自流井蓄水罐', WELL_VESSEL_2D, [517, 874], [94, 140], 'sump'),
    mkText('2d-well-pump-lbl', '深井泵标签', '深井生水泵', [680, 1008], 12.5, C.muted, 'center', 600),
    mkImg('2d-sol-valve', '补水电磁阀', CONTROL_VALVE_2D, [832, 748], [56, 56], 'tank'),

    // 透明视窗缓冲储水罐：底层动态波浪液位 Rect (widget: 'tank') + 中层旋转搅拌桨 + 顶层拉丝不锈钢玻璃视窗外框
    mkRect(
      '2d-buffer-liquid',
      '缓冲水箱动态波浪液位',
      [1040, 874],
      128,
      122,
      {
        fillStyle: '#071426'
      },
      {
        entityId: 'tank',
        widget: 'tank',
        bindings: [createBinding('tank-level', 'bar', { activeColor: '#38BDF8', inactiveColor: '#071426' })]
      },
      true
    ),
    mkImg(
      '2d-tank-agitator',
      '水箱阻垢搅拌叶轮',
      PUMP_IMPELLER,
      [1087, 932],
      [34, 34],
      'tank',
      [createBinding('tank-mixer', 'rotate', { when: 'on', speed: 0.95 })],
      false
    ),
    mkImg('2d-buffer-frame', '透明视窗缓冲储水罐', BUFFER_TANK_FRAME_2D, [1020, 810], [168, 222], 'tank'),
    mkText('2d-tank-title', '缓冲水箱名称', 'TK-201 透明视窗软化缓冲罐', [1104, 1038], 12.5, C.muted, 'center', 600),

    // 右下角地下集水坑动态波浪池 + 潜污排水叶轮
    mkRect(
      '2d-sump-liquid',
      '集水坑动态液位',
      [1654, 922],
      188,
      92,
      {
        fillStyle: '#071426',
        strokeStyle: '#284C73',
        lineWidth: 1.4
      },
      {
        entityId: 'sump',
        widget: 'tank',
        bindings: [createBinding('sump-level', 'bar', { activeColor: '#0EA5E9', inactiveColor: '#071426' })]
      },
      true
    ),
    mkImg(
      '2d-drain-imp',
      '排水泵叶轮',
      PUMP_IMPELLER,
      [1852, 984],
      [26, 26],
      'sump',
      [createBinding('drain-run', 'rotate', { when: 'on', speed: 1.2 })],
      false
    ),
    mkText('2d-drain-lbl', '排水泵标签', '潜污泵', [1865, 966], 12, C.muted, 'center', 600)
  )

  // 2D 精密暗色玻璃遥测铭牌矩阵（按冷热工艺分色左缘条，布局严整零压线）
  mkTelemetryTag(
    v2d,
    '2d-tag-pri-fm',
    [486, 234],
    174,
    [
      { label: '瞬时流量', pointId: 'pri-flow' },
      { label: '瞬时热量', pointId: 'pri-heat', color: C.copper }
    ],
    C.copper
  )
  mkTelemetryTag(v2d, '2d-tag-ev1', [486, 354], 174, [{ label: '调节阀开度', pointId: 'ev1-open', color: C.cyan }], C.copper)
  mkTelemetryTag(v2d, '2d-tag-flt', [486, 466], 178, [{ label: '除污器差压', pointId: 'flt-dp' }], C.copper)
  mkTelemetryTag(
    v2d,
    '2d-tag-pri-sp',
    [486, 514],
    178,
    [
      { label: '一次供压', pointId: 'pri-sup-p' },
      { label: '一次供温', pointId: 'pri-sup-t', color: C.copper }
    ],
    C.copper
  )
  mkTelemetryTag(
    v2d,
    '2d-tag-pri-rt',
    [774, 356],
    174,
    [
      { label: '一次回压', pointId: 'pri-ret-p' },
      { label: '一次回温', pointId: 'pri-ret-t', color: '#FCD34D' }
    ],
    C.copper
  )

  mkTelemetryTag(v2d, '2d-tag-hx1-sp', [1174, 242], 152, [{ label: '供水压力', pointId: 'hx1-sup-p' }], C.cyan)
  mkTelemetryTag(v2d, '2d-tag-hx1-st', [1372, 242], 152, [{ label: '供水温度', pointId: 'hx1-sup-t', color: '#7DD3FC' }], C.cyan)
  mkTelemetryTag(
    v2d,
    '2d-tag-hx1-fm',
    [1694, 234],
    176,
    [
      { label: '瞬时流量', pointId: 'hx1-flow', color: '#7DD3FC' },
      { label: '瞬时热量', pointId: 'hx1-heat' }
    ],
    C.cyan
  )
  mkTelemetryTag(v2d, '2d-tag-c1-hz', [1174, 368], 180, [{ label: 'NO.1循环频率', pointId: 'c1-freq', color: C.cyan }], C.cyan)
  mkTelemetryTag(
    v2d,
    '2d-tag-hx1-rt',
    [1472, 356],
    168,
    [
      { label: '回水压力', pointId: 'hx1-ret-p' },
      { label: '回水温度', pointId: 'hx1-ret-t' }
    ],
    '#60A5FA'
  )
  mkTelemetryTag(v2d, '2d-tag-hx1-dp', [1694, 464], 176, [{ label: '过滤器差压', pointId: 'hx1-flt-dp' }], '#60A5FA')

  mkTelemetryTag(v2d, '2d-tag-hx2-sp', [1174, 474], 152, [{ label: '供水压力', pointId: 'hx2-sup-p' }], C.cyan)
  mkTelemetryTag(v2d, '2d-tag-hx2-st', [1372, 474], 152, [{ label: '供水温度', pointId: 'hx2-sup-t', color: '#7DD3FC' }], C.cyan)
  mkTelemetryTag(
    v2d,
    '2d-tag-hx2-fm',
    [1694, 504],
    176,
    [
      { label: '瞬时流量', pointId: 'hx2-flow', color: '#7DD3FC' },
      { label: '瞬时热量', pointId: 'hx2-heat' }
    ],
    C.cyan
  )
  mkTelemetryTag(v2d, '2d-tag-c2-hz', [1174, 598], 180, [{ label: 'NO.2循环频率', pointId: 'c2-freq', color: C.cyan }], C.cyan)
  mkTelemetryTag(
    v2d,
    '2d-tag-hx2-rt',
    [1472, 586],
    168,
    [
      { label: '回水压力', pointId: 'hx2-ret-p' },
      { label: '回水温度', pointId: 'hx2-ret-t' }
    ],
    '#60A5FA'
  )
  mkTelemetryTag(v2d, '2d-tag-hx2-dp', [1694, 694], 176, [{ label: '过滤器差压', pointId: 'hx2-flt-dp' }], '#60A5FA')

  mkTelemetryTag(v2d, '2d-tag-well-fm', [628, 714], 174, [{ label: '补水进水流量', pointId: 'well-flow' }], '#60A5FA')
  mkTelemetryTag(v2d, '2d-tag-sol', [816, 700], 166, [{ label: '电磁阀开度', pointId: 'sol-open', color: C.cyan }], '#60A5FA')
  mkTelemetryTag(v2d, '2d-tag-tank-lv', [1018, 760], 172, [{ label: '缓冲水箱液位', pointId: 'tank-level', color: C.ice }], C.cyan)
  mkTelemetryTag(v2d, '2d-tag-m1-hz', [1312, 742], 180, [{ label: 'NO.1补水频率', pointId: 'm1-freq', color: C.cyan }], '#60A5FA')
  mkTelemetryTag(v2d, '2d-tag-m2-hz', [1312, 888], 180, [{ label: 'NO.2补水频率', pointId: 'm2-freq', color: C.cyan }], '#60A5FA')
  mkTelemetryTag(v2d, '2d-tag-sump-lv', [1662, 872], 174, [{ label: '集水坑池液位', pointId: 'sump-level', color: '#7DD3FC' }], '#60A5FA')

  /* ══════════════════════════════════════════════════════════════════
   * 3. 2.5D 等轴测工业立体沙盘图层（heat-view-25d，共享全部测点与启停联动）
   * ══════════════════════════════════════════════════════════════════ */
  const v25d: IObject[] = [
    // Layer 0: 30° 等轴测 30px 厚三维斜切工业地台、三大分区地垫与下沉导流槽
    mkImg('25d-iso-stage', '2.5D三维厚地台沙盘', ISO_PLATFORM_25D, [468, 226], [1416, 822], 'plc', [], false),
    mkText('25d-mode-watermark', '2.5D立体视角标识', '2.5D 等轴测立体工艺沙盘  ·  架空管网落影 / 夹层玻璃储罐 / 空间引线标牌', [492, 252], 13.5, '#7DD3FC', 'left', 700),
    mkText('25d-zone-1', '换热分区标号', 'ZONE-01 一次热网与板换岛', [986, 288], 11.5, '#6482A6', 'center', 700),
    mkText('25d-zone-2', '泵组分区标号', 'ZONE-02 二次变频循环泵岛', [1794, 342], 11.5, '#6482A6', 'right', 700),
    mkText('25d-zone-3', '补水分区标号', 'ZONE-03 软化制水与定压补水区', [674, 836], 11.5, '#6482A6', 'left', 700)
  ]

  // Layer 1: 架空立体等轴测工艺管网（自带地台垂直投影线与钢结构管托支架）
  mkIsoPipe(v25d, '25d-pri-sup-1', '2.5D一次高温供水主干管', [[616, 474], [750, 404], [898, 476]], 'pri', 'pri-flow', {
    zDrop: 20,
    stanchionIndices: [1],
    coreColor: C.hotSupCore,
    casingColor: C.hotSupCasing,
    flowColor: C.hotSupFlow,
    width: 9.5,
    speed: 1.25
  })
  mkIsoPipe(v25d, '25d-pri-sup-2', '2.5D一次供水2线支管', [[750, 404], [946, 304], [1088, 374]], 'pri', 'pri-flow', {
    zDrop: 20,
    stanchionIndices: [1],
    coreColor: C.hotSupCore,
    casingColor: C.hotSupCasing,
    flowColor: C.hotSupFlow,
    width: 8.5,
    speed: 1.15
  })
  mkIsoPipe(v25d, '25d-pri-ret', '2.5D一次换热回水干管', [[898, 514], [734, 594], [584, 518]], 'pri', 'pri-flow', {
    zDrop: 14,
    stanchionIndices: [1],
    coreColor: C.hotRetCore,
    casingColor: C.hotRetCasing,
    flowColor: C.hotRetFlow,
    width: 8.5,
    speed: 1.0
  })

  // 二次网分集水缸汇流母管与双线循环干管
  mkIsoPipe(v25d, '25d-hx-manifold-tie', '2.5D分集水器联络总管', [[1006, 488], [1166, 566], [1312, 494]], 'hx1', 'hx1-flow', {
    zDrop: 16,
    stanchionIndices: [1],
    closedPointId: 'c1-run',
    coreColor: C.secSupCore,
    casingColor: C.secSupCasing,
    flowColor: C.secSupFlow,
    width: 9,
    speed: 1.2
  })
  mkIsoPipe(v25d, '25d-sec2-loop', '2.5D 2线二次循环管路', [[1156, 408], [1438, 540], [1652, 430], [1806, 504]], 'hx2', 'hx2-flow', {
    zDrop: 18,
    stanchionIndices: [2],
    closedPointId: 'c2-run',
    coreColor: C.secSupCore,
    casingColor: C.secSupCasing,
    flowColor: C.secSupFlow,
    width: 9.5,
    speed: 1.2
  })
  mkIsoPipe(v25d, '25d-sec1-loop', '2.5D 1线二次循环管路', [[966, 508], [1246, 642], [1506, 510], [1724, 616]], 'hx1', 'hx1-flow', {
    zDrop: 18,
    stanchionIndices: [2],
    closedPointId: 'c1-run',
    coreColor: C.secSupCore,
    casingColor: C.secSupCasing,
    flowColor: C.secSupFlow,
    width: 9.5,
    speed: 1.25
  })
  mkIsoPipe(v25d, '25d-sec-ret-header', '2.5D二次回水进集水器母管', [[1666, 646], [1388, 782], [1124, 648]], 'hx2', 'hx2-flow', {
    zDrop: 15,
    stanchionIndices: [1],
    closedPointId: 'c2-run',
    coreColor: C.secRetCore,
    casingColor: C.secRetCasing,
    flowColor: C.secRetFlow,
    width: 8.5,
    speed: 1.1
  })

  mkIsoPipe(v25d, '25d-raw-feed', '2.5D自流井经双柱软水器进缓冲罐管', [[644, 692], [736, 738], [802, 686], [892, 712]], 'sump', 'well-flow', {
    zDrop: 14,
    closedPointId: 'well-run',
    coreColor: C.secRetCore,
    casingColor: C.secRetCasing,
    flowColor: C.secRetFlow,
    width: 7.5,
    speed: 1.0
  })
  mkIsoPipe(v25d, '25d-mp1-line', '2.5D 1#补水泵与定压膨胀管', [[1022, 838], [1188, 916], [1482, 774], [1506, 510]], 'm1', 'm1-freq', {
    zDrop: 16,
    stanchionIndices: [2],
    closedPointId: 'm1-run',
    coreColor: C.secRetCore,
    casingColor: C.secRetCasing,
    flowColor: C.secSupFlow,
    width: 8,
    speed: 1.15
  })
  mkIsoPipe(v25d, '25d-mp2-line', '2.5D 2#补水泵轴测管', [[1022, 858], [1378, 978], [1586, 868], [1652, 430]], 'm2', 'm2-freq', {
    zDrop: 16,
    stanchionIndices: [2],
    closedPointId: 'm2-run',
    coreColor: C.secRetCore,
    casingColor: C.secRetCasing,
    flowColor: C.secSupFlow,
    width: 8,
    speed: 1.15
  })

  // Layer 2: 按画家算法由后至前排布精细多面体 2.5D 设备撬块（均含定向落影 + AO 接触缝 + 立体槽钢撬座）
  const addIsoPump = (
    id: string,
    name: string,
    entityId: string,
    runPt: string,
    x: number,
    y: number,
    scale = 1
  ) => {
    const w = Math.round(136 * scale)
    const h = Math.round(108 * scale)
    const impSize = Math.round(26 * scale)
    const impX = Math.round(x + 46 * scale - impSize / 2)
    const impY = Math.round(y + 52 * scale - impSize / 2)
    v25d.push(
      mkImg(`25d-pskid-${id}`, name, PUMP_SKID_25D, [x, y], [w, h], entityId),
      mkImg(
        `25d-pimp-${id}`,
        `${name}转子`,
        PUMP_IMPELLER,
        [impX, impY],
        [impSize, impSize],
        entityId,
        [createBinding(runPt, 'rotate', { when: 'on', speed: 1.5 })],
        false
      )
    )
  }

  // 后排站控变频配电柜列、一次立式旋流除污器、调节阀与双线三维板式换热撬块
  v25d.push(
    mkImg('25d-plc-cabinets', '2.5D站控PLC与四回路变频柜列', PLC_CABINET_BANK_25D, [536, 422], [154, 134], 'plc'),
    mkImg('25d-pri-separator', '2.5D一次网立式旋流除污器', DIRT_SEPARATOR_25D, [816, 266], [80, 112], 'pri'),
    mkImg('25d-hx2-skid', '2.5D 2线板式换热立体机组', PLATE_HX_25D, [1042, 260], [176, 196], 'hx2'),
    mkImg('25d-ev1', '2.5D一次网电动调节阀', VALVE_25D, [706, 356], [76, 88], 'pri'),
    mkImg('25d-hx1-skid', '2.5D 1线板式换热立体机组', PLATE_HX_25D, [850, 360], [176, 196], 'hx1')
  )

  // 中场核心水力枢纽：卧式供水分水缸 + 卧式回水集水缸 + 二次侧回水旋流除污器
  v25d.push(
    mkImg('25d-sup-manifold', '2.5D二次供水卧式分水缸', HEADER_MANIFOLD_25D, [1192, 412], [164, 114], 'hx2'),
    mkImg('25d-ret-manifold', '2.5D二次回水卧式集水缸', HEADER_MANIFOLD_25D, [1034, 518], [164, 114], 'hx1'),
    mkImg('25d-sec2-filter', '2.5D 2线回水旋流过滤器', DIRT_SEPARATOR_25D, [1586, 376], [74, 104], 'hx2'),
    mkImg('25d-sec1-filter', '2.5D 1线回水旋流过滤器', DIRT_SEPARATOR_25D, [1646, 524], [74, 104], 'hx1')
  )

  // 中右排二次网卧式电机离心泵撬块
  addIsoPump('c2', '2.5D NO.2循环泵撬块', 'c2', 'c2-run', 1412, 474, 1)
  addIsoPump('c1', '2.5D NO.1循环泵撬块', 'c1', 'c1-run', 1226, 580, 1)

  // 前左制水链：自流井立式不锈钢压力罐 -> 深井提升泵撬块 -> 全自动双柱软化水处理器与溶盐箱撬块
  v25d.push(
    mkImg('25d-well-vessel', '2.5D自流井蓄水压力罐', WELL_VESSEL_25D, [536, 574], [108, 156], 'sump'),
    mkImg('25d-softener-twins', '2.5D全自动双柱软化水处理器与盐箱', SOFTENER_TWINS_25D, [728, 566], [124, 142], 'tank')
  )
  addIsoPump('well', '2.5D深井提升泵撬块', 'sump', 'well-run', 648, 694, 0.84)

  // 前中王牌：7 层前后夹层式 2.5D 透明玻璃圆柱储水罐（背壁支座 -> 5-stop 立体圆柱动态液位 -> 浸没旋转搅拌桨 -> 前玻璃高光罩与顶置电机）
  v25d.push(
    mkImg('25d-buffer-cyl-back', '2.5D缓冲储水罐底座背壁', BUFFER_TANK_ISO_BACK, [872, 648], [184, 252], 'tank'),
    mkRect(
      '25d-buffer-cyl-liquid',
      '2.5D圆柱缓冲罐动态液位',
      [906, 706],
      116,
      154,
      {
        fillStyle: '#08182E'
      },
      {
        entityId: 'tank',
        widget: 'tankIso',
        bindings: [createBinding('tank-level', 'bar', { activeColor: '#38BDF8', inactiveColor: '#08182E' })]
      },
      true
    ),
    mkImg(
      '25d-cyl-agitator',
      '2.5D罐内搅拌叶轮',
      PUMP_IMPELLER,
      [947, 794],
      [34, 34],
      'tank',
      [createBinding('tank-mixer', 'rotate', { when: 'on', speed: 1.0 })],
      false
    ),
    mkImg('25d-buffer-cyl-frame', '2.5D透明圆柱缓冲储水罐前罩', BUFFER_TANK_ISO_FRONT, [872, 648], [184, 252], 'tank', [], false)
  )

  // 前排双变频补水泵撬块 + 囊式落地定压膨胀气压罐 + 右侧夹层式透明立体集水缓冲罐
  v25d.push(
    mkImg('25d-expansion-vessel', '2.5D囊式落地定压膨胀罐', EXPANSION_VESSEL_25D, [1458, 706], [92, 134], 'm1')
  )
  addIsoPump('m1', '2.5D NO.1补水泵撬块', 'm1', 'm1-run', 1146, 824, 0.92)
  addIsoPump('m2', '2.5D NO.2补水泵撬块', 'm2', 'm2-run', 1338, 886, 0.92)

  v25d.push(
    mkImg('25d-sump-cyl-back', '2.5D集水池底座背壁', BUFFER_TANK_ISO_BACK, [1626, 668], [156, 214], 'sump'),
    mkRect(
      '25d-sump-cyl-liquid',
      '2.5D集水池立体液位',
      [1655, 718],
      98,
      130,
      {
        fillStyle: '#08182E'
      },
      {
        entityId: 'sump',
        widget: 'tankIso',
        bindings: [createBinding('sump-level', 'bar', { activeColor: '#0EA5E9', inactiveColor: '#08182E' })]
      },
      true
    ),
    mkImg(
      '25d-sump-agitator',
      '2.5D潜污排水转子',
      PUMP_IMPELLER,
      [1690, 794],
      [28, 28],
      'sump',
      [createBinding('drain-run', 'rotate', { when: 'on', speed: 1.2 })],
      false
    ),
    mkImg('25d-sump-cyl-frame', '2.5D集水池玻璃前罩', BUFFER_TANK_ISO_FRONT, [1626, 668], [156, 214], 'sump', [], false)
  )

  // Layer 3: 2.5D 空间垂直引线悬浮标牌（错高悬空排布，零压盖立体管道与设备）
  mkIsoCallout(
    v25d,
    '25d-call-pri',
    [744, 368],
    64,
    'left',
    178,
    'PRI-IN 一次热源调节阀',
    [
      { label: '一次供温', pointId: 'pri-sup-t', color: C.copper },
      { label: '阀门开度', pointId: 'ev1-open', color: C.cyan }
    ],
    C.copper
  )
  mkIsoCallout(
    v25d,
    '25d-call-hx2',
    [1130, 290],
    40,
    'right',
    182,
    'HX-102 2线板换机组',
    [
      { label: '二次供温', pointId: 'hx2-sup-t', color: '#7DD3FC' },
      { label: '瞬时流量', pointId: 'hx2-flow' }
    ],
    C.cyan
  )
  mkIsoCallout(
    v25d,
    '25d-call-hx1',
    [938, 390],
    62,
    'left',
    182,
    'HX-101 1线板换机组',
    [
      { label: '二次供温', pointId: 'hx1-sup-t', color: '#7DD3FC' },
      { label: '瞬时流量', pointId: 'hx1-flow' }
    ],
    C.cyan
  )
  mkIsoCallout(
    v25d,
    '25d-call-c2',
    [1464, 488],
    56,
    'right',
    176,
    'CP-02 二次循环泵',
    [{ label: '变频运行频率', pointId: 'c2-freq', color: C.cyan }],
    C.cyan
  )
  mkIsoCallout(
    v25d,
    '25d-call-c1',
    [1250, 588],
    54,
    'left',
    176,
    'CP-01 二次循环泵',
    [{ label: '变频运行频率', pointId: 'c1-freq', color: C.cyan }],
    C.cyan
  )
  mkIsoCallout(
    v25d,
    '25d-call-plc',
    [608, 442],
    46,
    'left',
    158,
    'PLC-01 站控变频柜列',
    [{ label: '一次总热功率', pointId: 'pri-heat', color: C.copper }],
    '#60A5FA'
  )
  mkIsoCallout(
    v25d,
    '25d-call-softener',
    [784, 594],
    46,
    'left',
    166,
    '双柱全自动软水机组',
    [{ label: '补水阀开度', pointId: 'sol-open', color: C.cyan }],
    '#60A5FA'
  )
  mkIsoCallout(
    v25d,
    '25d-call-manifold',
    [1274, 434],
    46,
    'right',
    172,
    '二次供回水分集水缸',
    [{ label: '二次总供热量', pointId: 'trend-sec-heat', color: C.copper }],
    C.cyan
  )
  mkIsoCallout(
    v25d,
    '25d-call-tank',
    [964, 662],
    44,
    'right',
    174,
    'TK-201 透明软化缓冲罐',
    [{ label: '实时波浪液位', pointId: 'tank-level', color: C.ice }],
    C.cyan
  )
  mkIsoCallout(
    v25d,
    '25d-call-m1',
    [1204, 842],
    48,
    'right',
    174,
    'MP-01 定压补水泵',
    [{ label: '补水运行频率', pointId: 'm1-freq', color: '#60A5FA' }],
    '#60A5FA'
  )
  mkIsoCallout(
    v25d,
    '25d-call-sump',
    [1704, 682],
    52,
    'left',
    172,
    'TK-202 集水缓冲池',
    [{ label: '池内实时液位', pointId: 'sump-level', color: '#7DD3FC' }],
    '#60A5FA'
  )

  const children: IObject[] = [
    {
      tag: 'Group',
      uuid: 'heat-scada-hud',
      name: '科技大屏公共看板与泵控台',
      index: 1,
      position: [0, 0],
      scale: [1, 1],
      rotate: 0,
      visible: true,
      style: {},
      hoverStyle: {},
      selectStyle: {},
      userData: {},
      children: hud
    },
    {
      tag: 'Group',
      uuid: 'heat-view-2d',
      name: '2D 扁平工艺组态主视图',
      index: 2,
      position: [0, 0],
      scale: [1, 1],
      rotate: 0,
      visible: true,
      style: {},
      hoverStyle: {},
      selectStyle: {},
      userData: {},
      children: v2d
    },
    {
      tag: 'Group',
      uuid: 'heat-view-25d',
      name: '2.5D 轴测立体工艺视图',
      index: 3,
      position: [0, 0],
      scale: [1, 1],
      rotate: 0,
      visible: false,
      style: {},
      hoverStyle: {},
      selectStyle: {},
      userData: {},
      children: v25d
    }
  ]

  return {
    schemaVersion: 2,
    project,
    children
  }
}
