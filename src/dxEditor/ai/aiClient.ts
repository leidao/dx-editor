import type { StorageLike } from '@/dxEditor/customSymbol/store'

export const AI_SETTINGS_STORAGE_KEY = 'dx-editor-ai-settings-v1' as const
export const DEFAULT_AI_TIMEOUT_MS = 30_000

export type AiProviderId = 'zhipu' | 'siliconflow' | 'gemini' | 'ollama' | 'custom'

export type AiProviderPreset = {
  readonly id: AiProviderId
  readonly name: string
  readonly badge: string
  readonly defaultBaseUrl: string
  readonly defaultModel: string
  readonly requiresApiKey: boolean
  readonly keyGuideUrl?: string
  readonly description: string
}

export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = Object.freeze([
  Object.freeze({
    id: 'zhipu',
    name: '智谱 GLM-4-Flash',
    badge: '国内免费直连',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    requiresApiKey: true,
    keyGuideUrl: 'https://open.bigmodel.cn',
    description: '智谱开放平台永久免费模型 glm-4-flash（视觉多模态可填 glm-4v-flash），支持浏览器跨域直连。'
  }),
  Object.freeze({
    id: 'siliconflow',
    name: '硅基流动 Free',
    badge: '开源模型免费层',
    defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    requiresApiKey: true,
    keyGuideUrl: 'https://cloud.siliconflow.cn',
    description: '硅基流动免费推理层（Qwen2.5-7B-Instruct 等），支持浏览器直连。'
  }),
  Object.freeze({
    id: 'gemini',
    name: 'Google Gemini Free',
    badge: 'OpenAI 兼容层',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    requiresApiKey: true,
    keyGuideUrl: 'https://aistudio.google.com',
    description: 'Google AI Studio 免费层级 OpenAI 兼容端点。'
  }),
  Object.freeze({
    id: 'ollama',
    name: '本地 Ollama',
    badge: '离线免 Key',
    defaultBaseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresApiKey: false,
    description: '本机离线推理免填 Key（启动前需设环境变量 OLLAMA_ORIGINS="*"）。'
  }),
  Object.freeze({
    id: 'custom',
    name: '自定义 OpenAI 兼容端点',
    badge: '自带接口',
    defaultBaseUrl: '',
    defaultModel: '',
    requiresApiKey: false,
    description: '接入任意支持浏览器 CORS 的 HTTPS OpenAI 兼容 /chat/completions 接口。'
  })
])

const PRESET_BY_ID = new Map<AiProviderId, AiProviderPreset>(
  AI_PROVIDER_PRESETS.map(p => [p.id, p])
)

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === 'string' && PRESET_BY_ID.has(value as AiProviderId)
}

export function getAiProviderPreset(id: AiProviderId): AiProviderPreset {
  return PRESET_BY_ID.get(id) ?? PRESET_BY_ID.get('zhipu')!
}

export type ValidateAiBaseUrlResult =
  | {
      ok: true
      normalizedUrl: string
      isLocalLoopback: boolean
    }
  | {
      ok: false
      code:
        | 'EMPTY_URL'
        | 'CONTROL_CHARS'
        | 'INVALID_URL'
        | 'CREDENTIALS_FORBIDDEN'
        | 'ANCHOR_FORBIDDEN'
        | 'UNSAFE_PROTOCOL'
        | 'PRIVATE_OR_INVALID_HOST'
      message: string
    }

function hasControlCharacters(raw: string): boolean {
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      return true
    }
  }
  return false
}

function isPrivateOrReservedIpv4(hostname: string): boolean {
  const parts = hostname.split('.')
  if (parts.length !== 4) return false
  const octets: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false
    const n = Number(part)
    if (!Number.isInteger(n) || n < 0 || n > 255) return true
    octets.push(n)
  }
  const [a, b] = octets
  if (a === 0) return true // 0.0.0.0/8
  if (a === 10) return true // 10.0.0.0/8
  if (a === 127) return true // 127.0.0.0/8
  if (a === 169 && b === 254) return true // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
  if (a === 192 && b === 168) return true // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10
  if (a >= 224) return true // Multicast & reserved
  return false
}

