import { test, expect, station, download, load, type Page } from './fixtures'

async function openSourcesWithTwo(page: Page) {
  await station(page)
  const doc = await download(page)
  doc.project.sources.push({
    id: 'src-backup-http',
    name: '备用只读网关',
    kind: 'http',
    url: 'http://127.0.0.1:18080/telemetry',
    intervalMs: 2000,
    staleMs: 8000,
  })
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText('东港配电室')

  await page.getByRole('button', { name: '数据管理' }).click()
  const manager = page.getByRole('dialog', { name: '工程数据管理' })
  await manager.getByRole('tab', { name: /数据源/ }).click()
  await expect(manager.locator('tbody tr')).toHaveCount(2)
  return manager
}

test('SourcesPanel protects edit drafts across field diff, filters, switches, points jump, close and save', async ({ page }) => {
  const manager = await openSourcesWithTwo(page)
  const header = manager.locator('.dx-data-manager__editor-header')
  const nameInput = manager.getByPlaceholder('如 本地模拟、10kV 站控网关')
  const searchInput = manager.getByPlaceholder('检索名称 / 类型 / 地址')
  const discardDialog = page.getByRole('dialog').filter({ hasText: '当前有未保存修改' })

  // 初始干净状态
  await expect(nameInput).toHaveValue('本地模拟')
  await expect(header).not.toContainText('未保存')

  // 字段对比脏状态：改值变脏，改回原值恢复干净
  await nameInput.fill('本地模拟-草稿')
  await expect(header).toContainText('未保存')
  await nameInput.fill('本地模拟')
  await expect(header).not.toContainText('未保存')

  // 再次修改并用「还原」恢复干净
  await nameInput.fill('本地模拟-待还原')
  await expect(header).toContainText('未保存')
  await manager.getByRole('button', { name: '还原', exact: true }).click()
  await expect(nameInput).toHaveValue('本地模拟')
  await expect(header).not.toContainText('未保存')

  // 干净状态下切换记录不弹窗
  await manager.locator('tbody tr').nth(1).click()
  await expect(discardDialog).toHaveCount(0)
  await expect(nameInput).toHaveValue('备用只读网关')
  await manager.locator('tbody tr').nth(0).click()
  await expect(nameInput).toHaveValue('本地模拟')

  // 进入编辑脏状态
  await nameInput.fill('本地模拟-已修订')
  await expect(header).toContainText('未保存')

  // 切换记录：弹窗仅出现一次，选择「继续编辑」保留草稿
  await manager.locator('tbody tr').nth(1).click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(discardDialog).toHaveCount(0)
  await expect(nameInput).toHaveValue('本地模拟-已修订')

  // 切 Tab：弹窗确认，选择「继续编辑」保留草稿
  await manager.getByRole('tab', { name: /设备台账/ }).click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(discardDialog).toHaveCount(0)
  await expect(manager.getByRole('tab', { name: /数据源/ })).toHaveAttribute('aria-selected', 'true')
  await expect(nameInput).toHaveValue('本地模拟-已修订')

  // 关联点表（列表测点徽章 + 表单查看关联测点）：均触发单次确认且不丢草稿
  await manager.locator('tbody tr').first().getByText(/\d+点/).click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(discardDialog).toHaveCount(0)
  await expect(nameInput).toHaveValue('本地模拟-已修订')

  await manager.getByRole('button', { name: '查看关联测点' }).click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(discardDialog).toHaveCount(0)
  await expect(nameInput).toHaveValue('本地模拟-已修订')

  // 关闭弹窗：触发确认，选择「继续编辑」保留草稿
  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(discardDialog).toHaveCount(0)
  await expect(nameInput).toHaveValue('本地模拟-已修订')

  // 筛选隐藏当前编辑项：不丢草稿，显示隐藏提示条并可定位
  await searchInput.fill('备用只读网关')
  await expect(manager.locator('tbody tr')).toHaveCount(1)
  await expect(nameInput).toHaveValue('本地模拟-已修订')
  await expect(manager.locator('.dx-data-manager__dirty-bar')).toContainText('已被左侧筛选隐藏')

  await manager.getByRole('button', { name: '显示并定位' }).click()
  await expect(searchInput).toHaveValue('')
  await expect(manager.locator('tbody tr')).toHaveCount(2)
  await expect(nameInput).toHaveValue('本地模拟-已修订')

  // 筛选为空时仍保留草稿，并在隐藏状态下保存回到干净状态
  await searchInput.fill('NO-SUCH-SOURCE')
  await expect(manager.getByText('无匹配的数据源')).toBeVisible()
  await expect(nameInput).toHaveValue('本地模拟-已修订')
  await manager.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByText('已保存数据源「本地模拟-已修订」')).toBeVisible()
  await expect(header).not.toContainText('未保存')

  // 干净状态下筛选为空：不得隐藏错选，禁用保存按钮
  await manager.getByRole('button', { name: '清空检索' }).click()
  await expect(manager.locator('tbody tr')).toHaveCount(2)
  await searchInput.fill('NO-SUCH-SOURCE')
  await expect(manager.getByText('当前筛选下无可编辑数据源')).toBeVisible()
  await expect(manager.getByRole('button', { name: '保存修改' })).toBeDisabled()
  await manager.getByRole('button', { name: '清空检索' }).click()
  await expect(nameInput).toHaveValue('本地模拟-已修订')

  // 脏状态下点击「查看关联测点」并确认放弃：仅确认一次即跳转到测点点表
  await nameInput.fill('将被放弃的修改')
  await expect(header).toContainText('未保存')
  await manager.getByRole('button', { name: '查看关联测点' }).click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '放弃修改' }).click()
  await expect(discardDialog).toHaveCount(0)
  await expect(manager.getByRole('tab', { name: /测点点表/ })).toHaveAttribute('aria-selected', 'true')

  // 切回数据源确认已回到干净状态且原值未被破坏
  await manager.getByRole('tab', { name: /数据源/ }).click()
  await expect(header).not.toContainText('未保存')
  await expect(nameInput).toHaveValue('本地模拟-已修订')
  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(manager).toHaveCount(0)
})

