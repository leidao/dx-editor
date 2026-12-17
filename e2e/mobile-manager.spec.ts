import { readFile } from 'node:fs/promises'
import { test, expect, station, load, type Page } from './fixtures'
import type { Locator } from '@playwright/test'
import type { Drawing, Entity, Point } from '../src/monitor/model'

type Viewport = { name: string; width: number; height: number }

const VIEWPORTS: Viewport[] = [
  { name: 'narrow-390x780', width: 390, height: 780 },
  { name: 'desktop-1366x768', width: 1366, height: 768 },
]

async function expectNoHorizontalOverflow(page: Page, container: Locator) {
  const docOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(docOverflow.scrollWidth, 'document should not overflow horizontally').toBeLessThanOrEqual(
    docOverflow.innerWidth + 1
  )

  const box = await container.boundingBox()
  expect(box, 'container should have bounding box').not.toBeNull()
  const vw = page.viewportSize()!.width
  expect(box!.x, 'container left edge within viewport').toBeGreaterThanOrEqual(-1)
  expect(box!.x + box!.width, 'container right edge within viewport').toBeLessThanOrEqual(vw + 1)

  const innerOverflow = await container.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }))
  expect(innerOverflow.scrollWidth, 'container should not overflow horizontally').toBeLessThanOrEqual(
    innerOverflow.clientWidth + 1
  )

  for (const sel of ['.dx-data-manager__nav', '.dx-data-manager__toolbar', '.dx-data-manager__table-wrap']) {
    const sub = container.locator(sel)
    if ((await sub.count()) > 0 && (await sub.first().isVisible())) {
      const subOverflow = await sub.first().evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }))
      expect(subOverflow.scrollWidth, `${sel} should not require horizontal scroll`).toBeLessThanOrEqual(
        subOverflow.clientWidth + 1
      )
    }
  }
}

async function expectReachable(page: Page, target: Locator, label: string) {
  await target.scrollIntoViewIfNeeded()
  await expect(target, `${label} should be visible`).toBeVisible()
  const box = await target.boundingBox()
  expect(box, `${label} should have a bounding box`).not.toBeNull()
  const vp = page.viewportSize()!
  expect(box!.width, `${label} width > 0`).toBeGreaterThan(0)
  expect(box!.height, `${label} height > 0`).toBeGreaterThan(0)
  expect(box!.x, `${label} left edge within viewport`).toBeGreaterThanOrEqual(-1)
  expect(box!.x + box!.width, `${label} right edge within viewport`).toBeLessThanOrEqual(vp.width + 1)
  expect(box!.y, `${label} top edge within viewport`).toBeGreaterThanOrEqual(-1)
  expect(box!.y + box!.height, `${label} bottom edge within viewport`).toBeLessThanOrEqual(vp.height + 1)
}

function buildMultiPageDrawing(count = 60): Drawing {
  const entities: Entity[] = []
  const points: Point[] = []
  const pad = (n: number) => String(n).padStart(3, '0')
  for (let i = 1; i <= count; i++) {
    const id = `ent-m-${pad(i)}`
    const code = `BAY-${pad(i)}`
    entities.push({
      id,
      code,
      name: `${i}# 东港站高压馈线超长名称测试设备单元`,
      kind: '断路器',
      voltage: '10kV',
      location: `东港配电室南侧第 ${i} 号高压开关柜间隔`,
    })
    points.push({
      id: `pt-m-${pad(i)}`,
      entityId: id,
      sourceId: 'sim-main',
      name: `${code} A相实时负载电流遥测超长名称`,
      key: `substation_donggang_10kv.bay_${pad(i)}.feeder_line.phase_a_rms_current_ampere`,
      type: 'number',
      unit: 'A',
      precision: 1,
      low: 0,
      high: 600,
      trueText: '合闸',
      falseText: '分闸',
      simulation: { mode: 'sine', value: 120, amplitude: 5, periodSec: 20 },
    })
  }
  return {
    schemaVersion: 2,
    project: {
      name: '东港10kV配电室窄屏与桌面验收超长工程名称测试',
      description: '验证窄屏与桌面端数据管理',
      background: '#F6F9FD',
      sources: [
        {
          id: 'sim-main',
          name: '本地模拟源',
          kind: 'sim',
          url: '',
          intervalMs: 1000,
          staleMs: 5000,
        },
      ],
      entities,
      points,
    },
    children: [],
  }
}

