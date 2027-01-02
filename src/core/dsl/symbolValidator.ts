import { FORBIDDEN_DSL_IDS } from '#core/dsl/textSanitizer'
import type { CoreSymbolDef } from '#core/symbol/catalog'
import { isSafeEmbeddedImageSrc } from '#core/symbol/imageSafety'
import { MAX_DRAWING_NUMBER } from '#core/types'

const MAX_CORE_SYMBOL_ID_LENGTH = 128
const MAX_CORE_SYMBOL_PORTS = 32
const MAX_CORE_PORT_NAME_LENGTH = 32
const VALID_PORT_DIRS = new Set(['up', 'right', 'down', 'left'])

export function hasDslControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

export function isValidDslSymbolId(id: unknown): id is string {
  if (typeof id !== 'string') return false
  const trimmed = id.trim()
  if (!trimmed || id.length > MAX_CORE_SYMBOL_ID_LENGTH) return false
  if (hasDslControlChars(id)) return false
  if (
    FORBIDDEN_DSL_IDS.has(id) ||
    FORBIDDEN_DSL_IDS.has(trimmed) ||
    Object.prototype.hasOwnProperty.call(Object.prototype, id) ||
    Object.prototype.hasOwnProperty.call(Object.prototype, trimmed)
  ) {
    return false
  }
  return true
}

/**
 * 校验传入 DSL 编译器的图元定义结构与几何/端口边界：
 * - 合法返回 null；非法返回具体中文错误描述。
 */
export function validateDslSymbolDef(def: CoreSymbolDef): string | null {
  if (!def || typeof def !== 'object') {
    return '图元定义必须为有效对象'
  }
  if (!isValidDslSymbolId(def.id)) {
    return `自定义图元 ID「${String(def.id ?? '')}」无效（须非空、<= 128 字符、无控制字符且非原型保留字）`
  }
  if (
    !Array.isArray(def.baseSize) ||
    def.baseSize.length !== 2 ||
    typeof def.baseSize[0] !== 'number' ||
    typeof def.baseSize[1] !== 'number' ||
    !Number.isFinite(def.baseSize[0]) ||
    !Number.isFinite(def.baseSize[1]) ||
    !(def.baseSize[0] > 0) ||
    !(def.baseSize[1] > 0) ||
    def.baseSize[0] > MAX_DRAWING_NUMBER ||
    def.baseSize[1] > MAX_DRAWING_NUMBER
  ) {
    return `图元「${def.id}」基准尺寸无效（宽高必须为 (0, ${MAX_DRAWING_NUMBER}] 内的有限正数）`
  }
  if (!isSafeEmbeddedImageSrc(def.svgSrc)) {
    return `图元「${def.id}」图片未通过安全检查`
  }
  if (!Array.isArray(def.ports) || def.ports.length > MAX_CORE_SYMBOL_PORTS) {
    return `图元「${def.id}」端口列表无效或超过 ${MAX_CORE_SYMBOL_PORTS} 个上限`
  }
  for (let i = 0; i < def.ports.length; i++) {
    const p = def.ports[i]
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      return `图元「${def.id}」端口 #${i + 1} 必须为对象`
    }
    if (
      typeof p.rx !== 'number' ||
      !Number.isFinite(p.rx) ||
      p.rx < 0 ||
      p.rx > 1 ||
      typeof p.ry !== 'number' ||
      !Number.isFinite(p.ry) ||
      p.ry < 0 ||
      p.ry > 1
    ) {
      return `图元「${def.id}」端口 #${i + 1} 归一化坐标 rx/ry 必须在 [0, 1] 有限数值范围内`
    }
    if (
      p.name !== undefined &&
      (typeof p.name !== 'string' ||
        !p.name.trim() ||
        p.name.length > MAX_CORE_PORT_NAME_LENGTH ||
        hasDslControlChars(p.name))
    ) {
      return `图元「${def.id}」端口 #${i + 1} 名称无效（须非空、<= 32 字符且不含控制字符）`
    }
    if (p.dir !== undefined && (typeof p.dir !== 'string' || !VALID_PORT_DIRS.has(p.dir))) {
      return `图元「${def.id}」端口 #${i + 1} 方向无效（仅允许 up/right/down/left）`
    }
  }
  return null
}

export function assertValidDslSymbolDef(def: CoreSymbolDef): void {
  const err = validateDslSymbolDef(def)
  if (err !== null) {
    throw new Error(err)
  }
}
