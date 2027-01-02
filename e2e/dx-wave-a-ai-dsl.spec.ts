import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test as baseTest } from '@playwright/test'
import {
  blank,
  download,
  expect,
  expectDrawing,
  fileMenu,
  openEditor,
  test,
  type Page
} from './fixtures'

type RecordedChatRequest = {
  method: string
  url: string
  authorization: string
  body: {
    model?: string
    messages?: Array<{ role: string; content: string }>
  }
}

type MockRouteAction =
  | { kind: 'ok'; content: string; model?: string }
  | { kind: 'status'; status: number; errorMessage: string }
  | { kind: 'destroy' }

async function assertZeroHardClipWithoutEllipsis(page: Page, contextLabel: string) {
  const offenders = await page.evaluate(() => {
    const bad: string[] = []
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
      const rect = el.getBoundingClientRect()
      if (rect.width < 4 || rect.height < 4) continue
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue
      if (el.closest('.ant-select-selection-search, [aria-hidden="true"]')) continue
      if ((cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.children.length === 0) {
        const text = (el.textContent || '').trim()
        if (!text) continue
        if (el.scrollWidth > el.clientWidth + 2) {
          const hasEllipsis = cs.textOverflow === 'ellipsis'
          const hasTitle = Boolean(el.closest('[title]')?.getAttribute('title'))
          if (!hasEllipsis || !hasTitle) {
            bad.push(`${el.tagName.toLowerCase()}.${el.className}("${text.slice(0, 24)}")`)
          }
        }
      }
    }
    return bad
  })
  expect(offenders, `Hard clip without ellipsis/title in ${contextLabel}`).toEqual([])
}

async function parseEnergizedPair(page: Page): Promise<{ energized: number; total: number }> {
  const text = (await page.getByTestId('topology-energized-count').textContent()) || ''
  const match = text.match(/(\d+)\s*\/\s*(\d+)/)
  expect(match, `无法解析带电计数: ${text}`).not.toBeNull()
  return { energized: Number(match![1]), total: Number(match![2]) }
}

async function disableBoundsLimitIfActive(runDialog: ReturnType<Page['getByRole']>) {
  const boundsBtn = runDialog.getByRole('button', { name: '视野范围限制' })
  if ((await boundsBtn.getAttribute('aria-pressed')) === 'true') {
    await boundsBtn.click()
  }
}

async function locateToCanvasCenter(
  page: Page,
  runDialog: ReturnType<Page['getByRole']>,
  keyword: string
) {
  await runDialog.getByRole('button', { name: '设备与测点检索' }).click()
  const dlg = page.locator('.dx-tag-search-modal')
  await expect(dlg).toBeVisible()
  await dlg.getByRole('textbox', { name: '搜索设备或测点' }).fill(keyword)
  await dlg.locator('.dx-tag-search-item').filter({ hasText: keyword }).first().click()
  await expect(dlg).toBeHidden()
  const box = (await runDialog.locator('.dx-run-canvas').boundingBox())!
  return { cx: box.x + box.width / 2, cy: box.y + box.height / 2 }
}

const VALID_MIXED_AI_REPLY = `好的，已为您设计双电源自动切换开关图元与 10kV 备自投配电单线图：

\`\`\`dx-symbol
{
  "name": "双电源切换开关ATS",
  "category": "电力/切换",
  "templateId": "breaker",
  "label": "ATS",
  "colorId": "celadon",
  "size": "standard",
  "ports": [
    { "rx": 0.25, "ry": 0, "name": "IN1", "dir": "up" },
    { "rx": 0.75, "ry": 0, "name": "IN2", "dir": "up" },
    { "rx": 0.5, "ry": 1, "name": "OUT", "dir": "down" }
  ]
}
\`\`\`

\`\`\`dx-dsl
页面 "10kV 双电源备自投站"
方向: 上下

电源 S1 "1#市电进线"
断路器 QF1 "QF101主进线" [合闸]
母线 B1 "10kV 主母线" [电压=10kV]
"双电源切换开关ATS" ATS1 "ATS备自投"
负荷 LD1 "重要机房负荷"
负荷 LD2 "消防动力负荷"

S1 -> QF1 -> B1
B1 -> ATS1:1
B1 -> ATS1:2
ATS1:3 -> LD1
B1 -> LD2
\`\`\`
`

