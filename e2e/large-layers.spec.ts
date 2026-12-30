import { download, expect, load, station, test, type Page } from './fixtures'
import { createBinding, createPoint } from '../src/monitor/model'

// Each group contributes 100 rows. G0 is the last group in paint-reversed order.
async function openLayers(page: Page, groups = 10) {
  await station(page)
  await load(page, { children: Array.from({ length: groups }, (_, g) => ({
    tag: 'Group', name: 'G' + g, uuid: 'g' + g, locked: g === 0, position: [g % 10 * 48, Math.floor(g / 10) * 48],
    children: Array.from({ length: 99 }, (_, i) => {
      const position = [i % 10 * 4, Math.floor(i / 10) * 4]
      return g < 2 && i === 0
        ? { tag: 'Line', uuid: 'line' + g, name: g ? '元普通导线' : '元受限导线', position, points: [[0, 0], [3, 0]] }
        : { tag: 'Rect', uuid: 'r' + g + 'x' + i, name: '元' + g + 'x' + i + 'z', position, width: 3, height: 3 }
    })
  })) })
  await expect(page.locator('.dx-status')).toContainText(groups * 100 + ' 个图形')
  await page.getByRole('button', { name: '图层', exact: true }).click()
  const tree = page.getByRole('tree', { name: '图层' })
  const rows = tree.locator('[role=treeitem]')
  const row = (name: string) => rows.filter({ has: page.getByTitle(name, { exact: true }) })
  // Wait for a measured, scrollable tree before switching tabs, even when the tab is already selected.
  const measured = async (count: number) => {
    await expect.poll(() => tree.evaluate(el => {
      const pitch = el.querySelector('[role=treeitem]')?.getBoundingClientRect().height
      return el.clientHeight && pitch ? el.scrollHeight / pitch : 0
    })).toBe(count)
  }
  await measured(groups * 100)
  const toolbar = page.locator('.dx-library-toolbar-row')
  return { tree, rows, row, measured, toolbar, search: page.getByLabel('筛选图层') }
}

