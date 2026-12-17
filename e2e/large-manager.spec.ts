import { test, expect, station, load, download } from './fixtures'
import type { Drawing, Entity, Point } from '../src/monitor/model'

function buildLargeDrawing(entityCount = 1200, pointsPerEntity = 3): Drawing {
  const entities: Entity[] = []
  const points: Point[] = []
  const pad = (n: number) => String(n).padStart(4, '0')

  for (let i = 1; i <= entityCount; i++) {
    const id = `ent-${pad(i)}`
    const code = `DEV-${pad(i)}`
    entities.push({
      id,
      code,
      name: `${i}# 馈线断路器`,
      kind: '断路器',
      voltage: '10kV',
      location: `${Math.ceil(i / 50)}# 配电室`,
    })

    for (let j = 0; j < pointsPerEntity; j++) {
      const suffix = j === 0 ? 'amps' : j === 1 ? 'volt' : 'closed'
      const label = j === 0 ? 'A相电流' : j === 1 ? '母线电压' : '开关位置'
      const isBool = j === 2
      points.push({
        id: `pt-${pad(i)}-${suffix}`,
        entityId: id,
        sourceId: j === 1 ? 'sim-2' : 'sim-1',
        name: `${code} ${label}`,
        key: `dev${pad(i)}.${suffix}`,
        type: isBool ? 'boolean' : 'number',
        unit: j === 0 ? 'A' : j === 1 ? 'kV' : '',
        precision: isBool ? 0 : 1,
        ...(j === 0 ? { low: 0, high: 600 } : {}),
        trueText: '合闸',
        falseText: '分闸',
        simulation: isBool
          ? { mode: 'toggle', value: true, amplitude: 0, periodSec: 20 }
          : { mode: 'sine', value: j === 0 ? 120 : 10.2, amplitude: 5, periodSec: 20 },
      })
    }
  }

  return {
    schemaVersion: 2,
    project: {
      name: '大型变电站压力测试',
      description: '用于验证数千设备与测点分页、筛选、未保存保护与 CSV 共存',
      background: '#F6F9FD',
      sources: [
        { id: 'sim-1', name: '本地模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 },
        { id: 'sim-2', name: '备用模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 },
      ],
      entities,
      points,
    },
    children: [],
  }
}

test('small projects hide pagination controls in DataManager', async ({ page }) => {
  await station(page)
  await page.getByRole('button', { name: '数据管理' }).click()
  const manager = page.getByRole('dialog', { name: '工程数据管理' })
  await expect(manager.locator('tbody tr')).toHaveCount(9)
  await expect(manager.locator('.dx-data-manager__pagination')).toHaveCount(0)

  await manager.getByRole('tab', { name: /测点点表/ }).click()
  await expect(manager.locator('tbody tr')).toHaveCount(15)
  await expect(manager.locator('.dx-data-manager__pagination')).toHaveCount(0)

  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
})

test('large project paginates entities and points, preserves unsaved edits across filters/CSV, and never deletes hidden items', async ({ page }) => {
  await station(page)
  const largeDoc = buildLargeDrawing(1200, 3)
  await load(page, largeDoc)
  await expect(page.locator('.dx-project-title')).toContainText('大型变电站压力测试')
  await page.locator('.dx-library-tabs').getByRole('tab', { name: '实体' }).click()
  const entities = page.getByRole('list', { name: '实体列表' })
  await expect(entities.getByRole('listitem')).toHaveCount(50)
  await page.locator('.dx-library-entity-pages').getByRole('button', { name: '下一页' }).click()
  await expect(entities).toContainText('DEV-0051')
  await page.getByLabel('筛选实体').fill('24# 配电室')
  await expect(entities).toContainText('DEV-1200')
  await expect(entities.getByRole('listitem')).toHaveCount(50)

  await page.getByRole('button', { name: '数据管理' }).click()
  const manager = page.getByRole('dialog', { name: '工程数据管理' })

  // 1. 设备台账分页：1200 台设备仅渲染当前页 50 行
  await expect(manager.getByRole('tab', { name: /设备台账/ })).toContainText('1200')
  await expect(manager.locator('tbody tr')).toHaveCount(50)
  const entityPager = manager.locator('.dx-data-manager__pagination')
  await expect(entityPager).toBeVisible()
  await expect(entityPager).toContainText('共 1200 台')

  // 翻到第 2 页并确认内容切换
  await entityPager.getByTitle('2', { exact: true }).click()
  await expect(manager.locator('tbody tr')).toHaveCount(50)
  await expect(manager.locator('tbody')).toContainText('DEV-0051')

  // 搜索后几页的设备 DEV-1188：少于一页不显示分页条，右侧自动选中并可编辑
  const entitySearch = manager.getByPlaceholder('检索编码 / 名称 / 类型 / 位置')
  await entitySearch.fill('DEV-1188')
  await expect(manager.locator('tbody tr')).toHaveCount(1)
  await expect(entityPager).toHaveCount(0)
  await expect(manager.locator('.dx-data-manager__editor-id')).toHaveText('ent-1188')

  const entityNameInput = manager.getByPlaceholder('如 1# 进线断路器')
  await entityNameInput.fill('1188# 主变断路器（已修订）')
  await expect(manager.locator('.dx-data-manager__editor-header')).toContainText('未保存')

  // 编辑未保存时切换筛选隐藏该项：草稿保留，不丢失
  await entitySearch.fill('DEV-0002')
  await expect(manager.locator('tbody tr')).toHaveCount(1)
  await expect(entityNameInput).toHaveValue('1188# 主变断路器（已修订）')
  await expect(manager.locator('.dx-data-manager__dirty-bar')).toContainText('已被左侧筛选隐藏')

  // 点击其他行时弹出未保存确认，选择继续编辑保留草稿
  await manager.locator('tbody tr').first().click()
  const confirmDialog = page.getByRole('dialog').filter({ hasText: '当前有未保存修改' })
  await expect(confirmDialog).toBeVisible()
  await confirmDialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(entityNameInput).toHaveValue('1188# 主变断路器（已修订）')

  // 在列表项被隐藏的状态下保存：仅更新 DEV-1188，不误删其余 1199 台设备
  await manager.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByText('已保存设备 DEV-1188')).toBeVisible()
  await expect(manager.getByRole('tab', { name: /设备台账/ })).toContainText('1200')

  // 2. 测点点表分页：3600 条测点仅渲染当前页 50 行
  await manager.getByRole('tab', { name: /测点点表/ }).click()
  await expect(manager.getByRole('tab', { name: /测点点表/ })).toContainText('3600')
  await expect(manager.locator('tbody tr')).toHaveCount(50)
  const pointPager = manager.locator('.dx-data-manager__pagination')
  await expect(pointPager).toBeVisible()
  await expect(pointPager).toContainText('共 3600 条')

  // 翻到第 3 页并选中其中一条测点
  await pointPager.getByTitle('3', { exact: true }).click()
  await expect(manager.locator('tbody tr')).toHaveCount(50)
  await manager.locator('tbody tr').nth(4).click()
  await expect(manager.locator('tbody tr').nth(4)).toHaveClass(/is-selected/)

  // 搜索后几页的测点 dev1199.amps，定位选中并编辑
  const pointSearch = manager.getByPlaceholder('检索点名 / 路径 / 单位')
  await pointSearch.fill('dev1199.amps')
  await expect(manager.locator('tbody tr')).toHaveCount(1)
  await expect(pointPager).toHaveCount(0)
  await expect(manager.locator('.dx-data-manager__editor-id')).toHaveText('pt-1199-amps')

  const pointNameInput = manager.getByPlaceholder('如 A相电流、有功功率、合闸状态')
  await pointNameInput.fill('1199号A相电流修订')
  await expect(manager.locator('.dx-data-manager__editor-header')).toContainText('未保存')

  // 筛选为空时仍保留未保存草稿，保存后总测点数不变
  await pointSearch.fill('NO-SUCH-POINT-XYZ')
  await expect(manager.getByText('当前筛选下无测点')).toBeVisible()
  await expect(pointNameInput).toHaveValue('1199号A相电流修订')
  await manager.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByText('已保存测点「1199号A相电流修订」')).toBeVisible()
  await expect(manager.getByRole('tab', { name: /测点点表/ })).toContainText('3600')

  // 无未保存修改时，筛选无结果不残留错误选中
  await manager.getByRole('button', { name: '清空筛选' }).click()
  await expect(manager.locator('tbody tr')).toHaveCount(50)
  await expect(pointPager).toBeVisible()
  await pointSearch.fill('NO-SUCH-POINT-XYZ')
  await expect(manager.getByText('当前筛选下无可编辑测点')).toBeVisible()
  await expect(manager.getByRole('button', { name: '保存修改' })).toBeDisabled()

  // 筛选下删除单条测点，不误删被隐藏的其他测点
  await pointSearch.fill('dev1198.closed')
  await expect(manager.locator('tbody tr')).toHaveCount(1)
  await manager.getByRole('button', { name: /删除测点 DEV-1198 开关位置/ }).click()
  await page.locator('.ant-popover').getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByText('已删除测点「DEV-1198 开关位置」')).toBeVisible()
  await expect(manager.getByRole('tab', { name: /测点点表/ })).toContainText('3599')

  // 3. 与 CSV 弹层共存：在未保存草稿状态下通过 CSV 导入，确认弹层正常提交且不清空无关未保存草稿
  await pointSearch.fill('dev1199.amps')
  await expect(manager.locator('tbody tr')).toHaveCount(1)
  await pointNameInput.fill('未保存草稿测试')
  await expect(manager.locator('.dx-data-manager__editor-header')).toContainText('未保存')

  const csvText = [
    '测点ID,设备编码,数据源名称,字段路径,测点名称,类型,单位,上限',
    'pt-0001-amps,DEV-0001,本地模拟,dev0001.amps,一号进线电流CSV,number,A,800',
    ',DEV-0001,本地模拟,dev0001.temp,一号柜温CSV,number,℃,75',
  ].join('\r\n')
  const chooser = page.waitForEvent('filechooser')
  await manager.getByRole('button', { name: '导入点表' }).click()
  await (await chooser).setFiles({ name: 'batch.csv', mimeType: 'text/csv', buffer: Buffer.from(csvText) })

  const csvDialog = page.getByRole('dialog', { name: '确认导入点表' })
  await expect(csvDialog).toBeVisible()
  await expect(csvDialog).toContainText('新增 1')
  await expect(csvDialog).toContainText('修改 1')
  await csvDialog.getByRole('button', { name: '确认导入' }).click()
  await expect(csvDialog).toHaveCount(0)
  await expect(manager.getByRole('tab', { name: /测点点表/ })).toContainText('3600')
  await expect(pointNameInput).toHaveValue('未保存草稿测试')

  // 还原草稿后顺利关闭并校验导出的完整工程
  await manager.getByRole('button', { name: '还原', exact: true }).click()
  await expect(pointNameInput).toHaveValue('1199号A相电流修订')
  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(manager).toHaveCount(0)

  const exported = await download(page)
  expect(exported.project.entities).toHaveLength(1200)
  expect(exported.project.entities.find((e) => e.id === 'ent-1188')?.name).toBe('1188# 主变断路器（已修订）')
  expect(exported.project.points).toHaveLength(3600)
  expect(exported.project.points.find((p) => p.id === 'pt-1199-amps')?.name).toBe('1199号A相电流修订')
  expect(exported.project.points.find((p) => p.id === 'pt-1198-closed')).toBeUndefined()
  expect(exported.project.points.find((p) => p.id === 'pt-0001-amps')?.name).toBe('一号进线电流CSV')
  expect(exported.project.points.some((p) => p.key === 'dev0001.temp' && p.name === '一号柜温CSV')).toBe(true)
})
