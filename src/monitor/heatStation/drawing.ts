import type { IObject } from '@/dxCanvas'
import { createBinding, type Binding, type Drawing, type Point } from '../model'
import { formatValue } from '../rules'
import { heatStationProject } from './plant'
import {
  BUFFER_TANK_FRAME_2D,
  BUFFER_TANK_ISO_FRAME,
  CONTROL_VALVE_2D,
  DIAL_GAUGE_2D,
  FLOW_METER_2D,
  PLATE_HX_25D,
  PLATE_HX_2D,
  PUMP_HOUSING_2D,
  PUMP_IMPELLER,
  PUMP_SKID_25D,
  VALVE_25D,
  WELL_VESSEL_2D
} from './symbols'

const FONT = '"Inter", "PingFang SC", "Microsoft YaHei", sans-serif'

const C = {
  bgPanel: '#0B1D36',
  bgCard: '#0E2442',
  bgTag: '#131D33',
  border: '#1D4B7A',
  borderBright: '#38BDF8',
  tagAccent: '#E11D48',
  text: '#E2F1FF',
  muted: '#8AB0D6',
  cyan: '#22D3EE',
  blue: '#0284C7',
  pipeCasing: '#0D3B66',
  pipeCore: '#0EA5E9',
  pipeHot: '#FB7185',
  pipeWarm: '#38BDF8',
  alarm: '#F43F5E'
}

type Align = 'left' | 'center' | 'right'

