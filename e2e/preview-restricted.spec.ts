import type { Binding, Drawing, Point } from '../src/monitor/model'
import { download, expect, expectDrawing, load, station, test, type Page } from './fixtures'

type RGB = readonly [number, number, number]

const ANCHOR_COLOR: RGB = [249, 115, 22] // #F97316
const LOCKED_GROUP_COLOR: RGB = [217, 70, 239] // #D946EF
const LOCKED_CHILD_COLOR: RGB = [14, 165, 233] // #0EA5E9
const CONDITIONAL_COLOR: RGB = [34, 197, 94] // #22C55E

function makePoint(
  id: string,
  entityId: string,
  name: string,
  key: string,
  opts: Partial<Point> & { value?: number | boolean | string } = {}
): Point {
  const type = opts.type || 'number'
  const { value, ...rest } = opts
  return {
    id,
    name,
    entityId,
    sourceId: 'sim',
    key,
    type,
    unit: opts.unit ?? (type === 'number' ? 'A' : ''),
    precision: opts.precision ?? (type === 'number' ? 1 : 0),
    trueText: opts.trueText ?? '合闸',
    falseText: opts.falseText ?? '分闸',
    simulation: {
      mode: 'constant',
      value: value ?? (type === 'boolean' ? true : 50),
      amplitude: 0,
      periodSec: 20
    },
    ...rest
  }
}

function makeBinding(pointId: string, effect: Binding['effect'], patch: Partial<Binding> = {}): Binding {
  return {
    pointId,
    effect,
    when: effect === 'visible' ? 'on' : 'always',
    threshold: 0,
    activeColor: '#008879',
    inactiveColor: '#8193A7',
    speed: 1,
    prefix: '',
    reverse: false,
    ...patch
  }
}

