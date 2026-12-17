import { test, expect, station, load, download, type Page } from './fixtures'
import { createBinding, createPoint, emptyProject } from '../src/monitor/model'

function buildProject() {
  const project = emptyProject('画布失焦提交核验')
  project.entities.push({
    id: 'dev-1',
    name: '进线开关',
    code: 'QF-101',
    kind: '断路器',
    voltage: '10 kV',
    location: '主配电室',
  })
  project.points.push(
    createPoint('dev-1', 'sim', {
      id: 'pt-u',
      name: '母线电压',
      key: 'qf101.u',
      unit: 'kV',
      low: 9,
      high: 11,
      simulation: { mode: 'constant', value: 10.5, amplitude: 0, periodSec: 2 },
    })
  )
  return {
    schemaVersion: 2 as const,
    project,
    children: [
      {
        tag: 'Rect',
        uuid: 'rect-a',
        name: '读数框甲',
        position: [80, 120],
        width: 120,
        height: 80,
        style: { fillStyle: '#ff0000', strokeStyle: '#0000ff', lineWidth: 4 },
        userData: {
          entityId: 'dev-1',
          bindings: [createBinding('pt-u', 'value', { prefix: '', activeColor: '#1767DD' })],
        },
      },
      {
        tag: 'Rect',
        uuid: 'rect-b',
        name: '告警框乙',
        position: [360, 120],
        width: 120,
        height: 80,
        style: { fillStyle: '#00aa00', strokeStyle: '#005500', lineWidth: 3 },
        userData: {
          entityId: 'dev-1',
          bindings: [
            createBinding('pt-u', 'color', {
              when: 'above',
              threshold: 10,
              activeColor: '#E11D48',
              inactiveColor: '#22C55E',
            }),
          ],
        },
      },
    ],
  }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const undoButton = (page: Page) => button(page, '撤销')
const inspectorTabs = (page: Page) => page.locator('.dx-inspector-tabs')
const nameInput = (page: Page) => page.locator('.dx-appearance input[aria-label="图形名称"]')
const lineWidthInput = (page: Page) => page.locator('.dx-property-section input[aria-label="形状线宽"]')

async function selectLayer(page: Page, name: string) {
  await page.getByRole('tab', { name: '图层', exact: true }).click()
  const item = page.getByRole('treeitem').filter({ has: page.getByTitle(name, { exact: true }) }).last()
  await expect(item).toBeVisible()
  await item.click()
}

async function openTab(page: Page, label: '外观' | '数据绑定') {
  const tab = inspectorTabs(page).getByRole('button', { name: new RegExp('^' + label) })
  await expect(tab).toBeEnabled()
  if ((await tab.getAttribute('aria-pressed')) !== 'true') {
    await tab.click()
  }
}

async function openBindingCard(page: Page, effectLabel: string) {
  await openTab(page, '数据绑定')
  const card = page.locator('.dx-binding-editor__card', { hasText: effectLabel }).first()
  await expect(card).toBeVisible()
  const cls = (await card.getAttribute('class')) ?? ''
  if (!cls.includes('is-open')) {
    await card.locator('.dx-binding-editor__card-head').click()
  }
  await expect(card).toHaveClass(/is-open/)
  return card
}

async function findShapeCenter(page: Page, target: 'a' | 'b') {
  const point = await page.locator('#dx_container canvas').nth(1).evaluate((node: HTMLCanvasElement, kind: 'a' | 'b') => {
    const { width, height } = node
    const data = node.getContext('2d')!.getImageData(0, 0, width, height).data
    const dpr = width / node.clientWidth
    let sumX = 0
    let sumY = 0
    let count = 0
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const i = (y * width + x) * 4
        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3]
        if (a < 200) continue
        const hit = kind === 'a' ? (r > 200 && g < 50 && b < 50) : (g > 140 && r < 50 && b < 50)
        if (hit) {
          sumX += x
          sumY += y
          count++
        }
      }
    }
    return count > 0 ? { x: sumX / count / dpr, y: sumY / count / dpr } : null
  }, target)
  expect(point).not.toBeNull()
  return point!
}

async function clickShapeOnCanvas(page: Page, target: 'a' | 'b') {
  const pos = await findShapeCenter(page, target)
  await page.locator('#dx_container').click({ position: pos })
}

async function clickBlankCanvas(page: Page) {
  await page.locator('#dx_container').click({ position: { x: 24, y: 24 } })
}

async function expectClearedSelection(page: Page) {
  await expect(inspectorTabs(page)).toContainText('工程')
  await expect(page.locator('.dx-status')).not.toContainText('已选择')
}

test.beforeEach(async ({ page }) => {
  await station(page)
  await load(page, buildProject())
  await expect(page.locator('.dx-project-title')).toContainText('画布失焦提交核验')
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  await expect.poll(async () => (await findShapeCenter(page, 'a')).x).toBeGreaterThan(0)
})

