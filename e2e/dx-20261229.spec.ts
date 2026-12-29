import { createBinding, createPoint, emptyProject } from '../src/monitor/model'
import { download, expect, load, station, test, type Page } from './fixtures'

test.use({ deviceScaleFactor: 1, contextOptions: { reducedMotion: 'reduce' } })

const previewCanvas = (page: Page) => page.locator('.dx-run-canvas canvas')
const readingRow = (page: Page) => page.locator('.dx-live [data-point-id="amps"]')

function buildRotorDoc(nested: boolean) {
  const project = emptyProject('帧调度几何回归')
  project.entities.push({ id: 'motor', name: '电机', code: 'M1', kind: '电机', location: '台架', voltage: '10 kV' })
  const point = (id: string, name: string) => createPoint('motor', 'sim', {
    id, name, key: 'motor.' + id, unit: 'A', precision: 0,
    simulation: { mode: 'constant', value: 42, amplitude: 0, periodSec: 20 }
  })
  project.points.push(point('amps', '电流'))
  if (nested) project.points.push(point('drive', '驱动'))
  const rotate = createBinding(nested ? 'drive' : 'amps', 'rotate', { when: 'positive', speed: 1 })
  const value = createBinding('amps')
  const blade = {
    tag: 'Rect', uuid: 'blade', name: '偏心叶片',
    position: nested ? [-130, -10] : [-96, -12],
    width: nested ? 96 : 192, height: nested ? 20 : 24,
    style: { fillStyle: '#EE3388', strokeStyle: '#EE3388' },
    userData: { entityId: 'motor', bindings: nested ? [value] : [value, rotate] }
  }
  const rotor = {
    tag: 'Group', uuid: 'rotor', position: [-8, 12], userData: { entityId: 'motor', bindings: [rotate] },
    children: [blade, { ...blade, uuid: 'balance', position: [34, -10], style: { fillStyle: '#11AA66' }, userData: {} }]
  }
  const outer = { tag: 'Group', uuid: 'outer', position: [31, -17], scale: [1.2, 0.8], children: [rotor] }
  return { schemaVersion: 2, project, children: [nested ? outer : blade] }
}

/** 提取画布真实渲染像素：叶片 (#EE3388)、石板灰四角选中折角框 (#334155, alpha > 220) 与读数徽章 (#173653) */
async function measurePaintedGeometry(page: Page) {
  return previewCanvas(page).evaluate((c: HTMLCanvasElement) => {
    const { width, height } = c
    const pixels = c.getContext('2d')!.getImageData(0, 0, width, height).data
    const empty = () => ({ left: width, top: height, right: -1, bottom: -1 })
    const blade = empty(), bracket = empty(), badge = empty()
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3]
      if (a < 100) continue
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
      const box = r === 238 && g === 51 && b === 136 ? blade
        : r === 23 && g === 54 && b === 83 ? badge
        : a > 220 && Math.abs(r - 51) <= 4 && Math.abs(g - 65) <= 4 && Math.abs(b - 85) <= 4 ? bracket
        : null
      if (!box) continue
      const x = (i / 4) % width, y = Math.floor(i / 4 / width)
      box.left = Math.min(box.left, x)
      box.right = Math.max(box.right, x)
      box.top = Math.min(box.top, y)
      box.bottom = Math.max(box.bottom, y)
    }
    const bounds = ({ left, right, top, bottom }: typeof blade) => ({
      x: (left + right + 1) / 2, y: (top + bottom + 1) / 2,
      w: Math.max(0, right - left + 1), h: Math.max(0, bottom - top + 1)
    })
    return { blade: bounds(blade), bracket: bounds(bracket), badge: bounds(badge), cx: width / 2, cy: height / 2 }
  })
}

