import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

function createMemoryStorage() {
  const store = new Map()
  return {
    store,
    writes: 0,
    getItem(key) {
      return store.has(key) ? store.get(key) : null
    },
    setItem(key, value) {
      this.writes += 1
      store.set(key, String(value))
    },
    removeItem(key) {
      store.delete(key)
    }
  }
}

let server
let AI_PROVIDER_PRESETS,
  AI_SETTINGS_STORAGE_KEY,
  MAX_AUTO_REPAIR,
  buildAiSystemPrompt,
  buildCopyablePrompt,
  buildRepairPrompt,
  callOpenAiCompatibleChat,
  clearAllAiApiKeys,
  extractAiBlocks,
  getActiveAiProviderConfig,
  loadAiSettings,
  resetAiSettings,
  runDirectAiGeneration,
  setActiveAiProvider,
  setAiSessionOnly,
  stageAiArtifacts,
  updateAiProviderSlot,
  validateAiBaseUrl
let checkImage, normalizeDocument
let decodeSvgDataUri
let emptyProject
let commitLocalEditOpsToEditor, createDocStore

before(async () => {
  const mem = createMemoryStorage()
  globalThis.localStorage = mem
  globalThis.window = { localStorage: mem }
  globalThis.document = {
    documentElement: { dataset: {}, style: {} },
    createElement: () => ({
      getContext: () => ({
        font: '',
        textAlign: 'start',
        textBaseline: 'alphabetic',
        save() {},
        restore() {},
        measureText(str) {
          const width = Array.from(String(str ?? '')).length * 9
          return {
            width,
            actualBoundingBoxLeft: 0,
            actualBoundingBoxRight: width,
            actualBoundingBoxAscent: 10,
            actualBoundingBoxDescent: 3
          }
        }
      })
    })
  }

  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [
      {
        name: 'ignore-scss-in-ai-protocol-tests',
        enforce: 'pre',
        resolveId(id) {
          if (id.endsWith('.scss')) return `\0test-style:${id}.js`
        },
        load(id) {
          if (id.startsWith('\0test-style:')) return 'export default ""'
        }
      }
    ],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })

  ;({
    AI_PROVIDER_PRESETS,
    AI_SETTINGS_STORAGE_KEY,
    MAX_AUTO_REPAIR,
    buildAiSystemPrompt,
    buildCopyablePrompt,
    buildRepairPrompt,
    callOpenAiCompatibleChat,
    clearAllAiApiKeys,
    extractAiBlocks,
    getActiveAiProviderConfig,
    loadAiSettings,
    resetAiSettings,
    runDirectAiGeneration,
    setActiveAiProvider,
    setAiSessionOnly,
    stageAiArtifacts,
    updateAiProviderSlot,
    validateAiBaseUrl
  } = await server.ssrLoadModule('/src/dxEditor/ai/index.ts'))
  ;({ checkImage, normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts'))
  ;({ decodeSvgDataUri } = await server.ssrLoadModule('/src/dxEditor/customSymbol/bakeSvg.ts'))
  ;({ emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ commitLocalEditOpsToEditor } = await server.ssrLoadModule('/src/dxEditor/ai/localEditProtocol.ts'))
  ;({ createDocStore } = await server.ssrLoadModule('/src/core/doc/store.ts'))
})

after(async () => {
  await server?.close()
})

