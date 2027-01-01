import { test as base, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { stationExample } from '../src/monitor/example'
import type { Drawing } from '../src/monitor/model'

export { expect, type Page }

// Fail even when a React error happens after the last visible assertion.
export const test = base.extend<{ errorGuard: void }>({
  errorGuard: [async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', err => errors.push(err.stack || err.message))
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(msg.text().slice(0, 500))
    })
    await use()
    expect(errors).toEqual([])
  }, { auto: true }]
})

export async function capture(page: Page, name: string) {
  if (!process.env.DX_SCREENSHOTS) return
  await page.screenshot({ path: process.env.DX_SCREENSHOTS + '/' + name + '.png', animations: 'disabled' })
}

export async function expectDrawing(page: Page, selector: string) {
  const canvas = page.locator(selector)
  await expect(canvas).toBeVisible()
  await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => {
    const { width, height } = node
    if (!width || !height) return 0
    const pixels = node.getContext('2d')!.getImageData(0, 0, width, height).data
    let painted = 0
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 80) painted++
    return painted
  })).toBeGreaterThan(5_000)
}

export async function openEditor(page: Page) {
  await page.goto('./')
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
}

export async function station(page: Page) {
  await openEditor(page)
  await load(page, stationExample())
  await expect(page.locator('.dx-project-title')).toContainText('东港配电室')
}

export async function openEngineeringMenu(page: Page, category = '文件') {
  const trigger = page.getByRole('button', { name: '工程菜单', exact: true })
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
    await trigger.click()
  }
  await page.locator('.dx-menu').getByRole('button', { name: category, exact: true }).click()
}

export async function openLayerPanel(page: Page) {
  const btn = page.getByRole('button', { name: '图层', exact: true })
  if ((await btn.getAttribute('aria-pressed')) !== 'true') {
    await btn.click()
  }
}

export async function fileMenu(page: Page, label: string) {
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: label, exact: true }).click()
}

export async function restoreAtStartup(page: Page) {
  const prompt = page.getByRole('dialog').filter({ hasText: '发现上次未保存的工程草稿' })
  await prompt.getByRole('button', { name: '立即恢复' }).click()
  await expect(prompt).toBeHidden()
}

export async function blank(page: Page) {
  await openEditor(page)
  await fileMenu(page, '新建')
  await expect(page.locator('.dx-project-title')).toContainText('未命名工程')
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
}

export async function download(page: Page): Promise<Drawing> {
  const file = page.waitForEvent('download', { timeout: 4500 })
  await page.getByRole('button', { name: '保存工程', exact: true }).click()
  const attachment = await Promise.race([
    file,
    page.locator('.ant-message-error').first().waitFor({ state: 'visible', timeout: 5000 })
      .then(async () => { throw new Error(await page.locator('.ant-message-error').first().innerText()) })
  ])
  expect(attachment.suggestedFilename()).toMatch(/\.json$/)
  return JSON.parse(await readFile(await attachment.path(), 'utf8'))
}

export async function load(page: Page, doc: unknown) {
  await page.locator('input[type=file][accept*="json"]').setInputFiles({
    name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc))
  })
}
