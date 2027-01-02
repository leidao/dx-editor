import { resolveDrawingPages } from '#core/doc/indexBuilder'
import { getImgSize } from '#core/geometry/transform2d'
import {
  isSafeEmbeddedImageSrc,
  round6,
  wrapPureCoreSvg,
  type CoreSymbolDef,
  type CoreSymbolPort,
  type RawCoreGroupSpec
} from '#core/symbol/imageSafety'
import { RAW_EXT_POWER_GROUP } from '#core/symbol/rawExtPowerGroup'
import { RAW_POWER_GROUPS } from '#core/symbol/rawPowerGroups'
import { RAW_PROCESS_GROUPS } from '#core/symbol/rawProcessGroups'
import { getSymbolPorts, isPlainObject, type Drawing, type IObject } from '#core/types'

export type { CoreSymbolDef, CoreSymbolPort }
export { isSafeEmbeddedImageSrc }

export interface CoreBuiltinSymbolGroup {
  readonly key: string
  readonly name: string
  readonly defaultCollapsed: boolean
  readonly symbols: readonly CoreSymbolDef[]
}

export const RAW_ALL_CORE_GROUPS: readonly RawCoreGroupSpec[] = [
  ...RAW_POWER_GROUPS,
  RAW_EXT_POWER_GROUP,
  ...RAW_PROCESS_GROUPS
]

export const CORE_SYMBOL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  断路器: '断路器2', breaker: '断路器2', cb: '断路器2', qf: '断路器2', 开关: '断路器2',
  电源: '电源', source: '电源', src: '电源', grid: '电源', 电网: '电源',
  两卷变: '两卷变', tx2: '两卷变', 变压器: '两卷变', 主变: '两卷变', transformer: '两卷变', tr: '两卷变',
  三卷变: '三卷变', tx3: '三卷变',
  站用变: '站用变', 箱变: '升压箱变', boxtr: '升压箱变',
  刀闸: '刀闸', switch: '刀闸', isolator: '刀闸', qs: '刀闸', 隔离开关: '刀闸',
  接地刀闸: '接地刀闸', 地刀: '接地刀闸', es: '接地刀闸', qsg: '接地刀闸',
  熔断器: '熔断器', fuse: '熔断器', 避雷器: '避雷器', arrester: '避雷器', moa: '避雷器',
  负荷: '负荷', load: '负荷', 负载: '负荷',
  光伏: '光伏阵列', pv: '光伏阵列', 光伏板: '光伏阵列',
  储能: '储能电池簇', ess: '储能电池簇', bess: '储能电池簇', 电池簇: '储能电池簇',
  逆变器: '并网逆变器', inv: '并网逆变器', inverter: '并网逆变器',
  pcs: '储能变流器', 变流器: '储能变流器',
  combiner: '汇流箱', gcb: '并网柜',
  风机: '风电机组', 风电: '风电机组', wind: '风电机组', wtg: '风电机组',
  充电桩: '充电桩', ev: '充电桩', charger: '充电桩',
  发电机: '发电机', gen: '发电机', generator: '发电机',
  柴发: '柴发机组', genset: '柴发机组',
  电动机: '电动机', 电机: '电动机', motor: '电动机',
  电容器: '电容器', 电容: '电容器', cap: '电容器', capacitor: '电容器',
  电抗器: '电抗器', 电抗: '电抗器', reactor: '电抗器',
  接地: '接地', gnd: '接地', ground: '接地',
  ct: '电流互感器', vt: '电压互感器', pt: '电压互感器',
  泵: '离心泵', 水泵: '离心泵', pump: '离心泵',
  阀: '调节阀', valve: '调节阀', 控制阀: '调节阀',
  单向阀: '止回阀', checkvalve: '止回阀',
  换热器: '换热器', hx: '换热器', hex: '换热器',
  水箱: '储罐水箱', 储罐: '储罐水箱', tank: '储罐水箱',
  流量计: '流量计', flowmeter: '流量计', ft: '流量计',
  变送器: '压力变送器', transmitter: '压力变送器',
  离心风机: '离心风机', fan: '离心风机', 压缩机: '压缩机', compressor: '压缩机',
  电表: '多功能电表', 电能表: '多功能电表', meter: '多功能电表',
  plc: 'PLC 控制器', plc控制器: 'PLC 控制器', vfd: '变频器'
})

interface CoreCatalogCache {
  readonly groups: readonly CoreBuiltinSymbolGroup[]
  readonly all: readonly CoreSymbolDef[]
  readonly byId: Map<string, CoreSymbolDef>
  readonly lookup: Map<string, CoreSymbolDef>
  readonly legacyIds: ReadonlySet<string>
}