const MALICIOUS_SVG_MIXED_AI_REPLY = `已根据沙箱行号提示修正错误，并附带自定义矢量图元与拓扑图：

\`\`\`dx-symbol
{
  "name": "智能固态断路器SSB",
  "category": "电力/固态开关",
  "svg": "<svg xmlns=\\"http://www.w3.org/2000/svg\\" viewBox=\\"0 0 96 96\\" onload=\\"window.__aiXss=1\\"><script>window.__aiXss=2</script><rect x=\\"14\\" y=\\"10\\" width=\\"68\\" height=\\"76\\" rx=\\"8\\" fill=\\"#FBF9F4\\" stroke=\\"currentColor\\" stroke-width=\\"2.4\\" onclick=\\"window.__aiXss=3\\"/><path d=\\"M48 22v52M32 48h32\\" stroke=\\"#1F6F66\\" stroke-width=\\"2.4\\"/></svg>",
  "ports": [
    { "rx": 0.25, "ry": 0, "name": "IN1", "dir": "up" },
    { "rx": 0.75, "ry": 0, "name": "IN2", "dir": "up" },
    { "rx": 0.5, "ry": 1, "name": "OUT", "dir": "down" }
  ]
}
\`\`\`

\`\`\`dx-dsl
页面 "AI 固态配电系统"
方向: 上下

电源 S1 "10kV 进线电源"
断路器 QF1 "QF101总开关" [合闸]
母线 B1 "10kV I段母线" [电压=10kV]
"智能固态断路器SSB" SSB1 "1#固态支路"
负荷 LD1 "精密负载"

S1 -> QF1 -> B1
B1 -> SSB1:1
B1 -> SSB1:2
SSB1:3 -> LD1
\`\`\`
`

const BROKEN_FIRST_ATTEMPT_REPLY = `下面是生成的配置：
\`\`\`dx-dsl
页面 "带语法错误的草稿"
方向: 上下
电源 S1 "10kV 进线电源"
断路器 QF1 "QF101总开关" [合闸]
S1 -> QF1:9 -> MISSING_BUS_99
\`\`\`
`