async function locateRestricted(page: Page) {
  await page.getByRole('button', { name: '工程预检', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '工程检查' })
  await dialog.locator('.dx-findings button').filter({ hasText: '元受限导线' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('status', { name: '图层定位' })).toContainText('「G0」已锁定')
}

test('10k layers mount only the viewport and a small buffer through collapse, search and scrolling', async ({ page }) => {
  const { tree, row, rows, measured, toolbar, search } = await openLayers(page, 100)
  const bounded = async () => {
    const capacity = await tree.evaluate(el => Math.ceil(el.clientHeight / el.querySelector('[role=treeitem]')!.getBoundingClientRect().height))
    expect(await rows.count()).toBeLessThanOrEqual(capacity + 12)
  }
  await expect(row('G99')).toBeInViewport()
  await bounded()
  await toolbar.getByText('折叠').click()
  await measured(100)
  await expect(row('G98')).toBeInViewport()
  await expect(row('G99')).toHaveAttribute('aria-expanded', 'false')
  await bounded()
  await search.fill('元0x5z')
  await expect(rows).toHaveCount(2)
  await expect(row('G0')).toHaveAttribute('aria-expanded', 'true')
  await expect(row('元0x5z')).toHaveAttribute('aria-level', '2')
  await search.clear()
  await measured(100)
  await toolbar.getByText('展开').click()
  await measured(10000)
  await tree.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect(row('元受限导线')).toBeInViewport({ ratio: 0.95 })
  await bounded()
  await search.fill('元99x98z')
  await expect(rows).toHaveCount(2)
  await search.clear()
  await measured(10000)
  await expect(row('元99x98z')).toBeInViewport()
  await bounded()
})

test('a previously measured hidden 10k tree reveals the locked ancestor, then its distant child', async ({ page }) => {
  const { tree, row } = await openLayers(page, 100)
  await page.getByRole('button', { name: '图元库', exact: true }).click()
  await expect(tree).toBeHidden()
  await locateRestricted(page)
  const current = tree.locator('[aria-current=true]')
  await expect(current).toContainText('G0')
  await expect(current).toBeInViewport({ ratio: 0.95 })
  await expect(page.locator('.dx-status')).toContainText('未选择图形')
  await expect(page.locator('.dx-project-title i')).toHaveCount(0)
  await row('G0').getByRole('button', { name: '解锁' }).click()
  await expect(current).toContainText('元受限导线')
  await expect(current).toBeInViewport({ ratio: 0.95 })
  await page.getByRole('button', { name: '定位图形' }).click()
  await expect(row('元受限导线')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue('元受限导线')
})

test('keyboard selection away from a filtered preflight target ends the old location', async ({ page }) => {
  const { tree, row, toolbar, search } = await openLayers(page)
  await toolbar.getByText('折叠').click()
  await search.fill('元9x98z')
  await locateRestricted(page)
  await expect(search).toHaveValue('')
  await expect(row('G0')).toHaveAttribute('aria-current', 'true')
  await expect(row('G0')).toHaveAttribute('aria-expanded', 'true')
  await toolbar.getByText('展开').click()
  await tree.evaluate(el => { el.scrollTop = 0 })
  const other = row('元9x98z')
  await expect(other).toBeInViewport()
  await other.press('Enter')
  await expect(page.getByRole('status', { name: '图层定位' })).toHaveCount(0)
  await expect(tree.locator('[aria-current=true]')).toHaveCount(0)
  await expect(other).toHaveAttribute('aria-selected', 'true')
  await expect(other).toBeInViewport()
})

test('Shift with mouse, Enter and Space toggles selection and respects group and button boundaries', async ({ page }) => {
  const { row } = await openLayers(page)
  const a = row('元9x98z'), b = row('元9x97z'), group = row('G9')
  await a.click()
  await b.press('Shift+Enter')
  await expect(a).toHaveAttribute('aria-selected', 'true')
  await expect(b).toHaveAttribute('aria-selected', 'true')
  await b.press('Shift+Space')
  await expect(b).toHaveAttribute('aria-selected', 'false')
  await b.click({ modifiers: ['Shift'] })
  await expect(b).toHaveAttribute('aria-selected', 'true')
  await b.click({ modifiers: ['Shift'] })
  await expect(b).toHaveAttribute('aria-selected', 'false')
  await b.press('Shift+Space')
  await a.getByRole('button', { name: '锁定' }).press('Enter')
  await expect(a).toHaveAttribute('aria-selected', 'false')
  await expect(b).toHaveAttribute('aria-selected', 'true')
  await group.press('Shift+Enter')
  await expect(group).toHaveAttribute('aria-selected', 'true')
  await expect(b).toHaveAttribute('aria-selected', 'false')
  await b.press('Shift+Enter')
  await expect(b).toHaveAttribute('aria-selected', 'false')
  await group.getByRole('button', { name: '隐藏' }).click()
  await b.press('Space')
  await expect(page.locator('.dx-status')).toContainText('未选择图形')
})

test('a rename draft stays with its own row across virtual scrolling', async ({ page }) => {
  const { tree, row } = await openLayers(page)
  await row('元9x98z').dblclick()
  const draft = tree.getByRole('textbox')
  await draft.fill('备用回路')
  await tree.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect(row('元受限导线')).toBeInViewport()
  await expect(row('元0x1z')).toBeInViewport()
  await expect(row('元9x97z')).toHaveCount(0)
  await tree.evaluate(el => { el.scrollTop = 0 })
  await expect(draft).toHaveValue('备用回路')
  await draft.press('Enter')
  await expect(row('备用回路')).toHaveAttribute('aria-selected', 'true')
  await expect(row('元9x97z')).toBeInViewport()
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(row('元9x98z')).toBeInViewport()
  await page.getByRole('button', { name: '重做', exact: true }).click()
  await expect(row('备用回路')).toBeInViewport()
})

test('narrow layers reveal a deep non-hittable target and preserve its binding through explicit permission', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await station(page)
  const drawing = await download(page)
  const point = createPoint('tr1', 'sim', { id: 'amps', key: 'bay.amps', name: '备用电流' })
  drawing.project.points.push(point)
  const name = '备用进线' + '监测区域'.repeat(12)
  let target: typeof drawing.children[number] = {
    tag: 'Rect', name, uuid: 'signal', width: 12, height: 12, hittable: false,
    userData: { entityId: 'qf101', bindings: [createBinding(point.id, 'visible'), createBinding(point.id, 'blink')] }
  }
  for (let i = 0; i < 9; i++) target = { tag: 'Group', name: '分区' + i, uuid: 'zone' + i, children: [target] }
  drawing.children.unshift(target)
  await load(page, drawing)
  await expect(page.locator('.dx-status')).toContainText('77 个图形')
  await page.getByRole('button', { name: '工程预检', exact: true }).click()
  await page.locator('.dx-findings button').filter({ hasText: '备用进线' }).click()
  const current = page.getByRole('tree').locator('[aria-current=true]')
  await expect(current).toHaveAttribute('aria-level', '10')
  await expect(current.getByTitle(name)).toBeInViewport({ ratio: 0.95 })
  await expect(current.getByRole('button', { name: '锁定' })).toBeInViewport()
  await current.press('Enter')
  await expect(page.locator('.dx-status')).toContainText('未选择图形')
  await expect(page.locator('.dx-project-title i')).toHaveCount(0)
  await page.getByRole('button', { name: '允许选取' }).click()
  await page.getByRole('button', { name: '定位图形' }).click()
  const card = page.locator('.dx-binding-editor__card.is-open')
  await expect(card).toContainText('备用电流')
  await expect(card).toContainText('闪烁提示')
})

test('dragging a visible sibling reorders layers in reverse paint order and can be undone', async ({ page }) => {
  const { row, rows } = await openLayers(page)
  await row('元9x97z').dragTo(row('元9x98z'))
  await expect(rows.nth(1)).toContainText('元9x97z')
  await expect(rows.nth(2)).toContainText('元9x98z')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(rows.nth(1)).toContainText('元9x98z')
})
