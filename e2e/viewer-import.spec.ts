import { test, expect, expectDrawing, capture, type Page } from './fixtures'
import { createPoint, emptyProject, MAX_FILE_BYTES } from '../src/monitor/model'

const FILE_INPUT = 'input[type=file][accept*="json"]'
const DROP_ZONE = '.dx-viewer-drop'

async function openViewer(page: Page) {
  await page.goto('./?mode=viewer')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('选择运行工程')
  await expect(page.locator(FILE_INPUT)).toHaveCount(1)
  await expect(page.locator(DROP_ZONE)).toBeVisible()
}

async function selectFile(page: Page, name: string, buffer: Buffer) {
  await page.locator(FILE_INPUT).setInputFiles({ name, mimeType: 'application/json', buffer })
}

async function dropFile(page: Page, name: string, content: string) {
  const bytes = Array.from(Buffer.from(content, 'utf8'))
  const dropZone = page.locator(DROP_ZONE)
  await expect(dropZone).toBeVisible()
  const dt = await page.evaluateHandle(({ bytes, name }) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], name, { type: 'application/json' }))
    return data
  }, { bytes, name })
  await dropZone.dispatchEvent('dragenter', { dataTransfer: dt })
  await dropZone.dispatchEvent('dragover', { dataTransfer: dt })
  await dropZone.dispatchEvent('drop', { dataTransfer: dt })
  await dt.dispose()
}

async function returnToChooser(page: Page) {
  await page.getByRole('button', { name: '返回选图' }).click()
  await expect(page.locator('.dx-run')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('选择运行工程')
}

async function centerColor(page: Page) {
  return page.locator('.dx-run-canvas canvas').evaluate((canvas: HTMLCanvasElement) =>
    [...canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data])
}

function projectWithGateways(name: string) {
  const project = emptyProject(name)
  project.sources.push(
    { id: 'gw-http', name: 'HTTP 网关', kind: 'http', url: 'http://127.0.0.1:1/telemetry', intervalMs: 1000, staleMs: 5000 },
    { id: 'gw-ws', name: 'WS 网关', kind: 'ws', url: 'ws://127.0.0.1:1/ws', intervalMs: 1000, staleMs: 5000 }
  )
  project.entities.push({ id: 'cab', name: '网关设备', code: 'CAB', kind: '机柜', voltage: '', location: '' })
  for (const id of ['gw-http', 'gw-ws']) {
    project.points.push(createPoint('cab', id, { id: id + '-value', name: '测量值', key: 'value' }))
  }
  return project
}

function nestedGroupDrawing() {
  const project = emptyProject('嵌套组合验证')
  project.entities.push(
    { id: 'cab-1', name: '主变保护柜', code: 'CAB-01', kind: '保护柜', voltage: '10 kV', location: '主控室' },
    { id: 'cab-2', name: '备用间隔', code: 'CAB-02', kind: '开关柜', voltage: '10 kV', location: '配电室' }
  )
  project.points.push(
    createPoint('cab-1', 'sim', {
      id: 'pt-temp', name: '柜内温度', key: 'cab1.temp', unit: '℃',
      simulation: { mode: 'constant', value: 42.5, amplitude: 0, periodSec: 1 }
    }),
    createPoint('cab-2', 'sim', {
      id: 'pt-other', name: '备用电流', key: 'cab2.amps', unit: 'A',
      simulation: { mode: 'constant', value: 12, amplitude: 0, periodSec: 1 }
    })
  )
  return {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Group',
        uuid: 'outer-group',
        name: '外层组合',
        position: [0, 0],
        children: [
          {
            tag: 'Group',
            uuid: 'inner-group',
            name: '内层组合',
            position: [10, 10],
            userData: { entityId: 'cab-1' },
            children: [
              {
                tag: 'Rect',
                uuid: 'nested-leaf',
                name: '保护柜主体',
                position: [0, 0],
                width: 180,
                height: 120,
                style: { fillStyle: '#32679A', strokeStyle: '#102A43', lineWidth: 2 }
              }
            ]
          }
        ]
      }
    ]
  }
}