let cachedCatalog: CoreCatalogCache | null = null

function normKey(raw: string): string {
  return raw.replace(/[\s\t]+/g, '').toLowerCase()
}

function ensureCoreCatalog(): CoreCatalogCache {
  if (cachedCatalog) return cachedCatalog
  const all: CoreSymbolDef[] = []
  const byId = new Map<string, CoreSymbolDef>()
  const lookup = new Map<string, CoreSymbolDef>()
  const legacyIds = new Set<string>()

  const groups: CoreBuiltinSymbolGroup[] = RAW_ALL_CORE_GROUPS.map(g => {
    const symbols: CoreSymbolDef[] = g.items.map(item => {
      const def: CoreSymbolDef = Object.freeze({
        id: item.id,
        name: item.name,
        category: g.name,
        keywords: Object.freeze([...item.keywords]),
        baseSize: Object.freeze([item.baseSize[0], item.baseSize[1]]) as readonly [number, number],
        svgSrc: wrapPureCoreSvg(item.baseSize[0], item.baseSize[1], item.bodySvg),
        ports: Object.freeze(item.ports.map(p => Object.freeze({ ...p }))),
        legacyCore: !g.defaultCollapsed
      })
      all.push(def)
      byId.set(def.id, def)
      if (!g.defaultCollapsed) legacyIds.add(def.id)
      lookup.set(def.id, def)
      lookup.set(def.id.toLowerCase(), def)
      lookup.set(normKey(def.id), def)
      lookup.set(normKey(def.name), def)
      return def
    })
    return Object.freeze({
      key: g.key,
      name: g.name,
      defaultCollapsed: g.defaultCollapsed,
      symbols: Object.freeze(symbols)
    })
  })

  for (const [alias, targetId] of Object.entries(CORE_SYMBOL_ALIASES)) {
    const def = byId.get(targetId)
    if (def) {
      lookup.set(alias, def)
      lookup.set(alias.toLowerCase(), def)
      lookup.set(normKey(alias), def)
    }
  }

  cachedCatalog = {
    groups: Object.freeze(groups),
    all: Object.freeze(all),
    byId,
    lookup,
    legacyIds
  }
  return cachedCatalog
}

/** 获取全部 9 个内置图元分组（前 6 组默认展开共 33 个，后 3 组默认折叠共 29 个） */
export function getBuiltinSymbolGroups(): readonly CoreBuiltinSymbolGroup[] {
  return ensureCoreCatalog().groups
}

/** 获取按分组顺序拍平的全部 62 个内置矢量图元定义 */
export function listBuiltinSymbols(): readonly CoreSymbolDef[] {
  return ensureCoreCatalog().all
}

/** 按图元 ID O(1) 查询内置矢量图元定义 */
export function getBuiltinSymbolById(id: string): CoreSymbolDef | undefined {
  return ensureCoreCatalog().byId.get(id)
}

export function isBuiltinSymbolId(id: string): boolean {
  return ensureCoreCatalog().byId.has(id)
}

export function isLegacyCoreBuiltinSymbolId(id: string): boolean {
  return ensureCoreCatalog().legacyIds.has(id)
}

/** 按名称与关键词大小写不敏感子串检索内置图元库 */
export function searchBuiltinSymbols(query: string): CoreSymbolDef[] {
  const all = listBuiltinSymbols()
  const term = typeof query === 'string' ? query.trim().toLocaleLowerCase() : ''
  if (!term) return [...all]
  return all.filter(sym =>
    [sym.name, ...sym.keywords].some(val => val.toLocaleLowerCase().includes(term))
  )
}

function isValidEmbeddedSymbolId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.trim().length > 0 &&
    id.length <= 128 &&
    id !== 'prototype' &&
    id !== '__proto__' &&
    id !== 'constructor' &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, id)
  )
}

