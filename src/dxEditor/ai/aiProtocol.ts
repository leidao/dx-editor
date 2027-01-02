import { getBuiltinSymbolGroups } from '@/dxEditor/customSymbol/builtinSymbols'
import { decodeSvgDataUri } from '@/dxEditor/customSymbol/bakeSvg'
import {
  clamp01,
  findNearestEdge
} from '@/dxEditor/customSymbol/portOps'
import {
  HEX6_COLOR_RE,
  MAX_BASE_SIZE,
  MAX_PORT_NAME_LENGTH,
  MAX_SYMBOL_NAME_LENGTH,
  MAX_SYMBOL_PORTS,
  createCustomSymbolId,
  hasControlChars,
  isPortDir,
  isTemplateKind,
  normalizeSymbolCategory,
  round3,
  round6,
  utf8ByteLength,
  validateCustomSymbolDef,
  type CustomSymbolDef,
  type CustomSymbolPort,
  type PortDir,
  type SymbolTemplateSpec
} from '@/dxEditor/customSymbol/schema'
import { sanitizeImportedSvg } from '@/dxEditor/customSymbol/svgImportSanitizer'
import {
  DEFAULT_TEMPLATE_SURFACE_COLOR,
  SYMBOL_COLOR_PRESETS,
  SYMBOL_SIZE_PRESETS,
  SYMBOL_TEMPLATE_KINDS,
  applyPortLayoutPreset,
  clampTemplateDimension,
  generatePortLayoutPreset,
  generateTemplateSvg,
  normalizeTemplateLabel,
  type PortLayoutPresetId
} from '@/dxEditor/customSymbol/templateSvg'
import { compileDslToDrawing } from '#core/dsl/layout'
import { checkImage, normalizeDocument } from '@/monitor/document'
import { DiagnosticCollector, ImportDiagnosticError } from '@/monitor/importDiagnostics'
import { emptyProject, type Drawing, type Project } from '@/monitor/model'
import {
  callOpenAiCompatibleChat,
  type AiChatMessage,
  type AiChatRequestOptions,
  type AiChatResult
} from './aiClient'

export const MAX_AI_RAW_TEXT_BYTES = 256 * 1024
export const MAX_AI_SYMBOL_BLOCKS = 5
export const MAX_AI_DSL_BLOCKS = 1
export const MAX_AUTO_REPAIR = 1 as const

export type BuildAiPromptOptions = {
  customSymbols?: readonly CustomSymbolDef[]
  currentCanvasDsl?: string
  pageName?: string
  setOfMarkMappingText?: string
}

export type ExtractedAiBlocks = {
  symbolBlocks: string[]
  dslBlock: string | null
  truncated: boolean
  ignoredExtraSymbolBlocks: number
  ignoredExtraDslBlocks: number
}

export type AiStageError = {
  block: 'dx-symbol' | 'dx-dsl' | 'protocol'
  index?: number
  line?: number
  field?: string
  code: string
  message: string
}

export type StageAiSummary = {
  newSymbolCount: number
  nodeCount: number
  busCount: number
  deviceCount: number
  edgeCount: number
  tieCount: number
  pageName: string
  truncatedInput: boolean
}

export type StageAiArtifactsOptions = {
  /** 默认 false；设为 true 时若仅返回 dx-symbol 而缺少 dx-dsl 代码块则判为不完整并触发纠错 */
  requireDsl?: boolean
}

export type StageAiArtifactsResult = {
  ok: boolean
  stagedSymbols: CustomSymbolDef[]
  stagedDrawing: Drawing | null
  dslSource: string
  summary: StageAiSummary
  errors: AiStageError[]
  repairPrompt: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
}

function truncateUtf8Safe(input: string, maxBytes: number): { text: string; truncated: boolean } {
  if (input.length * 3 <= maxBytes) {
    return { text: input, truncated: false }
  }
  if (utf8ByteLength(input) <= maxBytes) {
    return { text: input, truncated: false }
  }
  // 二分定位最大合法 UTF-8 前缀，不截断 UTF-16 代理对
  let lo = 0
  let hi = Math.min(input.length, maxBytes)
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (utf8ByteLength(input.slice(0, mid)) <= maxBytes) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  if (lo > 0) {
    const lastCode = input.charCodeAt(lo - 1)
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      lo -= 1
    }
  }
  return { text: input.slice(0, lo), truncated: true }
}

function buildBuiltinCatalogPromptSection(): string {
  const groups = getBuiltinSymbolGroups()
  return groups
    .map(g => `- ${g.name}：${g.symbols.map(s => (s.id === '断路器2' ? '断路器' : s.id)).join('、')}`)
    .join('\n')
}

/**
 * 构建直连模式与外部复制模式共用的高质量系统提示词（含 62 个内置图元名、已有自定义图元、双块输出契约及可选当前画布 DSL）。
 */
