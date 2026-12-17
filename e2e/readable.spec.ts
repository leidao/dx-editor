import { createBinding, createPoint, emptyProject, type Drawing } from '../src/monitor/model'
import { download, expect, load, station, test, type Page } from './fixtures'

const STR_256 = '测点状态超长连续文本256字符边界测试_StationBay01_QF101_AlarmMessage_'.repeat(6).slice(0, 256)
const STR_MULTILINE = '第一行：主变本体重瓦斯动作\n第二行：冷却器全停延时跳闸\n第三行：请现场核查油位油温'
const STR_SPACES = '   首尾各三空格   '
const STR_BLANK = '     '
const LONG_UNIT = 'kV·A/m²·h(长工程单位测试字符24字)'.slice(0, 24)

function readableDrawing(): Drawing {
  const project = emptyProject('可读性边界回归')
  project.sources[0] = { ...project.sources[0], id: 'sim', intervalMs: 500, staleMs: 5000 }
  project.entities.push(
    { id: 'ent-str', name: '串型测点测试间隔', code: 'QF-STR-01', kind: '断路器', voltage: '10 kV', location: '10 kV Ⅰ段' },
    { id: 'ent-num', name: '极限数值测试间隔', code: 'QF-NUM-02', kind: '变压器', voltage: '110 kV', location: '110 kV 主变区' }
  )
  project.points.push(
    createPoint('ent-str', 'sim', {
      id: 'pt-str-256', name: '超长256字串状态', key: 'bay1.str256', type: 'string', precision: 0,
      simulation: { mode: 'constant', value: STR_256, amplitude: 0, periodSec: 10 }
    }),
    createPoint('ent-str', 'sim', {
      id: 'pt-str-multiline', name: '中文多行告警说明', key: 'bay1.strMulti', type: 'string', precision: 0,
      simulation: { mode: 'constant', value: STR_MULTILINE, amplitude: 0, periodSec: 10 }
    }),
    createPoint('ent-str', 'sim', {
      id: 'pt-str-spaces', name: '首尾空格串', key: 'bay1.strSpaces', type: 'string', precision: 0,
      simulation: { mode: 'constant', value: STR_SPACES, amplitude: 0, periodSec: 10 }
    }),
    createPoint('ent-str', 'sim', {
      id: 'pt-str-blank', name: '纯空格串', key: 'bay1.strBlank', type: 'string', precision: 0,
      simulation: { mode: 'constant', value: STR_BLANK, amplitude: 0, periodSec: 10 }
    }),
    createPoint('ent-str', 'sim', {
      id: 'pt-str-empty', name: '空字符串', key: 'bay1.strEmpty', type: 'string', precision: 0,
      simulation: { mode: 'constant', value: '', amplitude: 0, periodSec: 10 }
    }),
    createPoint('ent-num', 'sim', {
      id: 'pt-num-tiny', name: '极小值低限测点', key: 'bay2.tiny', type: 'number',
      unit: LONG_UNIT, precision: 6, low: 5e-8, high: 1e-6,
      simulation: { mode: 'sine', value: 1e-8, amplitude: 2e-9, periodSec: 4 }
    }),
    createPoint('ent-num', 'sim', {
      id: 'pt-num-huge20', name: '极大值长单位测点', key: 'bay2.huge20', type: 'number',
      unit: LONG_UNIT, precision: 6, low: 0, high: 9e19,
      simulation: { mode: 'constant', value: 1e20, amplitude: 0, periodSec: 10 }
    }),
    createPoint('ent-num', 'sim', {
      id: 'pt-num-huge308', name: '极限量程测点', key: 'bay2.huge308', type: 'number',
      unit: 'MVA', precision: 2, low: -1e308, high: 5e307,
      simulation: { mode: 'constant', value: 1e308, amplitude: 0, periodSec: 10 }
    })
  )

  return {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Rect', uuid: 'rect-bay1', name: '串型间隔框', position: [40, 40], width: 360, height: 280,
        style: { fillStyle: '#FFFFFF', strokeStyle: '#10253F', lineWidth: 2 },
        userData: { entityId: 'ent-str' }
      },
      {
        tag: 'Text', uuid: 'txt-str-256', name: '256字读数', position: [56, 100], text: '—',
        style: { fillStyle: '#008879', fontSize: 15, textAlign: 'left', textBaseline: 'middle' },
        userData: { entityId: 'ent-str', widget: 'readout', bindings: [createBinding('pt-str-256', 'value', { prefix: '256字: ' })] }
      },
      {
        tag: 'Text', uuid: 'txt-str-empty', name: '空串读数', position: [56, 140], text: '—',
        style: { fillStyle: '#008879', fontSize: 15, textAlign: 'left', textBaseline: 'middle' },
        userData: { entityId: 'ent-str', widget: 'readout', bindings: [createBinding('pt-str-empty', 'value', { prefix: '空串: ' })] }
      },
      {
        tag: 'Text', uuid: 'txt-str-multiline', name: '多行读数', position: [56, 190], text: '—',
        style: { fillStyle: '#183452', fontSize: 15, textAlign: 'left', textBaseline: 'middle' },
        userData: { entityId: 'ent-str', widget: 'readout', bindings: [createBinding('pt-str-multiline', 'value')] }
      },
      {
        tag: 'Rect', uuid: 'rect-badge-multi', name: '多行徽标框', position: [260, 120], width: 110, height: 34,
        style: { fillStyle: '#EDF4FF', strokeStyle: '#1767DD', lineWidth: 1.5 },
        userData: { entityId: 'ent-str', bindings: [createBinding('pt-str-multiline', 'value')] }
      },
      {
        tag: 'Rect', uuid: 'rect-bay2', name: '数值间隔框', position: [440, 40], width: 360, height: 280,
        style: { fillStyle: '#FFFFFF', strokeStyle: '#10253F', lineWidth: 2 },
        userData: { entityId: 'ent-num' }
      },
      {
        tag: 'Text', uuid: 'txt-num-tiny', name: '极小值读数', position: [456, 100], text: '—',
        style: { fillStyle: '#183452', fontSize: 15, textAlign: 'left', textBaseline: 'middle' },
        userData: { entityId: 'ent-num', widget: 'readout', bindings: [createBinding('pt-num-tiny', 'value')] }
      },
      {
        tag: 'Text', uuid: 'txt-num-huge20', name: '极大值读数', position: [456, 140], text: '—',
        style: { fillStyle: '#CE5B18', fontSize: 15, textAlign: 'left', textBaseline: 'middle' },
        userData: { entityId: 'ent-num', widget: 'readout', bindings: [createBinding('pt-num-huge20', 'value')] }
      },
      {
        tag: 'Rect', uuid: 'bar-huge308', name: '极限进度条', position: [456, 180], width: 220, height: 18,
        style: { fillStyle: '#DCE5EF' },
        userData: { entityId: 'ent-num', widget: 'bar', bindings: [createBinding('pt-num-huge308', 'bar')] }
      },
      {
        tag: 'Rect', uuid: 'trend-tiny', name: '极小值趋势', position: [456, 220], width: 220, height: 48,
        style: { fillStyle: '#F6F9FD', strokeStyle: '#DAE3EE', lineWidth: 1 },
        userData: { entityId: 'ent-num', widget: 'trend', bindings: [createBinding('pt-num-tiny', 'value')] }
      }
    ]
  }
}

