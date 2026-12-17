/*
 * @Description: 电气符号库分组配置
 * @Author: ldx
 * @Date: 2023-12-06 10:57:26
 */
import mods from './mods'

export type SymbolItem = {
  name: string
  url: string
  id: string
  keywords?: string
}

/** @deprecated 保留旧导出名兼容 */
export type Children = SymbolItem

export type SymbolGroup = {
  key: string
  name: string
  children: SymbolItem[]
}

const GROUP_RULES: { key: string; name: string; ids: string[] }[] = [
  {
    key: 'switch-protection',
    name: '开关与保护',
    ids: ['断路器1', '断路器2', '断路器3', '刀闸', '接地刀闸', '熔断器', '避雷器'],
  },
  {
    key: 'transformer',
    name: '变压器',
    ids: ['两卷变', '三卷变', '双绕组变压器', '三绕组变压器', '站用变'],
  },
  {
    key: 'metering',
    name: '互感器与线路',
    ids: ['电流互感器', '电压互感器', '电缆终端', '电缆分支箱', '出线箭头'],
  },
  {
    key: 'new-energy',
    name: '新能源与储能',
    ids: ['光伏电源', '光伏阵列', '并网逆变器', '风电机组', '储能变流器', '储能电池簇', '充电桩'],
  },
  {
    key: 'generation',
    name: '发电与负荷',
    ids: ['发电机', '电动机', '负荷'],
  },
  {
    key: 'power-other',
    name: '电源与其余元件',
    ids: ['电源', '电池', '电容器', '电抗器', '消弧线圈', '接地'],
  },
]

const modMap = new Map<string, SymbolItem>(
  (mods as SymbolItem[]).map(item => [String(item.id), { ...item, id: String(item.id) }])
)
const assigned = new Set<string>()

const imgs: SymbolGroup[] = GROUP_RULES.map(group => {
  const children: SymbolItem[] = []
  for (const id of group.ids) {
    const item = modMap.get(id)
    if (item) {
      children.push(item)
      assigned.add(id)
    }
  }
  return { key: group.key, name: group.name, children }
})

const rest = (mods as SymbolItem[]).filter(item => !assigned.has(String(item.id)))
if (rest.length > 0) {
  imgs[imgs.length - 1].children.push(...rest.map(item => ({ ...item, id: String(item.id) })))
}

export default imgs