export function buildAiSystemPrompt(options: BuildAiPromptOptions = {}): string {
  const builtinCatalog = buildBuiltinCatalogPromptSection()
  const existingCustom: readonly CustomSymbolDef[] = Array.isArray(options.customSymbols)
    ? options.customSymbols
    : []
  const customLines =
    existingCustom.length > 0
      ? `\n## 当前可用自定义图元（可直接按名称引用，含空格名称请加双引号）\n` +
        existingCustom
          .slice(0, 60)
          .map(s => {
            const portDesc =
              s.ports.length >= 3
                ? `（${s.ports.length}口：${s.ports.map((p, idx) => `${idx + 1}=${p.name || p.dir || `P${idx + 1}`}`).join(', ')}）`
                : `（${s.ports.length}口）`
            return `- "${s.name}"${portDesc}`
          })
          .join('\n') +
        '\n'
      : ''

  const canvasContext =
    typeof options.currentCanvasDsl === 'string' && options.currentCanvasDsl.trim()
      ? `\n## 当前画布现有拓扑（若用户要求在现有图纸基础上修改/扩建，请保留未改动节点并输出完整更新后的 dx-dsl）\n\`\`\`dx-dsl\n${options.currentCanvasDsl.trim()}\n\`\`\`\n`
      : ''
  const somContext =
    typeof options.setOfMarkMappingText === 'string' && options.setOfMarkMappingText.trim()
      ? `\n${options.setOfMarkMappingText.trim()}\n`
      : ''

  return `你是 DX 电力与工业组态编辑器的拓扑设计助手。请严格按以下双代码块协议输出，不要输出无关长篇解释：

## 1. 内置 62 种纯矢量图元清单（优先直接复用，不要为已有图元重复造自定义图元）
${builtinCatalog}
${customLines}
## 2. 自定义图元代码块 \`\`\`dx-symbol（可选，仅当上述内置 62 图元无法覆盖新设备时输出，单次最多 5 个）
每个 \`\`\`dx-symbol 代码块内放 1 个标准 JSON 对象，支持两种写法：
- 写法 A（推荐，基于 8 种工业底板）：
  \`{"name":"双电源ATS","category":"电力/切换","templateId":"breaker","label":"ATS","colorId":"celadon","size":"standard","ports":[{"rx":0.25,"ry":0,"name":"IN1","dir":"up"},{"rx":0.75,"ry":0,"name":"IN2","dir":"up"},{"rx":0.5,"ry":1,"name":"OUT","dir":"down"}]}\`
  其中 \`templateId\` 只能取 \`rect|circle|meter|valve|pump|breaker|transformer|busblock\`；\`colorId\` 取 \`celadon|cinnabar|amber|azurite|ink\`；\`size\` 取 \`compact|standard|wide\`；\`dir\` 取 \`up|right|down|left\`。
- 写法 B（纯静态矢量 SVG）：
  \`{"name":"反应塔","category":"化工/容器","svg":"<svg viewBox=\\"0 0 96 96\\"><rect x=\\"12\\" y=\\"8\\" width=\\"72\\" height=\\"80\\" rx=\\"8\\" fill=\\"#FBF9F4\\" stroke=\\"#254F82\\" stroke-width=\\"2\\"/></svg>","ports":[{"rx":0.5,"ry":0,"name":"IN","dir":"up"},{"rx":0.5,"ry":1,"name":"OUT","dir":"down"}]}\`
  严禁包含 \`<script>\`、事件属性或外部链接，端口总数 <= 32 且两端口像素间距 >= 6px。

## 3. 组态拓扑代码块 \`\`\`dx-dsl（主输出，仅输出 1 个代码块）
语法规则：
- 首行写 \`页面 "${options.pageName?.trim() || '组态接线图'}"\`，第二行写 \`方向: 上下\`（电力单线图推荐）或 \`方向: 左右\`（水务/化工工艺流推荐）；
- 母线声明：\`母线 B1 "10kV I段母线" [电压=10kV]\`；
- 设备声明：\`<图元名> <节点ID> "<显示名>"\`，自定义图元名若含空格必须加双引号（如 \`"双电源ATS" ATS1 "备用切换"\`）；
- 可选方括号属性：开关状态 \`[合闸]\` / \`[分闸]\`，拓扑角色 \`[角色=电源]\` / \`[角色=开关]\` / \`[角色=隔离]\` / \`[角色=负荷]\` / \`[角色=接地]\`；
- 拓扑连线：\`S1 -> QF1 -> B1\`（3 端口及以上设备可指定 1-based 端口号如 \`ATS1:1\`），同层分段母联写 \`B1 -- QF100 -- B2\`。${canvasContext}${somContext}`
}

/**
 * 构建免 Key 模式一键复制给豆包 / DeepSeek / Kimi / ChatGPT 网页端的完整自包含提示词。
 */
export function buildCopyablePrompt(
  userAsk: string,
  options: BuildAiPromptOptions = {}
): string {
  const systemPart = buildAiSystemPrompt(options)
  const cleanAsk = typeof userAsk === 'string' && userAsk.trim()
    ? userAsk.trim()
    : '请生成一套完整的 10kV 双母线分段配电室单线图'
  return `${systemPart}\n\n## 用户设计需求\n${cleanAsk}\n\n请直接输出对应的 \`\`\`dx-symbol（仅在需要新图元时）与 \`\`\`dx-dsl 代码块：`
}

function looksLikeSymbolJson(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false
  try {
    const obj = JSON.parse(trimmed)
    if (!isPlainObject(obj)) return false
    return (
      typeof obj.name === 'string' &&
      ('templateId' in obj || 'template' in obj || 'svg' in obj || 'svgSrc' in obj)
    )
  } catch {
    return false
  }
}

function looksLikeDslText(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('[')) return false
  if (trimmed.includes('->') || trimmed.includes(' -- ') || trimmed.includes('→')) return true
  return /(?:^|\n)\s*(?:页面|page|方向|dir|母线|bus|电源|断路器|负荷)\b/i.test(trimmed)
}

/**
 * 线性状态机提取 AI 回复中的 ```dx-symbol（上限 5 个）与 ```dx-dsl（上限 1 个）代码块。
 * 超过 256 KB 输入自动在字节边界安全截断防 DoS。
 */
