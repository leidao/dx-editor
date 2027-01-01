import { readFile } from 'node:fs/promises'
import { test, expect, station, load, download } from './fixtures'
import type { Drawing, Entity, Point } from '../src/monitor/model'

function makeBoxGraphic(uuid: string, entityId: string, name: string, x: number, y: number) {
  return {
    tag: 'Rect',
    uuid,
    name,
    width: 120,
    height: 60,
    position: [x, y],
    style: {
      fillStyle: '#FFFFFF',
      strokeStyle: '#183452',
      lineWidth: 2,
    },
    userData: { entityId, bindings: [] },
  }
}

function buildSingleDevice1000Alarms(): Drawing {
  const entityId = 'ent-single'
  const points: Point[] = []
  for (let i = 1; i <= 1000; i++) {
    const num = String(i).padStart(4, '0')
    points.push({
      id: `pt-${num}`,
      entityId,
      sourceId: 'sim-1',
      name: `通道 ${num}`,
      key: `sub01.ch${num}`,
      type: 'number',
      unit: 'A',
      precision: 1,
      low: 0,
      high: 100,
      trueText: '合闸',
      falseText: '分闸',
      simulation: { mode: 'constant', value: 120, amplitude: 0, periodSec: 20 },
    })
  }
  return {
    schemaVersion: 2,
    project: {
      name: '单设备千点越限测试',
      description: '验证单设备 1000 个恒定越限点的分页、检索、确认与恢复',
      background: '#F6F9FD',
      sources: [
        { id: 'sim-1', name: '本地模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 },
      ],
      entities: [
        {
          id: entityId,
          code: 'SUB-01',
          name: '1# 主变电站',
          kind: '主变压器',
          voltage: '110kV',
          location: '主变室',
        },
      ],
      points,
    },
    children: [makeBoxGraphic('gfx-single', entityId, '1# 主变电站', 160, 120) as never],
  }
}

function buildMultiDeviceDrawing(entityCount = 30, pointsPerEntity = 10): Drawing {
  const entities: Entity[] = []
  const points: Point[] = []
  const children: unknown[] = []
  for (let i = 1; i <= entityCount; i++) {
    const num = String(i).padStart(4, '0')
    const entityId = `ent-${num}`
    entities.push({
      id: entityId,
      code: `DEV-${num}`,
      name: `${i}# 馈线柜`,
      kind: '开关柜',
      voltage: '10kV',
      location: `配电室-${i}`,
    })
    // Last entity intentionally has no canvas graphic to verify locate feedback.
    if (i < entityCount) {
      children.push(makeBoxGraphic(`gfx-${num}`, entityId, `${i}# 馈线柜`, 80 + ((i - 1) % 6) * 160, 80 + Math.floor((i - 1) / 6) * 100))
    }
    for (let j = 1; j <= pointsPerEntity; j++) {
      const pNum = String(j).padStart(2, '0')
      const exceeding = j <= 5
      points.push({
        id: `pt-${num}-${pNum}`,
        entityId,
        sourceId: 'sim-1',
        name: `DEV-${num} 测点${pNum}`,
        key: `dev${num}.p${pNum}`,
        type: 'number',
        unit: 'A',
        precision: 1,
        low: 0,
        high: 100,
        trueText: '合闸',
        falseText: '分闸',
        simulation: { mode: 'constant', value: exceeding ? 150 : 40, amplitude: 0, periodSec: 20 },
      })
    }
  }
  return {
    schemaVersion: 2,
    project: {
      name: '多设备预览分页测试',
      description: '验证多设备实时数据与告警检索分页',
      background: '#F6F9FD',
      sources: [
        { id: 'sim-1', name: '本地模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 },
      ],
      entities,
      points,
    },
    children: children as Drawing['children'],
  }
}

test('small project preview keeps default layout without pagination', async ({ page }) => {
  await station(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  const preview = page.getByRole('dialog', { name: '运行预览' })
  await expect(preview.getByText('正常测点 15 / 15')).toBeVisible()
  await expect(preview.locator('.dx-signal')).toHaveCount(15)
  await expect(preview.locator('.dx-preview-pagination')).toHaveCount(0)

  await preview.getByTestId('drawer-subtab-alarms').click()
  await expect(preview.getByText('暂无活动告警')).toBeVisible()
  await expect(preview.locator('.dx-preview-pagination')).toHaveCount(0)

  await preview.getByRole('button', { name: '返回编辑' }).click()
  await expect(preview).toHaveCount(0)
})

test('single device with 1000 exceeding points paginates telemetry & alarms, supports search, ack filter, recovery and cleanup', async ({ page }) => {
  await station(page)
  const doc = buildSingleDevice1000Alarms()
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText('单设备千点越限测试')

  await page.getByRole('button', { name: '运行预览' }).click()
  const preview = page.getByRole('dialog', { name: '运行预览' })

  // Full runtime counts are preserved while rendered rows stay <= 50
  await expect(preview.getByText('正常测点 1000 / 1000')).toBeVisible()
  await expect(preview.getByRole('button', { name: '1000 告警' })).toBeVisible()
  await expect(preview.locator('.dx-signal')).toHaveCount(50)
  const telemetryPager = preview.locator('.dx-preview-pagination')
  await expect(telemetryPager).toBeVisible()
  await expect(telemetryPager).toContainText('1000')

  // Go to last page (page 20) in telemetry
  await telemetryPager.getByTitle('20', { exact: true }).click()
  await expect(preview.locator('.dx-signal')).toHaveCount(50)
  await expect(preview.locator('[data-point-id="pt-1000"]')).toBeVisible()

  // Search by point path in all-devices view
  const telemetrySearch = preview.locator('.dx-live-filter input')
  await telemetrySearch.fill('sub01.ch0999')
  await expect(preview.locator('.dx-signal')).toHaveCount(1)
  await expect(preview.locator('[data-point-id="pt-0999"]')).toBeVisible()
  await expect(telemetryPager).toHaveCount(0)
  await telemetrySearch.fill('')
  await expect(preview.locator('.dx-signal')).toHaveCount(50)

  // Switch to Alarms tab: full 1000 count, <= 50 mounted per page
  await preview.getByRole('button', { name: '1000 告警' }).click()
  await expect(preview.locator('.dx-incident')).toHaveCount(50)
  const alarmPager = preview.locator('.dx-preview-pagination')
  await expect(alarmPager).toBeVisible()
  await expect(alarmPager).toContainText('1000')

  // Navigate to last page (page 20) of alarms
  await alarmPager.getByTitle('20', { exact: true }).click()
  await expect(preview.locator('.dx-incident')).toHaveCount(50)

  // Search specific alarm by point path and acknowledge ONLY this one
  const alarmSearch = preview.locator('.dx-live-filter input')
  await alarmSearch.fill('sub01.ch0999')
  await expect(preview.locator('.dx-incident')).toHaveCount(1)
  await expect(preview.locator('.dx-incident')).toContainText('通道 0999')
  await preview.locator('.dx-incident').getByRole('button', { name: '确认告警' }).click()
  await expect(preview.locator('.dx-incident')).toContainText('已确认，等待恢复')

  // Filter by acknowledged status: only 1 acknowledged, 999 unacknowledged
  await alarmSearch.fill('')
  await preview.getByRole('button', { name: '已确认', exact: true }).click()
  await expect(preview.locator('.dx-incident')).toHaveCount(1)
  await expect(preview.locator('.dx-incident')).toContainText('通道 0999')

  await preview.getByRole('button', { name: '未确认', exact: true }).click()
  await expect(preview.locator('.dx-incident')).toHaveCount(50)
  await expect(alarmPager).toContainText('999')
  await alarmSearch.fill('sub01.ch0999')
  await expect(preview.locator('.dx-incident')).toHaveCount(0)

  // Check the target before a click or search can bring it into view.
  await alarmSearch.fill('')
  await preview.getByRole('button', { name: '已确认', exact: true }).click()
  await preview.locator('.dx-incident').getByRole('button', { name: '定位', exact: true }).click()

  await expect(preview.getByRole('button', { name: /所有设备/ })).toBeVisible()
  await expect(preview.locator('.dx-signal')).toHaveCount(50)
  await expect(telemetryPager.locator('.ant-pagination-item-active')).toHaveText('20')
  const pt999 = preview.locator('.dx-signal[data-point-id="pt-0999"]')
  const readings = preview.locator('.dx-live-scroll')
  await expect(pt999).toHaveClass(/is-located/)
  await expect(pt999).toBeInViewport({ ratio: 1 })
  expect(await readings.evaluate(node => node.scrollTop)).toBeGreaterThan(0)
  await expect(pt999.getByText('sub01.ch0999', { exact: true })).toBeVisible()
  await expect(pt999.locator('strong')).toHaveText('120.0 A')
  await expect(pt999.locator('.dx-signal-row')).toHaveAttribute('aria-expanded', 'false')
  await expect(pt999.locator('.dx-simulator')).toHaveCount(0)

  // New samples must leave a manually scrolled list in place.
  await readings.evaluate(node => { node.scrollTop = 0 })
  const first = readings.locator('.dx-signal').first()
  await first.locator('.dx-signal-row').click()
  const sampledAt = first.locator('time')
  await expect(sampledAt).not.toHaveText(await sampledAt.innerText())
  expect(await readings.evaluate(node => node.scrollTop)).toBe(0)

  // Search inside single-device view and recover pt-0999 via manual override
  const singleSearch = preview.locator('.dx-live-filter input')
  await expect(singleSearch).toBeVisible()
  await singleSearch.fill('sub01.ch0999')
  await expect(preview.locator('.dx-signal')).toHaveCount(1)
  await pt999.getByRole('button', { name: /通道 0999/ }).click()
  await pt999.getByLabel('模拟值 通道 0999').fill('50')
  await pt999.getByRole('button', { name: '应用' }).click()
  await pt999.getByRole('button', { name: '定位测点' }).click()
  await expect(singleSearch).toHaveValue('sub01.ch0999')
  await expect(preview.locator('.dx-signal')).toHaveCount(1)

  // Active alarm count drops to 999 and recovered tab shows pt-0999
  await expect(preview.getByRole('button', { name: '999 告警' })).toBeVisible()
  await preview.getByRole('button', { name: '999 告警' }).click()
  await preview.getByRole('button', { name: '已恢复' }).click()
  await expect(preview.locator('.dx-incident')).toHaveCount(1)
  await expect(preview.locator('.dx-incident')).toContainText('通道 0999')
  await expect(preview.locator('.dx-incident')).toContainText('恢复于')
  await preview.locator('.dx-incident .dx-event-link').click()
  await expect(pt999).toHaveClass(/is-located/)
  await expect(pt999).toBeInViewport({ ratio: 1 })
  await expect(pt999.locator('strong')).toHaveText('50.0 A')
  await preview.getByRole('button', { name: /所有设备/ }).click()
  await expect(preview.locator('.dx-signal.is-located')).toHaveCount(0)
  await expect(telemetryPager.locator('.ant-pagination-item-active')).toHaveText('1')
  await expect(preview.locator('[data-point-id="pt-0001"]')).toBeInViewport()

  // Exit preview cleanly and verify design file is untouched
  await preview.getByRole('button', { name: '返回编辑' }).click()
  await expect(preview).toHaveCount(0)
  const exported = await download(page)
  expect(exported.project.points).toHaveLength(1000)
})

test('100 simultaneous simulators export 20000 readings from one sampling instant', async ({ page }) => {
  await station(page)
  const doc = buildMultiDeviceDrawing(100, 200)
  const { project } = doc
  project.sources = project.entities.map(({ id, name }) => ({
    id, name: '模拟源-' + name, kind: 'sim', url: '', intervalMs: 500, staleMs: 5000
  }))
  for (const point of project.points) point.sourceId = point.entityId
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText(project.name)
  await page.getByRole('button', { name: '运行预览' }).click()
  const preview = page.getByRole('dialog', { name: '运行预览' })
  await expect(preview.getByText('正常测点 20000 / 20000')).toBeVisible()
  await expect(preview.getByRole('button', { name: /\b500 告警$/ })).toBeVisible()
  await expect(preview.locator('.dx-signal')).toHaveCount(50)
  await preview.getByTestId('preview-more-menu').click()
  await page.getByTestId('more-export-records').click()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '下载测点快照 CSV' }).click()
  ])
  // All fields in this fixture are single-line and comma-free.
  const [header, ...rows] = (await readFile(await file.path(), 'utf8')).trimEnd().split('\r\n')
  const column = header.split(',').indexOf('采样时间')
  expect(rows).toHaveLength(20000)
  const times = new Set(rows.map(row => row.split(',')[column]))
  expect(times.size).toBe(1)
  expect([...times][0]).toMatch(/T\d\d:\d\d:\d\d\.\d{3}Z$/)
  await page.keyboard.press('Escape')
  await preview.getByRole('button', { name: '返回编辑' }).click()
  await expect(preview).toBeHidden()
})