function isValidPublicDomainOrIpForHttps(hostname: string): boolean {
  if (!hostname) return false
  const lower = hostname.toLowerCase()
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return false
  }
  // 拦截 IPv6 字面量（含 [::1]、[::]、[fe80::] 等非公开域名）
  if (lower.startsWith('[') || lower.includes(':')) {
    return false
  }
  // 检查是否为 IPv4 地址
  if (/^\d+(?:\.\d+){3}$/.test(lower)) {
    return !isPrivateOrReservedIpv4(lower)
  }
  // 常规域名：必须含至少一个点，且每段为合法 DNS 标签（拒绝纯数字顶级域伪装的十进制 IP）
  if (!lower.includes('.') || lower.startsWith('.') || lower.endsWith('.')) {
    return false
  }
  const labels = lower.split('.')
  if (labels.some(l => !l || l.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(l))) {
    return false
  }
  const tld = labels[labels.length - 1]
  if (/^\d+$/.test(tld)) {
    return false
  }
  return true
}

/**
 * AI 接口 BaseURL 硬安全校验：
 * - 拒绝控制字符、username/password 凭据及 # 锚点；
 * - 仅允许公网合法域名的 https:（拦截私网/保留 IP 段与 [::1]/0.0.0.0），
 *   或本机回环 http://localhost(:port) / http://127.0.0.1(:port)。
 */
export function validateAiBaseUrl(rawUrl: string): ValidateAiBaseUrlResult {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return {
      ok: false,
      code: 'EMPTY_URL',
      message: '请填写有效的 AI 接口 BaseURL'
    }
  }
  if (hasControlCharacters(rawUrl)) {
    return {
      ok: false,
      code: 'CONTROL_CHARS',
      message: '接口地址不能包含换行或控制字符'
    }
  }
  const trimmed = rawUrl.trim()
  if (trimmed.length > 1024) {
    return {
      ok: false,
      code: 'INVALID_URL',
      message: '接口地址长度超出安全限制'
    }
  }
  if (trimmed.includes('#')) {
    return {
      ok: false,
      code: 'ANCHOR_FORBIDDEN',
      message: '接口地址不允许包含 # 锚点片段'
    }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      ok: false,
      code: 'INVALID_URL',
      message: '接口地址格式无效，请填写完整的 https://... 或 http://localhost:11434/v1'
    }
  }

  if (parsed.username || parsed.password || /^https?:\/\/[^/?#]*@/i.test(trimmed)) {
    return {
      ok: false,
      code: 'CREDENTIALS_FORBIDDEN',
      message: '安全限制：接口地址中禁止内嵌用户名或密码'
    }
  }

  if (parsed.hash) {
    return {
      ok: false,
      code: 'ANCHOR_FORBIDDEN',
      message: '接口地址不允许包含 # 锚点片段'
    }
  }

  if (parsed.search) {
    return {
      ok: false,
      code: 'INVALID_URL',
      message: 'BaseURL 请填写不含查询参数的基础路径（如 https://api.example.com/v1）'
    }
  }

  const protocol = parsed.protocol.toLowerCase()
  const hostname = parsed.hostname.toLowerCase()

  if (protocol === 'http:') {
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
      return {
        ok: false,
        code: 'PRIVATE_OR_INVALID_HOST',
        message: '明文 http:// 仅允许本机回环地址 localhost 或 127.0.0.1，远程接口必须使用 https://'
      }
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '')
    return {
      ok: true,
      normalizedUrl: `${parsed.origin}${cleanPath}`,
      isLocalLoopback: true
    }
  }

  if (protocol !== 'https:') {
    return {
      ok: false,
      code: 'UNSAFE_PROTOCOL',
      message: `不支持的协议「${protocol}」，仅允许 https:// 或本机 http://localhost`
    }
  }

  if (!isValidPublicDomainOrIpForHttps(hostname)) {
    return {
      ok: false,
      code: 'PRIVATE_OR_INVALID_HOST',
      message: '安全限制：https 接口禁止指向局域网私网 IP、保留地址或非合法域名'
    }
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  return {
    ok: true,
    normalizedUrl: `${parsed.origin}${cleanPath}`,
    isLocalLoopback: false
  }
}

export type AiProviderSlotConfig = {
  baseUrl: string
  model: string
  apiKey: string
}

export type AiSettingsSnapshot = {
  activeProviderId: AiProviderId
  sessionOnly: boolean
  slots: Record<AiProviderId, AiProviderSlotConfig>
}