test('rejects invalid and oversized files without network requests, then retries with the same filename', async ({ page }) => {
  const blocked: string[] = []
  await page.route('**/untrusted-picture.invalid/**', route => {
    blocked.push(route.request().url())
    return route.abort()
  })
  await page.route('http://127.0.0.1:1/**', route => {
    blocked.push(route.request().url())
    return route.abort()
  })
  page.on('request', request => {
    const url = request.url()
    if (url.includes('untrusted-picture.invalid') || url.startsWith('http://127.0.0.1:1/')) blocked.push(url)
  })
  // Watch the gateway supplied by the fixture. The dev server also opens a
  // same-origin WebSocket for hot reload before any document is selected.
  page.on('websocket', ws => {
    if (ws.url() === 'ws://127.0.0.1:1/ws') blocked.push(ws.url())
  })

  await openViewer(page)
  const alert = page.getByRole('alert')

  // 1. Corrupted JSON
  await selectFile(page, 'broken.json', Buffer.from('{invalid json'))
  await expect(alert).toBeVisible()
  await expect(alert).not.toHaveText('')
  await expect(page.locator('.dx-run')).toHaveCount(0)

  // 2. External image inside a nested Group (with gateway sources configured)
  const externalImageDoc = {
    schemaVersion: 2,
    project: projectWithGateways('不得载入外链图'),
    children: [{
      tag: 'Group',
      uuid: 'outer-invalid',
      children: [{
        tag: 'Img',
        uuid: 'remote-img',
        src: 'https://untrusted-picture.invalid/picture.svg',
        size: [40, 40]
      }]
    }]
  }
  await selectFile(page, 'external.json', Buffer.from(JSON.stringify(externalImageDoc)))
  await expect(alert).toContainText(/图片只允许/)
  await expect(page.locator('.dx-run')).toHaveCount(0)

  // 3. Duplicate shape ID
  const duplicateIdDoc = {
    schemaVersion: 2,
    project: projectWithGateways('不得载入重复ID'),
    children: [
      { tag: 'Rect', uuid: 'dup-shape', name: '甲', width: 60, height: 40 },
      { tag: 'Rect', uuid: 'dup-shape', name: '乙', width: 60, height: 40, position: [80, 0] }
    ]
  }
  await selectFile(page, 'duplicate.json', Buffer.from(JSON.stringify(duplicateIdDoc)))
  await expect(alert).toContainText(/图形 ID 重复/)
  await expect(page.locator('.dx-run')).toHaveCount(0)

  // 4. Oversized (> 16 MiB) using the same filename that will be retried next
  const oversized = Buffer.concat([
    Buffer.from('{"schemaVersion":2,"pad":"'),
    Buffer.alloc(MAX_FILE_BYTES + 64, 0x61),
    Buffer.from('"}')
  ])
  await selectFile(page, 'retry-same.json', oversized)
  await expect(alert).toContainText(/16\s*Mi?B/i)
  await expect(page.locator('.dx-run')).toHaveCount(0)

  // 5. Retry with a valid v2 project using the exact same filename
  const validRetry = {
    schemaVersion: 2,
    project: emptyProject('同名重试工程'),
    children: [
      { tag: 'Rect', uuid: 'retry-rect', name: '母线箱', width: 120, height: 80, style: { fillStyle: '#32679A' } }
    ]
  }
  await selectFile(page, 'retry-same.json', Buffer.from(JSON.stringify(validRetry)))
  await expect(page.locator('.dx-run')).toBeVisible()
  await expect(page.locator('.dx-run-title')).toContainText('同名重试工程')
  await expect(page.locator('.dx-run-footer')).toContainText('1 个图形')

  await returnToChooser(page)
  expect(blocked).toEqual([])
})

test('loads an empty v2 project and a legacy Scene via file input', async ({ page }) => {
  await openViewer(page)

  // Empty v2 project
  const emptyDoc = { schemaVersion: 2, project: emptyProject('空白验收工程'), children: [] }
  await selectFile(page, 'empty-v2.json', Buffer.from(JSON.stringify(emptyDoc)))
  await expect(page.locator('.dx-run')).toBeVisible()
  await expect(page.locator('.dx-run-title')).toContainText('空白验收工程')
  await expect(page.locator('.dx-run-footer')).toContainText('0 个图形')
  await expect(page.locator('.dx-empty-map')).toBeVisible()
  await returnToChooser(page)

  // Legacy Scene without schemaVersion, with numeric-string style and omitted uuid
  const legacyScene = {
    tag: 'Scene',
    name: '场景',
    children: [
      {
        tag: 'Rect',
        name: '旧版柜体',
        position: [0, 0],
        width: 180,
        height: 110,
        style: { fillStyle: '#32679A', strokeStyle: '#102A43', lineWidth: '2' }
      },
      {
        tag: 'Line',
        name: '母线',
        points: [[-20, -40], [200, -40]],
        style: { strokeStyle: '#A00100', lineWidth: '4' }
      }
    ]
  }
  await selectFile(page, 'legacy-scene.json', Buffer.from(JSON.stringify(legacyScene)))
  await expect(page.locator('.dx-run')).toBeVisible()
  await expect(page.locator('.dx-run-title')).toContainText('未命名工程')
  await expect(page.locator('.dx-run-footer')).toContainText('2 个图形')
  await expectDrawing(page, '.dx-run-canvas canvas')
  await returnToChooser(page)
})

test('supports drag-and-drop onto .dx-viewer-drop and renders and clicks a nested Group', async ({ page }) => {
  await openViewer(page)

  // Invalid drop stays on chooser with role=alert
  await dropFile(page, 'bad-drop.json', '{broken')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.locator('.dx-run')).toHaveCount(0)

  // Valid nested Group drop opens runtime, draws and responds to click hit-testing
  await dropFile(page, 'nested-group.json', JSON.stringify(nestedGroupDrawing()))
  await expect(page.locator('.dx-run')).toBeVisible()
  await expect(page.locator('.dx-run-title')).toContainText('嵌套组合验证')
  await expect(page.locator('.dx-run-footer')).toContainText('3 个图形')
  await expectDrawing(page, '.dx-run-canvas canvas')
  await expect.poll(() => centerColor(page)).toEqual([50, 103, 154, 255])

  const side = page.locator('.dx-live')
  await expect(side.locator('[data-point-id="pt-temp"]')).toHaveCount(1)
  await expect(side.locator('[data-point-id="pt-other"]')).toHaveCount(1)

  await page.locator('.dx-run-canvas canvas').click()
  await expect(side.getByRole('button', { name: /所有设备/ })).toBeVisible()
  await expect(side.locator('[data-point-id="pt-temp"]')).toContainText('42.5 ℃')
  await expect(side.locator('[data-point-id="pt-other"]')).toHaveCount(0)

  await capture(page, 'viewer-nested-group')
  await returnToChooser(page)
})