test.describe('DX-2027Q1-WA: AI 拓扑助手双模式抽屉 + 画布反导出 DSL 全链路验收 (AC1~AC6)', () => {
  let server: http.Server
  let mockBaseUrl = ''
  const recordedRequests: RecordedChatRequest[] = []
  let nextHandler: (reqIndex: number, req: RecordedChatRequest) => MockRouteAction = () => ({
    kind: 'ok',
    content: VALID_MIXED_AI_REPLY
  })

  test.beforeAll(async () => {
    server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')

      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }

      const chunks: Buffer[] = []
      req.on('data', chunk => chunks.push(Buffer.from(chunk)))
      req.on('end', () => {
        let parsedBody: RecordedChatRequest['body'] = {}
        try {
          parsedBody = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          parsedBody = {}
        }

        const record: RecordedChatRequest = {
          method: req.method || 'POST',
          url: req.url || '',
          authorization: String(req.headers.authorization || ''),
          body: parsedBody
        }
        recordedRequests.push(record)
        const action = nextHandler(recordedRequests.length - 1, record)

        if (action.kind === 'destroy') {
          req.socket.destroy()
          return
        }

        if (action.kind === 'status') {
          res.writeHead(action.status, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: { message: action.errorMessage } }))
          return
        }

        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(
          JSON.stringify({
            id: `chatcmpl-mock-${recordedRequests.length}`,
            object: 'chat.completion',
            model: action.model || parsedBody.model || 'mock-model',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: action.content
                },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 120, completion_tokens: 96, total_tokens: 216 }
          })
        )
      })
    })

    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', () => resolve())
    })
    const addr = server.address() as AddressInfo
    mockBaseUrl = `http://127.0.0.1:${addr.port}/v1`
  })

  test.afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
  })

  test('AC1 & AC2: 左侧轨底部懒加载入口、Ctrl+J 开关、1280 避让检查器、390 底部 Sheet >=44px 零溢出、双主题与免 Key 粘贴全流程', async ({
    page,
    context
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const loadedScripts: string[] = []
    page.on('response', resp => {
      const cleanUrl = resp.url().split('?', 1)[0]
      if (resp.request().resourceType() === 'script' || /\.(?:m?js|tsx?)$/.test(cleanUrl)) {
        loadedScripts.push(cleanUrl)
      }
    })

    await page.setViewportSize({ width: 1280, height: 800 })
    await openEditor(page)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

    // 清空 AI 配置以验证首次零门槛默认态
    await page.evaluate(() => {
      localStorage.removeItem('dx-editor-ai-settings-v1')
    })

    // 1) 首屏零 AI chunk 预拉取，且左侧轨底部挂 AI 助手按钮（位于「实体」按钮下方），顶栏零溢出
    expect(loadedScripts.some(u => /AiAssistantDrawer/.test(u))).toBe(false)
    const entityBtnBox = (await page
      .getByRole('button', { name: '实体', exact: true })
      .boundingBox())!
    const aiRailBtn = page.getByRole('button', { name: '智能出图', exact: true })
    await expect(aiRailBtn).toBeVisible()
    const aiBtnBox = (await aiRailBtn.boundingBox())!
    expect(aiBtnBox.y).toBeGreaterThan(entityBtnBox.y + entityBtnBox.height + 40)

    // 先确保 1280×800 下右侧属性检查器处于展开状态
    const propToggleBtn = page.getByRole('button', { name: '属性面板', exact: true })
    if ((await propToggleBtn.getAttribute('aria-pressed')) !== 'true') {
      await propToggleBtn.click()
    }
    await expect(page.locator('aside.dx-property-side')).toBeVisible()

    // 2) 按快捷键 Control+j 打开 AI 助手：按需加载 chunk、抽屉宽 360~380px、位于 40px 顶栏下方、自动暂收检查器
    await page.keyboard.press('Control+j')
    const drawer = page.getByTestId('ai-assistant-drawer')
    await expect(drawer).toBeVisible()
    expect(loadedScripts.some(u => /AiAssistantDrawer/.test(u))).toBe(true)
    await expect(page.locator('aside.dx-property-side')).toBeHidden()

    const desktopBox = (await drawer.boundingBox())!
    expect(desktopBox.width).toBeGreaterThanOrEqual(360)
    expect(desktopBox.width).toBeLessThanOrEqual(380)
    expect(desktopBox.y).toBeGreaterThanOrEqual(39)

    // 零原生 <select>/<datalist>，零硬裁切
    expect(await page.evaluate(() => document.querySelectorAll('select, datalist').length)).toBe(0)
    await assertZeroHardClipWithoutEllipsis(page, '1280x800 light AI drawer')

    // 3) AC2：首次无 Key 默认落在「免 Key 粘贴」且 0 红框报错、展示 3 条示范指令
    await expect(page.getByTestId('ai-mode-nokey')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('ai-direct-error-card')).toHaveCount(0)
    await expect(page.getByTestId('ai-stage-error-card')).toHaveCount(0)
    await expect(drawer.locator('[data-testid^="ai-demo-pill-"]')).toHaveCount(3)
    await expect(page.getByTestId('ai-demo-pill-2')).toContainText('给当前画布追加两路 10kV 充电桩馈线')

    // 切至「重画整页」测试整页拓扑 DSL 提示词复制：包含内置图元清单与当前画布拓扑 DSL
    await page.getByTestId('ai-scope-full').click()
    await page.getByTestId('ai-demo-pill-0').click()
    await expect(page.getByTestId('ai-ask-input')).toHaveValue(
      '画 10kV 双母线配电室，含母联开关和两路馈线'
    )
    await expect(page.getByTestId('ai-attach-canvas-checkbox')).toBeChecked()
    await page.getByTestId('ai-copy-prompt-btn').click()

    const copiedPrompt = await page.evaluate(() => navigator.clipboard.readText())
    expect(copiedPrompt).toContain('双绕组变压器')
    expect(copiedPrompt).toContain('画 10kV 双母线配电室，含母联开关和两路馈线')
    expect(copiedPrompt).toContain('```dx-dsl')

    // 粘贴混合回复（自定义图元 + 电路图 DSL）并在 1 秒内输出准确结果确认卡
    const pasteInput = page.getByTestId('ai-paste-reply-input')
    await pasteInput.fill(VALID_MIXED_AI_REPLY)
    await page.getByTestId('ai-parse-reply-btn').click()

    const confirmCard = page.getByTestId('ai-result-confirm-card')
    await expect(confirmCard).toBeVisible({ timeout: 1000 })
    await expect(page.getByTestId('ai-result-summary')).toContainText(
      '识别到 1 个自定义图元（双电源切换开关ATS · 3 口） + 1 张电路图（6 设备 · 6 连线）'
    )
    await expect(confirmCard.locator('.dx-ai-port-dot')).toHaveCount(3)

    // 4) 移出输入框焦点后按 Control+j 关闭抽屉（输入框聚焦时不误拦截），并自动恢复之前展开的右侧属性检查器
    await aiRailBtn.focus()
    await page.keyboard.press('Control+j')
    await expect(drawer).toBeHidden()
    await expect(page.locator('aside.dx-property-side')).toBeVisible()

    // 5) 切换深黛玄墨暗色主题 + 移动端 390×844 底部 Sheet 验证（按钮 >= 44px、0 横向溢出）
    await page.getByRole('button', { name: '切换暗色主题' }).click()
    await aiRailBtn.click()
    await expect(drawer).toBeVisible()
    const darkDrawerBg = await drawer.evaluate(el => {
      const nums = getComputedStyle(el).backgroundColor.match(/\d+/g)?.map(Number) ?? [255, 255, 255]
      return Math.max(nums[0] ?? 255, nums[1] ?? 255, nums[2] ?? 255)
    })
    expect(darkDrawerBg).toBeLessThan(55)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(drawer).toHaveClass(/is-mobile-sheet/)
    const mobileMetrics = await page.evaluate(() => {
      const sheet = document.querySelector('[data-testid="ai-assistant-drawer"]') as HTMLElement
      const copyBtn = document.querySelector('[data-testid="ai-copy-prompt-btn"]') as HTMLElement
      const parseBtn = document.querySelector('[data-testid="ai-parse-reply-btn"]') as HTMLElement
      const pill0 = document.querySelector('[data-testid="ai-demo-pill-0"]') as HTMLElement
      const applyAllBtn = document.querySelector('[data-testid="ai-apply-all-btn"]') as HTMLElement
      return {
        docScrollWidth: document.documentElement.scrollWidth,
        sheetRect: sheet.getBoundingClientRect(),
        heights: [
          copyBtn.getBoundingClientRect().height,
          parseBtn.getBoundingClientRect().height,
          pill0.getBoundingClientRect().height,
          applyAllBtn.getBoundingClientRect().height
        ]
      }
    })
    expect(mobileMetrics.docScrollWidth).toBeLessThanOrEqual(390)
    expect(mobileMetrics.sheetRect.width).toBeLessThanOrEqual(390)
    expect(mobileMetrics.sheetRect.bottom).toBeCloseTo(844, 0)
    for (const h of mobileMetrics.heights) {
      expect(h).toBeGreaterThanOrEqual(44)
    }

    // 切回亮色以免影响后续
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole('button', { name: '切换亮色主题' }).click()
  })

  baseTest(
    'AC3 & AC6: 直连 Mock 1 轮自动纠错 (严格===2 次请求) + 恶意 SVG 净化 + Key 分槽隔离不进工程 JSON + 异常救援 + 拓扑仿真手操分合闸',
    async ({ page, context }) => {
      const unexpectedConsoleErrors: string[] = []
      const pageErrors: string[] = []
      let expectingInjectedHttpFault = false

      page.on('pageerror', err => pageErrors.push(err.stack || err.message))
      page.on('console', msg => {
        if (msg.type() !== 'error') return
        const text = msg.text()
        if (
          expectingInjectedHttpFault &&
          /Failed to load resource: (?:the server responded with a status of (?:401|429)|net::ERR_EMPTY_RESPONSE)/i.test(
            text
          )
        ) {
          return
        }
        unexpectedConsoleErrors.push(text.slice(0, 500))
      })

      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)
    await page.evaluate(() => {
      localStorage.removeItem('dx-editor-ai-settings-v1')
      localStorage.removeItem('dx-editor-custom-symbols-v1')
      ;(window as unknown as { __aiXss?: number }).__aiXss = undefined
    })

    await page.getByRole('button', { name: '智能出图', exact: true }).click()
    const drawer = page.getByTestId('ai-assistant-drawer')
    await expect(drawer).toBeVisible()
    await page.getByTestId('ai-scope-full').click()

    // 切到「直连 AI」并验证 API Key 分槽严格隔离：给 zhipu 填 Key 后切到 custom 必须为空
    await page.getByTestId('ai-mode-direct').click()
    await page.getByTestId('ai-provider-zhipu').click()
    await page.getByTestId('ai-apikey-input').fill('mock-zhipu-isolated-token')
    await page.getByTestId('ai-provider-custom').click()
    await expect(page.getByTestId('ai-apikey-input')).toHaveValue('')
    await expect(page.getByTestId('ai-baseurl-input')).toHaveValue('')

    // 配置本地 Mock OpenAI 端点
    await page.getByTestId('ai-baseurl-input').fill(mockBaseUrl)
    await page.getByTestId('ai-model-input').fill('mock-qwen-coder')
    await page.getByTestId('ai-apikey-input').fill('mock-custom-isolated-token')

    // 1) 测试 401、429 与断网错误提示 + 一键救援切到免 Key 模式不丢需求
    const askText = '设计带智能固态断路器的新型 10kV 配电系统'
    await page.getByTestId('ai-ask-input').fill(askText)

    recordedRequests.length = 0
    expectingInjectedHttpFault = true
    nextHandler = () => ({ kind: 'status', status: 401, errorMessage: 'Invalid token' })
    await page.getByTestId('ai-direct-send-btn').click()
    await expect(page.getByTestId('ai-direct-error-card')).toContainText(
      'API Key 鉴权未通过或无该模型权限（HTTP 401）'
    )
    await expect(page.getByTestId('ai-rescue-to-nokey-btn')).toBeVisible()

    nextHandler = () => ({ kind: 'status', status: 429, errorMessage: 'Rate limit exceeded' })
    await page.getByTestId('ai-direct-send-btn').click()
    await expect(page.getByTestId('ai-direct-error-card')).toContainText(
      '请求过于频繁或当前免费额度已达上限（HTTP 429）'
    )
    await expect(page.getByTestId('ai-rescue-to-nokey-btn')).toBeVisible()

    nextHandler = () => ({ kind: 'destroy' })
    await page.getByTestId('ai-direct-send-btn').click()
    await expect(page.getByTestId('ai-direct-error-card')).toContainText('无法连接')
    expectingInjectedHttpFault = false

    // 点击「改用免 Key 复制本次提示词」救援按钮：切至免 Key 模式且完整保留需求文本
    await page.getByTestId('ai-rescue-to-nokey-btn').click()
    await expect(page.getByTestId('ai-mode-nokey')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('ai-ask-input')).toHaveValue(askText)
    const rescuedClipboard = await page.evaluate(() => navigator.clipboard.readText())
    expect(rescuedClipboard).toContain(askText)

    // 2) 切回直连 AI：第 1 次返回语法越界错误 -> 自动带精确行号发起第 2 次自修 -> 返回含 <script>/onclick= 的双块并净化通过
    await page.getByTestId('ai-mode-direct').click()
    recordedRequests.length = 0
    nextHandler = idx => {
      if (idx === 0) {
        return { kind: 'ok', content: BROKEN_FIRST_ATTEMPT_REPLY }
      }
      return { kind: 'ok', content: MALICIOUS_SVG_MIXED_AI_REPLY }
    }

    await page.getByTestId('ai-direct-send-btn').click()
    await expect(page.getByTestId('ai-result-confirm-card')).toBeVisible({ timeout: 5000 })

    // 严格断言总请求次数 === 2，且第 2 次请求附带了第 1 次的精确行号诊断
    expect(recordedRequests.length).toBe(2)
    expect(recordedRequests[0].authorization).toBe('Bearer mock-custom-isolated-token')
    const secondMessages = recordedRequests[1].body.messages ?? []
    const repairUserMsg = secondMessages[secondMessages.length - 1]?.content ?? ''
    expect(repairUserMsg).toContain('第 5 行')

    // 断言已显示自动纠错徽标，且恶意 <script>/onload/onclick 零触发
    await expect(page.getByTestId('ai-auto-repaired-pill')).toBeVisible()
    expect(
      await page.evaluate(() => (window as unknown as { __aiXss?: number }).__aiXss)
    ).toBeUndefined()

    // 3) 点击「全部应用」：新图元写入「我的图元」库，电路图写入新建子页（从单页模式变为 2 个多页标签）
    await expect(page.locator('.dx-page-tabs.is-single')).toBeVisible()
    await page.getByTestId('ai-apply-all-btn').click()
    await expect(page.locator('.dx-page-tabs__tab-btn')).toHaveCount(2)

    // 打开左侧图元库确认新自定义图元已入库可见
    const libBtn = page.getByRole('button', { name: '图元库', exact: true })
    if ((await libBtn.getAttribute('aria-pressed')) !== 'true') {
      await libBtn.click()
    }
    await expect(
      page.locator('section[aria-label="我的图元"]').getByText('智能固态断路器SSB')
    ).toBeVisible()

    // 导出工程 JSON：全文绝不含任何槽位的 API Key，且零 <script>/onclick 残留
    const exportedDoc = await download(page)
    const exportedRaw = JSON.stringify(exportedDoc)
    expect(exportedRaw).not.toContain('mock-zhipu-isolated-token')
    expect(exportedRaw).not.toContain('mock-custom-isolated-token')
    expect(exportedRaw.toLowerCase()).not.toContain('<script')
    expect(exportedRaw.toLowerCase()).not.toContain('onclick=')

    // 4) AC6：进入「运行预览」开启「⚡ 拓扑仿真」，手操分断开关 QF101总开关 正常推导下游失电
    await page.getByRole('button', { name: '运行预览', exact: true }).click()
    const runDialog = page.getByRole('dialog', { name: '运行预览' })
    await expect(runDialog).toBeVisible()
    await expectDrawing(page, '.dx-run-canvas canvas')

    await runDialog.getByTestId('topology-sim-toggle').click()
    const initialPair = await parseEnergizedPair(page)
    expect(initialPair.total).toBeGreaterThanOrEqual(4)
    expect(initialPair.energized).toBe(initialPair.total)

    await disableBoundsLimitIfActive(runDialog)
    const { cx, cy } = await locateToCanvasCenter(page, runDialog, 'QF101总开关')
    await page.mouse.click(cx, cy)

    await expect
      .poll(async () => (await parseEnergizedPair(page)).energized)
      .toBeLessThan(initialPair.energized)

    // 再次点击开关合闸恢复全站带电
    await page.mouse.click(cx, cy)
    await expect
      .poll(async () => (await parseEnergizedPair(page)).energized)
      .toBe(initialPair.total)

    await runDialog.getByRole('button', { name: '返回编辑' }).click()
    await expect(runDialog).toBeHidden()

    expect(unexpectedConsoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
  }
  )

  test('AC4 & AC5: 防误覆写二次确认与 Ctrl+Z 一步完整复原、纯闲聊防污染、画布反向提取跳过装饰提示与往返生成', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await blank(page)
    await page.evaluate(() => {
      localStorage.removeItem('dx-editor-custom-symbols-v1')
    })

    // 1) 先通过统一「智能出图 -> 文本代码」生成一套包含 2 台设备 + 1 条连线（含 2 个附属标签 = 5 个图形）的基准画布
    await fileMenu(page, '智能出图')
    await page.getByTestId('smart-tab-dsl').click()
    const dslModal = page.getByTestId('dsl-generator-modal')
    await expect(dslModal).toBeVisible()
    await dslModal
      .getByTestId('dsl-source-input')
      .fill('页面 "反导出基准站"\n方向: 上下\n电源 S1 "10kV进线电源"\n负荷 LD1 "1#车间总负荷"\nS1 -> LD1')
    await dslModal.getByTestId('dsl-generate-submit').click()
    await expect(dslModal).toBeHidden()
    await expect(page.locator('.dx-status')).toContainText('5 个图形')

    // 2) 用底部工具岛的矩形工具在画布空白处手绘 1 个纯装饰分区框（总图形数变为 6 个）
    await page.locator('.dx-floating-dock').getByRole('button', { name: /矩形/ }).click()
    const canvasBox = (await page.locator('#dx_container').boundingBox())!
    await page.mouse.move(canvasBox.x + 120, canvasBox.y + 140)
    await page.mouse.down()
    await page.mouse.move(canvasBox.x + 220, canvasBox.y + 230, { steps: 5 })
    await page.mouse.up()
    await page.keyboard.press('Escape')
    await expect(page.locator('.dx-status')).toContainText('6 个图形')

    // ==================== AC5：画布 -> DSL 反向提取 + 跳过装饰提示（且 dsl-lbl-* 零误报）+ 往返生成 ====================
    await fileMenu(page, '智能出图')
    await page.getByTestId('smart-tab-dsl').click()
    await expect(dslModal).toBeVisible()

    await dslModal.getByTestId('dsl-extract-from-canvas').click()
    const notice = dslModal.getByTestId('dsl-extract-notice')
    await expect(notice).toBeVisible()
    await expect(notice).toContainText('已提取 2 个设备与 1 条连接')
    await expect(notice).toContainText('已自动跳过 1 个纯标注/装饰元素')

    const extractedDsl = await dslModal.getByTestId('dsl-source-input').inputValue()
    expect(extractedDsl).toContain('10kV进线电源')
    expect(extractedDsl).toContain('1#车间总负荷')
    expect(extractedDsl).toContain('->')

    // 生成到新建子页：第 1 页保留原有 6 个图形，第 2 页新增 5 个拓扑图形（全工程共 11 个图形）
    await expect(dslModal.getByTestId('dsl-target-newpage')).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await dslModal.getByTestId('dsl-generate-submit').click()
    await expect(dslModal).toBeHidden()
    await expect(page.locator('.dx-page-tabs__tab-btn')).toHaveCount(2)
    await expect(page.locator('.dx-status')).toContainText('11 个图形')

    // 切回第 1 页，全选验证当前页原有 6 个图形（含手绘装饰框）毫发无损
    await page.locator('.dx-page-tabs__tab-btn').first().click()
    await page.keyboard.press('Control+a')
    await expect(page.locator('.dx-status-selection')).toContainText('已选择 6 个')
    await page.keyboard.press('Escape')

    // ==================== AC4：纯闲聊报错零脏数据、非空页默认新建子页、覆盖二次确认与一步 Ctrl+Z ====================
    await page.getByRole('button', { name: '智能出图', exact: true }).click()
    const drawer = page.getByTestId('ai-assistant-drawer')
    await expect(drawer).toBeVisible()
    await page.getByTestId('ai-mode-nokey').click()
    await page.getByTestId('ai-scope-full').click()

    // 1) 粘贴纯闲聊文本：报错提示 + 0 画布/图元库污染
    await page
      .getByTestId('ai-paste-reply-input')
      .fill('您好！请问您的配电室需要几台主变、是否包含联络母线？')
    await page.getByTestId('ai-parse-reply-btn').click()
    await expect(page.getByTestId('ai-stage-error-card')).toBeVisible()
    await expect(page.getByTestId('ai-copy-repair-btn')).toBeVisible()
    await expect(page.locator('.dx-status')).toContainText('11 个图形')
    expect(
      await page.evaluate(() => localStorage.getItem('dx-editor-custom-symbols-v1'))
    ).toBeNull()

    // 2) 粘贴合法电路图：点确认前原画布与图元库仍 0 改动，且非空页默认选中「新建子页（推荐）」
    await page.getByTestId('ai-paste-reply-input').fill(VALID_MIXED_AI_REPLY)
    await page.getByTestId('ai-parse-reply-btn').click()
    await expect(page.getByTestId('ai-result-confirm-card')).toBeVisible()
    await expect(page.locator('.dx-status')).toContainText('11 个图形')
    expect(
      await page.evaluate(() => localStorage.getItem('dx-editor-custom-symbols-v1'))
    ).toBeNull()
    await expect(page.getByTestId('ai-target-newpage')).toHaveAttribute('aria-checked', 'true')

    // 3) 切换为「覆盖当前页」：点击应用必须弹二次确认，点取消 0 改动，点确认后覆盖并支持 1 次 Control+z 完整恢复原 6 个图形
    await page.getByTestId('ai-target-replace').click()
    await page.getByTestId('ai-apply-drawing-btn').click()
    const confirmModal = page.locator('.ant-modal-confirm')
    await expect(confirmModal).toBeVisible()
    await expect(confirmModal).toContainText('确认覆盖当前页')

    await confirmModal.getByRole('button', { name: '取消' }).click()
    await expect(confirmModal).toBeHidden()
    await expect(page.locator('.dx-status')).toContainText('11 个图形')

    await page.getByTestId('ai-apply-drawing-btn').click()
    await expect(confirmModal).toBeVisible()
    await confirmModal.getByRole('button', { name: '确认覆盖' }).click()
    await expect(confirmModal).toBeHidden()
    await expect(page.locator('.dx-status')).not.toContainText('11 个图形')

    // 关闭 AI 抽屉后按 1 次 Control+z：全工程立即恢复 11 个图形，且第 1 页的 6 个图形（含手绘装饰矩形）100% 一步还原！
    await page.getByTestId('ai-drawer-close-btn').click()
    await page.keyboard.press('Control+z')
    await expect(page.locator('.dx-status')).toContainText('11 个图形')
    await page.keyboard.press('Control+a')
    await expect(page.locator('.dx-status-selection')).toContainText('已选择 6 个')

    // 4) 新建空白子页（0 个图形），验证空画布点击「从当前画布提取 DSL」绝不清空手写内容，且点「用 AI 帮我写 →」无缝打开 AI 抽屉
    await page.getByRole('button', { name: '新建页面', exact: true }).click()
    await expect(page.locator('.dx-page-tabs__tab-btn')).toHaveCount(3)
    await fileMenu(page, '智能出图')
    await page.getByTestId('smart-tab-dsl').click()
    await expect(dslModal).toBeVisible()
    const customHandwritten = '页面 "手写草稿不应被清空"\n电源 S9 "测试电源"'
    await dslModal.getByTestId('dsl-source-input').fill(customHandwritten)
    await dslModal.getByTestId('dsl-extract-from-canvas').click()
    await expect(page.locator('.ant-message')).toContainText(
      '当前画布为空，暂无可提取的设备与连线'
    )
    await expect(dslModal.getByTestId('dsl-source-input')).toHaveValue(customHandwritten)

    await dslModal.getByTestId('dsl-switch-to-ai').click()
    await expect(dslModal).toBeHidden()
    await expect(page.getByTestId('smart-tab-ai')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('ai-assistant-drawer')).toBeVisible()
  })

  const shotsDir = process.env.DX_WAVE_A_SHOTS_DIR
  if (shotsDir) {
    test('采集 Wave A 阶段 T2 四张真机验收实拍图', async ({ page }) => {
      // 1) wave-a-ai-nokey-light.png（1440×900 宣纸白日：AI 抽屉「免 Key 粘贴」+ 结果确认卡）
      await page.setViewportSize({ width: 1440, height: 900 })
      await openEditor(page)
      await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
      await page.evaluate(() => localStorage.removeItem('dx-editor-ai-settings-v1'))

      await page.getByRole('button', { name: '智能出图', exact: true }).click()
      const drawer = page.getByTestId('ai-assistant-drawer')
      await expect(drawer).toBeVisible()
      await page.getByTestId('ai-scope-full').click()
      await page.getByTestId('ai-demo-pill-0').click()
      await page.getByTestId('ai-paste-reply-input').fill(VALID_MIXED_AI_REPLY)
      await page.getByTestId('ai-parse-reply-btn').click()
      await expect(page.getByTestId('ai-result-confirm-card')).toBeVisible()
      await page.waitForTimeout(250)
      await page.screenshot({
        path: path.join(shotsDir, 'wave-a-ai-nokey-light.png'),
        animations: 'disabled'
      })

      // 2) wave-a-ai-direct-dark.png（1440×900 深黛暗色：AI 抽屉「直连 AI」+ 免费预设 + 结果卡）
      await page.getByRole('button', { name: '切换暗色主题' }).click()
      await page.getByTestId('ai-mode-direct').click()
      await page.getByTestId('ai-provider-zhipu').click()
      await expect(page.getByTestId('ai-result-confirm-card')).toBeVisible()
      await page.waitForTimeout(250)
      await page.screenshot({
        path: path.join(shotsDir, 'wave-a-ai-direct-dark.png'),
        animations: 'disabled'
      })

      // 3) wave-a-ai-mobile-390.png（390×844 手机端：底部弹出 Sheet + 44px 按钮零溢出）
      await page.getByRole('button', { name: '切换亮色主题' }).click()
      await page.setViewportSize({ width: 390, height: 844 })
      await page.getByTestId('ai-mode-nokey').click()
      await expect(drawer).toHaveClass(/is-mobile-sheet/)
      await page.waitForTimeout(250)
      await page.screenshot({
        path: path.join(shotsDir, 'wave-a-ai-mobile-390.png'),
        animations: 'disabled'
      })

      // 4) wave-a-dsl-extract-light.png（1440×900 宣纸白日：DSL 弹窗「从当前画布提取 DSL」+ 跳过装饰提示）
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.getByTestId('ai-drawer-close-btn').click()
      await openEditor(page)
      await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
      await fileMenu(page, '智能出图')
      await page.getByTestId('smart-tab-dsl').click()
      const dslModal = page.getByTestId('dsl-generator-modal')
      await expect(dslModal).toBeVisible()
      await dslModal.getByTestId('dsl-extract-from-canvas').click()
      await expect(dslModal.getByTestId('dsl-extract-notice')).toBeVisible()
      await expect(dslModal.getByTestId('dsl-live-preview-svg')).toBeVisible()
      await page.waitForTimeout(300)
      await page.screenshot({
        path: path.join(shotsDir, 'wave-a-dsl-extract-light.png'),
        animations: 'disabled'
      })
    })
  }
})