export function extractAiBlocks(rawText: unknown): ExtractedAiBlocks {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return {
      symbolBlocks: [],
      dslBlock: null,
      truncated: false,
      ignoredExtraSymbolBlocks: 0,
      ignoredExtraDslBlocks: 0
    }
  }

  const { text, truncated } = truncateUtf8Safe(rawText, MAX_AI_RAW_TEXT_BYTES)
  const lines = text.split(/\r?\n/)

  const explicitSymbols: string[] = []
  const explicitDslList: string[] = []
  const fallbackSymbols: string[] = []
  const fallbackDslList: string[] = []
  let ignoredExtraSymbolBlocks = 0
  let ignoredExtraDslBlocks = 0

  let inFence = false
  let fenceChar: '`' | '~' = '`'
  let fenceLen = 0
  let fenceLang = ''
  let buffer: string[] = []

  const commitBlock = (langRaw: string, contentRaw: string) => {
    const content = contentRaw.trim()
    if (!content) return
    const lang = langRaw.trim().toLowerCase()

    if (lang === 'dx-symbol' || lang === 'dx_symbol' || lang === 'dxsymbol') {
      if (explicitSymbols.length < MAX_AI_SYMBOL_BLOCKS) {
        explicitSymbols.push(content)
      } else {
        ignoredExtraSymbolBlocks += 1
      }
      return
    }

    if (lang === 'dx-dsl' || lang === 'dx_dsl' || lang === 'dxdsl') {
      if (explicitDslList.length < MAX_AI_DSL_BLOCKS) {
        explicitDslList.push(content)
      } else {
        ignoredExtraDslBlocks += 1
      }
      return
    }

    // 无语言标或通用 json / dsl / text 围栏的容错识别
    if (
      (lang === '' || lang === 'json' || lang === 'jsonc') &&
      looksLikeSymbolJson(content)
    ) {
      fallbackSymbols.push(content)
      return
    }

    if (
      (lang === '' || lang === 'dsl' || lang === 'text' || lang === 'txt' || lang === 'plaintext') &&
      fallbackDslList.length === 0 &&
      looksLikeDslText(content)
    ) {
      fallbackDslList.push(content)
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trimStart()

    if (!inFence) {
      if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
        const ch = trimmed[0] as '`' | '~'
        let count = 0
        while (count < trimmed.length && trimmed[count] === ch) count++
        const rest = trimmed.slice(count).trim()
        // 单行闭合代码块，如 ```dx-dsl ... ```
        if (ch === '`' && rest.includes('```')) {
          const closePos = rest.lastIndexOf('```')
          const firstSpace = rest.search(/\s/)
          if (firstSpace > 0 && firstSpace < closePos) {
            const inlineLang = rest.slice(0, firstSpace)
            const inlineBody = rest.slice(firstSpace + 1, closePos)
            commitBlock(inlineLang, inlineBody)
            continue
          }
        }
        inFence = true
        fenceChar = ch
        fenceLen = count
        fenceLang = rest.split(/\s+/)[0] ?? ''
        buffer = []
      }
      continue
    }

    // 检查闭合围栏
    if (trimmed.startsWith(fenceChar.repeat(fenceLen))) {
      let count = 0
      while (count < trimmed.length && trimmed[count] === fenceChar) count++
      if (count >= fenceLen && trimmed.slice(count).trim() === '') {
        commitBlock(fenceLang, buffer.join('\n'))
        inFence = false
        buffer = []
        continue
      }
    }
    buffer.push(line)
  }

  // 兼容流式截断未写末尾闭合 ``` 的围栏块
  if (inFence && buffer.length > 0) {
    commitBlock(fenceLang, buffer.join('\n'))
  }

  const symbolBlocks = explicitSymbols.slice()
  for (const fb of fallbackSymbols) {
    if (symbolBlocks.length < MAX_AI_SYMBOL_BLOCKS) {
      symbolBlocks.push(fb)
    } else {
      ignoredExtraSymbolBlocks += 1
    }
  }

  let dslBlock: string | null = explicitDslList[0] ?? fallbackDslList[0] ?? null

  // 若整段文本完全没有围栏代码块，尝试按纯 JSON 或纯 DSL 裸文本兜底
  if (symbolBlocks.length === 0 && dslBlock === null) {
    const trimmedWhole = text.trim()
    if (looksLikeSymbolJson(trimmedWhole)) {
      symbolBlocks.push(trimmedWhole)
    } else if (looksLikeDslText(trimmedWhole)) {
      dslBlock = trimmedWhole
    }
  }

  return {
    symbolBlocks,
    dslBlock,
    truncated,
    ignoredExtraSymbolBlocks,
    ignoredExtraDslBlocks
  }
}

function hasForbiddenObjectKeys(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = hasForbiddenObjectKeys(item)
      if (hit) return hit
    }
    return null
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return key
    }
    const nested = hasForbiddenObjectKeys((value as Record<string, unknown>)[key])
    if (nested) return nested
  }
  return null
}

function cleanSymbolName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f)) {
      out += raw[i]
    }
  }
  return out.trim().slice(0, MAX_SYMBOL_NAME_LENGTH)
}

function resolveTemplateSize(
  rawSize: unknown,
  defaultPresetId: 'compact' | 'standard' | 'wide'
): [number, number] | null {
  if (rawSize === undefined || rawSize === null || rawSize === '') {
    const preset = SYMBOL_SIZE_PRESETS.find(p => p.id === defaultPresetId) ?? SYMBOL_SIZE_PRESETS[1]
    return [preset.width, preset.height]
  }
  if (typeof rawSize === 'string') {
    const lower = rawSize.trim().toLowerCase()
    const preset = SYMBOL_SIZE_PRESETS.find(p => p.id.toLowerCase() === lower)
    if (preset) return [preset.width, preset.height]
    const dimMatch = /^(\d{2,4})\s*[x×*]\s*(\d{2,4})$/i.exec(lower)
    if (dimMatch) {
      return [
        clampTemplateDimension(Number(dimMatch[1])),
        clampTemplateDimension(Number(dimMatch[2]))
      ]
    }
    return null
  }
  if (
    Array.isArray(rawSize) &&
    rawSize.length === 2 &&
    typeof rawSize[0] === 'number' &&
    typeof rawSize[1] === 'number' &&
    Number.isFinite(rawSize[0]) &&
    Number.isFinite(rawSize[1]) &&
    rawSize[0] > 0 &&
    rawSize[1] > 0 &&
    rawSize[0] <= MAX_BASE_SIZE &&
    rawSize[1] <= MAX_BASE_SIZE
  ) {
    return [round3(rawSize[0]), round3(rawSize[1])]
  }
  if (
    isPlainObject(rawSize) &&
    typeof rawSize.width === 'number' &&
    typeof rawSize.height === 'number' &&
    Number.isFinite(rawSize.width) &&
    Number.isFinite(rawSize.height) &&
    rawSize.width > 0 &&
    rawSize.height > 0 &&
    rawSize.width <= MAX_BASE_SIZE &&
    rawSize.height <= MAX_BASE_SIZE
  ) {
    return [round3(rawSize.width), round3(rawSize.height)]
  }
  return null
}