function buildRestrictedDrawing(): Drawing {
  return {
    schemaVersion: 2,
    project: {
      name: '运行预览受限图元回归',
      description: '验证锁定组合/锁定子项点击、空组合/隐藏图形/无关联/条件显隐告警定位失败保护',
      background: '#F6F9FD',
      sources: [
        { id: 'sim', name: '本地模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 }
      ],
      entities: [
        { id: 'dev-anchor', code: 'ANCHOR', name: '中心基准设备', kind: '母线', voltage: '10 kV', location: 'I段' },
        { id: 'dev-locked-grp', code: 'LK-GRP', name: '锁定组合间隔', kind: '间隔', voltage: '10 kV', location: 'I段' },
        { id: 'dev-locked-child', code: 'LK-CHILD', name: '锁定子项表计', kind: '表计', voltage: '10 kV', location: 'I段' },
        { id: 'dev-empty-grp', code: 'GRP-EMPTY', name: '空组合设备', kind: '间隔', voltage: '10 kV', location: 'II段' },
        { id: 'dev-hidden', code: 'DEV-HID', name: '隐藏图形设备', kind: '测温', voltage: '10 kV', location: 'II段' },
        { id: 'dev-unlinked', code: 'DEV-NONE', name: '无关联图形设备', kind: '保护屏', voltage: '10 kV', location: 'II段' },
        { id: 'dev-cond', code: 'DEV-COND', name: '条件显隐设备', kind: '测温', voltage: '10 kV', location: 'III段' }
      ],
      points: [
        makePoint('pt-anchor', 'dev-anchor', '基准电压', 'anchor.v', { value: 10.2, high: 12, unit: 'kV' }),
        makePoint('pt-locked-grp', 'dev-locked-grp', '锁定组合电流', 'lk_grp.i', { value: 66.5, high: 100, unit: 'A' }),
        makePoint('pt-locked-child', 'dev-locked-child', '锁定子项电压', 'lk_child.v', { value: 10.6, high: 12, unit: 'kV' }),
        makePoint('pt-empty-alarm', 'dev-empty-grp', '空组合越限电流', 'empty.i', { value: 210.0, high: 100, unit: 'A' }),
        makePoint('pt-hidden-alarm', 'dev-hidden', '隐藏设备温度', 'hid.temp', { value: 92.0, high: 75, unit: '°C' }),
        makePoint('pt-unlinked-alarm', 'dev-unlinked', '无关联设备电压', 'none.v', { value: 13.4, high: 11, unit: 'kV' }),
        makePoint('pt-cond-flag', 'dev-cond', '条件显隐开关', 'cond.flag', {
          type: 'boolean',
          value: false,
          trueText: '显示',
          falseText: '隐藏'
        }),
        makePoint('pt-cond-alarm', 'dev-cond', '条件显隐温度', 'cond.temp', { value: 98.0, high: 80, unit: '°C' })
      ]
    },
    children: [
      {
        tag: 'Rect',
        uuid: 'u-anchor',
        name: '中心基准图形',
        position: [-60, -40],
        scale: [1, 1],
        rotate: 0,
        index: 0,
        width: 120,
        height: 80,
        style: { fillStyle: '#F97316', strokeStyle: '#C2410C', lineWidth: 2 },
        userData: { entityId: 'dev-anchor' }
      },
      {
        tag: 'Group',
        uuid: 'u-locked-grp',
        name: '锁定组合',
        position: [-260, -40],
        scale: [1, 1],
        rotate: 0,
        index: 0,
        locked: true,
        style: {},
        userData: { entityId: 'dev-locked-grp' },
        children: [
          {
            tag: 'Rect',
            uuid: 'u-locked-grp-rect',
            name: '锁定组合底框',
            position: [0, 0],
            scale: [1, 1],
            rotate: 0,
            index: 0,
            width: 120,
            height: 80,
            style: { fillStyle: '#D946EF', strokeStyle: '#86198F', lineWidth: 2 },
            userData: {}
          }
        ]
      },
      {
        tag: 'Group',
        uuid: 'u-child-grp',
        name: '含锁定子项组合',
        position: [140, -40],
        scale: [1, 1],
        rotate: 0,
        index: 0,
        style: {},
        userData: {},
        children: [
          {
            tag: 'Rect',
            uuid: 'u-locked-child-rect',
            name: '锁定子项图形',
            position: [0, 0],
            scale: [1, 1],
            rotate: 0,
            index: 0,
            width: 120,
            height: 80,
            locked: true,
            style: { fillStyle: '#0EA5E9', strokeStyle: '#0369A1', lineWidth: 2 },
            userData: { entityId: 'dev-locked-child' }
          }
        ]
      },
      {
        tag: 'Group',
        uuid: 'u-empty-grp',
        name: '空组合',
        position: [320, -40],
        scale: [1, 1],
        rotate: 0,
        index: 0,
        style: {},
        userData: { entityId: 'dev-empty-grp' },
        children: []
      },
      {
        tag: 'Rect',
        uuid: 'u-hidden-rect',
        name: '已隐藏图形',
        position: [-260, 100],
        scale: [1, 1],
        rotate: 0,
        index: 0,
        visible: false,
        width: 120,
        height: 60,
        style: { fillStyle: '#64748B', strokeStyle: '#334155', lineWidth: 2 },
        userData: { entityId: 'dev-hidden' }
      },
      {
        tag: 'Rect',
        uuid: 'u-cond-rect',
        name: '条件显隐图形',
        position: [-60, 100],
        scale: [1, 1],
        rotate: 0,
        index: 0,
        visible: true,
        width: 120,
        height: 60,
        style: { fillStyle: '#22C55E', strokeStyle: '#15803D', lineWidth: 2 },
        userData: {
          entityId: 'dev-cond',
          bindings: [makeBinding('pt-cond-flag', 'visible', { when: 'on' })]
        }
      }
    ] as Drawing['children']
  }
}

async function scanColor(page: Page, rgb: RGB, tolerance = 24) {
  return page.locator('.dx-run-canvas canvas').evaluate((canvas: HTMLCanvasElement, arg) => {
    const { width, height } = canvas
    const rect = canvas.getBoundingClientRect()
    if (!width || !height || !rect.width || !rect.height) {
      return { count: 0, clientX: 0, clientY: 0, relX: 0, relY: 0 }
    }
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    const [tr, tg, tb] = arg.rgb
    const tol = arg.tolerance
    let count = 0
    let sumX = 0
    let sumY = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4
        if (
          data[idx + 3] > 200 &&
          Math.abs(data[idx] - tr) <= tol &&
          Math.abs(data[idx + 1] - tg) <= tol &&
          Math.abs(data[idx + 2] - tb) <= tol
        ) {
          count++
          sumX += x
          sumY += y
        }
      }
    }
    if (!count) return { count: 0, clientX: 0, clientY: 0, relX: 0, relY: 0 }
    const relX = (sumX / count) * (rect.width / width)
    const relY = (sumY / count) * (rect.height / height)
    return {
      count,
      clientX: rect.left + relX,
      clientY: rect.top + relY,
      relX,
      relY
    }
  }, { rgb, tolerance })
}

