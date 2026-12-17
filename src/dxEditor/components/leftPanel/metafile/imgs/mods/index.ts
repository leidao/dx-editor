/*
 * @Description:
 * @Author: ldx
 * @Date: 2023-12-06 10:54:49
 * @LastEditors: ldx
 * @LastEditTime: 2024-09-29 15:30:23
 */
import 避雷器 from './避雷器.svg'
import 刀闸 from './刀闸.svg'
import 电池 from './电池.svg'
import 电抗器 from './电抗器.svg'
import 电容器 from './电容器.svg'
import 电源 from './电源.svg'
import 断路器1 from './断路器1.svg'
import 断路器2 from './断路器2.svg'
import 断路器3 from './断路器3.svg'
import 接地 from './接地.svg'
import 接地刀闸 from './接地刀闸.svg'
import 两卷变 from './两卷变.svg'
import 熔断器 from './熔断器.svg'
import 三卷变 from './三卷变.svg'
import 三绕组变压器 from './三绕组变压器.svg'
import 双绕组变压器 from './双绕组变压器.svg'
import 电流互感器 from './电流互感器.svg'
import 电压互感器 from './电压互感器.svg'
import 发电机 from './发电机.svg'
import 电动机 from './电动机.svg'
import 负荷 from './负荷.svg'
import 出线箭头 from './出线箭头.svg'
import 电缆终端 from './电缆终端.svg'
import 光伏电源 from './光伏电源.svg'
import 光伏阵列 from './光伏阵列.svg'
import 风电机组 from './风电机组.svg'
import 储能变流器 from './储能变流器.svg'
import 储能电池簇 from './储能电池簇.svg'
import 并网逆变器 from './并网逆变器.svg'
import 充电桩 from './充电桩.svg'
import 站用变 from './站用变.svg'
import 消弧线圈 from './消弧线圈.svg'
import 电缆分支箱 from './电缆分支箱.svg'

const mods = [
  { id: '电流互感器', name: '电流互感器', url: 电流互感器, keywords: 'CT TA 测量 计量 互感器' },
  { id: '电压互感器', name: '电压互感器', url: 电压互感器, keywords: 'PT VT TV 测量 计量 互感器' },
  { id: '发电机', name: '发电机', url: 发电机, keywords: 'G 同步发电机 发电 电源' },
  { id: '电动机', name: '电动机', url: 电动机, keywords: 'M 电机 负荷' },
  { id: '负荷', name: '负荷', url: 负荷, keywords: '用电负荷 馈线 负载' },
  { id: '出线箭头', name: '出线箭头', url: 出线箭头, keywords: '线路 馈线 出线 方向' },
  { id: '电缆终端', name: '电缆终端', url: 电缆终端, keywords: '电缆头 电缆终端头 出线 线缆' },
  { id: '电缆分支箱', name: '电缆分支箱', url: 电缆分支箱, keywords: 'DFW 分接箱 电缆分接箱 环网分接 电缆 线路' },
  { id: '光伏电源', name: '光伏电源', url: 光伏电源, keywords: 'PV 光伏 光伏发电 太阳能 新能源 分布式电源 逆变器' },
  { id: '光伏阵列', name: '光伏阵列', url: 光伏阵列, keywords: 'PV DC 光伏板 太阳能 直流 组件 方阵 新能源' },
  { id: '风电机组', name: '风电机组', url: 风电机组, keywords: 'WTG WT 风电 风力发电 风机 新能源 分布式电源' },
  { id: '并网逆变器', name: '并网逆变器', url: 并网逆变器, keywords: 'INV PV 逆变器 光伏逆变器 并网 新能源' },
  { id: '储能变流器', name: '储能变流器', url: 储能变流器, keywords: 'PCS BESS 储能 变流器 双向变流器 新能源' },
  { id: '储能电池簇', name: '储能电池簇', url: 储能电池簇, keywords: 'BESS BMS 电池簇 电池堆 储能电池 储能 新能源' },
  { id: '充电桩', name: '充电桩', url: 充电桩, keywords: 'EV EVSE 电动汽车 充电设施 直流快充 交流桩 新能源 负荷' },
  { id: '站用变', name: '站用变', url: 站用变, keywords: 'TM ST 站用变压器 所用变 厂用变 配电变压器 变压器' },
  { id: '消弧线圈', name: '消弧线圈', url: 消弧线圈, keywords: 'L ARC 中性点接地 谐振接地 补偿线圈 电抗器' },
  {
    name: '避雷器',
    url: 避雷器,
    id: '避雷器',
    keywords: 'F FV MOA 氧化锌避雷器 浪涌保护 保护',
  },
  {
    name: '刀闸',
    url: 刀闸,
    id: '刀闸',
    keywords: 'QS DS 隔离开关 隔离刀闸 开关',
  },
  {
    name: '电池',
    url: 电池,
    id: '电池',
    keywords: 'GB DC 蓄电池 直流电源 电池',
  },
  {
    name: '电抗器',
    url: 电抗器,
    id: '电抗器',
    keywords: 'L 限流电抗器 并联电抗器 电抗',
  },
  {
    name: '电容器',
    url: 电容器,
    id: '电容器',
    keywords: 'C 补偿电容器 无功补偿 电容',
  },
  {
    name: '电源',
    url: 电源,
    id: '电源',
    keywords: '系统电源 进线 电网 电源',
  },
  {
    name: '断路器1',
    url: 断路器1,
    id: '断路器1',
    keywords: 'QF CB 开关 断路器 真空断路器 保护',
  },
  {
    name: '断路器2',
    url: 断路器2,
    id: '断路器2',
    keywords: 'QF CB 开关 断路器 手车开关 保护',
  },
  {
    name: '断路器3',
    url: 断路器3,
    id: '断路器3',
    keywords: 'QF CB 开关 断路器 保护',
  },
  {
    name: '接地',
    url: 接地,
    id: '接地',
    keywords: 'PE GND 保护接地 工作接地 接地网',
  },
  {
    name: '接地刀闸',
    url: 接地刀闸,
    id: '接地刀闸',
    keywords: 'QSG ES 接地开关 接地刀闸 地刀 开关',
  },
  {
    name: '两卷变',
    url: 两卷变,
    id: '两卷变',
    keywords: 'T TM 主变 变压器 双绕组',
  },
  {
    name: '熔断器',
    url: 熔断器,
    id: '熔断器',
    keywords: 'FU 保险 熔丝 跌落式熔断器 保护',
  },
  {
    name: '三卷变',
    url: 三卷变,
    id: '三卷变',
    keywords: 'T TM 主变 变压器 三绕组',
  },
  {
    name: '三绕组变压器',
    url: 三绕组变压器,
    id: '三绕组变压器',
    keywords: 'T TM 主变 变压器 三卷变',
  },
  {
    name: '双绕组变压器',
    url: 双绕组变压器,
    id: '双绕组变压器',
    keywords: 'T TM 主变 变压器 两卷变',
  },
]
export default mods