function parseDirectionAlias(raw: unknown): PortDir | undefined {
  if (isPortDir(raw)) return raw
  if (typeof raw !== 'string') return undefined
  const lower = raw.trim().toLowerCase()
  if (lower === '上' || lower === 'top' || lower === 'u') return 'up'
  if (lower === '右' || lower === 'r') return 'right'
  if (lower === '下' || lower === 'bottom' || lower === 'bot' || lower === 'd') return 'down'
  if (lower === '左' || lower === 'l') return 'left'
  return undefined
}

function parseRawPortsForStaging(
  rawPorts: unknown,
  baseSize: readonly [number, number],
  blockIndex: number,
  errors: AiStageError[]
): CustomSymbolPort[] | null {
  if (!Array.isArray(rawPorts)) {
    errors.push({
      block: 'dx-symbol',
      index: blockIndex,
      field: 'ports',
      code: 'INVALID_PORTS_LIST',
      message: `dx-symbol #${blockIndex + 1} 的 ports 必须为数组`
    })
    return null
  }
  if (rawPorts.length > MAX_SYMBOL_PORTS) {
    errors.push({
      block: 'dx-symbol',
      index: blockIndex,
      field: 'ports',
      code: 'TOO_MANY_PORTS',
      message: `dx-symbol #${blockIndex + 1} 的端口数量（${rawPorts.length}）超过 ${MAX_SYMBOL_PORTS} 个上限`
    })
    return null
  }

  const parsed: CustomSymbolPort[] = []
  const [bw, bh] = baseSize

  for (let i = 0; i < rawPorts.length; i++) {
    const item = rawPorts[i]
    if (!isPlainObject(item)) {
      errors.push({
        block: 'dx-symbol',
        index: blockIndex,
        field: `ports[${i}]`,
        code: 'INVALID_PORT_OBJECT',
        message: `dx-symbol #${blockIndex + 1} 的 ports[${i}] 必须为对象`
      })
      return null
    }

    let rx: number | null = null
    let ry: number | null = null

    if (typeof item.rx === 'number' && Number.isFinite(item.rx)) {
      if (item.rx < 0 || item.rx > 1) {
        errors.push({
          block: 'dx-symbol',
          index: blockIndex,
          field: `ports[${i}].rx`,
          code: 'INVALID_PORT_COORD',
          message: `dx-symbol #${blockIndex + 1} 的 ports[${i}].rx（${item.rx}）必须在 [0, 1] 归一化范围内`
        })
        return null
      }
      rx = round6(item.rx)
    } else if (typeof item.x === 'number' && Number.isFinite(item.x) && bw > 0) {
      rx = round6(clamp01(item.x / bw))
    }

    if (typeof item.ry === 'number' && Number.isFinite(item.ry)) {
      if (item.ry < 0 || item.ry > 1) {
        errors.push({
          block: 'dx-symbol',
          index: blockIndex,
          field: `ports[${i}].ry`,
          code: 'INVALID_PORT_COORD',
          message: `dx-symbol #${blockIndex + 1} 的 ports[${i}].ry（${item.ry}）必须在 [0, 1] 归一化范围内`
        })
        return null
      }
      ry = round6(item.ry)
    } else if (typeof item.y === 'number' && Number.isFinite(item.y) && bh > 0) {
      ry = round6(clamp01(item.y / bh))
    }

    if (rx === null || ry === null) {
      errors.push({
        block: 'dx-symbol',
        index: blockIndex,
        field: `ports[${i}]`,
        code: 'MISSING_PORT_COORD',
        message: `dx-symbol #${blockIndex + 1} 的 ports[${i}] 缺少有效的 rx/ry 归一化坐标`
      })
      return null
    }

    const explicitDir = item.dir !== undefined ? parseDirectionAlias(item.dir) : undefined
    if (item.dir !== undefined && !explicitDir) {
      errors.push({
        block: 'dx-symbol',
        index: blockIndex,
        field: `ports[${i}].dir`,
        code: 'INVALID_PORT_DIR',
        message: `dx-symbol #${blockIndex + 1} 的 ports[${i}].dir 无效，仅允许 up/right/down/left`
      })
      return null
    }

    const dir = explicitDir ?? findNearestEdge(rx, ry, baseSize)
    let cleanName: string | undefined
    if (typeof item.name === 'string' && item.name.trim()) {
      const candidateName = item.name.trim().slice(0, MAX_PORT_NAME_LENGTH)
      if (!hasControlChars(candidateName)) {
        cleanName = candidateName
      }
    }

    parsed.push({
      rx,
      ry,
      ...(cleanName ? { name: cleanName } : { name: `P${i + 1}` }),
      dir
    })
  }

  return parsed
}

function isPortLayoutPresetId(val: unknown): val is PortLayoutPresetId {
  return (
    val === 'lr2' ||
    val === 'tb2' ||
    val === 't3' ||
    val === 'cross4' ||
    val === 'lrSymmetric' ||
    val === 'singleRow'
  )
}