test('WA-T1-AI-1: 同贴联合生成含 <script>/onload=/currentColor 的恶意 dx-symbol + 引用该新图元名的 dx-dsl，净化后通过 checkImage() 与 normalizeDocument() 且零脚本残留、零 localStorage 副作用', () => {
  const freshStorage = createMemoryStorage()
  globalThis.localStorage = freshStorage
  globalThis.window = { localStorage: freshStorage }

  const chattyMaliciousResponse = `好的！下面为您同时生成带 3 端口的「智能固态断路器」自定义图元与配套的 10kV 微网单线图：

\`\`\`dx-symbol
{
  "name": "智能固态断路器",
  "category": "电力/固态开关",
  "svg": "<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 96 96\\" onload=\\"window.__xss=1\\"><script>alert('xss')</script><style>rect{fill:url(https://evil.example/a.svg)}</style><foreignObject width=\\"40\\" height=\\"40\\"><div onclick=\\"evil()\\">bad</div></foreignObject><rect x=\\"12\\" y=\\"10\\" width=\\"72\\" height=\\"76\\" rx=\\"6\\" fill=\\"#FBF9F4\\" stroke=\\"currentColor\\" stroke-width=\\"2.2\\" onmouseover=\\"steal()\\"/><path d=\\"M48 0V20M48 76V96M32 48H64\\" stroke=\\"currentColor\\" stroke-width=\\"2.4\\"/></svg>",
  "ports": [
    { "rx": 0.5, "ry": 0, "name": "HV_IN", "dir": "up" },
    { "rx": 0.25, "ry": 1, "name": "LV_OUT1", "dir": "down" },
    { "rx": 0.75, "ry": 1, "name": "LV_OUT2", "dir": "down" }
  ]
}
\`\`\`

再生成一个基于工业模板底板的新图元：
\`\`\`DX-SYMBOL
{
  "name": "微网能量控制器",
  "category": "微网/EMS",
  "templateId": "rect",
  "label": "EMS",
  "colorId": "celadon",
  "size": "compact",
  "ports": [
    { "rx": 0.5, "ry": 0, "name": "BUS", "dir": "up" }
  ]
}
\`\`\`

对应拓扑 DSL 如下：
\`\`\`dx-dsl
页面 "10kV 固态开关微网示范"
方向: 上下

电源 S1 "10kV 进线电源"
"智能固态断路器" SSCB1 "1#固态主开关" [角色=开关] [合闸]
母线 B1 "母线 I段" [电压=10kV]
母线 B2 "母线 II段" [电压=10kV]
"微网能量控制器" EMS1 "微网 EMS 终端"
负荷 L1 "重要负荷"

S1 -> SSCB1:1
SSCB1:2 -> B1
SSCB1:3 -> B2
B1 -> EMS1
B2 -> L1
\`\`\`
希望符合您的需求！`

  const project = emptyProject('原工程不受污染')
  const staged = stageAiArtifacts(chattyMaliciousResponse, project, [])
  assert.equal(
    staged.ok,
    true,
    `联合沙箱预演应成功: ${JSON.stringify(staged.errors)}`
  )
  assert.equal(staged.stagedSymbols.length, 2)
  assert.ok(staged.stagedDrawing)
  assert.equal(freshStorage.writes, 0, 'stageAiArtifacts 内存预演严禁写任何 localStorage')

  const sscbDef = staged.stagedSymbols[0]
  assert.doesNotThrow(() => checkImage(sscbDef.svgSrc))
  const decodedSvg = decodeSvgDataUri(sscbDef.svgSrc)
  assert.ok(decodedSvg)
  assert.equal(/script|onload|onmouseover|onclick|foreignobject|evil\.example|currentcolor/i.test(decodedSvg), false)
  assert.match(decodedSvg, /#254F82/i, 'currentColor 应归一为双主题安全工程蓝 #254F82')

  const normalized = normalizeDocument(staged.stagedDrawing)
  assert.equal(normalized.project.name, '原工程不受污染')
  const serializedJson = JSON.stringify(normalized)
  assert.equal(
    /<\s*script|\bonload\b|\bonmouseover\b|\bonclick\b|foreignobject|evil\.example|currentcolor/i.test(
      serializedJson
    ),
    false
  )

  const sscbOnCanvas = normalized.children.find(
    item => item.tag === 'Img' && item.name === '1#固态主开关'
  )
  assert.ok(sscbOnCanvas, '新生成的自定义图元应已实例化进预演图纸')
  assert.equal(sscbOnCanvas.userData.symbolId, sscbDef.id)
  assert.deepEqual(sscbOnCanvas.userData.topologyRole, { role: 'switch', defaultClosed: true })
})

test('WA-T1-AI-2: validateAiBaseUrl 硬安全门禁拦截危险协议/私网 IP/内嵌凭据/锚点，放行 4 套预设与本机 localhost:11434', () => {
  const blockedUrls = [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/plain,hello',
    'http://192.168.1.1/v1',
    'https://192.168.1.1/v1',
    'http://10.0.0.1/v1',
    'https://10.0.0.1/v1',
    'https://172.16.0.1/v1',
    'https://172.31.255.254/v1',
    'https://169.254.169.254/latest/meta-data',
    'https://0.0.0.0/v1',
    'https://[::1]:8080/v1',
    'https://127.0.0.1:8443/v1',
    'https://localhost:8443/v1',
    'https://user:pass@example.com/v1',
    'https://token@api.example.com/v1',
    'https://api.example.com/v1#fragment',
    'https://api.example.com/v1\nX-Injected: 1',
    'http://api.siliconflow.cn/v1'
  ]

  for (const bad of blockedUrls) {
    const res = validateAiBaseUrl(bad)
    assert.equal(res.ok, false, `危险或私网地址必须拦截: ${bad}`)
  }

  for (const preset of AI_PROVIDER_PRESETS) {
    if (preset.id === 'custom') continue
    const res = validateAiBaseUrl(preset.defaultBaseUrl)
    assert.equal(res.ok, true, `内置预设 ${preset.id} (${preset.defaultBaseUrl}) 应放行`)
  }

  const ollamaLocalhost = validateAiBaseUrl('http://localhost:11434/v1/')
  assert.equal(ollamaLocalhost.ok, true)
  assert.equal(ollamaLocalhost.normalizedUrl, 'http://localhost:11434/v1')
  assert.equal(ollamaLocalhost.isLocalLoopback, true)

  const loopbackIp = validateAiBaseUrl('http://127.0.0.1:11434/v1')
  assert.equal(loopbackIp.ok, true)
  assert.equal(loopbackIp.normalizedUrl, 'http://127.0.0.1:11434/v1')
})

test('WA-T1-AI-3: API Key 按 providerId 严格分槽隔离、支持 sessionOnly 内存态与一键清空，且导出工程 JSON 全文零 Key 泄漏', () => {
  const storage = createMemoryStorage()
  resetAiSettings(storage)

  const secretZhipuKey = 'mock-zhipu-slot-val-alpha'
  const secretGeminiKey = 'mock-gemini-slot-val-beta'

  updateAiProviderSlot('zhipu', { apiKey: secretZhipuKey }, storage)
  updateAiProviderSlot('gemini', { apiKey: secretGeminiKey }, storage)
  assert.equal(getActiveAiProviderConfig(storage).providerId, 'zhipu')
  assert.equal(getActiveAiProviderConfig(storage).apiKey, secretZhipuKey)

  // 切到 custom 或 siliconflow 绝不带走 zhipu / gemini 的 Key 或 BaseURL
  setActiveAiProvider('custom', storage)
  const customCfg = getActiveAiProviderConfig(storage)
  assert.equal(customCfg.providerId, 'custom')
  assert.equal(customCfg.apiKey, '', '切换至 custom 严禁携带 zhipu 的 API Key')
  assert.equal(customCfg.baseUrl, '', '切换至 custom 严禁携带其他预设的 BaseURL')

  setActiveAiProvider('siliconflow', storage)
  assert.equal(getActiveAiProviderConfig(storage).apiKey, '')

  setActiveAiProvider('gemini', storage)
  assert.equal(getActiveAiProviderConfig(storage).apiKey, secretGeminiKey)

  // 开启 sessionOnly 内存态：localStorage 落盘内容中不得再含任何明文 Key，但当前内存会话仍可读
  setAiSessionOnly(true, storage)
  const rawStoredOnDisk = storage.getItem(AI_SETTINGS_STORAGE_KEY)
  assert.ok(rawStoredOnDisk)
  assert.equal(rawStoredOnDisk.includes(secretZhipuKey), false, 'sessionOnly 开启后磁盘不得留存智谱 Key')
  assert.equal(rawStoredOnDisk.includes(secretGeminiKey), false, 'sessionOnly 开启后磁盘不得留存 Gemini Key')
  assert.equal(loadAiSettings(storage).slots.zhipu.apiKey, secretZhipuKey)

  // 生成并归一化工程 Drawing JSON，全文严禁出现任何 API Key
  const staged = stageAiArtifacts(
    '```dx-dsl\n页面 "安全导出校验"\n电源 S1 "进线"\n负荷 L1 "负荷"\nS1 -> L1\n```',
    emptyProject('安全导出校验'),
    []
  )
  assert.equal(staged.ok, true)
  const exportedProjectJson = JSON.stringify(normalizeDocument(staged.stagedDrawing))
  assert.equal(exportedProjectJson.includes(secretZhipuKey), false)
  assert.equal(exportedProjectJson.includes(secretGeminiKey), false)

  // 一键清空所有 Key
  clearAllAiApiKeys(storage)
  const afterClear = loadAiSettings(storage)
  for (const preset of AI_PROVIDER_PRESETS) {
    assert.equal(afterClear.slots[preset.id].apiKey, '')
  }
})

test('WA-T1-AI-4: runDirectAiGeneration 第 1 次错误自动触发第 2 次自修成功，连续错误严格在 1 次自修后停止（总调用 === 2），并覆盖 401/429/Ollama CORS/超长截断容错', async () => {
  assert.equal(MAX_AUTO_REPAIR, 1)

  // 场景 A：第 1 次返回未知图元错误，第 2 次收到带行号纠错提示后自修成功
  let callCountA = 0
  let capturedRepairMessages = null
  const resultA = await runDirectAiGeneration({
    userAsk: '生成一路 10kV 进线带断路器与负荷',
    project: emptyProject('自修成功测试'),
    callChat: async (messages, meta) => {
      callCountA += 1
      if (meta.attempt === 1) {
        assert.equal(meta.isRepair, false)
        return `\`\`\`dx-dsl
页面 "首轮含错图纸"
电源 S1 "进线"
不存在的幻觉图元 X1 "错误设备"
S1 -> X1
\`\`\``
      }
      assert.equal(meta.isRepair, true)
      capturedRepairMessages = messages
      return `\`\`\`dx-dsl
页面 "自修通过图纸"
方向: 上下
电源 S1 "进线"
断路器 QF1 "进线开关" [合闸]
负荷 L1 "终端负荷"
S1 -> QF1 -> L1
\`\`\``
    }
  })

  assert.equal(callCountA, 2)
  assert.equal(resultA.ok, true)
  assert.equal(resultA.attempts, 2)
  assert.equal(resultA.autoRepaired, true)
  assert.ok(resultA.stageResult?.stagedDrawing)
  const lastUserRepairPrompt = capturedRepairMessages[capturedRepairMessages.length - 1].content
  assert.match(lastUserRepairPrompt, /第 3 行/)
  assert.match(lastUserRepairPrompt, /UNKNOWN_SYMBOL/)

  // 场景 B：连续返回语法/引用错误，严格最多自修 1 次即停止（总调用次数 === 2，绝不死循环烧额度）
  let callCountB = 0
  const resultB = await runDirectAiGeneration({
    userAsk: '测试连续错误早停',
    callChat: async () => {
      callCountB += 1
      return `\`\`\`dx-dsl
页面 "持续含错"
电源 S1 "进线"
S1 -> 未声明节点_${callCountB}
\`\`\``
    }
  })

  assert.equal(callCountB, 2, '连续失败时总调用次数必须严格等于 2（1 次首调 + 1 次自修）')
  assert.equal(resultB.ok, false)
  assert.equal(resultB.attempts, 2)
  assert.equal(resultB.autoRepaired, false)
  assert.ok((resultB.stageResult?.errors.length ?? 0) > 0)
  assert.ok(buildRepairPrompt(resultB.rawText, resultB.stageResult.errors).includes('UNKNOWN_NODE_REF'))

  // 场景 C：callOpenAiCompatibleChat 错误归类（401、429、Ollama Failed to fetch）均标记 canFallbackToCopyPrompt: true
  const res401 = await callOpenAiCompatibleChat({
    providerId: 'zhipu',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiKey: 'bad-key',
    model: 'glm-4-flash',
    messages: [{ role: 'user', content: 'hi' }],
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      async json() {
        return { error: { message: 'Invalid API key' } }
      }
    })
  })
  assert.equal(res401.ok, false)
  assert.equal(res401.code, 'UNAUTHORIZED')
  assert.equal(res401.canFallbackToCopyPrompt, true)

  const res429 = await callOpenAiCompatibleChat({
    providerId: 'siliconflow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiKey: 'sf-key',
    model: 'Qwen/Qwen2.5-7B-Instruct',
    messages: [{ role: 'user', content: 'hi' }],
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      async json() {
        return { error: { message: 'Rate limit exceeded' } }
      }
    })
  })
  assert.equal(res429.ok, false)
  assert.equal(res429.code, 'RATE_LIMITED')
  assert.equal(res429.canFallbackToCopyPrompt, true)

  const resOllamaFail = await callOpenAiCompatibleChat({
    providerId: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b',
    messages: [{ role: 'user', content: 'hi' }],
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch')
    }
  })
  assert.equal(resOllamaFail.ok, false)
  assert.equal(resOllamaFail.code, 'OLLAMA_CORS_OR_OFFLINE')
  assert.match(resOllamaFail.message, /OLLAMA_ORIGINS="\*"/)
  assert.equal(resOllamaFail.canFallbackToCopyPrompt, true)

  // 场景 D：buildAiSystemPrompt / buildCopyablePrompt 与 > 256KB 超长输入安全截断防 DoS
  const sysPrompt = buildAiSystemPrompt({})
  assert.match(sysPrompt, /dx-symbol/)
  assert.match(sysPrompt, /dx-dsl/)
  const copyPrompt = buildCopyablePrompt('增加一路柴发备用进线', {
    currentCanvasDsl: '页面 "现有站"\n母线 B1 "主母线"'
  })
  assert.match(copyPrompt, /断路器/)
  assert.match(copyPrompt, /现有站/)

  const oversized =
    '```dx-dsl\n页面 "超长截断测试"\n电源 S1 "进线"\n负荷 L1 "负荷"\nS1 -> L1\n```\n' +
    '闲聊填充'.repeat(80_000)
  const blocks = extractAiBlocks(oversized)
  assert.equal(blocks.truncated, true)
  assert.ok(blocks.dslBlock?.includes('S1 -> L1'))
})