export type ActiveAiProviderConfig = AiProviderSlotConfig & {
  providerId: AiProviderId
  preset: AiProviderPreset
  sessionOnly: boolean
}

// 内存态会话级 Key 槽位（按 storage 实例隔离，默认全局浏览器 localStorage 对应 defaultSessionBucket）
const defaultSessionKeyBucket = new Map<AiProviderId, string>()
const storageSessionBuckets = new WeakMap<object, Map<AiProviderId, string>>()
let defaultMemorySessionOnly = false
const storageSessionOnlyFlags = new WeakMap<object, boolean>()

const settingsListeners = new Set<() => void>()

function notifySettingsListeners(): void {
  for (const fn of settingsListeners) fn()
}

export function subscribeAiSettings(listener: () => void): () => void {
  settingsListeners.add(listener)
  return () => {
    settingsListeners.delete(listener)
  }
}

function resolveStorage(explicit?: StorageLike): StorageLike | null {
  if (explicit) return explicit
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    // 忽略隐私沙箱读取异常
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
  } catch {
    // 忽略异常
  }
  return null
}

function getSessionBucket(explicit?: StorageLike): Map<AiProviderId, string> {
  if (!explicit) return defaultSessionKeyBucket
  let bucket = storageSessionBuckets.get(explicit)
  if (!bucket) {
    bucket = new Map<AiProviderId, string>()
    storageSessionBuckets.set(explicit, bucket)
  }
  return bucket
}

function getMemorySessionOnly(explicit?: StorageLike): boolean {
  if (!explicit) return defaultMemorySessionOnly
  return storageSessionOnlyFlags.get(explicit) ?? false
}

function setMemorySessionOnly(value: boolean, explicit?: StorageLike): void {
  if (!explicit) {
    defaultMemorySessionOnly = value
    return
  }
  storageSessionOnlyFlags.set(explicit, value)
}

function buildDefaultSlots(): Record<AiProviderId, AiProviderSlotConfig> {
  return {
    zhipu: {
      baseUrl: getAiProviderPreset('zhipu').defaultBaseUrl,
      model: getAiProviderPreset('zhipu').defaultModel,
      apiKey: ''
    },
    siliconflow: {
      baseUrl: getAiProviderPreset('siliconflow').defaultBaseUrl,
      model: getAiProviderPreset('siliconflow').defaultModel,
      apiKey: ''
    },
    gemini: {
      baseUrl: getAiProviderPreset('gemini').defaultBaseUrl,
      model: getAiProviderPreset('gemini').defaultModel,
      apiKey: ''
    },
    ollama: {
      baseUrl: getAiProviderPreset('ollama').defaultBaseUrl,
      model: getAiProviderPreset('ollama').defaultModel,
      apiKey: ''
    },
    custom: {
      baseUrl: '',
      model: '',
      apiKey: ''
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
}

function sanitizeStoredString(value: unknown, maxLen = 512): string {
  if (typeof value !== 'string') return ''
  if (hasControlCharacters(value)) return ''
  return value.trim().slice(0, maxLen)
}

/**
 * 读取分槽隔离的 AI 助手设置（独立存储键 `dx-editor-ai-settings-v1`，绝不跨 provider 串 Key，绝不写入工程 JSON）。
 */
export function loadAiSettings(explicitStorage?: StorageLike): AiSettingsSnapshot {
  const storage = resolveStorage(explicitStorage)
  const slots = buildDefaultSlots()
  let activeProviderId: AiProviderId = 'zhipu'
  let sessionOnly = getMemorySessionOnly(explicitStorage)

  if (storage) {
    try {
      const raw = storage.getItem(AI_SETTINGS_STORAGE_KEY)
      if (typeof raw === 'string' && raw.trim()) {
        const parsed = JSON.parse(raw)
        if (isPlainObject(parsed)) {
          if (isAiProviderId(parsed.activeProviderId)) {
            activeProviderId = parsed.activeProviderId
          }
          if (typeof parsed.sessionOnly === 'boolean') {
            sessionOnly = parsed.sessionOnly
            setMemorySessionOnly(sessionOnly, explicitStorage)
          }
          if (isPlainObject(parsed.slots)) {
            for (const preset of AI_PROVIDER_PRESETS) {
              const pid = preset.id
              const rawSlot = parsed.slots[pid]
              if (!isPlainObject(rawSlot)) continue
              const baseUrl = sanitizeStoredString(rawSlot.baseUrl, 512)
              const model = sanitizeStoredString(rawSlot.model, 128)
              const apiKey = sanitizeStoredString(rawSlot.apiKey, 512)
              slots[pid] = {
                baseUrl: pid === 'custom' ? baseUrl : baseUrl || preset.defaultBaseUrl,
                model: pid === 'custom' ? model : model || preset.defaultModel,
                apiKey: sessionOnly ? '' : apiKey
              }
            }
          }
        }
      }
    } catch {
      // 本地配置损坏时静默回退干净默认值
    }
  }

  // 若开启了仅本次会话内存态，或内存桶中有当次保存的会话 Key，仅合并到对应 provider 自己的槽位
  const sessionBucket = getSessionBucket(explicitStorage)
  if (sessionOnly) {
    for (const preset of AI_PROVIDER_PRESETS) {
      slots[preset.id].apiKey = sessionBucket.get(preset.id) ?? ''
    }
  }

  return {
    activeProviderId,
    sessionOnly,
    slots
  }
}

function persistAiSettings(snapshot: AiSettingsSnapshot, explicitStorage?: StorageLike): AiSettingsSnapshot {
  const storage = resolveStorage(explicitStorage)
  const sessionBucket = getSessionBucket(explicitStorage)
  setMemorySessionOnly(snapshot.sessionOnly, explicitStorage)

  const diskSlots = buildDefaultSlots()
  for (const preset of AI_PROVIDER_PRESETS) {
    const pid = preset.id
    const src = snapshot.slots[pid]
    if (snapshot.sessionOnly) {
      if (src.apiKey) sessionBucket.set(pid, src.apiKey)
      else sessionBucket.delete(pid)
    } else {
      sessionBucket.delete(pid)
    }
    diskSlots[pid] = {
      baseUrl: src.baseUrl,
      model: src.model,
      // sessionOnly 开启时落盘 JSON 中 apiKey 恒为空串，密钥只留内存
      apiKey: snapshot.sessionOnly ? '' : src.apiKey
    }
  }

  if (storage) {
    try {
      storage.setItem(
        AI_SETTINGS_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          activeProviderId: snapshot.activeProviderId,
          sessionOnly: snapshot.sessionOnly,
          slots: diskSlots
        })
      )
    } catch {
      // 忽略受限存储写入失败
    }
  }

  notifySettingsListeners()
  return loadAiSettings(explicitStorage)
}