function stageSingleSymbolBlock(
  rawJsonText: string,
  blockIndex: number,
  usedIds: Set<string>,
  errors: AiStageError[]
): CustomSymbolDef | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJsonText)
  } catch (err) {
    errors.push({
      block: 'dx-symbol',
      index: blockIndex,
      field: '$',
      code: 'INVALID_SYMBOL_JSON',
      message: `dx-symbol #${blockIndex + 1} 不是合法的 JSON：${err instanceof Error ? err.message : '语法错误'}`
    })
    return null
  }

  if (!isPlainObject(parsed)) {
    errors.push({
      block: 'dx-symbol',
      index: blockIndex,
      field: '$',
      code: 'EXPECTED_OBJECT',
      message: `dx-symbol #${blockIndex + 1} 必须为 JSON 对象`
    })
    return null
  }

  const unsafeKey = hasForbiddenObjectKeys(parsed)
  if (unsafeKey) {
    errors.push({
      block: 'dx-symbol',
      index: blockIndex,
      field: unsafeKey,
      code: 'UNSAFE_KEY',
      message: `dx-symbol #${blockIndex + 1} 包含被禁止的原型属性「${unsafeKey}」`
    })
    return null
  }

  const name = cleanSymbolName(parsed.name)
  if (!name) {
    errors.push({
      block: 'dx-symbol',
      index: blockIndex,
      field: 'name',
      code: 'INVALID_SYMBOL_NAME',
      message: `dx-symbol #${blockIndex + 1} 缺少有效的图元名称 name`
    })
    return null
  }

  const category =
    normalizeSymbolCategory(typeof parsed.category === 'string' ? parsed.category : 'AI 生成') ||
    'AI 生成'

  const keywords: string[] = []
  if (Array.isArray(parsed.keywords)) {
    for (const kw of parsed.keywords.slice(0, 24)) {
      if (typeof kw === 'string' && kw.trim() && !hasControlChars(kw) && kw.trim().length <= 32) {
        keywords.push(kw.trim())
      }
    }
  }
  if (keywords.length === 0) {
    keywords.push(name)
  }

  const symbolId =
    typeof parsed.id === 'string' &&
    parsed.id.trim() &&
    parsed.id.trim().length <= 96 &&
    !hasControlChars(parsed.id) &&
    !usedIds.has(parsed.id.trim())
      ? parsed.id.trim()
      : createCustomSymbolId(usedIds)

  const hasRawSvg =
    (typeof parsed.svg === 'string' && Boolean(parsed.svg.trim())) ||
    (typeof parsed.svgSrc === 'string' && Boolean(parsed.svgSrc.trim()))

  const rawTemplateObj = isPlainObject(parsed.template) ? parsed.template : undefined
  const rawTemplateKind = parsed.templateId ?? rawTemplateObj?.kind

  let svgSrc = ''
  let baseSize: [number, number] = [96, 96]
  let ports: CustomSymbolPort[] = []
  let templateSpec: SymbolTemplateSpec | undefined

  if (!hasRawSvg && rawTemplateKind !== undefined) {
    // 模式 ①：基于 8 种工业模板底板生成
    if (!isTemplateKind(rawTemplateKind)) {
      errors.push({
        block: 'dx-symbol',
        index: blockIndex,
        field: 'templateId',
        code: 'INVALID_TEMPLATE_KIND',
        message: `dx-symbol #${blockIndex + 1} 的 templateId「${String(rawTemplateKind)}」无效，仅允许 rect/circle/meter/valve/pump/breaker/transformer/busblock`
      })
      return null
    }

    const kindMeta =
      SYMBOL_TEMPLATE_KINDS.find(m => m.kind === rawTemplateKind) ?? SYMBOL_TEMPLATE_KINDS[0]
    const resolvedSize = resolveTemplateSize(
      parsed.size ?? parsed.baseSize,
      kindMeta.defaultSize
    )
    if (!resolvedSize) {
      errors.push({
        block: 'dx-symbol',
        index: blockIndex,
        field: 'size',
        code: 'INVALID_BASE_SIZE',
        message: `dx-symbol #${blockIndex + 1} 的尺寸参数无效，请使用 compact/standard/wide 或宽高二元组`
      })
      return null
    }
    baseSize = [
      clampTemplateDimension(resolvedSize[0]),
      clampTemplateDimension(resolvedSize[1])
    ]

    const colorId = typeof parsed.colorId === 'string' ? parsed.colorId.trim().toLowerCase() : ''
    const matchedColorPreset = SYMBOL_COLOR_PRESETS.find(c => c.id === colorId)
    const rawStroke =
      typeof parsed.strokeColor === 'string'
        ? parsed.strokeColor.trim()
        : typeof rawTemplateObj?.strokeColor === 'string'
          ? rawTemplateObj.strokeColor.trim()
          : matchedColorPreset?.strokeColor ?? SYMBOL_COLOR_PRESETS[0].strokeColor
    const rawFill =
      typeof parsed.fillColor === 'string'
        ? parsed.fillColor.trim()
        : typeof rawTemplateObj?.fillColor === 'string'
          ? rawTemplateObj.fillColor.trim()
          : matchedColorPreset?.fillColor ?? DEFAULT_TEMPLATE_SURFACE_COLOR

    if (!HEX6_COLOR_RE.test(rawStroke)) {
      errors.push({
        block: 'dx-symbol',
        index: blockIndex,
        field: 'strokeColor',
        code: 'INVALID_TEMPLATE_COLOR',
        message: `dx-symbol #${blockIndex + 1} 的描边颜色「${rawStroke}」必须为 6 位十六进制颜色`
      })
      return null
    }
    if (rawFill !== 'none' && !HEX6_COLOR_RE.test(rawFill)) {
      errors.push({
        block: 'dx-symbol',
        index: blockIndex,
        field: 'fillColor',
        code: 'INVALID_TEMPLATE_COLOR',
        message: `dx-symbol #${blockIndex + 1} 的填充颜色「${rawFill}」必须为 none 或 6 位十六进制颜色`
      })
      return null
    }

    const rawLabel =
      typeof parsed.label === 'string'
        ? parsed.label
        : typeof rawTemplateObj?.label === 'string'
          ? rawTemplateObj.label
          : name.slice(0, 8)
    const safeLabel = normalizeTemplateLabel(rawLabel)

    templateSpec = {
      kind: rawTemplateKind,
      ...(safeLabel ? { label: safeLabel } : {}),
      strokeColor: rawStroke,
      fillColor: rawFill
    }

    try {
      svgSrc = generateTemplateSvg(templateSpec, {
        width: baseSize[0],
        height: baseSize[1]
      })
    } catch (err) {
      errors.push({
        block: 'dx-symbol',
        index: blockIndex,
        field: 'templateId',
        code: 'TEMPLATE_BUILD_FAILED',
        message: `dx-symbol #${blockIndex + 1} 模板生成失败：${err instanceof Error ? err.message : '未知错误'}`
      })
      return null
    }

    if (parsed.ports !== undefined) {
      const explicitPorts = parseRawPortsForStaging(parsed.ports, baseSize, blockIndex, errors)
      if (!explicitPorts) return null
      ports = explicitPorts
    } else {
      const layoutPreset: PortLayoutPresetId = isPortLayoutPresetId(parsed.portLayout)
        ? parsed.portLayout
        : kindMeta.defaultPortLayout
      ports = applyPortLayoutPreset(
        [],
        generatePortLayoutPreset(layoutPreset),
        'replace',
        baseSize
      )
    }
  } else if (hasRawSvg) {
    // 模式 ②：自定义矢量 SVG 字符串 -> 强制过 sanitizeImportedSvg 净化（剥离 <script>/onload=/外链，归一 currentColor）
    let rawSvgText = ''
    if (typeof parsed.svg === 'string' && parsed.svg.trim()) {
      rawSvgText = parsed.svg.trim()
      if (rawSvgText.startsWith('data:image/svg+xml')) {
        const decoded = decodeSvgDataUri(rawSvgText)
        if (!decoded) {
          errors.push({
            block: 'dx-symbol',
            index: blockIndex,
            field: 'svg',
            code: 'INVALID_SVG_DATA_URI',
            message: `dx-symbol #${blockIndex + 1} 的 SVG Data URI 编码无效`
          })
          return null
        }
        rawSvgText = decoded
      }
    } else if (typeof parsed.svgSrc === 'string' && parsed.svgSrc.trim()) {
      const srcVal = parsed.svgSrc.trim()
      if (srcVal.startsWith('data:image/svg+xml')) {
        const decoded = decodeSvgDataUri(srcVal)
        if (!decoded) {
          errors.push({
            block: 'dx-symbol',
            index: blockIndex,
            field: 'svgSrc',
            code: 'INVALID_SVG_DATA_URI',
            message: `dx-symbol #${blockIndex + 1} 的 svgSrc Data URI 编码无效`
          })
          return null
        }
        rawSvgText = decoded
      } else {
        rawSvgText = srcVal
      }
    }

    try {
      const sanitized = sanitizeImportedSvg(rawSvgText, { adaptDualTheme: true })
      svgSrc = sanitized.svgSrc
      const explicitSize =
        parsed.baseSize !== undefined || parsed.size !== undefined
          ? resolveTemplateSize(parsed.baseSize ?? parsed.size, 'standard')
          : null
      baseSize = explicitSize ?? sanitized.baseSize

      if (parsed.ports !== undefined) {
        const explicitPorts = parseRawPortsForStaging(parsed.ports, baseSize, blockIndex, errors)
        if (!explicitPorts) return null
        ports = explicitPorts
      } else if (sanitized.extractedPorts.length > 0) {
        ports = sanitized.extractedPorts
      } else {
        ports = generatePortLayoutPreset('tb2')
      }
    } catch (err) {
      const msg =
        err instanceof ImportDiagnosticError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'SVG 净化未通过'
      errors.push({
        block: 'dx-symbol',
        index: blockIndex,
        field: 'svg',
        code: 'SVG_SANITIZE_FAILED',
        message: `dx-symbol #${blockIndex + 1}（「${name}」）SVG 校验失败：${msg}`
      })
      return null
    }
  } else {
    errors.push({
      block: 'dx-symbol',
      index: blockIndex,
      field: '$',
      code: 'MISSING_TEMPLATE_OR_SVG',
      message: `dx-symbol #${blockIndex + 1}（「${name}」）必须提供 templateId（8 种工业模板之一）或纯矢量 svg 字符串`
    })
    return null
  }

  // 双重安全门禁：checkImage() + validateCustomSymbolDef()
  try {
    checkImage(svgSrc)
  } catch (err) {
    errors.push({
      block: 'dx-symbol',
      index: blockIndex,
      field: 'svgSrc',
      code: 'UNSAFE_SVG',
      message: `dx-symbol #${blockIndex + 1}（「${name}」）未通过图像安全沙箱：${err instanceof Error ? err.message : '非法 SVG'}`
    })
    return null
  }

  const candidate: CustomSymbolDef = {
    id: symbolId,
    name,
    category,
    keywords,
    baseSize,
    svgSrc,
    ports,
    ...(templateSpec ? { template: templateSpec } : {}),
    updatedAt: Date.now()
  }

  const collector = new DiagnosticCollector()
  const validated = validateCustomSymbolDef(candidate, collector, `symbol[${blockIndex}]`)
  if (!validated) {
    for (const issue of collector.issues) {
      errors.push({
        block: 'dx-symbol',
        index: blockIndex,
        field: issue.path,
        code: issue.code,
        message: `dx-symbol #${blockIndex + 1}（「${name}」）：${issue.message}`
      })
    }
    return null
  }

  usedIds.add(validated.id)
  return validated
}