async function enterRestrictedPreview(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await station(page)
  const doc = buildRestrictedDrawing()
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText(doc.project.name)
  const before = await download(page)
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '运行预览' })
  await expect(preview).toBeVisible()
  await expect(preview.locator('.dx-run-footer')).toContainText('正常测点 8 / 8')
  await expectDrawing(page, '.dx-run-canvas canvas')
  return { preview, before }
}

for (const [label, width, height] of [
  ['1366x768', 1366, 768],
  ['390x780', 390, 780]
] as const) {
  const narrow = width < 850

  test(`locked group and locked child are clickable in preview without modifying design JSON (${label})`, async ({ page }) => {
    const { preview, before } = await enterRestrictedPreview(page, width, height)

    await expect.poll(async () => (await scanColor(page, LOCKED_GROUP_COLOR)).count).toBeGreaterThan(200)
    await expect.poll(async () => (await scanColor(page, LOCKED_CHILD_COLOR)).count).toBeGreaterThan(200)

    const lockedGroup = await scanColor(page, LOCKED_GROUP_COLOR)
    await page.mouse.click(lockedGroup.clientX, lockedGroup.clientY)

    const panel = preview.locator('.dx-live')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('button', { name: '← 所有设备' })).toBeVisible()
    await expect(panel.locator('.dx-asset')).toHaveCount(1)
    await expect(panel).toContainText('锁定组合间隔')
    await expect(panel).toContainText('LK-GRP')
    await expect(panel.locator('[data-point-id="pt-locked-grp"]')).toContainText('66.5 A')

    if (narrow) {
      await panel.locator('.dx-close-panel').click()
      await expect(panel).toBeHidden()
    }

    const lockedChild = await scanColor(page, LOCKED_CHILD_COLOR)
    await page.mouse.click(lockedChild.clientX, lockedChild.clientY)

    await expect(panel).toBeVisible()
    await expect(panel.getByRole('button', { name: '← 所有设备' })).toBeVisible()
    await expect(panel.locator('.dx-asset')).toHaveCount(1)
    await expect(panel).toContainText('锁定子项表计')
    await expect(panel).toContainText('LK-CHILD')
    await expect(panel.locator('[data-point-id="pt-locked-child"]')).toContainText('10.6 kV')

    await preview.getByRole('button', { name: '返回编辑' }).click()
    await expect(preview).toHaveCount(0)
    expect(await download(page)).toEqual(before)
  })

  test(`failed alarm locate for empty group, hidden graphic and unlinked device preserves alarms, readings, canvas and drawer (${label})`, async ({ page }) => {
    const { preview } = await enterRestrictedPreview(page, width, height)

    await expect(preview.getByRole('button', { name: '4 告警' })).toBeVisible()
    await expect.poll(async () => (await scanColor(page, ANCHOR_COLOR)).count).toBeGreaterThan(200)

    const anchorBefore = await scanColor(page, ANCHOR_COLOR)
    const zoomOutput = preview.locator('.dx-map-controls output')
    const zoomBefore = (await zoomOutput.textContent())?.trim() || ''
    expect(zoomBefore).toMatch(/^\d+%$/)

    await preview.getByRole('button', { name: '4 告警' }).click()
    const panel = preview.locator('.dx-live')
    const alarmsTab = panel.locator('nav button').filter({ hasText: '告警' })
    await expect(panel).toBeVisible()
    await expect(alarmsTab).toHaveAttribute('aria-pressed', 'true')

    const cases = [
      { pointId: 'pt-empty-alarm', hint: '没有可定位的图形' },
      { pointId: 'pt-hidden-alarm', hint: '图形已隐藏' },
      { pointId: 'pt-unlinked-alarm', hint: '此设备尚未关联可见图形' }
    ] as const

    for (const item of cases) {
      const incident = panel.locator(`.dx-incident[data-point-id="${item.pointId}"]`)
      await expect(incident).toBeVisible()
      await incident.getByRole('button', { name: '定位', exact: true }).click()

      await expect(page.locator('.ant-message-notice').filter({ hasText: item.hint }).last()).toBeVisible()
      // Consecutive failed locations must replace the previous explanation.
      // A stack of notices can sit right over the equipment on a narrow map.
      const feedback = page.locator('.ant-message-notice').filter({ hasText: /没有可定位的图形|图形已隐藏|尚未关联可见图形/ })
      await expect(feedback).toHaveCount(1)
      await expect(panel).toBeVisible()
      await expect(alarmsTab).toHaveAttribute('aria-pressed', 'true')
      await expect(incident).toBeVisible()

      await expect(zoomOutput).toHaveText(zoomBefore)
      const anchorAfter = await scanColor(page, ANCHOR_COLOR)
      expect(anchorAfter.count).toBeGreaterThan(Math.floor(anchorBefore.count * 0.85))
      expect(Math.abs(anchorAfter.relX - anchorBefore.relX)).toBeLessThan(2)
      expect(Math.abs(anchorAfter.relY - anchorBefore.relY)).toBeLessThan(2)
    }

    // Readings remain accessible after failed locates.
    await panel.locator('nav button').filter({ hasText: '实时数据' }).click()
    await expect(panel.locator('[data-point-id="pt-empty-alarm"]')).toContainText('210.0 A')
    await expect(panel.locator('[data-point-id="pt-hidden-alarm"]')).toContainText('92.0 °C')
    await expect(panel.locator('[data-point-id="pt-unlinked-alarm"]')).toContainText('13.4 kV')

    // Canvas remains interactive (zoom, pan, and click selection).
    if (narrow) {
      await panel.locator('.dx-close-panel').click()
      await expect(panel).toBeHidden()
    }

    await preview.getByRole('button', { name: '放大', exact: true }).click()
    await expect.poll(async () => ((await zoomOutput.textContent()) || '').trim()).not.toBe(zoomBefore)
    expect((await zoomOutput.textContent())?.trim()).toMatch(/^\d+%$/)

    await preview.getByRole('button', { name: '适合窗口', exact: true }).click()
    const expectFittedAnchor = async () => {
      // The previous frame may still have all its pixels while the next draw is queued.
      await expect.poll(async () => {
        const anchor = await scanColor(page, ANCHOR_COLOR)
        return anchor.count > 200 && Math.abs(anchor.relX - anchorBefore.relX) < 2 &&
          Math.abs(anchor.relY - anchorBefore.relY) < 2
      }).toBe(true)
    }
    await expectFittedAnchor()
    const beforePan = await scanColor(page, ANCHOR_COLOR)

    const canvasBox = await preview.locator('.dx-run-canvas canvas').boundingBox()
    expect(canvasBox).not.toBeNull()
    const dragY = canvasBox!.y + Math.min(40, canvasBox!.height * 0.2)
    const dragStartX = canvasBox!.x + canvasBox!.width * 0.35
    await page.mouse.move(dragStartX, dragY)
    await page.mouse.down()
    await page.mouse.move(dragStartX + 60, dragY, { steps: 6 })
    await page.mouse.up()

    await expect.poll(async () => Math.abs((await scanColor(page, ANCHOR_COLOR)).relX - beforePan.relX)).toBeGreaterThan(20)

    await preview.getByRole('button', { name: '适合窗口', exact: true }).click()
    await expectFittedAnchor()
    const anchorFit = await scanColor(page, ANCHOR_COLOR)
    await page.mouse.click(anchorFit.clientX, anchorFit.clientY)
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('button', { name: '← 所有设备' })).toBeVisible()
    await expect(panel.locator('.dx-asset')).toHaveCount(1)
    await expect(panel).toContainText('中心基准设备')
    await expect(panel.locator('[data-point-id="pt-anchor"]')).toContainText('10.2 kV')
  })
}