async function openPreview(page: Page, viewport: { width: number, height: number }) {
  await page.setViewportSize(viewport)
  await station(page)
  const doc = readableDrawing()
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText(doc.project.name)
  const before = await download(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  const preview = page.getByRole('dialog', { name: '运行预览' })
  await expect(preview).toBeVisible()
  await expect(preview.locator('.dx-run-footer')).toContainText(`质量正常测点 ${doc.project.points.length} / ${doc.project.points.length}`)
  return { preview, before }
}

async function ensureSideOpen(page: Page) {
  const side = page.locator('.dx-live')
  if (!(await side.isVisible())) {
    await page.getByTitle('展开监视面板').click()
    await expect(side).toBeVisible()
  }
  return side
}

async function measureSidebar(page: Page, pointIds: string[]) {
  return page.evaluate(ids => {
    const aside = document.querySelector('.dx-live')
    const scroll = document.querySelector('.dx-live-scroll')
    const scrollRect = scroll?.getBoundingClientRect()
    const rows = ids.map(id => {
      const el = document.querySelector(`.dx-signal[data-point-id="${id}"]`)
      const row = el?.querySelector('.dx-signal-row')
      const name = el?.querySelector('.dx-signal-name')
      const val = el?.querySelector('.dx-signal-row strong')
      const icon = el?.querySelector('.dx-signal-row .anticon')
      const rowRect = row?.getBoundingClientRect()
      const nameRect = name?.getBoundingClientRect()
      const valRect = val?.getBoundingClientRect()
      const iconRect = icon?.getBoundingClientRect()
      return {
        id,
        rowWidth: rowRect?.width ?? 0,
        nameWidth: nameRect?.width ?? 0,
        valRightGap: valRect && scrollRect ? valRect.right - scrollRect.right : 0,
        iconRightGap: iconRect && scrollRect ? iconRect.right - scrollRect.right : 0
      }
    })
    return {
      asideOverflow: aside ? aside.scrollWidth - aside.clientWidth : 0,
      scrollOverflow: scroll ? scroll.scrollWidth - scroll.clientWidth : 0,
      rows
    }
  }, pointIds)
}

function parseLeadingNumber(text: string) {
  const match = text.trim().match(/^[-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?/i)
  return match ? Number(match[0]) : Number.NaN
}

async function expectFiniteTrace(signal: ReturnType<Page['locator']>) {
  const svg = signal.locator('.dx-trace svg')
  await expect(svg).toBeVisible()
  const coords = await svg.evaluate(node => {
    const values: number[] = []
    for (const line of node.querySelectorAll('polyline')) {
      const raw = line.getAttribute('points') || ''
      for (const pair of raw.trim().split(/\s+/)) {
        if (!pair) continue
        const [x, y] = pair.split(',').map(Number)
        values.push(x, y)
      }
    }
    for (const circle of node.querySelectorAll('circle')) {
      values.push(Number(circle.getAttribute('cx')), Number(circle.getAttribute('cy')))
    }
    return values
  })
  expect(coords.length).toBeGreaterThan(0)
  for (const value of coords) {
    expect(Number.isFinite(value)).toBe(true)
  }
}

for (const viewport of [{ width: 1366, height: 780 }, { width: 390, height: 844 }]) {
  test(`sidebar layout, full details, multiline textarea, empty text and design consistency at ${viewport.width}`, async ({ page }) => {
    const { preview, before } = await openPreview(page, viewport)
    const side = await ensureSideOpen(page)

    const checkedIds = ['pt-str-256', 'pt-str-multiline', 'pt-num-tiny', 'pt-num-huge20']
    const layout = await measureSidebar(page, checkedIds)
    expect.soft(layout.asideOverflow).toBeLessThanOrEqual(1)
    expect.soft(layout.scrollOverflow).toBeLessThanOrEqual(1)
    for (const row of layout.rows) {
      expect.soft(row.nameWidth, `${row.id} name should not be squeezed out`).toBeGreaterThan(row.rowWidth * 0.15)
      expect.soft(row.valRightGap, `${row.id} value should stay inside sidebar`).toBeLessThanOrEqual(1)
      expect.soft(row.iconRightGap, `${row.id} chevron should stay inside sidebar`).toBeLessThanOrEqual(1)
    }

    // Empty string row displays "" and stays good quality; blank string stays visible.
    const emptyVal = side.locator('.dx-signal[data-point-id="pt-str-empty"] .dx-signal-row strong')
    await expect.soft(emptyVal).toHaveText('""')
    await expect.soft(emptyVal).not.toContainText(/无效|离线|已过期/)
    const blankVal = side.locator('.dx-signal[data-point-id="pt-str-blank"] .dx-signal-row strong')
    expect.soft((await blankVal.innerText()).trim().length).toBeGreaterThan(0)

    // Expanded details show copyable full raw reading without horizontal overflow.
    for (const [id, expected] of [
      ['pt-str-256', STR_256],
      ['pt-str-spaces', STR_SPACES],
      ['pt-str-multiline', STR_MULTILINE]
    ] as const) {
      const row = side.locator(`.dx-signal[data-point-id="${id}"]`)
      await row.locator('.dx-signal-row').click()
      const full = row.locator('.dx-signal-details .dx-reading-full')
      await expect(full).toBeVisible()
      expect(await full.textContent()).toContain(expected)
      expect(await full.evaluate(el => getComputedStyle(el).userSelect)).not.toBe('none')
    }
    const expandedOverflow = await side.locator('.dx-live-scroll').evaluate(el => el.scrollWidth - el.clientWidth)
    expect.soft(expandedOverflow).toBeLessThanOrEqual(1)

    // String simulator uses textarea and preserves newlines on edit and apply.
    const multiRow = side.locator('.dx-signal[data-point-id="pt-str-multiline"]')
    const textarea = multiRow.locator('.dx-simulator textarea')
    await expect(textarea).toBeVisible()
    expect(await textarea.inputValue()).toBe(STR_MULTILINE)
    const edited = '手动第一行\n手动第二行\n  保留缩进第三行'
    await textarea.fill(edited)
    expect(await multiRow.locator('.dx-reading-full').textContent()).toContain(STR_MULTILINE)
    await multiRow.locator('.dx-simulator').getByRole('button', { name: '应用' }).click()
    await expect.poll(() => multiRow.locator('.dx-reading-full').textContent()).toContain(edited)

    await preview.getByRole('button', { name: '返回编辑' }).click()
    expect(await download(page)).toEqual(before)
  })
}

test('tiny and extreme numbers avoid zero false-positives, distinguish alarm limit, and keep trend points finite', async ({ page }) => {
  const { preview, before } = await openPreview(page, { width: 1366, height: 780 })
  const side = await ensureSideOpen(page)

  // Tiny non-zero reading must not be displayed as zero.
  const tinyRow = side.locator('.dx-signal[data-point-id="pt-num-tiny"]')
  const tinyText = await tinyRow.locator('.dx-signal-row strong').innerText()
  expect.soft(tinyText.trim()).not.toMatch(/^-?0(?:\.0+)?(?:\s|$)/)
  expect.soft(parseLeadingNumber(tinyText)).toBeGreaterThan(0)

  // Trend points for both tiny and ±1e308 range must be finite, and tiny min/max must not collapse to 0 - 0.
  await tinyRow.locator('.dx-signal-row').click()
  await expectFiniteTrace(tinyRow)
  const tinyRange = await tinyRow.locator('.dx-trace figcaption span').innerText()
  expect.soft(tinyRange.trim()).not.toMatch(/^0(?:\.0+)?\s*[–-]\s*0(?:\.0+)?$/)

  const hugeRow = side.locator('.dx-signal[data-point-id="pt-num-huge308"]')
  await hugeRow.locator('.dx-signal-row').click()
  await expectFiniteTrace(hugeRow)

  // Tiny low-limit alarm must distinguish trigger value from limit value and neither may display as zero.
  await side.locator('> nav button', { hasText: '告警' }).click()
  const tinyAlarm = side.locator('.dx-incident[data-point-id="pt-num-tiny"]')
  await expect(tinyAlarm).toBeVisible()
  await expect(tinyAlarm).toContainText('低于下限')
  const limitLine = await tinyAlarm.locator('p').filter({ hasText: '触发值' }).innerText()
  const match = limitLine.match(/触发值\s+(.+?)\s*·\s*限值\s+(.+)/)
  expect(match).toBeTruthy()
  const [, triggerDisplay, limitDisplay] = match!
  expect(triggerDisplay.trim()).not.toBe(limitDisplay.trim())
  expect(parseLeadingNumber(triggerDisplay)).toBeGreaterThan(0)
  expect(parseLeadingNumber(limitDisplay)).toBeGreaterThan(0)
  expect(parseLeadingNumber(triggerDisplay)).toBeLessThan(parseLeadingNumber(limitDisplay))

  const alarmOverflow = await side.locator('.dx-live-scroll').evaluate(el => el.scrollWidth - el.clientWidth)
  expect.soft(alarmOverflow).toBeLessThanOrEqual(1)

  await preview.getByRole('button', { name: '返回编辑' }).click()
  expect(await download(page)).toEqual(before)
})

test('long string readout does not significantly shrink fit-to-window canvas scale', async ({ page }) => {
  const { preview, before } = await openPreview(page, { width: 1366, height: 780 })
  const fitButton = preview.locator('.dx-map-controls button[title="适合窗口"]')
  const zoomOutput = preview.locator('.dx-map-controls output')

  // Measure fit scale with the 256-char string active.
  await preview.getByTitle('收起监视面板').click()
  await fitButton.click()
  const zoomWithLong = parseInt(await zoomOutput.innerText(), 10)
  expect(zoomWithLong).toBeGreaterThan(0)

  // Override 256-char point to a short bad reading and measure fit scale again under the same viewport.
  const side = await ensureSideOpen(page)
  const strRow = side.locator('.dx-signal[data-point-id="pt-str-256"]')
  await strRow.locator('.dx-signal-row').click()
  await strRow.locator('.dx-simulator').getByRole('button', { name: '模拟坏值' }).click()
  await expect(strRow.locator('.dx-signal-row strong')).toContainText('无效')

  await preview.getByTitle('收起监视面板').click()
  await fitButton.click()
  const zoomWithShort = parseInt(await zoomOutput.innerText(), 10)
  expect(zoomWithShort).toBeGreaterThan(0)
  expect(zoomWithLong / zoomWithShort).toBeGreaterThanOrEqual(0.85)

  await preview.getByRole('button', { name: '返回编辑' }).click()
  expect(await download(page)).toEqual(before)
})