/**
 * 根据预演收集到的精确行号/字段错误拼装 1 轮定向纠错提示词。
 */
export function buildRepairPrompt(
  _rawText: string,
  errors: readonly AiStageError[]
): string {
  if (!Array.isArray(errors) || errors.length === 0) return ''
  const bulletLines = errors.slice(0, 20).map((err, i) => {
    const locParts: string[] = [err.block]
    if (err.index !== undefined) locParts.push(`#${err.index + 1}`)
    if (err.line !== undefined) locParts.push(`第 ${err.line} 行`)
    if (err.field) locParts.push(`字段 ${err.field}`)
    return `${i + 1}. [${locParts.join(' · ')}] (${err.code}) ${err.message}`
  })

  return (
    `你上一次生成的组态代码块未通过编辑器沙箱校验，共发现以下 ${errors.length} 处问题：\n` +
    `${bulletLines.join('\n')}\n\n` +
    `请修正上述问题，重新输出完整、可直接编译的 \`\`\`dx-symbol（若有新自定义图元）与 \`\`\`dx-dsl 代码块（不要省略未报错的节点和连线）：`
  )
}

/**
 * 内存沙箱原子预演（0 localStorage 写入、0 画布改动）：
 * 1. 提取最多 5 个 dx-symbol 与 1 个 dx-dsl 代码块；
 * 2. 模板生成或 SVG 强净化 -> checkImage() -> validateCustomSymbolDef()；
 * 3. 联合 [...stagedSymbols, ...existingLibrarySymbols] 调用 compileDslToDrawing() 并二次过 normalizeDocument() 预检。
 */