test('DX-20261229-01: 运行预览暂停恢复后到期帧当帧同步重绘，且嵌套旋转组四角取景框与读数徽章实时追踪偏心子图元', async ({ page }) => {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
  page.on('pageerror', err => pageErrors.push(err.message))

  await page.clock.install()
  await station(page)
  const doc = buildRotorDoc(true)
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText(doc.project.name)
  const before = await download(page)

  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  await page.getByRole('button', { name: '运行预览' }).click()
  await expect(readingRow(page).locator('strong')).toHaveText('42 A')
  await page.clock.fastForward(48)

  const { blade: design } = await measurePaintedGeometry(page)
  expect(design.w).toBeGreaterThan(4 * design.h)

  // 开启动效并步进至偏心叶片到达正上方竖直位
  await page.getByRole('button', { name: '开启动效' }).click()
  await page.clock.fastForward(785)
  let upright = (await measurePaintedGeometry(page)).blade
  for (let elapsed = 0; elapsed < 3200; elapsed += 48) {
    const g = await measurePaintedGeometry(page)
    if (g.blade.w > 0 && Math.abs(g.blade.x - g.cx) < 16 && g.blade.y < g.cy - 100) {
      upright = g.blade
      break
    }
    await page.clock.fastForward(48)
  }
  expect(upright.h).toBeGreaterThan(2.2 * upright.w)

  // 1. 暂停动效冻结姿态，恢复后单次 fastForward(350) 到期帧必须当帧重绘旋转后的倾斜包络（绝不二次 rAF 冻结在竖直位）
  await page.getByRole('button', { name: '暂停动效' }).click()
  await page.clock.fastForward(48)
  const paused = (await measurePaintedGeometry(page)).blade
  expect(paused).toEqual(upright)

  await page.getByRole('button', { name: '开启动效' }).click()
  await page.clock.fastForward(40)
  await page.clock.fastForward(350)
  const rotatedAfterResume = (await measurePaintedGeometry(page)).blade
  expect(rotatedAfterResume.w).toBeGreaterThan(upright.w + 90)
  expect(Math.hypot(rotatedAfterResume.x - upright.x, rotatedAfterResume.y - upright.y)).toBeGreaterThan(80)

  // 2. 点击「定位测点」并在 16ms 与 200ms 两帧验证：偏心叶片真实旋转位移，且石板灰四角取景框 (pad=4.5 -> +9px) 与底部徽章全程紧贴子图元
  const row = readingRow(page)
  await row.locator('.dx-signal-row').click()
  await row.getByRole('button', { name: '定位测点' }).click()

  await page.clock.fastForward(16)
  const frame16 = await measurePaintedGeometry(page)
  expect(Math.hypot(frame16.blade.x - frame16.cx, frame16.blade.y - frame16.cy)).toBeLessThan(16)
  expect(Math.hypot(frame16.bracket.x - frame16.blade.x, frame16.bracket.y - frame16.blade.y)).toBeLessThan(3)
  expect(Math.abs(frame16.bracket.w - frame16.blade.w - 9)).toBeLessThan(6)
  expect(Math.abs(frame16.bracket.h - frame16.blade.h - 9)).toBeLessThan(6)
  expect(Math.abs(frame16.badge.x - frame16.blade.x)).toBeLessThan(3)
  expect(Math.abs(frame16.badge.y - frame16.blade.y - frame16.blade.h / 2 - 14)).toBeLessThan(5)

  await page.clock.fastForward(200)
  const frame200 = await measurePaintedGeometry(page)
  // 200ms 后偏心叶片必须已发生真实旋转位移（防二次 rAF 冻结在 frame16）
  expect(Math.hypot(frame200.blade.x - frame16.blade.x, frame200.blade.y - frame16.blade.y)).toBeGreaterThan(60)
  expect(Math.hypot(frame200.bracket.x - frame200.blade.x, frame200.bracket.y - frame200.blade.y)).toBeLessThan(3)
  expect(Math.abs(frame200.bracket.w - frame200.blade.w - 9)).toBeLessThan(6)
  expect(Math.abs(frame200.bracket.h - frame200.blade.h - 9)).toBeLessThan(6)
  expect(Math.abs(frame200.badge.x - frame200.blade.x)).toBeLessThan(3)
  expect(Math.abs(frame200.badge.y - frame200.blade.y - frame200.blade.h / 2 - 14)).toBeLessThan(5)

  // 返回编辑后设计原图 JSON 零污染
  await page.getByRole('button', { name: '返回编辑' }).click()
  await page.clock.resume()
  expect(await download(page)).toEqual(before)

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})
