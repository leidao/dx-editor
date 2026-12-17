import { expect, test, download, load, station, capture, type Page } from './fixtures'
import { createBinding, createPoint, emptyProject } from '../src/monitor/model'

async function sharedSignals(page: Page) {
  await station(page)
  const project = emptyProject('跨设备联调')
  project.entities = [
    { id: 'a', code: 'QF-A', name: '出线开关', kind: '断路器', voltage: '10kV', location: '开关室' },
    { id: 'b', code: 'TA-B', name: '出线电流', kind: '互感器', voltage: '10kV', location: '二层电缆室' }
  ]
  project.points = Array.from({length: 55}, (_, i) => createPoint('b', 'sim', {
    id: 'amp' + i, name: '回路电流' + i, key: 'ta.amp' + i, unit: 'A', high: 100
  }))
  const children = Array.from({length: 22}, (_, i) => ({
    tag: 'Rect', uuid: 'lamp' + i, name: '状态框', position: [i * 25, 18], width: 18, height: 18,
    userData: { entityId: 'b', bindings: [createBinding('amp54', 'blink')] }
  }))
  await load(page, { schemaVersion: 2, project, children: [
    ...children,
    {tag: 'Group', name: '备用间隔', uuid: 'outer', children: [
      {tag: 'Rect', name: '状态框', uuid: 'cross', width: 32, height: 32, position: [24, 72], userData: {
        entityId: 'a', bindings: [createBinding('amp54', 'blink'), createBinding('amp54', 'color', {when: 'positive'}),
          createBinding('amp53', 'visible')]
      }}
    ]}
  ] })
  await expect(page.locator('.dx-project-title')).toContainText('跨设备联调')
}

const findDevice = '定位设备 TA-B 的关联图形'
const findPoint = '定位测点 回路电流54 的关联图形'

test('left panel finds a device by location, lists shared targets and jumps to the exact source point', async ({page}) => {
  await sharedSignals(page)
  const before = await download(page)
  await page.locator('.dx-library-tabs').getByRole('tab', { name: '实体' }).click()
  await page.getByLabel('筛选实体').fill('二层电缆室')
  const list = page.getByRole('list', { name: '实体列表' })
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list).toContainText('二层电缆室')
  await list.getByRole('button', { name: findDevice }).click()
  const picker = page.getByRole('dialog', { name: '选择关联图形' })
  await expect(picker).toContainText('匹配 23 / 共 23 个图形')
  await expect(picker.locator('.dx-reference-results button')).toHaveCount(20)
  await picker.locator('.ant-pagination-item-2').click()
  await expect(picker.locator('.dx-reference-results button')).toHaveCount(3)
  await picker.getByLabel('搜索关联图形').fill('备用间隔')
  await expect(picker).toContainText('匹配 1 / 共 23 个图形')
  await picker.getByRole('button', { name: /矩形.*状态框.*24, 72.*跨设备引用/ }).click()
  const binding = page.locator('.dx-binding-editor')
  await expect(binding).toContainText('跨设备 · TA-B')
  await binding.getByRole('button', { name: '查看测点 TA-B 回路电流54' }).click()
  const manager = page.getByRole('dialog', { name: '工程数据管理' })
  await expect(manager.locator('tr.is-selected')).toContainText('回路电流54')
  await expect(manager.locator('tbody tr')).toHaveCount(5)
  await expect(manager.getByPlaceholder('如 A相电流、有功功率、合闸状态')).toHaveValue('回路电流54')
  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(manager).toHaveCount(0)
  expect(await download(page)).toEqual(before)
})

for (const width of [390, 1366]) {
  test(`shared references respect nested Escape and unsaved drafts at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: width === 390 ? 780 : 768})
    await sharedSignals(page)
    await page.getByRole('button', { name: '数据管理', exact: true }).click()
    const manager = page.getByRole('dialog', { name: '工程数据管理' })
    const picker = page.getByRole('dialog', { name: '选择关联图形' })
    await manager.getByRole('button', { name: findDevice }).click()
    await expect(picker).toContainText('匹配 23 / 共 23 个图形')
    await picker.getByLabel('搜索关联图形').fill('24，72')
    await expect(picker.locator('.dx-reference-results button')).toHaveCount(1)
    await expect(picker).toContainText('跨设备引用')
    await capture(page, 'picker-' + width)
    await expect(picker.getByLabel('搜索关联图形')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(picker).toHaveCount(0)
    await expect(manager.locator('tr.is-selected')).toContainText('QF-A')
    await manager.getByRole('tab', { name: /测点点表/ }).click()
    await manager.locator('.ant-pagination-item-2').click()
    const name = manager.getByPlaceholder('如 A相电流、有功功率、合闸状态')
    await name.fill('尚未提交')
    await manager.getByRole('button', { name: findPoint }).click()
    await expect(picker).toContainText('匹配 23 / 共 23 个图形')
    await picker.getByLabel('搜索关联图形').fill('备用间隔')
    await picker.getByRole('button', { name: /跨设备引用/ }).click()
    const discard = page.getByRole('dialog').filter({ hasText: '当前有未保存修改' })
    await expect(discard).toHaveCount(1)
    await discard.getByRole('button', { name: '继续编辑' }).click()
    await expect(name).toHaveValue('尚未提交')
    await manager.getByRole('button', { name: '定位测点 回路电流53 的关联图形' }).click()
    await discard.getByRole('button', { name: '放弃修改' }).click()
    await expect(manager).toHaveCount(0)
    const rule = page.locator('.dx-binding-editor__card.is-open')
    await expect(rule).toContainText('跨设备 · TA-B')
    await expect(rule).toContainText('回路电流53')
    await expect(rule.locator('.dx-binding-editor__card-head')).toBeInViewport()
  })
}