test('multi-device preview supports device/point/path search, pagination, ack filter and missing-graphic locate feedback', async ({ page }) => {
  await station(page)
  const doc = buildMultiDeviceDrawing(30, 10)
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText('多设备预览分页测试')

  await page.getByRole('button', { name: '运行预览' }).click()
  const preview = page.getByRole('dialog', { name: '运行预览' })

  await expect(preview.getByText('正常测点 300 / 300')).toBeVisible()
  await expect(preview.getByRole('button', { name: '150 告警' })).toBeVisible()
  await expect(preview.locator('.dx-signal')).toHaveCount(50)

  // Search by device location, device code, and point path
  const search = preview.locator('.dx-live-filter input')
  await search.fill('配电室-28')
  await expect(preview.locator('.dx-asset')).toHaveCount(1)
  await expect(preview.locator('.dx-signal')).toHaveCount(10)

  await search.fill('dev0028.p09')
  await expect(preview.locator('.dx-signal')).toHaveCount(1)
  await expect(preview.locator('[data-point-id="pt-0028-09"]')).toBeVisible()

  // Search last device (which has no graphic) and verify locate toast
  await search.fill('DEV-0030')
  await expect(preview.locator('.dx-asset')).toHaveCount(1)
  await preview.locator('.dx-asset-heading').click()
  await expect(page.getByText('此设备尚未关联可见图形')).toBeVisible()

  // Alarms tab: 150 active alarms, <= 50 rendered, search by device code & ack filter
  await preview.getByRole('button', { name: '150 告警' }).click()
  await expect(preview.locator('.dx-incident')).toHaveCount(50)
  const pager = preview.locator('.dx-preview-pagination')
  await expect(pager).toBeVisible()
  await pager.getByTitle('3', { exact: true }).click()
  await expect(preview.locator('.dx-incident')).toHaveCount(50)

  const alarmSearch = preview.locator('.dx-live-filter input')
  await alarmSearch.fill('DEV-0028')
  await expect(preview.locator('.dx-incident')).toHaveCount(5)
  await preview.locator('.dx-incident').first().getByRole('button', { name: '确认告警' }).click()
  await preview.getByRole('button', { name: '已确认', exact: true }).click()
  await expect(preview.locator('.dx-incident')).toHaveCount(1)

  await preview.getByRole('button', { name: '返回编辑' }).click()
  await expect(preview).toHaveCount(0)
})