test('binding prefix commits to original shape on blank canvas click, clears selection, undoes once, and cancels on Escape', async ({ page }) => {
  const original = await download(page)
  await selectLayer(page, '读数框甲')
  const card = await openBindingCard(page, '实时数值')
  const prefix = card.getByLabel('读数前缀')

  await prefix.fill('Ua = ')
  await clickBlankCanvas(page)
  await expectClearedSelection(page)

  const committed = await download(page)
  expect(committed.children[0].userData.bindings[0].prefix).toBe('Ua = ')
  expect(committed.children[1]).toEqual(original.children[1])

  await expect(undoButton(page)).toBeEnabled()
  await undoButton(page).click()
  await expect(undoButton(page)).toBeDisabled()
  expect(await download(page)).toEqual(original)

  await clickShapeOnCanvas(page, 'a')
  const cardAgain = await openBindingCard(page, '实时数值')
  const prefixAgain = cardAgain.getByLabel('读数前缀')
  await prefixAgain.fill('取消前缀 = ')
  await prefixAgain.press('Escape')
  await clickBlankCanvas(page)
  await expectClearedSelection(page)
  await expect(undoButton(page)).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('binding threshold and color hex commit to original shape when clicking another shape on canvas', async ({ page }) => {
  const original = await download(page)
  await selectLayer(page, '告警框乙')
  const card = await openBindingCard(page, '状态变色')

  const threshold = card.getByLabel('阈值')
  await threshold.fill('25')
  await clickShapeOnCanvas(page, 'a')
  await openTab(page, '外观')
  await expect(nameInput(page)).toHaveValue('读数框甲')

  const afterThreshold = await download(page)
  expect(afterThreshold.children[1].userData.bindings[0].threshold).toBe(25)
  expect(afterThreshold.children[0]).toEqual(original.children[0])

  await undoButton(page).click()
  await expect(undoButton(page)).toBeDisabled()
  expect(await download(page)).toEqual(original)

  await clickShapeOnCanvas(page, 'b')
  const cardForColor = await openBindingCard(page, '状态变色')
  const activeHex = cardForColor.getByLabel('激活颜色色值')
  await activeHex.fill('#112233')
  await clickShapeOnCanvas(page, 'a')
  await openTab(page, '外观')
  await expect(nameInput(page)).toHaveValue('读数框甲')

  const afterColor = await download(page)
  expect(afterColor.children[1].userData.bindings[0].activeColor).toBe('#112233')
  expect(afterColor.children[0]).toEqual(original.children[0])

  await undoButton(page).click()
  await expect(undoButton(page)).toBeDisabled()
  expect(await download(page)).toEqual(original)

  await clickShapeOnCanvas(page, 'b')
  const cardForEsc = await openBindingCard(page, '状态变色')
  const thresholdEsc = cardForEsc.getByLabel('阈值')
  await thresholdEsc.fill('88')
  await thresholdEsc.press('Escape')
  await expect(thresholdEsc).toHaveValue('10')
  await expect(thresholdEsc).not.toBeFocused()
  await clickShapeOnCanvas(page, 'a')
  await openTab(page, '外观')
  await expect(nameInput(page)).toHaveValue('读数框甲')
  await expect(undoButton(page)).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('a partial number never commits the last valid prefix as a threshold', async ({ page }) => {
  const original = await download(page)
  await selectLayer(page, '告警框乙')
  const card = await openBindingCard(page, '状态变色')
  const threshold = card.getByLabel('阈值')
  await threshold.fill('')
  await threshold.pressSequentially('24e-')
  await expect(threshold).toHaveValue('24e-')
  await clickShapeOnCanvas(page, 'a')
  await expect(undoButton(page)).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('shape line width commits to original shape when clicking another shape on canvas', async ({ page }) => {
  const original = await download(page)
  await selectLayer(page, '读数框甲')
  await openTab(page, '外观')

  const width = lineWidthInput(page)
  await expect(width).toHaveValue('4')
  await width.fill('')
  await width.pressSequentially('12')
  await clickShapeOnCanvas(page, 'b')

  await expect(nameInput(page)).toHaveValue('告警框乙')
  await expect(lineWidthInput(page)).toHaveValue('3')

  const committed = await download(page)
  expect(committed.children[0].style.lineWidth).toBe(12)
  expect(committed.children[1]).toEqual(original.children[1])

  await undoButton(page).click()
  await expect(undoButton(page)).toBeDisabled()
  expect(await download(page)).toEqual(original)

  await clickShapeOnCanvas(page, 'a')
  await openTab(page, '外观')
  const widthEsc = lineWidthInput(page)
  await widthEsc.fill('')
  await widthEsc.pressSequentially('15')
  await widthEsc.press('Escape')
  await clickShapeOnCanvas(page, 'b')

  await expect(nameInput(page)).toHaveValue('告警框乙')
  await expect(undoButton(page)).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('shape name commits to original shape on blank canvas click and cancels on Escape', async ({ page }) => {
  const original = await download(page)
  await selectLayer(page, '读数框甲')
  await openTab(page, '外观')

  const name = nameInput(page)
  await expect(name).toHaveValue('读数框甲')
  await name.fill('主变读数框')
  await clickBlankCanvas(page)
  await expectClearedSelection(page)

  const committed = await download(page)
  expect(committed.children[0].name).toBe('主变读数框')
  expect(committed.children[1]).toEqual(original.children[1])

  await undoButton(page).click()
  await expect(undoButton(page)).toBeDisabled()
  expect(await download(page)).toEqual(original)

  await clickShapeOnCanvas(page, 'a')
  await openTab(page, '外观')
  const nameEsc = nameInput(page)
  await nameEsc.fill('临时取消名')
  await nameEsc.press('Escape')
  await clickBlankCanvas(page)
  await expectClearedSelection(page)
  await expect(undoButton(page)).toBeDisabled()
  expect(await download(page)).toEqual(original)
})