/**
 * 构建原生 DX v2「长洲智慧换热站 · 2D / 2.5D 远程工艺组态」工程：
 * - heat-scada-hud：深蓝大屏外框、左侧实时曲线/能耗条/指标看板、顶部手自动与 4 台水泵画布直点启停卡、变频故障闪烁告警灯；
 * - heat-view-2d（默认显示）：2D 扁平工艺管网、双线板式换热器、旋转泵叶轮、电动调节阀及透明视窗动态波浪液位储罐；
 * - heat-view-25d（一键切换）：2.5D 等轴测发光平台、三维板换撬块、立体圆柱液位罐与轴测流体管网，与 2D 共享全部实时测点与启停状态。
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
    hittable = false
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
      fontFamily: FONT,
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
    fontSize = 15,
    color = C.alarm,
    align: Align = 'right',
    prefix = ''
  ): IObject => {
    const pt = pointMap.get(pointId)!
    const bindings: Binding[] = [createBinding(pointId, 'value', { activeColor: color, prefix })]
    if (pt.high !== undefined || pt.low !== undefined) {
      bindings.push(createBinding(pointId, 'color', { when: 'alarm', activeColor: '#FF4D6D', inactiveColor: color }))
    }
    const initText = prefix + formatValue(pt, pt.simulation.value)
    return mkText(uuid, pt.name, initText, pos, fontSize, color, align, 700, {
      entityId: pt.entityId,
      widget: 'readout',
      bindings
    }, true)
  }

  const mkImg = (
    uuid: string,
    name: string,
    src: string,
    pos: [number, number],
    size: [number, number],
    entityId: string,
    bindings: Binding[] = []
  ): IObject => ({
    tag: 'Img',
    uuid,
    name,
    index: nextOrder(),
    position: pos,
    scale: [1, 1],
    rotate: 0,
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
    const [x0, y0] = pts[0]
    const localPts: [number, number][] = pts.map(([x, y]) => [Number((x - x0).toFixed(1)), Number((y - y0).toFixed(1))])
    const w = options.width ?? 8
    // 管道立体深蓝护套底线
    target.push({
      tag: 'Line',
      uuid: `${uuid}-casing`,
      name: `${name}护套`,
      index: nextOrder(),
      position: [x0, y0],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      points: localPts,
      style: {
        strokeStyle: options.casingColor ?? C.pipeCasing,
        lineWidth: w + 5,
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'busbar' }
    })

    const bindings: Binding[] = [
      createBinding(flowPointId, 'flow', {
        when: 'positive',
        variant: options.variant ?? 'particles',
        activeColor: options.flowColor ?? '#ECFEFF',
        speed: options.speed ?? 1.05,
        ...(options.closedPointId ? { closedPointId: options.closedPointId } : {})
      })
    ]
    if (options.closedPointId) {
      bindings.push(
        createBinding(options.closedPointId, 'color', {
          when: 'on',
          activeColor: options.coreColor ?? C.pipeCore,
          inactiveColor: '#1E3A5F'
        })
      )
    }

    target.push({
      tag: 'Line',
      uuid,
      name,
      index: nextOrder(),
      position: [x0, y0],
      scale: [1, 1],
      rotate: 0,
      points: localPts,
      style: {
        strokeStyle: options.coreColor ?? C.pipeCore,
        lineWidth: w,
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {
        role: 'busbar',
        entityId,
        bindings
      }
    })
  }

  /** 对标 heat-station/blue 的斜纹紫红铭牌测点卡（单行或双行） */
  const mkTelemetryTag = (
    target: IObject[],
    uuid: string,
    pos: [number, number],
    w: number,
    rows: Array<{ label: string; pointId: string; color?: string }>
  ) => {
    const h = rows.length === 1 ? 34 : 56
    const [x, y] = pos
    const firstPt = pointMap.get(rows[0].pointId)!
    target.push(
      mkRect(`${uuid}-bg`, `${rows[0].label}铭牌框`, [x, y], w, h, {
        fillStyle: C.bgTag,
        strokeStyle: '#4C1D4B',
        lineWidth: 1.2
      }, { entityId: firstPt.entityId }, true),
      mkRect(`${uuid}-top`, `${rows[0].label}装饰条`, [x, y], w, 3, {
        fillStyle: C.tagAccent
      })
    )
    rows.forEach((r, idx) => {
      const ry = y + (rows.length === 1 ? 18 : 16 + idx * 23)
      target.push(
        mkText(`${uuid}-lbl-${idx}`, r.label, r.label, [x + 9, ry], 12.5, C.text, 'left', 600),
        mkReadout(`${uuid}-val-${idx}`, r.pointId, [x + w - 9, ry], 13.5, r.color ?? '#FB7185', 'right')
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
    inactiveColor = '#162A46',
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
    cornerRadius: 4,
    style: {
      fillStyle: inactiveColor,
      strokeStyle: '#2B5B8C',
      lineWidth: 1.3
    },
    hoverStyle: {
      strokeStyle: '#67E8F9'
    },
    selectStyle: {
      strokeStyle: '#38BDF8'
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
          fillStyle: '#F0F9FF',
          fontSize: 15,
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

  // 主背景框与外围科技装饰框线
  hud.push(
    mkRect('scada-stage-bg', '组态大屏主底板', [12, 12], 1896, 1056, {
      fillStyle: '#071326',
      strokeStyle: '#1B4978',
      lineWidth: 2
    }),
    mkRect('scada-top-bar', '大屏顶栏装饰带', [28, 22], 1864, 52, {
      fillStyle: '#0B1E38',
      strokeStyle: '#1D4B7A',
      lineWidth: 1.2
    }),
    mkRect('scada-title-plate', '系统主标题铭牌', [720, 16], 480, 56, {
      fillStyle: '#102A4C',
      strokeStyle: '#38BDF8',
      lineWidth: 1.8
    }),
    mkText('scada-main-title', '大屏标题', '换热站远程监控系统', [960, 44], 27, '#FB7185', 'center', 800),
    mkText('scada-sub-badge', '站控在线标识', 'PLC-01 实时工艺组态 · 支持画布直点启停水泵', [52, 48], 14, '#67E8F9', 'left', 600),
    mkText('scada-view-hint', '视角切换提示', '右上或顶栏可一键切换 2D / 2.5D 立体组态', [1864, 48], 13.5, C.muted, 'right', 500)
  )

  // 工艺区暗格网底纹（对标 heat-station/blue）
  for (let gx = 480; gx <= 1880; gx += 70) {
    hud.push({
      tag: 'Line',
      uuid: `grid-v-${gx}`,
      name: '背景网格竖线',
      index: nextOrder(),
      position: [gx, 226],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      points: [[0, 0], [0, 822]],
      style: { strokeStyle: '#0D2240', lineWidth: 1 },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'busbar' }
    })
  }
  for (let gy = 230; gy <= 1040; gy += 70) {
    hud.push({
      tag: 'Line',
      uuid: `grid-h-${gy}`,
      name: '背景网格横线',
      index: nextOrder(),
      position: [466, gy],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      points: [[0, 0], [1420, 0]],
      style: { strokeStyle: '#0D2240', lineWidth: 1 },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'busbar' }
    })
  }

  // 左侧看板卡片 1：历史/实时热负荷曲线
  hud.push(
    mkRect('card-trend-1', '历史曲线面板', [34, 88], 404, 222, {
      fillStyle: C.bgPanel,
      strokeStyle: C.border,
      lineWidth: 1.4
    }),
    mkRect('card-trend-1-accent', '标题色标', [48, 104], 6, 18, { fillStyle: C.cyan }),
    mkText('card-trend-1-title', '历史曲线标题', '一次网热功率实时趋势', [62, 113], 15.5, C.text, 'left', 700),
    mkReadout('card-trend-1-val', 'trend-pri-heat', [422, 113], 15.5, C.cyan, 'right'),
    mkRect('card-trend-1-plot', '一次热负荷趋势图', [48, 136], 376, 156, {
      fillStyle: '#08182E',
      strokeStyle: '#173A63',
      lineWidth: 1.2
    }, {
      entityId: 'plc',
      widget: 'trend',
      bindings: [createBinding('trend-pri-heat', 'value', { activeColor: '#22D3EE' })]
    }, true)
  )

  // 左侧看板卡片 2：能耗排名（耗水 / 耗电 / 供热动态进度条）
  hud.push(
    mkRect('card-kpi', '能耗统计面板', [34, 326], 404, 240, {
      fillStyle: C.bgPanel,
      strokeStyle: C.border,
      lineWidth: 1.4
    }),
    mkRect('card-kpi-accent', '标题色标', [48, 342], 6, 18, { fillStyle: '#38BDF8' }),
    mkText('card-kpi-title', '能耗排名标题', '能耗实时监测 · 水 / 电 / 热', [62, 351], 15.5, C.text, 'left', 700)
  )
  const kpiRows: Array<{ id: string; label: string; pt: string; color: string; y: number }> = [
    { id: 'water', label: '日累计耗水', pt: 'kpi-water', color: '#22D3EE', y: 392 },
    { id: 'elec', label: '日累计耗电', pt: 'kpi-elec', color: '#38BDF8', y: 452 },
    { id: 'heat', label: '日累计供热', pt: 'kpi-heat', color: '#FB7185', y: 512 }
  ]
  for (const row of kpiRows) {
    hud.push(
      mkText(`kpi-lbl-${row.id}`, row.label, row.label, [52, row.y], 13.5, C.muted, 'left', 600),
      mkReadout(`kpi-val-${row.id}`, row.pt, [420, row.y], 15, row.color, 'right'),
      mkRect(`kpi-bar-${row.id}`, `${row.label}进度条`, [52, row.y + 16], 368, 11, {
        fillStyle: '#132B4C'
      }, {
        entityId: 'plc',
        widget: 'bar',
        bindings: [createBinding(row.pt, 'bar', { activeColor: row.color, inactiveColor: '#132B4C' })]
      }, true)
    )
  }

  // 左侧看板卡片 3：关键工序运行指标矩阵
  hud.push(
    mkRect('card-matrix', '关键指标矩阵面板', [34, 582], 404, 218, {
      fillStyle: C.bgPanel,
      strokeStyle: C.border,
      lineWidth: 1.4
    }),
    mkRect('card-matrix-accent', '标题色标', [48, 598], 6, 18, { fillStyle: '#FB7185' }),
    mkText('card-matrix-title', '核心指标标题', '核心运行参数速览', [62, 607], 15.5, C.text, 'left', 700)
  )
  const tiles: Array<{ id: string; title: string; pt: string; color: string; x: number; y: number }> = [
    { id: 't1', title: '一次供水温度', pt: 'pri-sup-t', color: '#FB7185', x: 50, y: 634 },
    { id: 't2', title: '电动调节阀开度', pt: 'ev1-open', color: '#22D3EE', x: 244, y: 634 },
    { id: 't3', title: '1线二次供温', pt: 'hx1-sup-t', color: '#38BDF8', x: 50, y: 716 },
    { id: 't4', title: '缓冲水箱液位', pt: 'tank-level', color: '#67E8F9', x: 244, y: 716 }
  ]
  for (const tile of tiles) {
    hud.push(
      mkRect(`tile-bg-${tile.id}`, tile.title, [tile.x, tile.y], 178, 68, {
        fillStyle: '#09192F',
        strokeStyle: '#193E68',
        lineWidth: 1.2
      }),
      mkText(`tile-lbl-${tile.id}`, tile.title, tile.title, [tile.x + 12, tile.y + 21], 12.5, C.muted, 'left', 500),
      mkReadout(`tile-val-${tile.id}`, tile.pt, [tile.x + 12, tile.y + 47], 18.5, tile.color, 'left')
    )
  }

  // 左侧看板卡片 4：数据报表（二次网热输出实时趋势）
  hud.push(
    mkRect('card-trend-2', '数据报表面板', [34, 816], 404, 232, {
      fillStyle: C.bgPanel,
      strokeStyle: C.border,
      lineWidth: 1.4
    }),
    mkRect('card-trend-2-accent', '标题色标', [48, 832], 6, 18, { fillStyle: '#FB7185' }),
    mkText('card-trend-2-title', '数据报表标题', '数据报表 · 二次网供热输出', [62, 841], 15.5, C.text, 'left', 700),
    mkReadout('card-trend-2-val', 'trend-sec-heat', [422, 841], 15.5, '#FB7185', 'right'),
    mkRect('card-trend-2-plot', '二次供热输出趋势图', [48, 866], 376, 164, {
      fillStyle: '#08182E',
      strokeStyle: '#173A63',
      lineWidth: 1.2
    }, {
      entityId: 'plc',
      widget: 'trend',
      bindings: [createBinding('trend-sec-heat', 'value', { activeColor: '#FB7185' })]
    }, true)
  )

  // 顶部控制栏：手动 / 自动切换 + 4 台水泵画布直点「开 / 关」控制卡 + 2 路变频故障闪烁告警灯
  hud.push(
    mkActionBox('btn-mode-manual', '切换手动控制', '手 动', [526, 118], 'plc', 'sys-auto', 'actionOff', 'off', '#0284C7', '#132640', [12, 28]),
    mkActionBox('btn-mode-auto', '切换自动联锁', '自 动', [526, 182], 'plc', 'sys-auto', 'actionOn', 'on', '#0EA5E9', '#132640', [12, 28])
  )

  const pumpCards: Array<{ entityId: string; title: string; runPt: string; x: number }> = [
    { entityId: 'm1', title: 'NO.1补水泵', runPt: 'm1-run', x: 608 },
    { entityId: 'm2', title: 'NO.2补水泵', runPt: 'm2-run', x: 862 },
    { entityId: 'c1', title: 'NO.1循环泵', runPt: 'c1-run', x: 1116 },
    { entityId: 'c2', title: 'NO.2循环泵', runPt: 'c2-run', x: 1370 }
  ]
  for (const card of pumpCards) {
    hud.push(
      mkRect(`pcard-${card.entityId}`, `${card.title}控制卡`, [card.x, 88], 238, 122, {
        fillStyle: '#0C203B',
        strokeStyle: '#234E7A',
        lineWidth: 1.5
      }, { entityId: card.entityId }, true),
      mkRect(`pcard-top-${card.entityId}`, '顶部斜纹条', [card.x, 88], 238, 5, {
        fillStyle: '#38BDF8'
      }),
      mkText(`pcard-title-${card.entityId}`, card.title, card.title, [card.x + 119, 124], 20, '#F0F9FF', 'center', 700),
      mkActionBox(
        `pcard-on-${card.entityId}`,
        `${card.title}启动`,
        '开',
        [card.x + 76, 174],
        card.entityId,
        card.runPt,
        'actionOn',
        'on',
        '#0284C7',
        '#172B46',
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
        '#E11D48',
        '#172B46',
        [7, 24]
      )
    )
  }

  // 右上变频故障闪烁告警牌（支持直点触发/复位告警）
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
      padding: [13, 30],
      cornerRadius: 5,
      style: {
        fillStyle: '#1E293B',
        strokeStyle: '#4C1D4B',
        lineWidth: 1.8
      },
      hoverStyle: { strokeStyle: '#FB7185' },
      selectStyle: { strokeStyle: '#F43F5E' },
      userData: {
        entityId: 'plc',
        widget: 'actionToggle',
        bindings: [
          createBinding(fp.pt, 'color', { when: 'on', activeColor: '#E11D48', inactiveColor: '#17253B' }),
          createBinding(fp.pt, 'blink', { when: 'on', variant: 'breathe', activeColor: '#FB7185', speed: 1.3 })
        ]
      },
      children: [
        mkText(`fault-txt-${fp.id}`, fp.title, fp.title, [0, 0], 20, '#FFF1F2', 'center', 800)
      ]
    })
  }

  /* ══════════════════════════════════════════════════════════════════
   * 2. 2D 扁平科技工艺组态主图层（heat-view-2d，默认激活）
   * ══════════════════════════════════════════════════════════════════ */
  const v2d: IObject[] = []

  // 一次高温进站供水与回水干管 + 2 线分支
  mkPipe(v2d, '2d-pri-sup-main', '一次高温供水总管', [[486, 326], [972, 326]], 'pri', 'pri-flow', {
    coreColor: '#0EA5E9',
    flowColor: '#BAE6FD',
    width: 9,
    variant: 'particles',
    speed: 1.25
  })
  mkPipe(v2d, '2d-pri-sup-branch2', '一次供水2线支管', [[744, 326], [744, 556], [972, 556]], 'pri', 'pri-flow', {
    coreColor: '#0EA5E9',
    flowColor: '#BAE6FD',
    width: 8,
    variant: 'particles',
    speed: 1.15
  })
  mkPipe(v2d, '2d-pri-ret-main', '一次换热回水总管', [[972, 428], [486, 428]], 'pri', 'pri-flow', {
    coreColor: '#0284C7',
    flowColor: '#7DD3FC',
    width: 9,
    variant: 'particles',
    speed: 1.05
  })
  mkPipe(v2d, '2d-pri-ret-branch2', '一次回水2线支管', [[972, 658], [704, 658], [704, 428]], 'pri', 'pri-flow', {
    coreColor: '#0284C7',
    flowColor: '#7DD3FC',
    width: 8,
    variant: 'particles',
    speed: 1.0
  })

  // 1 线二次供回水管网（受 NO.1 循环泵 c1-run 门控联动！）
  mkPipe(v2d, '2d-sec1-sup', '1线二次供水主管', [[1064, 326], [1856, 326]], 'hx1', 'hx1-flow', {
    closedPointId: 'c1-run',
    coreColor: '#22D3EE',
    flowColor: '#FFFFFF',
    width: 9,
    variant: 'arrows',
    speed: 1.25
  })
  mkPipe(v2d, '2d-sec1-ret', '1线二次回水主管', [[1856, 428], [1064, 428]], 'hx1', 'hx1-flow', {
    closedPointId: 'c1-run',
    coreColor: '#0284C7',
    flowColor: '#BAE6FD',
    width: 9,
    variant: 'particles',
    speed: 1.15
  })

  // 2 线二次供回水管网（受 NO.2 循环泵 c2-run 门控联动！）
  mkPipe(v2d, '2d-sec2-sup', '2线二次供水主管', [[1064, 556], [1856, 556]], 'hx2', 'hx2-flow', {
    closedPointId: 'c2-run',
    coreColor: '#22D3EE',
    flowColor: '#FFFFFF',
    width: 9,
    variant: 'arrows',
    speed: 1.2
  })
  mkPipe(v2d, '2d-sec2-ret', '2线二次回水主管', [[1856, 658], [1064, 658]], 'hx2', 'hx2-flow', {
    closedPointId: 'c2-run',
    coreColor: '#0284C7',
    flowColor: '#BAE6FD',
    width: 9,
    variant: 'particles',
    speed: 1.1
  })

  // 二次侧回水联通集管与定压补水汇入管
  mkPipe(v2d, '2d-makeup-header', '定压补水汇入立管', [[1614, 882], [1614, 658], [1614, 428]], 'm1', 'well-flow', {
    coreColor: '#0EA5E9',
    flowColor: '#E0F2FE',
    width: 7,
    variant: 'particles',
    speed: 1.0
  })

  // 补水生水进缓冲水箱管路 + 双补水泵并联支路
  mkPipe(v2d, '2d-raw-in', '自来水补水进罐管', [[506, 782], [932, 782], [932, 856], [1028, 856]], 'sump', 'well-flow', {
    closedPointId: 'well-run',
    coreColor: '#38BDF8',
    flowColor: '#FFFFFF',
    width: 7,
    variant: 'particles',
    speed: 1.1
  })
  mkPipe(v2d, '2d-well-up', '深井提升补水管', [[620, 962], [752, 962], [752, 782]], 'sump', 'well-flow', {
    closedPointId: 'well-run',
    coreColor: '#0284C7',
    flowColor: '#BAE6FD',
    width: 7
  })
  mkPipe(v2d, '2d-mp1-branch', 'NO.1补水泵支路', [[1174, 966], [1268, 966], [1268, 818], [1614, 818]], 'm1', 'm1-freq', {
    closedPointId: 'm1-run',
    coreColor: '#22D3EE',
    flowColor: '#FFFFFF',
    width: 7.5,
    variant: 'arrows',
    speed: 1.15
  })
  mkPipe(v2d, '2d-mp2-branch', 'NO.2补水泵支路', [[1268, 966], [1614, 966], [1614, 882]], 'm2', 'm2-freq', {
    closedPointId: 'm2-run',
    coreColor: '#22D3EE',
    flowColor: '#FFFFFF',
    width: 7.5,
    variant: 'arrows',
    speed: 1.15
  })

  // 2D 核心设备图元：1#/2# 板式换热器、调节阀、流量计、圆盘表计
  v2d.push(
    mkImg('2d-hx1', '1线板式换热器', PLATE_HX_2D, [962, 292], [116, 176], 'hx1'),
    mkText('2d-hx1-lbl', '1线换热器标签', '1线换热器', [1098, 382], 13.5, '#BAE6FD', 'left', 600),
    mkImg('2d-hx2', '2线板式换热器', PLATE_HX_2D, [962, 522], [116, 176], 'hx2'),
    mkText('2d-hx2-lbl', '2线换热器标签', '2线换热器', [1098, 612], 13.5, '#BAE6FD', 'left', 600),

    mkImg('2d-fm-pri', '一次进站热量流量计', FLOW_METER_2D, [536, 298], [58, 38], 'pri'),
    mkImg('2d-ev1', '一次网电动调节阀', CONTROL_VALVE_2D, [662, 290], [52, 52], 'pri'),
    mkImg('2d-g-pri-p', '一次供压表', DIAL_GAUGE_2D, [816, 284], [34, 42], 'pri'),
    mkImg('2d-g-pri-t', '一次供温表', DIAL_GAUGE_2D, [884, 284], [34, 42], 'pri'),

    mkImg('2d-g-hx1-p', '1线供压表', DIAL_GAUGE_2D, [1132, 284], [34, 42], 'hx1'),
    mkImg('2d-g-hx1-t', '1线供温表', DIAL_GAUGE_2D, [1330, 284], [34, 42], 'hx1'),
    mkImg('2d-fm-hx1', '1线出口流量计', FLOW_METER_2D, [1752, 298], [58, 38], 'hx1'),

    mkImg('2d-g-hx2-p', '2线供压表', DIAL_GAUGE_2D, [1132, 514], [34, 42], 'hx2'),
    mkImg('2d-g-hx2-t', '2线供温表', DIAL_GAUGE_2D, [1330, 514], [34, 42], 'hx2'),
    mkImg('2d-fm-hx2', '2线出口流量计', FLOW_METER_2D, [1752, 528], [58, 38], 'hx2')
  )

  // 2D 旋转水泵组合封装（静态蜗壳 + 独立中心旋转六叶涡轮）
  const addPump2D = (id: string, name: string, entityId: string, runPt: string, x: number, y: number, speed = 1.45) => {
    v2d.push(
      mkImg(`2d-pump-${id}`, name, PUMP_HOUSING_2D, [x, y], [64, 64], entityId),
      mkImg(`2d-imp-${id}`, `${name}叶轮`, PUMP_IMPELLER, [x + 14, y + 14], [36, 36], entityId, [
        createBinding(runPt, 'rotate', { when: 'on', speed })
      ])
    )
  }
  addPump2D('c1', 'NO.1 循环泵', 'c1', 'c1-run', 1368, 396, 1.55)
  addPump2D('c2', 'NO.2 循环泵', 'c2', 'c2-run', 1368, 626, 1.5)
  addPump2D('m1', 'NO.1 补水泵', 'm1', 'm1-run', 1396, 786, 1.4)
  addPump2D('m2', 'NO.2 补水泵', 'm2', 'm2-run', 1396, 934, 1.4)
  addPump2D('well', '深井提升泵', 'sump', 'well-run', 636, 930, 1.25)

  // 2D 底部自流井、补水电磁阀、掘金同款透明视窗动态波浪液位储罐 + 集水坑动态液位池
  v2d.push(
    mkText('2d-tap-lbl', '自来水入口', '自来水', [514, 758], 13.5, '#E0F2FE', 'left', 600),
    mkText('2d-well-lbl', '自流井标签', '自流井', [564, 862], 13.5, '#BAE6FD', 'center', 600),
    mkImg('2d-well-tank', '自流井蓄水罐', WELL_VESSEL_2D, [518, 876], [92, 138], 'sump'),
    mkText('2d-well-pump-lbl', '深井泵标签', '深井泵', [668, 1006], 13.5, '#BAE6FD', 'center', 600),
    mkImg('2d-sol-valve', '补水电磁阀', CONTROL_VALVE_2D, [834, 746], [52, 52], 'tank'),

    // 透明视窗缓冲储水罐：底层为动态双谐波波浪液位 Rect (widget: 'tank')，中层为罐内旋转搅拌桨，顶层为金属玻璃视窗外框
    mkRect('2d-buffer-liquid', '缓冲水箱动态波浪液位', [1038, 874], 128, 122, {
      fillStyle: '#081B33'
    }, {
      entityId: 'tank',
      widget: 'tank',
      bindings: [createBinding('tank-level', 'bar', { activeColor: '#22D3EE', inactiveColor: '#081B33' })]
    }, true),
    mkImg('2d-tank-agitator', '水箱阻垢搅拌叶轮', PUMP_IMPELLER, [1085, 932], [34, 34], 'tank', [
      createBinding('tank-mixer', 'rotate', { when: 'on', speed: 0.95 })
    ]),
    mkImg('2d-buffer-frame', '透明视窗缓冲储水罐', BUFFER_TANK_FRAME_2D, [1020, 810], [164, 218], 'tank'),
    mkText('2d-tank-title', '缓冲水箱名称', '透明视窗软化缓冲罐', [1102, 1036], 13, C.muted, 'center', 600),

    // 右下角集水坑动态波浪液位池 + 排水叶轮
    mkRect('2d-sump-liquid', '集水坑动态液位', [1654, 922], 188, 92, {
      fillStyle: '#081B33',
      strokeStyle: '#22D3EE',
      lineWidth: 1.6
    }, {
      entityId: 'sump',
      widget: 'tank',
      bindings: [createBinding('sump-level', 'bar', { activeColor: '#0EA5E9', inactiveColor: '#081B33' })]
    }, true),
    mkImg('2d-drain-imp', '排水泵叶轮', PUMP_IMPELLER, [1852, 984], [26, 26], 'sump', [
      createBinding('drain-run', 'rotate', { when: 'on', speed: 1.2 })
    ]),
    mkText('2d-drain-lbl', '排水泵标签', '排水泵', [1865, 966], 12.5, '#BAE6FD', 'center', 600)
  )

  // 2D 工艺数显铭牌矩阵（布局严整，无任何压线或互相遮挡）
  mkTelemetryTag(v2d, '2d-tag-pri-fm', [486, 232], 172, [
    { label: '瞬时流量', pointId: 'pri-flow' },
    { label: '瞬时热量', pointId: 'pri-heat' }
  ])
  mkTelemetryTag(v2d, '2d-tag-ev1', [486, 354], 172, [
    { label: '调节阀开度', pointId: 'ev1-open', color: '#22D3EE' }
  ])
  mkTelemetryTag(v2d, '2d-tag-flt', [486, 456], 178, [
    { label: '除污器差压', pointId: 'flt-dp' }
  ])
  mkTelemetryTag(v2d, '2d-tag-pri-sp', [486, 514], 178, [
    { label: '一次供压', pointId: 'pri-sup-p' },
    { label: '一次供温', pointId: 'pri-sup-t' }
  ])
  mkTelemetryTag(v2d, '2d-tag-pri-rt', [774, 356], 172, [
    { label: '一次回压', pointId: 'pri-ret-p' },
    { label: '一次回温', pointId: 'pri-ret-t' }
  ])

  mkTelemetryTag(v2d, '2d-tag-hx1-sp', [1174, 240], 150, [{ label: '供水压力', pointId: 'hx1-sup-p' }])
  mkTelemetryTag(v2d, '2d-tag-hx1-st', [1372, 240], 150, [{ label: '供水温度', pointId: 'hx1-sup-t' }])
  mkTelemetryTag(v2d, '2d-tag-hx1-fm', [1696, 232], 174, [
    { label: '瞬时流量', pointId: 'hx1-flow' },
    { label: '瞬时热量', pointId: 'hx1-heat' }
  ])
  mkTelemetryTag(v2d, '2d-tag-c1-hz', [1174, 368], 182, [{ label: 'NO.1循环频率', pointId: 'c1-freq', color: '#22D3EE' }])
  mkTelemetryTag(v2d, '2d-tag-hx1-rt', [1464, 356], 168, [
    { label: '回水压力', pointId: 'hx1-ret-p' },
    { label: '回水温度', pointId: 'hx1-ret-t' }
  ])
  mkTelemetryTag(v2d, '2d-tag-hx1-dp', [1696, 452], 174, [{ label: '过滤器差压', pointId: 'hx1-flt-dp' }])

  mkTelemetryTag(v2d, '2d-tag-hx2-sp', [1174, 474], 150, [{ label: '供水压力', pointId: 'hx2-sup-p' }])
  mkTelemetryTag(v2d, '2d-tag-hx2-st', [1372, 474], 150, [{ label: '供水温度', pointId: 'hx2-sup-t' }])
  mkTelemetryTag(v2d, '2d-tag-hx2-fm', [1696, 492], 174, [
    { label: '瞬时流量', pointId: 'hx2-flow' },
    { label: '瞬时热量', pointId: 'hx2-heat' }
  ])
  mkTelemetryTag(v2d, '2d-tag-c2-hz', [1174, 598], 182, [{ label: 'NO.2循环频率', pointId: 'c2-freq', color: '#22D3EE' }])
  mkTelemetryTag(v2d, '2d-tag-hx2-rt', [1464, 586], 168, [
    { label: '回水压力', pointId: 'hx2-ret-p' },
    { label: '回水温度', pointId: 'hx2-ret-t' }
  ])
  mkTelemetryTag(v2d, '2d-tag-hx2-dp', [1696, 682], 174, [{ label: '过滤器差压', pointId: 'hx2-flt-dp' }])

  mkTelemetryTag(v2d, '2d-tag-well-fm', [628, 712], 174, [{ label: '补水进水流量', pointId: 'well-flow' }])
  mkTelemetryTag(v2d, '2d-tag-sol', [816, 698], 166, [{ label: '电磁阀开度', pointId: 'sol-open', color: '#22D3EE' }])
  mkTelemetryTag(v2d, '2d-tag-tank-lv', [1018, 756], 168, [{ label: '缓冲水箱液位', pointId: 'tank-level', color: '#67E8F9' }])
  mkTelemetryTag(v2d, '2d-tag-m1-hz', [1316, 736], 182, [{ label: 'NO.1补水频率', pointId: 'm1-freq', color: '#22D3EE' }])
  mkTelemetryTag(v2d, '2d-tag-m2-hz', [1316, 886], 182, [{ label: 'NO.2补水频率', pointId: 'm2-freq', color: '#22D3EE' }])
  mkTelemetryTag(v2d, '2d-tag-sump-lv', [1664, 868], 172, [{ label: '集水坑池液位', pointId: 'sump-level', color: '#38BDF8' }])

  /* ══════════════════════════════════════════════════════════════════
   * 3. 2.5D 等轴测立体工艺组态图层（heat-view-25d，共享同源测点与泵控联动）
   * ══════════════════════════════════════════════════════════════════ */
  const v25d: IObject[] = []

  // 2.5D 立体发光轴测地台与空间斜向网格
  v25d.push(
    mkRect('25d-backdrop', '2.5D轴测空间暗底', [468, 228], 1416, 820, {
      fillStyle: '#061123',
      strokeStyle: '#1E4976',
      lineWidth: 1.5
    }),
    {
      tag: 'Line',
      uuid: '25d-iso-platform',
      name: '2.5D等轴测工艺基座',
      index: nextOrder(),
      position: [490, 250],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      points: [[680, 20], [1370, 340], [690, 775], [10, 445], [680, 20]],
      style: {
        strokeStyle: '#1E568A',
        lineWidth: 2
      },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'busbar' }
    },
    mkText('25d-mode-watermark', '2.5D立体视角标识', '2.5D 轴测立体工艺视图 · 液位/叶轮/管网实时同源联动', [500, 258], 15, '#67E8F9', 'left', 700)
  )

  // 等轴测斜向空间网格线
  for (let i = 1; i <= 5; i++) {
    const t = i / 6
    v25d.push(
      {
        tag: 'Line',
        uuid: `25d-grid-a-${i}`,
        name: '轴测网格线A',
        index: nextOrder(),
        position: [490, 250],
        scale: [1, 1],
        rotate: 0,
        hittable: false,
        points: [
          [Number((680 * (1 - t) + 10 * t).toFixed(1)), Number((20 * (1 - t) + 445 * t).toFixed(1))],
          [Number((1370 * (1 - t) + 690 * t).toFixed(1)), Number((340 * (1 - t) + 775 * t).toFixed(1))]
        ],
        style: { strokeStyle: '#0D294D', lineWidth: 1.1 },
        hoverStyle: {},
        selectStyle: {},
        userData: { role: 'busbar' }
      },
      {
        tag: 'Line',
        uuid: `25d-grid-b-${i}`,
        name: '轴测网格线B',
        index: nextOrder(),
        position: [490, 250],
        scale: [1, 1],
        rotate: 0,
        hittable: false,
        points: [
          [Number((680 * (1 - t) + 1370 * t).toFixed(1)), Number((20 * (1 - t) + 340 * t).toFixed(1))],
          [Number((10 * (1 - t) + 690 * t).toFixed(1)), Number((445 * (1 - t) + 775 * t).toFixed(1))]
        ],
        style: { strokeStyle: '#0D294D', lineWidth: 1.1 },
        hoverStyle: {},
        selectStyle: {},
        userData: { role: 'busbar' }
      }
    )
  }

  // 2.5D 等轴测空间管网（采用 30° 轴测折线走向，绑定同一套流量与泵启停门控）
  mkPipe(v25d, '25d-pri-sup', '2.5D一次高温供水管', [[560, 490], [740, 392], [936, 482]], 'pri', 'pri-flow', {
    coreColor: '#FB7185',
    casingColor: '#4C1D3D',
    flowColor: '#FFF1F2',
    width: 9,
    variant: 'arrows',
    speed: 1.25
  })
  mkPipe(v25d, '25d-pri-sup-2', '2.5D一次供水2线支管', [[740, 392], [930, 304], [1132, 396]], 'pri', 'pri-flow', {
    coreColor: '#FB7185',
    casingColor: '#4C1D3D',
    flowColor: '#FFF1F2',
    width: 8,
    variant: 'particles',
    speed: 1.15
  })
  mkPipe(v25d, '25d-sec1-loop', '2.5D 1线二次循环管', [[986, 510], [1260, 636], [1545, 490], [1780, 598]], 'hx1', 'hx1-flow', {
    closedPointId: 'c1-run',
    coreColor: '#22D3EE',
    flowColor: '#FFFFFF',
    width: 9,
    variant: 'arrows',
    speed: 1.25
  })
  mkPipe(v25d, '25d-sec2-loop', '2.5D 2线二次循环管', [[1180, 418], [1448, 540], [1695, 414], [1845, 484]], 'hx2', 'hx2-flow', {
    closedPointId: 'c2-run',
    coreColor: '#38BDF8',
    flowColor: '#FFFFFF',
    width: 9,
    variant: 'arrows',
    speed: 1.2
  })
  mkPipe(v25d, '25d-raw-feed', '2.5D生水进缓冲罐管', [[575, 760], [745, 845], [912, 765]], 'sump', 'well-flow', {
    closedPointId: 'well-run',
    coreColor: '#38BDF8',
    flowColor: '#E0F2FE',
    width: 7.5
  })
  mkPipe(v25d, '25d-mp1-line', '2.5D 1#补水泵轴测管', [[1024, 836], [1230, 932], [1442, 822], [1545, 490]], 'm1', 'm1-freq', {
    closedPointId: 'm1-run',
    coreColor: '#0EA5E9',
    flowColor: '#FFFFFF',
    width: 7.5,
    variant: 'arrows'
  })
  mkPipe(v25d, '25d-mp2-line', '2.5D 2#补水泵轴测管', [[1024, 868], [1310, 998], [1578, 866], [1695, 414]], 'm2', 'm2-freq', {
    closedPointId: 'm2-run',
    coreColor: '#0EA5E9',
    flowColor: '#FFFFFF',
    width: 7.5,
    variant: 'arrows'
  })

  // 2.5D 立体设备撬块：三维板换 ×2、调节阀、立体泵座 + 旋转涡轮 ×4、透明立体圆柱液位罐 ×2
  v25d.push(
    mkImg('25d-ev1', '2.5D电动调节阀', VALVE_25D, [640, 404], [56, 58], 'pri'),
    mkImg('25d-hx2-skid', '2.5D 2线板换立体机组', PLATE_HX_25D, [1062, 272], [156, 176], 'hx2'),
    mkImg('25d-hx1-skid', '2.5D 1线板换立体机组', PLATE_HX_25D, [866, 364], [156, 176], 'hx1')
  )

  const addIsoPump = (id: string, name: string, entityId: string, runPt: string, x: number, y: number) => {
    v25d.push(
      mkImg(`25d-pskid-${id}`, name, PUMP_SKID_25D, [x, y], [92, 84], entityId),
      mkImg(`25d-pimp-${id}`, `${name}转子`, PUMP_IMPELLER, [x + 30, y + 14], [32, 32], entityId, [
        createBinding(runPt, 'rotate', { when: 'on', speed: 1.5 })
      ])
    )
  }
  addIsoPump('c1', '2.5D NO.1循环泵', 'c1', 'c1-run', 1216, 580)
  addIsoPump('c2', '2.5D NO.2循环泵', 'c2', 'c2-run', 1404, 486)
  addIsoPump('m1', '2.5D NO.1补水泵', 'm1', 'm1-run', 1188, 874)
  addIsoPump('m2', '2.5D NO.2补水泵', 'm2', 'm2-run', 1372, 926)

  // 2.5D 核心亮点：掘金同款透明玻璃圆柱动态立体液位罐（widget: 'tankIso'）+ 内部旋转搅拌桨
  v25d.push(
    mkRect('25d-buffer-cyl-liquid', '2.5D圆柱缓冲罐动态液位', [902, 728], 116, 152, {
      fillStyle: '#091E38'
    }, {
      entityId: 'tank',
      widget: 'tankIso',
      bindings: [createBinding('tank-level', 'bar', { activeColor: '#22D3EE', inactiveColor: '#091E38' })]
    }, true),
    mkImg('25d-cyl-agitator', '2.5D罐内搅拌叶轮', PUMP_IMPELLER, [943, 814], [34, 34], 'tank', [
      createBinding('tank-mixer', 'rotate', { when: 'on', speed: 1.0 })
    ]),
    mkImg('25d-buffer-cyl-frame', '2.5D透明圆柱缓冲储水罐', BUFFER_TANK_ISO_FRAME, [876, 676], [168, 236], 'tank'),

    // 右侧 2.5D 立体集水缓冲圆柱池
    mkRect('25d-sump-cyl-liquid', '2.5D集水池立体液位', [1670, 774], 108, 118, {
      fillStyle: '#091E38'
    }, {
      entityId: 'sump',
      widget: 'tankIso',
      bindings: [createBinding('sump-level', 'bar', { activeColor: '#38BDF8', inactiveColor: '#091E38' })]
    }, true),
    mkImg('25d-sump-cyl-frame', '2.5D集水池玻璃外罩', BUFFER_TANK_ISO_FRAME, [1646, 718], [156, 198], 'sump')
  )

  // 2.5D 空间悬浮遥测铭牌
  mkTelemetryTag(v25d, '25d-tag-pri', [514, 344], 176, [
    { label: '一次供温', pointId: 'pri-sup-t' },
    { label: '调节阀开度', pointId: 'ev1-open', color: '#22D3EE' }
  ])
  mkTelemetryTag(v25d, '25d-tag-hx1', [742, 524], 174, [
    { label: '1线二次供温', pointId: 'hx1-sup-t' },
    { label: '1线瞬时流量', pointId: 'hx1-flow', color: '#22D3EE' }
  ])
  mkTelemetryTag(v25d, '25d-tag-hx2', [1216, 266], 174, [
    { label: '2线二次供温', pointId: 'hx2-sup-t' },
    { label: '2线瞬时流量', pointId: 'hx2-flow', color: '#22D3EE' }
  ])
  mkTelemetryTag(v25d, '25d-tag-c1', [1212, 672], 180, [{ label: 'NO.1循环频率', pointId: 'c1-freq', color: '#22D3EE' }])
  mkTelemetryTag(v25d, '25d-tag-c2', [1496, 574], 180, [{ label: 'NO.2循环频率', pointId: 'c2-freq', color: '#22D3EE' }])
  mkTelemetryTag(v25d, '25d-tag-tank', [704, 694], 168, [{ label: '圆柱水箱液位', pointId: 'tank-level', color: '#67E8F9' }])
  mkTelemetryTag(v25d, '25d-tag-m1', [1148, 968], 178, [{ label: 'NO.1补水频率', pointId: 'm1-freq', color: '#22D3EE' }])
  mkTelemetryTag(v25d, '25d-tag-sump', [1644, 668], 172, [{ label: '集水池液位', pointId: 'sump-level', color: '#38BDF8' }])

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