/**
 * 切换当前激活的 AI 服务商：严格按 providerId 读取各自独立槽位，绝不把其他预设的 Key 或 BaseURL 带过去。
 */
export function setActiveAiProvider(
  providerId: AiProviderId,
  explicitStorage?: StorageLike
): AiSettingsSnapshot {
  if (!isAiProviderId(providerId)) {
    throw new Error(`不支持的 AI 服务商标识：${String(providerId)}`)
  }
  const current = loadAiSettings(explicitStorage)
  return persistAiSettings(
    {
      ...current,
      activeProviderId: providerId
    },
    explicitStorage
  )
}

/**
 * 更新指定 providerId 独立槽位的 BaseURL / Model / API Key。
 */
export function updateAiProviderSlot(
  providerId: AiProviderId,
  patch: Partial<AiProviderSlotConfig>,
  explicitStorage?: StorageLike
): AiSettingsSnapshot {
  if (!isAiProviderId(providerId)) {
    throw new Error(`不支持的 AI 服务商标识：${String(providerId)}`)
  }
  const current = loadAiSettings(explicitStorage)
  const prevSlot = current.slots[providerId]
  const nextSlot: AiProviderSlotConfig = {
    baseUrl:
      patch.baseUrl !== undefined
        ? sanitizeStoredString(patch.baseUrl, 512)
        : prevSlot.baseUrl,
    model:
      patch.model !== undefined
        ? sanitizeStoredString(patch.model, 128)
        : prevSlot.model,
    apiKey:
      patch.apiKey !== undefined
        ? sanitizeStoredString(patch.apiKey, 512)
        : prevSlot.apiKey
  }
  return persistAiSettings(
    {
      ...current,
      slots: {
        ...current.slots,
        [providerId]: nextSlot
      }
    },
    explicitStorage
  )
}

/**
 * 切换「仅本次会话保留 Key（内存态）」开关：开启后立即擦除 localStorage 中已落盘的所有 Key，仅在当前内存中保留。
 */