export function stageAiArtifacts(
  rawText: string,
  project?: Project,
  existingLibrarySymbols: readonly CustomSymbolDef[] = [],
  options: StageAiArtifactsOptions = {}
): StageAiArtifactsResult {
  const extracted = extractAiBlocks(rawText)
  const errors: AiStageError[] = []
  const stagedSymbols: CustomSymbolDef[] = []

  const safeExisting = Array.isArray(existingLibrarySymbols) ? existingLibrarySymbols : []
  const usedIds = new Set<string>(safeExisting.map(s => s.id))

  for (let i = 0; i < extracted.symbolBlocks.length; i++) {
    const staged = stageSingleSymbolBlock(extracted.symbolBlocks[i], i, usedIds, errors)
    if (staged) {
      stagedSymbols.push(staged)
    }
  }

  if (extracted.symbolBlocks.length === 0 && extracted.dslBlock === null) {
    errors.push({
      block: 'protocol',
      code: 'NO_VALID_BLOCKS',
      message: '未在回复中识别到有效的 ```dx-dsl 或 ```dx-symbol 代码块，请确认已复制完整的 AI 代码块回复'
    })
  } else if (options.requireDsl && extracted.dslBlock === null) {
    errors.push({
      block: 'dx-dsl',
      line: 1,
      code: 'MISSING_DSL_BLOCK',
      message: '回复中缺少 ```dx-dsl 拓扑接线代码块，请补充完整的 dx-dsl 代码块'
    })
  }

  let stagedDrawing: Drawing | null = null
  const dslSource = extracted.dslBlock ?? ''
  let nodeCount = 0
  let busCount = 0
  let deviceCount = 0
  let edgeCount = 0
  let tieCount = 0
  let pageName = project?.name || 'AI 生成图纸'

  if (extracted.dslBlock !== null) {
    const combinedSymbols: CustomSymbolDef[] = [...stagedSymbols, ...safeExisting]
    const sandboxProject = project
      ? (JSON.parse(JSON.stringify(project)) as Project)
      : emptyProject('AI 生成图纸')

    const compiled = compileDslToDrawing(extracted.dslBlock, sandboxProject, {
      customSymbols: combinedSymbols,
      validateDrawing: normalizeDocument
    })

    if (!compiled.ok) {
      for (const issue of compiled.issues) {
        errors.push({
          block: 'dx-dsl',
          line: issue.line,
          code: issue.code,
          message: issue.message
        })
      }
    } else {
      try {
        stagedDrawing = normalizeDocument(compiled.drawing)
        pageName = compiled.pageName
        busCount = compiled.ast.buses.length
        deviceCount = compiled.ast.devices.length
        nodeCount = compiled.ast.declarations.length
        edgeCount = compiled.ast.edges.length
        tieCount = compiled.ast.ties.length
      } catch (err) {
        const msg =
          err instanceof ImportDiagnosticError
            ? err.message
            : err instanceof Error
              ? err.message
              : '图纸文档归一化预检未通过'
        errors.push({
          block: 'dx-dsl',
          line: 1,
          code: 'DOCUMENT_NORMALIZE_FAILED',
          message: msg
        })
        stagedDrawing = null
      }
    }
  }

  const ok =
    errors.length === 0 &&
    (stagedDrawing !== null || (!options.requireDsl && stagedSymbols.length > 0))

  // 原子性保证：只要存在任何错误，绝不暴露半成品 stagedDrawing
  const finalDrawing = ok ? stagedDrawing : null
  const repairPrompt = errors.length > 0 ? buildRepairPrompt(rawText, errors) : ''

  return {
    ok,
    stagedSymbols,
    stagedDrawing: finalDrawing,
    dslSource,
    summary: {
      newSymbolCount: stagedSymbols.length,
      nodeCount,
      busCount,
      deviceCount,
      edgeCount,
      tieCount,
      pageName,
      truncatedInput: extracted.truncated
    },
    errors,
    repairPrompt
  }
}