test('conditionally hidden graphic reports hidden on alarm locate until runtime condition shows it', async ({ page }) => {
  const { preview, before } = await enterRestrictedPreview(page, 1366, 768)

  await expect.poll(async () => (await scanColor(page, ANCHOR_COLOR)).count).toBeGreaterThan(200)
  expect((await scanColor(page, CONDITIONAL_COLOR)).count).toBe(0)

  const anchorBefore = await scanColor(page, ANCHOR_COLOR)
  const panel = preview.locator('.dx-live')

  await preview.getByRole('button', { name: '4 告警' }).click()
  const alarmsTab = panel.locator('nav button').filter({ hasText: '告警' })
  await expect(alarmsTab).toHaveAttribute('aria-pressed', 'true')

  const condIncident = panel.locator('.dx-incident[data-point-id="pt-cond-alarm"]')
  await expect(condIncident).toBeVisible()
  await condIncident.getByRole('button', { name: '定位', exact: true }).click()

  await expect(page.locator('.ant-message-notice').filter({ hasText: '图形已隐藏' }).last()).toBeVisible()
  await expect(alarmsTab).toHaveAttribute('aria-pressed', 'true')
  const anchorAfter = await scanColor(page, ANCHOR_COLOR)
  expect(anchorAfter.count).toBeGreaterThan(Math.floor(anchorBefore.count * 0.85))
  expect(Math.abs(anchorAfter.relX - anchorBefore.relX)).toBeLessThan(2)

  // Turn the runtime visibility condition on via simulator.
  await panel.locator('nav button').filter({ hasText: '实时数据' }).click()
  const flagSignal = panel.locator('[data-point-id="pt-cond-flag"]')
  await flagSignal.locator('.dx-signal-row').click()
  await flagSignal.getByRole('button', { name: '显示', exact: true }).click()
  await expect(flagSignal.locator('strong')).toContainText('显示')
  await expect.poll(async () => (await scanColor(page, CONDITIONAL_COLOR)).count).toBeGreaterThan(200)

  // Now locating the same alarm succeeds and focuses the revealed graphic.
  await panel.locator('nav button').filter({ hasText: '告警' }).click()
  await condIncident.getByRole('button', { name: '定位', exact: true }).click()
  const valuesTab = panel.locator('nav button').filter({ hasText: '实时数据' })
  await expect(valuesTab).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.getByRole('button', { name: '← 所有设备' })).toBeVisible()
  await expect(panel.locator('.dx-asset')).toHaveCount(1)
  await expect(panel).toContainText('条件显隐设备')
  await expect(panel.locator('[data-point-id="pt-cond-alarm"]')).toContainText('98.0 °C')
  await expect.poll(async () => (await scanColor(page, CONDITIONAL_COLOR)).count).toBeGreaterThan(200)

  await preview.getByRole('button', { name: '返回编辑' }).click()
  await expect(preview).toHaveCount(0)
  expect(await download(page)).toEqual(before)
})
