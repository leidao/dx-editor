/*
 * @Description: 全局配置
 * @Author: ldx
 * @Date: 2024-09-29 10:27:51
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 16:10:35
 */

export enum MoveType {
  'Free' = 0, //自由移动
  'Pix' = 1, //像素基准移动(坐标只能为像素整数倍)
  'Grid' = 2,//网格基准移动(坐标只能为网格数倍) 
}
/** 全局配置 */
class GlobalConfig {
  /** 元素 move 方式 */
  moveType: MoveType = 2
  /** 网格大小 */
  gridSize = 10
  /** 显式选色优先，否则随工程底色调整。 */
  gridColor?: string
  /** 移动大小 */
  moveSize = 5

  /** 标尺文字颜色 */
  rulerTextColor = '#7A90A9'
  /** 标尺背景颜色 */
  rulerBgColor = '#F1F5FA'
  /** 标尺间隔线颜色 */
  rulerLineColor = '#B6C6D9'
  /** 标尺下边框颜色 */
  rulerBorderColor = '#DAE3EE'
  /** 标尺遮罩颜色 */
  rulerMaskColor = '#e2ebff'

  /** 辅助线颜色 */
  guidelineColor = '#1767DD'
  /** 显示辅助线 */
  guidelineVisible = true

  /** 是否吸附 */
  isAdsorb = 1

  /** 平行正交连线通道分离开关 */
  separateParallelConnectors = true
  /** 平行通道间距（px） */
  parallelLaneSpacing = 10
  /** 单通道最大车道数上限 */
  maxLaneEdges = 8

}

export default new GlobalConfig()