export function setAiSessionOnly(
  sessionOnly: boolean,
  explicitStorage?: StorageLike
): AiSettingsSnapshot {
  const current = loadAiSettings(explicitStorage)
  return persistAiSettings(
    {
      ...current,
      sessionOnly: Boolean(sessionOnly)
    },
    explicitStorage
  )
}

/**
 * 一键清空所有服务商槽位的 API Key（同时清除内存态与 localStorage）。
 */
export function clearAllAiApiKeys(explicitStorage?: StorageLike): AiSettingsSnapshot {
  const current = loadAiSettings(explicitStorage)
  getSessionBucket(explicitStorage).clear()
  const clearedSlots = buildDefaultSlots()
  for (const preset of AI_PROVIDER_PRESETS) {
    const pid = preset.id
    clearedSlots[pid] = {
      baseUrl: current.slots[pid].baseUrl,
      model: current.slots[pid].model,
      apiKey: ''
    }
  }
  return persistAiSettings(
    {
      ...current,
      slots: clearedSlots
    },
    explicitStorage
  )
}

/**
 * 彻底重置 AI 助手本地设置并移除 localStorage 键。
 */
export function resetAiSettings(explicitStorage?: StorageLike): AiSettingsSnapshot {
  const storage = resolveStorage(explicitStorage)
  getSessionBucket(explicitStorage).clear()
  setMemorySessionOnly(false, explicitStorage)
  if (storage) {
    try {
      if (typeof storage.removeItem === 'function') {
        storage.removeItem(AI_SETTINGS_STORAGE_KEY)
      } else {
        storage.setItem(AI_SETTINGS_STORAGE_KEY, '')
      }
    } catch {
      // 忽略异常
    }
  }
  notifySettingsListeners()
  return loadAiSettings(explicitStorage)
}

export function getActiveAiProviderConfig(explicitStorage?: StorageLike): ActiveAiProviderConfig {
  const settings = loadAiSettings(explicitStorage)
  const providerId = settings.activeProviderId
  const preset = getAiProviderPreset(providerId)
  const slot = settings.slots[providerId]
  return {
    providerId,
    preset,
    baseUrl: slot.baseUrl,
    model: slot.model,
    apiKey: slot.apiKey,
    sessionOnly: settings.sessionOnly
  }
}

export type AiChatContentPart =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image_url'; readonly image_url: { readonly url: string } }

export type AiChatMessageContent = string | readonly AiChatContentPart[]

export type AiChatMessage = {
  role: 'system' | 'user' | 'assistant'
  content: AiChatMessageContent
}

export function hasMultimodalImagePayload(messages: readonly AiChatMessage[]): boolean {
  for (let i = 0; i < messages.length; i++) {
    const content = messages[i]?.content
    if (!Array.isArray(content)) continue
    for (let j = 0; j < content.length; j++) {
      if (content[j]?.type === 'image_url') return true
    }
  }
  return false
}

