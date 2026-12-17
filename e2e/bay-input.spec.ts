import { test, expect, blank, type Page } from './fixtures'

async function openBay(page: Page) {
  await page.getByRole('button', { name: '典型间隔', exact: true }).click()
  return page.getByRole('dialog', { name: '典型间隔' })
}

test('arrow keys wrap through bay templates and move focus with the selection', async ({ page }) => {
  await blank(page)
  const dialog = await openBay(page)
  const code = dialog.getByLabel('设备编码')
  await code.fill('F09')
  await dialog.getByRole('radio', { name: /馈线间隔/ }).click()
  for (const [key, label, expected] of [
    ['ArrowLeft', '母联间隔', 'QF200'],
    ['ArrowRight', '馈线间隔', 'F09'],
    ['ArrowDown', '变压器间隔', 'T03'],
    ['ArrowUp', '馈线间隔', 'F09']
  ]) {
    await page.keyboard.press(key)
    const selected = dialog.getByRole('radio', { name: new RegExp(label) })
    await expect(selected).toBeFocused()
    await expect(selected).toHaveAttribute('aria-checked', 'true')
    await expect(code).toHaveValue(expected)
  }
})

test('Tab visits only the selected bay template and Escape closes the dialog', async ({ page }) => {
  await blank(page)
  const dialog = await openBay(page)
  const transformer = dialog.getByRole('radio', { name: /变压器间隔/ })
  await transformer.click()
  await page.keyboard.press('Tab')
  await expect(dialog.getByLabel('设备编码')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(transformer).toBeFocused()
  await expect(transformer).toHaveAttribute('tabindex', '0')
  await expect(dialog.getByRole('radio', { name: /馈线间隔/ })).toHaveAttribute('tabindex', '-1')
  await expect(dialog.getByRole('radio', { name: /母联间隔/ })).toHaveAttribute('tabindex', '-1')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.dx-blank')).toBeVisible()
})

test('Enter in each plain text field starts placement and Escape cancels it', async ({ page }) => {
  await blank(page)
  for (const label of ['设备编码', '设备名称', '电压等级', '安装位置', '字段前缀']) {
    const dialog = await openBay(page)
    await dialog.getByLabel(label).press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.dx-status')).toContainText('放置间隔')
    await page.keyboard.press('Escape')
    await expect(page.locator('.dx-blank')).toBeVisible()
  }
})

test('invalid input, IME confirmation and source selection do not start placement', async ({ page }) => {
  await blank(page)
  const dialog = await openBay(page)
  const prefix = dialog.getByLabel('字段前缀')
  await prefix.fill('bad..prefix')
  await prefix.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('字段路径')
  await expect(prefix).toHaveValue('bad..prefix')
  await prefix.fill('east.line')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await prefix.evaluate(target => {
    for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...ime }))
    }
  })
  await expect(prefix).toBeFocused()
  const source = dialog.getByRole('combobox', { name: '数据源' })
  await source.press('ArrowDown')
  await source.press('Enter')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '开始放置' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.dx-status')).toContainText('放置间隔')
})