for (const vp of VIEWPORTS) {
  test(`data manager full flow, long fields, empty filter, unsaved guard & CSV modal at ${vp.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height })
    await station(page)

    const openBtn = page.getByRole('button', { name: '数据管理' })
    await expectReachable(page, openBtn, '数据管理按钮')
    await openBtn.click()

    const manager = page.getByRole('dialog', { name: '工程数据管理' })
    await expect(manager).toBeVisible()
    await expectNoHorizontalOverflow(page, manager)

    // 1. 顶部标签与关闭按钮可达
    const entitiesTab = manager.getByRole('tab', { name: /设备台账/ })
    const pointsTab = manager.getByRole('tab', { name: /测点点表/ })
    const sourcesTab = manager.getByRole('tab', { name: /数据源/ })
    const closeBtn = manager.getByRole('button', { name: '关闭工程数据管理' })
    await expectReachable(page, entitiesTab, '设备台账标签')
    await expectReachable(page, pointsTab, '测点点表标签')
    await expectReachable(page, sourcesTab, '数据源标签')
    await expectReachable(page, closeBtn, '关闭按钮')

    // 2. 新增超长名称设备，检查不撑开页面且行操作按钮可达
    const newEntityBtn = manager.getByRole('button', { name: '新建设备', exact: true })
    await expectReachable(page, newEntityBtn, '新建设备按钮')
    await newEntityBtn.click()

    const longCode = 'QF-901-LONG'
    const longEntityName = '东港10kV配电室一号母线分段联络断路器超长名称测试设备'
    const longLocation = '东港变电站10kV高压配电室南侧第一列09号高压开关柜间隔'

    const codeInput = manager.getByPlaceholder('如 QF-101、T1、BUS-10kV')
    const entityNameInput = manager.getByPlaceholder('如 1# 进线断路器')
    const entityKindInput = manager.getByRole('combobox', { name: '设备类型' })
    const entityVoltageInput = manager.getByRole('combobox', { name: '电压等级' })
    const entityLocationInput = manager.getByPlaceholder('如 10kV 配电室 1# 开关柜')

    await expectReachable(page, codeInput, '设备编码输入框')
    await codeInput.fill(longCode)
    await entityNameInput.fill(longEntityName)
    await entityKindInput.fill('断路器')
    await entityVoltageInput.fill('10kV')
    await entityLocationInput.fill(longLocation)

    const createEntitySubmit = manager.getByRole('button', { name: '创建设备' })
    await expectReachable(page, createEntitySubmit, '创建设备提交按钮')
    await createEntitySubmit.click()
    await expect(page.getByText(`已新建设备 ${longCode}`)).toBeVisible()
    await expectNoHorizontalOverflow(page, manager)

    // 搜索新设备，验证搜索框与行内快速建点/删除按钮无需横向滚动即可到达
    const entitySearch = manager.getByPlaceholder('检索编码 / 名称 / 类型 / 位置')
    await expectReachable(page, entitySearch, '设备搜索框')
    await entitySearch.fill(longCode)

    const quickCreatePointBtn = manager.getByRole('button', { name: `为 ${longCode} 新建测点` })
    const deleteEntityBtn = manager.getByRole('button', { name: `删除设备 ${longCode}` })
    await expectReachable(page, quickCreatePointBtn, '快速建点按钮')
    await expectReachable(page, deleteEntityBtn, '删除设备按钮')

    // 3. 为该设备关联新建超长路径测点
    await quickCreatePointBtn.click()
    await expect(pointsTab).toHaveAttribute('aria-selected', 'true')
    await expectNoHorizontalOverflow(page, manager)

    const longPointName = '母联断路器A相实时负载电流超长测点名称测试'
    const longPointPath =
      'substation_donggang_10kv.bay01_bus_tie_qf901.measurements.phase_a_rms_current_ampere'

    const pointNameInput = manager.getByPlaceholder('如 A相电流、有功功率、合闸状态')
    const pointPathInput = manager.getByPlaceholder('如 bay1.amps 或 qf101.closed')
    const pointUnitInput = manager.getByPlaceholder('如 A、kV、kW、℃')

    await expectReachable(page, pointNameInput, '测点名称输入框')
    await pointNameInput.fill(longPointName)
    await expectReachable(page, pointPathInput, '字段路径输入框')
    await pointPathInput.fill(longPointPath)
    await expectReachable(page, pointUnitInput, '工程单位输入框')
    await pointUnitInput.fill('A')

    const createPointSubmit = manager.getByRole('button', { name: '创建测点' })
    await expectReachable(page, createPointSubmit, '创建测点提交按钮')
    await createPointSubmit.click()
    await expect(page.getByText(`已新建测点「${longPointName}」`)).toBeVisible()
    await expectNoHorizontalOverflow(page, manager)

    // 验证测点列表行内删除按钮可达
    const deletePointBtn = manager.getByRole('button', { name: `删除测点 ${longPointName}` })
    await expectReachable(page, deletePointBtn, '删除测点按钮')

    // 4. 空筛选 + 未保存保护测试
    await expectReachable(page, pointNameInput, '测点名称编辑框')
    await pointNameInput.fill(`${longPointName}-草稿`)
    await expect(manager.locator('.dx-data-manager__editor-header')).toContainText('未保存')

    const pointSearch = manager.getByPlaceholder('检索点名 / 路径 / 单位')
    await expectReachable(page, pointSearch, '测点搜索框')
    await pointSearch.fill('NO-SUCH-POINT-999')
    await expect(manager.getByText('当前筛选下无测点')).toBeVisible()
    await expect(pointNameInput).toHaveValue(`${longPointName}-草稿`)
    const clearFilterBtn = manager.getByRole('button', { name: '清空筛选' })
    await expectReachable(page, clearFilterBtn, '清空筛选按钮')

    // 未保存状态下切换标签应触发放弃确认
    await expectReachable(page, sourcesTab, '数据源标签')
    await sourcesTab.click()
    const discardDialog = page.getByRole('dialog').filter({ hasText: '当前有未保存修改' })
    await expect(discardDialog).toBeVisible()
    const keepEditingBtn = discardDialog.getByRole('button', { name: '继续编辑' })
    const discardBtn = discardDialog.getByRole('button', { name: '放弃修改' })
    await expectReachable(page, keepEditingBtn, '继续编辑按钮')
    await expectReachable(page, discardBtn, '放弃修改按钮')
    await keepEditingBtn.click()
    await expect(discardDialog).toHaveCount(0)
    await expect(pointNameInput).toHaveValue(`${longPointName}-草稿`)

    // 再次切换并确认放弃
    await sourcesTab.click()
    await expect(discardDialog).toBeVisible()
    await discardBtn.click()
    await expect(sourcesTab).toHaveAttribute('aria-selected', 'true')
    await expectNoHorizontalOverflow(page, manager)

    // 5. 编辑/新建数据源（含超长 URL），并验证保存与删除可达
    const newSourceBtn = manager.getByRole('button', { name: '新建数据源', exact: true })
    await expectReachable(page, newSourceBtn, '新建数据源按钮')
    await newSourceBtn.click()

    const sourceNameInput = manager.getByPlaceholder('如 本地模拟、10kV 站控网关')
    const sourceUrlInput = manager.getByPlaceholder('http://127.0.0.1:8080/telemetry')
    await expectReachable(page, sourceNameInput, '数据源名称输入框')
    await sourceNameInput.fill('东港站只读遥测网关超长名称测试')
    await expectReachable(page, sourceUrlInput, '数据源 URL 输入框')
    await sourceUrlInput.fill(
      'https://telemetry-gateway.internal.example.com/api/v2/substations/donggang/realtime/telemetry?bay=01&format=json'
    )

    const createSourceSubmit = manager.getByRole('button', { name: '创建数据源' })
    await expectReachable(page, createSourceSubmit, '创建数据源按钮')
    await createSourceSubmit.click()
    await expect(page.getByText('已新建数据源「东港站只读遥测网关超长名称测试」')).toBeVisible()
    await expectNoHorizontalOverflow(page, manager)

    // 修改刚创建的数据源名称并保存
    await expectReachable(page, sourceNameInput, '数据源名称编辑框')
    await sourceNameInput.fill('东港站只读网关-已编辑')
    const saveSourceBtn = manager.getByRole('button', { name: '保存修改' })
    await expectReachable(page, saveSourceBtn, '保存数据源修改按钮')
    await saveSourceBtn.click()
    await expect(page.getByText('已保存数据源「东港站只读网关-已编辑」')).toBeVisible()

    // 验证该未被引用的数据源可删除
    const deleteSourceBtn = manager.getByRole('button', { name: '删除数据源 东港站只读网关-已编辑' })
    await expectReachable(page, deleteSourceBtn, '删除数据源按钮')
    await deleteSourceBtn.click()
    const confirmDeleteSourceBtn = page.locator('.ant-popover').getByRole('button', { name: '删除', exact: true })
    await expectReachable(page, confirmDeleteSourceBtn, '确认删除数据源按钮')
    await confirmDeleteSourceBtn.click()
    await expect(page.getByText('已删除数据源「东港站只读网关-已编辑」')).toBeVisible()

    // 6. 回到测点点表，验证 CSV 导出与 CSV 二级弹窗预览及取消
    await pointsTab.click()
    await expect(pointsTab).toHaveAttribute('aria-selected', 'true')
    await expectNoHorizontalOverflow(page, manager)

    const exportBtn = manager.getByRole('button', { name: '导出点表' })
    const importBtn = manager.getByRole('button', { name: '导入点表' })
    await expectReachable(page, exportBtn, '导出点表按钮')
    await expectReachable(page, importBtn, '导入点表按钮')

    const downloaded = page.waitForEvent('download', { timeout: 5000 })
    await exportBtn.click()
    const csvContent = await readFile(await (await downloaded).path(), 'utf8')
    expect(csvContent).toContain(longPointPath)

    // 构造多行含超长路径的 CSV 测试二级弹窗在窄屏下不溢出且确认/取消独立可见
    const csvRows = [
      '测点ID,设备编码,数据源名称,字段路径,测点名称,类型,单位,上限',
      `tr1-voltage,T01,本地模拟,tr1.voltage.super_long_path_segment_for_overflow_check,主变进线电压超长测试名,number,kV,12`,
      ...Array.from({ length: 11 }, (_, idx) => {
        const n = idx + 1
        return `,${longCode},本地模拟,substation_donggang_10kv.bay01.extra_channel_${n}.phase_current_rms,扩展遥测通道${n}超长名称测试,number,A,500`
      }),
    ].join('\r\n')

    const chooser = page.waitForEvent('filechooser')
    await importBtn.click()
    await (await chooser).setFiles({
      name: 'donggang-station-super-long-point-table-preview-test.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csvRows),
    })

    const csvModal = page.getByRole('dialog', { name: '确认导入点表' })
    await expect(csvModal).toBeVisible()
    await expectNoHorizontalOverflow(page, csvModal)
    await expect(csvModal).toContainText('新增 11')
    await expect(csvModal).toContainText('修改 1')

    const csvConfirmBtn = csvModal.getByRole('button', { name: '确认导入' })
    const csvCancelBtn = csvModal.getByRole('button', { name: '取消' })
    await expectReachable(page, csvConfirmBtn, 'CSV 确认导入按钮')
    await expectReachable(page, csvCancelBtn, 'CSV 取消按钮')
    // 确认与取消按钮位置不重叠
    const okBox = (await csvConfirmBtn.boundingBox())!
    const cancelBox = (await csvCancelBtn.boundingBox())!
    const separated =
      okBox.x + okBox.width <= cancelBox.x + 1 ||
      cancelBox.x + cancelBox.width <= okBox.x + 1 ||
      okBox.y + okBox.height <= cancelBox.y + 1 ||
      cancelBox.y + cancelBox.height <= okBox.y + 1
    expect(separated, 'CSV 确认与取消按钮应独立不重叠').toBe(true)

    await csvCancelBtn.click()
    await expect(csvModal).toHaveCount(0)
    // 取消导入后未应用新增测点
    await expect(pointsTab).toContainText('16')

    // 7. 正常关闭数据管理
    await expectReachable(page, closeBtn, '关闭按钮')
    await closeBtn.click()
    await expect(manager).toHaveCount(0)
  })
}

test('narrow 390x780 preserves pagination, selection and unsaved guard on multi-page project', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await station(page)
  await load(page, buildMultiPageDrawing(60))
  await expect(page.locator('.dx-project-title')).toContainText('东港10kV配电室')

  await page.getByRole('button', { name: '数据管理' }).click()
  const manager = page.getByRole('dialog', { name: '工程数据管理' })
  await expect(manager).toBeVisible()
  await expectNoHorizontalOverflow(page, manager)

  // 设备分页可见且可翻页
  const entityPager = manager.locator('.dx-data-manager__pagination')
  await expectReachable(page, entityPager, '设备分页条')
  await expect(entityPager).toContainText('共 60 台')
  const page2Btn = entityPager.getByTitle('2', { exact: true })
  await expectReachable(page, page2Btn, '设备第 2 页按钮')
  await page2Btn.click()

  // 第 2 页应显示 BAY-051，点击选中后编辑器同步显示
  const bay51 = manager.getByText('BAY-051', { exact: true }).first()
  await expectReachable(page, bay51, '第 2 页设备 BAY-051')
  await bay51.click()
  await expect(manager.locator('.dx-data-manager__editor-id')).toHaveText('ent-m-051')

  // 切换到测点点表验证分页
  const pointsTab = manager.getByRole('tab', { name: /测点点表/ })
  await expectReachable(page, pointsTab, '测点点表标签')
  await pointsTab.click()
  const pointPager = manager.locator('.dx-data-manager__pagination')
  await expectReachable(page, pointPager, '测点分页条')
  await expect(pointPager).toContainText('共 60 条')
  await pointPager.getByTitle('2', { exact: true }).click()
  const pt51 = manager.getByText('BAY-051 A相实时负载电流遥测超长名称').first()
  await expectReachable(page, pt51, '第 2 页测点')
  await pt51.click()
  await expect(manager.locator('.dx-data-manager__editor-id')).toHaveText('pt-m-051')
  await expectNoHorizontalOverflow(page, manager)
})