function collectEmbeddedSymbols(nodes: readonly IObject[], byId: Map<string, CoreSymbolDef>, found: Map<string, CoreSymbolDef>): void {
  for (const rec of nodes) {
    if (!rec || typeof rec !== 'object') continue
    if (rec.tag === 'Img') {
      const src =
        isPlainObject(rec.style) && typeof rec.style.src === 'string' && rec.style.src
          ? rec.style.src
          : typeof rec.src === 'string'
            ? rec.src
            : ''
      const ud = isPlainObject(rec.userData) ? rec.userData : {}
      const symId = isValidEmbeddedSymbolId(ud.symbolId) ? ud.symbolId.trim() : ''
      if (symId && !byId.has(symId) && !found.has(symId) && isSafeEmbeddedImageSrc(src)) {
        const [rawW, rawH] = getImgSize(rec)
        const w = Math.abs(rawW)
        const h = Math.abs(rawH)
        const bw = Array.isArray(ud.portSize) && Number(ud.portSize[0]) > 0 ? Number(ud.portSize[0]) : w
        const bh = Array.isArray(ud.portSize) && Number(ud.portSize[1]) > 0 ? Number(ud.portSize[1]) : h
        const rawPorts = getSymbolPorts(rec)
        if (bw > 0 && bh > 0 && bw <= 4096 && bh <= 4096 && rawPorts.length <= 32) {
          const ports: CoreSymbolPort[] = rawPorts
            .filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))
            .map(p => ({
              rx: round6(Math.max(0, Math.min(1, p.x / bw))),
              ry: round6(Math.max(0, Math.min(1, p.y / bh))),
              ...(typeof p.name === 'string' && p.name.trim() ? { name: p.name.trim().slice(0, 32) } : {}),
              ...(p.dir === 'up' || p.dir === 'right' || p.dir === 'down' || p.dir === 'left' ? { dir: p.dir } : {})
            }))
          found.set(symId, {
            id: symId,
            name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim().slice(0, 64) : symId,
            category: '工程内嵌',
            keywords: [symId],
            baseSize: [bw, bh],
            svgSrc: src,
            ports
          })
        }
      }
    }
    if (Array.isArray(rec.children)) collectEmbeddedSymbols(rec.children, byId, found)
  }
}

/** 从图元树节点列表提取内嵌自定义图元定义（按 symbolId 去重并校验 SVG/图片安全性） */
export function extractEmbeddedSymbolsFromNodes(nodes: readonly IObject[]): CoreSymbolDef[] {
  const { byId } = ensureCoreCatalog()
  const found = new Map<string, CoreSymbolDef>()
  if (Array.isArray(nodes)) collectEmbeddedSymbols(nodes, byId, found)
  return [...found.values()]
}

/** 从当前工程已有页面提取内嵌自定义图元定义（供无头 CLI 与 AI addDevice 直接复用） */
export function extractEmbeddedSymbolsFromDoc(doc: Drawing): CoreSymbolDef[] {
  const { byId } = ensureCoreCatalog()
  const found = new Map<string, CoreSymbolDef>()
  for (const page of resolveDrawingPages(doc)) {
    if (Array.isArray(page.children)) collectEmbeddedSymbols(page.children, byId, found)
  }
  return [...found.values()]
}

export type SymbolResolveResult =
  | { readonly ok: true; readonly def: CoreSymbolDef; readonly isCustom: boolean }
  | { readonly ok: false; readonly code: 'OP_UNKNOWN_SYMBOL' | 'OP_UNSAFE_SYMBOL_IMAGE'; readonly message: string }

/** 解析内置或自定义图元符号，并强制执行 checkImage 同级 SVG/图片安全校验 */
export function resolveCoreSymbolDef(
  symbolToken: string,
  options?: { readonly customSymbols?: readonly CoreSymbolDef[]; readonly doc?: Drawing }
): SymbolResolveResult {
  const token = typeof symbolToken === 'string' ? symbolToken.trim() : ''
  if (!token) {
    return { ok: false, code: 'OP_UNKNOWN_SYMBOL', message: '图元符号名不能为空' }
  }
  const { lookup } = ensureCoreCatalog()
  const builtin = lookup.get(token) ?? lookup.get(token.toLowerCase()) ?? lookup.get(normKey(token))
  if (builtin) {
    if (!isSafeEmbeddedImageSrc(builtin.svgSrc)) {
      return { ok: false, code: 'OP_UNSAFE_SYMBOL_IMAGE', message: `内置图元 "${token}" 图片未通过安全检查` }
    }
    return { ok: true, def: builtin, isCustom: false }
  }

  const extras: CoreSymbolDef[] = [
    ...(options?.customSymbols ?? []),
    ...(options?.doc ? extractEmbeddedSymbolsFromDoc(options.doc) : [])
  ]
  const key = normKey(token)
  const hit = extras.find(s => s && (s.id === token || s.name.trim() === token || normKey(s.name) === key))
  if (!hit) {
    return { ok: false, code: 'OP_UNKNOWN_SYMBOL', message: `未找到合法的内置或自定义图元符号 "${token}"` }
  }
  if (!isSafeEmbeddedImageSrc(hit.svgSrc) || !(hit.baseSize[0] > 0) || !(hit.baseSize[1] > 0)) {
    return { ok: false, code: 'OP_UNSAFE_SYMBOL_IMAGE', message: `自定义图元 "${token}" 未通过图片安全检查或尺寸无效` }
  }
  return { ok: true, def: hit, isCustom: true }
}