export type AiChatRequestOptions = {
  providerId?: AiProviderId
  baseUrl: string
  apiKey?: string
  model: string
  messages: readonly AiChatMessage[]
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

export type AiClientErrorCode =
  | 'INVALID_BASE_URL'
  | 'MISSING_MODEL'
  | 'MISSING_API_KEY'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'VISION_NOT_SUPPORTED'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'OLLAMA_CORS_OR_OFFLINE'
  | 'NETWORK_OR_CORS'
  | 'UPSTREAM_ERROR'
  | 'EMPTY_RESPONSE'

export type AiChatResult =
  | {
      ok: true
      content: string
      model: string
      usage?: {
        promptTokens?: number
        completionTokens?: number
        totalTokens?: number
      }
    }
  | {
      ok: false
      code: AiClientErrorCode
      status?: number
      message: string
      canFallbackToCopyPrompt: boolean
    }

function extractMessageContent(rawContent: unknown): string {
  if (typeof rawContent === 'string') return rawContent
  if (Array.isArray(rawContent)) {
    return rawContent
      .map(part => {
        if (typeof part === 'string') return part
        if (isPlainObject(part) && typeof part.text === 'string') return part.text
        return ''
      })
      .join('')
  }
  return ''
}

function extractUpstreamErrorText(payload: unknown): string {
  if (!isPlainObject(payload)) return ''
  if (isPlainObject(payload.error) && typeof payload.error.message === 'string') {
    return payload.error.message.trim().slice(0, 140)
  }
  if (typeof payload.message === 'string') {
    return payload.message.trim().slice(0, 140)
  }
  return ''
}

/**
 * 浏览器原生 OpenAI 兼容 `/chat/completions` 调用（零外部依赖，30s 超时 + 外部 AbortSignal 取消 + 中文诊断与复制提示词降级标记）。
 */
export async function callOpenAiCompatibleChat(
  options: AiChatRequestOptions
): Promise<AiChatResult> {
  const urlCheck = validateAiBaseUrl(options.baseUrl)
  if (!urlCheck.ok) {
    return {
      ok: false,
      code: 'INVALID_BASE_URL',
      message: urlCheck.message,
      canFallbackToCopyPrompt: true
    }
  }

  const model = typeof options.model === 'string' ? options.model.trim() : ''
  if (!model || hasControlCharacters(model)) {
    return {
      ok: false,
      code: 'MISSING_MODEL',
      message: '请填写有效的模型名称（例如 glm-4-flash 或 qwen2.5:7b）',
      canFallbackToCopyPrompt: true
    }
  }

  const apiKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : ''
  if (options.providerId) {
    const preset = getAiProviderPreset(options.providerId)
    if (preset.requiresApiKey && !apiKey) {
      return {
        ok: false,
        code: 'MISSING_API_KEY',
        message: `请先填写「${preset.name}」的免费 API Key，或切换到「复制提示词」模式免 Key 生成`,
        canFallbackToCopyPrompt: true
      }
    }
  }

  if (options.signal?.aborted) {
    return {
      ok: false,
      code: 'ABORTED',
      message: '已取消本次 AI 生成请求',
      canFallbackToCopyPrompt: false
    }
  }

  const fetchFn = options.fetchImpl ?? globalThis.fetch
  if (typeof fetchFn !== 'function') {
    return {
      ok: false,
      code: 'NETWORK_OR_CORS',
      message: '当前运行环境不支持原生 fetch 网络请求，请使用「复制提示词」模式',
      canFallbackToCopyPrompt: true
    }
  }

  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_AI_TIMEOUT_MS

  const controller = new AbortController()
  let timedOut = false
  let userAborted = false

  const onExternalAbort = () => {
    userAborted = true
    controller.abort()
  }
  options.signal?.addEventListener('abort', onExternalAbort, { once: true })

  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }

  const endpoint = `${urlCheck.normalizedUrl}/chat/completions`
  const isOllamaLike =
    options.providerId === 'ollama' || urlCheck.isLocalLoopback
  const hasVisionImage = hasMultimodalImagePayload(options.messages)

  try {
    const serializedMessages = options.messages.map(m => ({
      role: m.role,
      content: Array.isArray(m.content)
        ? m.content.map(part =>
            part.type === 'image_url'
              ? { type: 'image_url' as const, image_url: { url: part.image_url.url } }
              : { type: 'text' as const, text: part.text }
          )
        : m.content
    }))

    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: serializedMessages,
        temperature: typeof options.temperature === 'number' ? options.temperature : 0.2,
        ...(typeof options.maxTokens === 'number' && options.maxTokens > 0
          ? { max_tokens: options.maxTokens }
          : {}),
        stream: false
      }),
      signal: controller.signal
    })

    if (!response.ok) {
      let bodyJson: unknown = null
      try {
        bodyJson = await response.json()
      } catch {
        // 忽略非 JSON 错误响应体
      }
      const upstreamHint = extractUpstreamErrorText(bodyJson)

      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          code: 'UNAUTHORIZED',
          status: response.status,
          message: `API Key 鉴权未通过或无该模型权限（HTTP ${response.status}）${upstreamHint ? `：${upstreamHint}` : ''}。请核对 Key，或改用「复制提示词」模式免 Key 生成`,
          canFallbackToCopyPrompt: true
        }
      }

      if (response.status === 429) {
        return {
          ok: false,
          code: 'RATE_LIMITED',
          status: 429,
          message: `请求过于频繁或当前免费额度已达上限（HTTP 429）${upstreamHint ? `：${upstreamHint}` : ''}。请稍后重试、切换其他免费预设，或改用「复制提示词」模式`,
          canFallbackToCopyPrompt: true
        }
      }

      const looksLikeVisionReject =
        hasVisionImage &&
        (response.status === 400 ||
          response.status === 404 ||
          response.status === 415 ||
          response.status === 422 ||
          /image|vision|multimodal|media|image_url|array|unmarshal|unsupported|not support/i.test(
            upstreamHint
          ))

      if (looksLikeVisionReject) {
        return {
          ok: false,
          code: 'VISION_NOT_SUPPORTED',
          status: response.status,
          message: `当前所选模型（${model}）不支持多模态图片输入（HTTP ${response.status}）${upstreamHint ? `：${upstreamHint}` : ''}。请改填视觉模型（如 gemini-2.5-flash / glm-4v-flash），或一键切回免 Key 模式`,
          canFallbackToCopyPrompt: true
        }
      }

      return {
        ok: false,
        code: 'UPSTREAM_ERROR',
        status: response.status,
        message: `AI 接口返回异常（HTTP ${response.status}）${upstreamHint ? `：${upstreamHint}` : ''}。可稍后重试或改用「复制提示词」模式`,
        canFallbackToCopyPrompt: true
      }
    }

    const data: unknown = await response.json()
    if (!isPlainObject(data) || !Array.isArray(data.choices) || data.choices.length === 0) {
      return {
        ok: false,
        code: 'EMPTY_RESPONSE',
        message: 'AI 接口未返回有效回复内容，请重试或改用「复制提示词」模式',
        canFallbackToCopyPrompt: true
      }
    }

    const firstChoice = data.choices[0]
    const msgObj = isPlainObject(firstChoice) && isPlainObject(firstChoice.message)
      ? firstChoice.message
      : null
    const content = msgObj ? extractMessageContent(msgObj.content).trim() : ''
    if (!content) {
      return {
        ok: false,
        code: 'EMPTY_RESPONSE',
        message: 'AI 回复内容为空，请补充更具体的图纸描述后重试',
        canFallbackToCopyPrompt: true
      }
    }

    const rawUsage = isPlainObject(data.usage) ? data.usage : undefined
    return {
      ok: true,
      content,
      model: typeof data.model === 'string' && data.model ? data.model : model,
      ...(rawUsage
        ? {
            usage: {
              ...(typeof rawUsage.prompt_tokens === 'number'
                ? { promptTokens: rawUsage.prompt_tokens }
                : {}),
              ...(typeof rawUsage.completion_tokens === 'number'
                ? { completionTokens: rawUsage.completion_tokens }
                : {}),
              ...(typeof rawUsage.total_tokens === 'number'
                ? { totalTokens: rawUsage.total_tokens }
                : {})
            }
          }
        : {})
    }
  } catch (error) {
    if (userAborted || options.signal?.aborted) {
      return {
        ok: false,
        code: 'ABORTED',
        message: '已取消本次 AI 生成请求',
        canFallbackToCopyPrompt: false
      }
    }
    if (timedOut) {
      return {
        ok: false,
        code: 'TIMEOUT',
        message: `AI 接口请求超过 ${Math.round(timeoutMs / 1000)} 秒未响应，已自动超时中止。建议重试或改用「复制提示词」模式`,
        canFallbackToCopyPrompt: true
      }
    }

    if (isOllamaLike) {
      return {
        ok: false,
        code: 'OLLAMA_CORS_OR_OFFLINE',
        message:
          '无法连接本地 Ollama：请确认本机已运行 ollama serve，并在启动前设置环境变量 OLLAMA_ORIGINS="*" 放行浏览器跨域访问；也可直接改用「复制提示词」模式',
        canFallbackToCopyPrompt: true
      }
    }

    const rawErrMsg = error instanceof Error ? error.message : String(error ?? '')
    const looksLikeFetchBlock = /failed to fetch|networkerror|load failed|cors|fetch/i.test(rawErrMsg)
    return {
      ok: false,
      code: 'NETWORK_OR_CORS',
      message: looksLikeFetchBlock
        ? '浏览器直连请求失败（可能被目标服务 CORS 跨域策略或本地网络拦截）。建议切换支持跨域直连的免费预设（智谱 / 硅基流动 / Gemini），或改用「复制提示词」模式粘贴到豆包/DeepSeek/Kimi'
        : `请求异常：${rawErrMsg.slice(0, 120)}。建议改用「复制提示词」模式`,
      canFallbackToCopyPrompt: true
    }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onExternalAbort)
  }
}
