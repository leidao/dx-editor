import type { Locator } from '@playwright/test'
import { createBinding, createPoint, emptyProject } from '../src/monitor/model'
import { test, expect, load, station, type Page } from './fixtures'

async function openDrawing(page: Page) {
  await station(page)
  const project = emptyProject('视口切换测试')
  project.entities.push({ id: 'cab', name: '东侧进线', code: 'QF01', kind: '进线柜', voltage: '10 kV', location: '' })
  project.points.push(createPoint('cab', 'sim', {
    id: 'amps', name: '进线电流', key: 'in.amps', high: 60,
    simulation: { mode: 'constant', value: 70, amplitude: 0, periodSec: 1 }
  }))
  await load(page, { schemaVersion: 2, project, children: [{
    tag: 'Rect', uuid: 'box', name: '进线柜位置', width: 80, height: 60,
    style: { fillStyle: '#007768' },
    userData: { entityId: 'cab', bindings: [createBinding('amps', 'color', { when: 'always', activeColor: '#007768' })] }
  }] })
  await expect(page.locator('.dx-project-title')).toContainText(project.name)
}

// Polling for a final screenshot can miss a blank bitmap between resize and paint.
async function trackFrames(canvas: Locator, trigger: Locator) {
  const center = (node: HTMLCanvasElement) => node.getContext('2d')!
    .getImageData(Math.floor(node.width / 2), Math.floor(node.height / 2), 1, 1).data[3]
  await expect.poll(() => canvas.evaluate(center)).toBe(255)
  await canvas.evaluate((node: HTMLCanvasElement) => {
    type Frame = { width: number, height: number, alpha: number }
    const frames: Frame[] = []
    const read = () => {
      const { width, height } = node
      const alpha = node.getContext('2d')!.getImageData(Math.floor(width / 2), Math.floor(height / 2), 1, 1).data[3]
      frames.push({ width, height, alpha })
      id = requestAnimationFrame(read)
    }
    let id = 0
    read()
    Object.assign(window, { finishFrameCheck: () => {
      cancelAnimationFrame(id)
      return frames
    } })
  })
  await trigger.click()
  const frames = await canvas.evaluate(async () => {
    for (let i = 0; i < 8; i++) await new Promise(resolve => requestAnimationFrame(resolve))
    return (window as unknown as { finishFrameCheck(): { width: number, height: number, alpha: number }[] }).finishFrameCheck()
  })
  expect(new Set(frames.map(f => f.width + 'x' + f.height)).size).toBeGreaterThan(1)
  expect(frames.filter(frame => frame.alpha !== 255)).toEqual([])
}

test('locating an alarm on a narrow preview has no empty frame as controls wrap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await openDrawing(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  await page.getByTestId('monitor-drawer-toggle').click()
  await page.getByRole('button', { name: '1 告警' }).click()
  const canvas = page.locator('.dx-run-canvas canvas')
  await trackFrames(canvas, page.locator('.dx-incident').getByRole('button', { name: '定位', exact: true }))
  await trackFrames(canvas, page.getByRole('button', { name: '取消图形定位' }))
})

test.describe('editor at scaled resolution', () => {
  test.use({ deviceScaleFactor: 1.25 })
  test('closing and opening the inspector preserves the drawing through each resize', async ({ page }) => {
    await openDrawing(page)
    const canvas = page.locator('#dx_container canvas').nth(1)
    const toggle = page.getByRole('button', { name: '属性面板', exact: true })
    await trackFrames(canvas, toggle)
    await trackFrames(canvas, toggle)
    const bitmap = await canvas.evaluate((node: HTMLCanvasElement) => ({
      width: node.width, expected: Math.floor(node.clientWidth * window.devicePixelRatio)
    }))
    expect(bitmap.width).toBe(bitmap.expected)
    await expect(page.locator('.dx-project-title i')).toHaveCount(0)
  })
})