test('W4-MINOR: commitLocalEditOpsToEditor 在 0 净改动（无提交产生）时返回 committed: false 且 appliedCount: 0，不污染上一笔旧历史', () => {
  const initialDoc = {
    schemaVersion: 2,
    project: emptyProject('零净改动防误撤测试'),
    children: [
      {
        tag: 'Line',
        uuid: 'bus-1',
        name: '10kV主母线',
        position: [100, 100],
        points: [[0, 0], [300, 0]],
        style: { strokeStyle: '#254F82', lineWidth: 4 },
        userData: { role: 'busbar' }
      }
    ]
  }
  const docStore = createDocStore(initialDoc)
  // 先产生一笔真实用户历史提交
  const prevCommit = docStore.transact('用户手动改名', tx => {
    tx.update('bus-1', { name: '10kVⅠ段母线' })
  })
  assert.ok(prevCommit)
  assert.equal(docStore.getHistory().undoStack.length, 1)

  let transactCalled = 0
  const mockEditor = {
    docStore,
    getActivePageId: () => 'page-main',
    finishTool() {},
    setAiPreviewOverlay() {},
    render() {},
    transact(label, fn) {
      transactCalled += 1
      return docStore.transact(label, fn)
    }
  }

  // 执行与当前名称完全一致的幂等 rename（0 净改动）
  const noopRes = commitLocalEditOpsToEditor(
    mockEditor,
    [{ op: 'rename', id: 'bus-1', name: '10kVⅠ段母线' }],
    []
  )
  assert.deepEqual(noopRes, { ok: true, appliedCount: 0, committed: false })
  assert.equal(transactCalled, 0)
  assert.equal(docStore.getHistory().undoStack.length, 1)
  assert.equal(docStore.getHistory().undoStack.at(-1), prevCommit)

  // 执行真实产生净改动的 rename，确认正常提交并返回 committed: true
  const realRes = commitLocalEditOpsToEditor(
    mockEditor,
    [{ op: 'rename', id: 'bus-1', name: '10kVⅡ段母线' }],
    []
  )
  assert.deepEqual(realRes, { ok: true, appliedCount: 1, committed: true })
  assert.equal(docStore.getHistory().undoStack.length, 2)
})