export type DirectAiChatCallback = (
  messages: readonly AiChatMessage[],
  meta: { attempt: number; isRepair: boolean; signal?: AbortSignal }
) => Promise<AiChatResult | string>

export type DirectAiStatusPhase = 'generating' | 'repairing'

export type RunDirectAiGenerationOptions = {
  userAsk: string
  project?: Project
  existingLibrarySymbols?: readonly CustomSymbolDef[]
  currentCanvasDsl?: string
  pageName?: string
  setOfMarkMappingText?: string
  visionImageDataUrl?: string
  requireDsl?: boolean
  signal?: AbortSignal
  /** 状态阶段变化回调（首轮请求 generating / 自动纠错重试 repairing） */
  onStatusChange?: (
    phase: DirectAiStatusPhase,
    detail: { attempt: number; errors?: readonly AiStageError[] }
  ) => void
  /** 直连 OpenAI 兼容端点参数（未传 callChat Mock 时使用） */
  clientConfig?: Omit<AiChatRequestOptions, 'messages' | 'signal'>
  /** 可选自定义/测试注入的模型调用回调 */
  callChat?: DirectAiChatCallback
}

export type RunDirectAiGenerationResult = {
  ok: boolean
  attempts: number
  autoRepaired: boolean
  rawText: string
  rawResponses: string[]
  stageResult: StageAiArtifactsResult | null
  clientError?: Extract<AiChatResult, { ok: false }>
}

async function invokeChatStep(
  messages: readonly AiChatMessage[],
  meta: { attempt: number; isRepair: boolean; signal?: AbortSignal },
  options: RunDirectAiGenerationOptions
): Promise<AiChatResult> {
  if (typeof options.callChat === 'function') {
    const res = await options.callChat(messages, meta)
    if (typeof res === 'string') {
      return { ok: true, content: res, model: 'mock' }
    }
    return res
  }
  if (!options.clientConfig) {
    return {
      ok: false,
      code: 'INVALID_BASE_URL',
      message: '未配置直连 AI 服务参数，请先填写接口设置或改用「复制提示词」模式',
      canFallbackToCopyPrompt: true
    }
  }
  return callOpenAiCompatibleChat({
    ...options.clientConfig,
    messages,
    signal: meta.signal
  })
}

/**
 * 直连生成编排：首轮生成 -> 内存沙箱校验 -> 若语法/Schema 报错则自动附带行号/字段错误重试自修最多 1 次（总调用次数严格 <= 2）。
 */
export async function runDirectAiGeneration(
  options: RunDirectAiGenerationOptions
): Promise<RunDirectAiGenerationResult> {
  const existingSymbols = options.existingLibrarySymbols ?? []
  const systemPrompt = buildAiSystemPrompt({
    customSymbols: existingSymbols,
    currentCanvasDsl: options.currentCanvasDsl,
    pageName: options.pageName,
    setOfMarkMappingText: options.setOfMarkMappingText
  })

  const firstUserContent: AiChatMessage['content'] = options.visionImageDataUrl
    ? [
        { type: 'text', text: options.userAsk.trim() },
        { type: 'image_url', image_url: { url: options.visionImageDataUrl } }
      ]
    : options.userAsk.trim()

  const messages: AiChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: firstUserContent }
  ]

  const rawResponses: string[] = []
  const requireDsl = options.requireDsl ?? true

  // 第 1 次请求
  options.onStatusChange?.('generating', { attempt: 1 })
  const firstChat = await invokeChatStep(
    messages,
    { attempt: 1, isRepair: false, signal: options.signal },
    options
  )
  if (!firstChat.ok) {
    return {
      ok: false,
      attempts: 1,
      autoRepaired: false,
      rawText: '',
      rawResponses,
      stageResult: null,
      clientError: firstChat
    }
  }

  rawResponses.push(firstChat.content)
  const firstStage = stageAiArtifacts(firstChat.content, options.project, existingSymbols, {
    requireDsl
  })
  if (firstStage.ok) {
    return {
      ok: true,
      attempts: 1,
      autoRepaired: false,
      rawText: firstChat.content,
      rawResponses,
      stageResult: firstStage
    }
  }

  // 严格最多自动自修 MAX_AUTO_REPAIR (1) 次（总请求次数 <= 2）
  let lastStage = firstStage
  let lastRaw = firstChat.content

  for (let repairRound = 1; repairRound <= MAX_AUTO_REPAIR; repairRound++) {
    if (options.signal?.aborted) break

    options.onStatusChange?.('repairing', {
      attempt: 1 + repairRound,
      errors: lastStage.errors
    })
    const repairPrompt =
      lastStage.repairPrompt || buildRepairPrompt(lastRaw, lastStage.errors)
    messages.push(
      { role: 'assistant', content: lastRaw },
      { role: 'user', content: repairPrompt }
    )

    const repairChat = await invokeChatStep(
      messages,
      { attempt: 1 + repairRound, isRepair: true, signal: options.signal },
      options
    )
    if (!repairChat.ok) {
      return {
        ok: false,
        attempts: 1 + repairRound,
        autoRepaired: false,
        rawText: lastRaw,
        rawResponses,
        stageResult: lastStage,
        clientError: repairChat
      }
    }

    rawResponses.push(repairChat.content)
    lastRaw = repairChat.content
    lastStage = stageAiArtifacts(repairChat.content, options.project, existingSymbols, {
      requireDsl
    })
    if (lastStage.ok) {
      return {
        ok: true,
        attempts: 1 + repairRound,
        autoRepaired: true,
        rawText: lastRaw,
        rawResponses,
        stageResult: lastStage
      }
    }
  }

  return {
    ok: false,
    attempts: rawResponses.length,
    autoRepaired: false,
    rawText: lastRaw,
    rawResponses,
    stageResult: lastStage
  }
}