test('SourcesPanel protects create drafts, cancel, save and delete without duplicate confirmation', async ({ page }) => {
  const manager = await openSourcesWithTwo(page)
  const header = manager.locator('.dx-data-manager__editor-header')
  const nameInput = manager.getByPlaceholder('如 本地模拟、10kV 站控网关')
  const urlInput = manager.getByPlaceholder('http://127.0.0.1:8080/telemetry')
  const discardDialog = page.getByRole('dialog').filter({ hasText: '当前有未保存修改' })

  // 新建干净状态：无未保存标记，取消无需确认
  await manager.getByRole('button', { name: '新建数据源', exact: true }).click()
  await expect(header).toContainText('新建数据源')
  await expect(header).not.toContainText('未保存')
  await manager.getByRole('button', { name: '取消', exact: true }).click()
  await expect(discardDialog).toHaveCount(0)
  await expect(header).toContainText('编辑数据源')

  // 新建态字段对比脏状态：改值变脏，清空恢复干净
  await manager.getByRole('button', { name: '新建数据源', exact: true }).click()
  await nameInput.fill('临时网关草稿')
  await expect(header).toContainText('未保存')
  await nameInput.fill('')
  await expect(header).not.toContainText('未保存')

  // 填写新建草稿并验证取消创建 / 切换记录 / 切 Tab / 关闭保护
  await nameInput.fill('新建站控网关')
  await urlInput.fill('http://127.0.0.1:19090/telemetry')
  await expect(header).toContainText('未保存')

  await manager.getByRole('button', { name: '取消', exact: true }).click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(nameInput).toHaveValue('新建站控网关')

  await manager.locator('tbody tr').first().click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(nameInput).toHaveValue('新建站控网关')

  await manager.getByRole('tab', { name: /测点点表/ }).click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(nameInput).toHaveValue('新建站控网关')

  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(nameInput).toHaveValue('新建站控网关')

  // 确认取消创建后回到干净状态
  await manager.getByRole('button', { name: '取消', exact: true }).click()
  await expect(discardDialog).toHaveCount(1)
  await discardDialog.getByRole('button', { name: '放弃修改' }).click()
  await expect(discardDialog).toHaveCount(0)
  await expect(header).toContainText('编辑数据源')
  await expect(header).not.toContainText('未保存')

  // 新建并保存：保存后回到干净状态
  await manager.getByRole('button', { name: '新建数据源', exact: true }).click()
  await nameInput.fill('可删除演示网关')
  await urlInput.fill('http://127.0.0.1:19091/telemetry')
  await expect(header).toContainText('未保存')
  await manager.getByRole('button', { name: '创建数据源' }).click()
  await expect(page.getByText('已新建数据源「可删除演示网关」')).toBeVisible()
  await expect(header).not.toContainText('未保存')
  await expect(manager.locator('tbody tr')).toHaveCount(3)

  // 删除非当前项时：不触发二次确认，且保留当前选中项的未保存草稿
  await manager.locator('tbody tr').first().click()
  await nameInput.fill('本地模拟-保留草稿')
  await expect(header).toContainText('未保存')

  await manager.getByRole('button', { name: '删除数据源 备用只读网关' }).click()
  await page.locator('.ant-popover').getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByText('已删除数据源「备用只读网关」')).toBeVisible()
  await expect(discardDialog).toHaveCount(0)
  await expect(nameInput).toHaveValue('本地模拟-保留草稿')
  await expect(header).toContainText('未保存')

  // 还原后选中可删除项并改为脏状态，删除当前选中项：不重复确认，删除后回到干净状态
  await manager.getByRole('button', { name: '还原', exact: true }).click()
  await manager.locator('tbody tr').nth(1).click()
  await expect(nameInput).toHaveValue('可删除演示网关')
  await nameInput.fill('可删除演示网关-未保存')
  await expect(header).toContainText('未保存')

  await manager.getByRole('button', { name: '删除数据源 可删除演示网关' }).click()
  await page.locator('.ant-popover').getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByText('已删除数据源「可删除演示网关」')).toBeVisible()
  await expect(discardDialog).toHaveCount(0)
  await expect(header).not.toContainText('未保存')
  await expect(nameInput).toHaveValue('本地模拟')

  // 干净状态下可直接关闭弹窗
  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(discardDialog).toHaveCount(0)
  await expect(manager).toHaveCount(0)
})