test('E-W5: callOpenAiCompatibleChat 支持 OpenAI 兼容多模态 image_url 数组载荷，且非视觉模型报错时精准返回 VISION_NOT_SUPPORTED 与免 Key 降级提示', async () => {
  const samplePngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQIW2NgAAIAAAUAAR4f7BQAAAAASUVORK5CYII='

  let postedPayload = null
  const okVisionRes = await callOpenAiCompatibleChat({
    providerId: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiKey: 'secret-vision-key-never-leak',
    model: 'gemini-2.5-flash',
    messages: [
      { role: 'system', content: '你是局部改图助手' },
      {
        role: 'user',
        content: [
          { type: 'text', text: '把重叠标签 T1 移到右侧' },
          { type: 'image_url', image_url: { url: samplePngDataUrl } }
        ]
      }
    ],
    fetchImpl: async (_url, init) => {
      postedPayload = JSON.parse(String(init?.body ?? '{}'))
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            model: 'gemini-2.5-flash',
            choices: [
              {
                message: {
                  content: '```json\n{"ops":[{"op":"moveLabel","id":"label-cb901","side":"right"}]}\n```'
                }
              }
            ]
          }
        }
      }
    }
  })

  assert.equal(okVisionRes.ok, true)
  assert.ok(Array.isArray(postedPayload.messages[1].content))
  assert.deepEqual(postedPayload.messages[1].content[1], {
    type: 'image_url',
    image_url: { url: samplePngDataUrl }
  })

  // 模拟纯文本模型不支持多模态 content array 返回 HTTP 400
  const rejectVisionRes = await callOpenAiCompatibleChat({
    providerId: 'zhipu',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiKey: 'secret-zhipu-key',
    model: 'glm-4-flash',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: '看图调整标签' },
          { type: 'image_url', image_url: { url: samplePngDataUrl } }
        ]
      }
    ],
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      async json() {
        return { error: { message: 'Invalid content: model does not support image_url' } }
      }
    })
  })

  assert.equal(rejectVisionRes.ok, false)
  assert.equal(rejectVisionRes.code, 'VISION_NOT_SUPPORTED')
  assert.equal(rejectVisionRes.canFallbackToCopyPrompt, true)
  assert.match(rejectVisionRes.message, /不支持多模态图片输入/)
  assert.match(rejectVisionRes.message, /免 Key/)
})
