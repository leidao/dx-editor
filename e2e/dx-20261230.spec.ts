import { readFile } from 'node:fs/promises'
import { emptyProject } from '../src/monitor/model'
import { blank, expect, fileMenu, load, test, type Page } from './fixtures'

const SPRITE_SVG = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" viewBox="0 0 80 40">' +
  '<rect width="40" height="40" fill="#00b347"/><rect x="40" width="40" height="40" fill="#d52324"/></svg>'
)

async function downloadFullSvg(page: Page, bgLabel: '工程底色' | '白色背景' | '透明背景'): Promise<string> {
  await page.locator('.dx-menu').getByRole('button', { name: '文件' }).click()
  await page.getByRole('menuitem', { name: '导出全图 SVG' }).click()
  const [svgDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 6000 }),
    page.locator('[id$="-exportSvg-popup"]').getByRole('menuitem', { name: bgLabel }).click()
  ])
  expect(svgDownload.suggestedFilename()).toMatch(/\.svg$/)
  return readFile(await svgDownload.path(), 'utf8')
}

async function downloadFullPngBase64(page: Page, bgLabel: '工程底色' | '白色背景' | '透明背景'): Promise<string> {
  await page.locator('.dx-menu').getByRole('button', { name: '文件' }).click()
  await page.getByRole('menuitem', { name: '导出全图 PNG' }).click()
  const [pngDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 6000 }),
    page.locator('[id$="-exportPng-popup"]').getByRole('menuitem', { name: bgLabel }).click()
  ])
  expect(pngDownload.suggestedFilename()).toMatch(/\.png$/)
  return (await readFile(await pngDownload.path())).toString('base64')
}

test('DX-20261230-01: 半透明图元阴影、零高水平导线阴影、大偏移阴影及旋转镜像组在 SVG 与 PNG 栅格化下像素级一致，且多 SVG 同页内联无 ID 串扰', async ({ page }) => {
  await blank(page)

  // 构造覆盖 4 类真实浏览器渲染痛点的测试工程：
  // 1) alpha-overlap-rect: (0,0) 80×60 红色半透明矩形 (globalAlpha=0.5) + 纯黑硬阴影 (+24, +24, blur=0)
  //    - 仅本体区 (12, 12): R≈255, G=0, B=0, A≈128 (0.5)
  //    - 重叠区 (48, 42): Canvas 2D 先绘 0.5 黑影再 source-over 0.5 红本体 => A≈191 (0.75), R≈170（若同元素先 filter 后 opacity 会退化为 A≈128, R=255！）
  //    - 仅阴影区 (92, 72): R=0, G=0, B=0, A≈128 (0.5)
  // 2) horiz-wire: y=130 零高水平导线 + (+0, +16, blur=4) 阴影（旧版 objectBoundingBox 高度为 0 会整根线和阴影全部消失）
  // 3) far-offset-rect: (160, 10) 20×20 小方块 + (+56, +0, blur=0) 远偏移阴影（超过 50% 宽度，旧版 x="-50%" width="200%" 会整块裁空）
  // 4) rot-mirror-group + view-clip-img: 旋转 90° 镜像组与裁剪精灵图的半透明阴影方向均指向右下方且不被 clip-path 切掉
  const docA = {
    schemaVersion: 2,
    project: emptyProject('半透明阴影一致性甲'),
    children: [
      {
        uuid: 'alpha-overlap-rect',
        tag: 'Rect',
        position: [0, 0],
        width: 80,
        height: 60,
        style: {
          fillStyle: '#ff0000',
          globalAlpha: 0.5,
          shadowColor: 'rgba(0, 0, 0, 1)',
          shadowBlur: 0,
          shadowOffsetX: 24,
          shadowOffsetY: 24
        }
      },
      {
        uuid: 'horiz-wire',
        tag: 'Line',
        points: [[12, 130], [140, 130]],
        userData: { role: 'wire' },
        style: {
          strokeStyle: '#0066ff',
          lineWidth: 6,
          globalAlpha: 0.7,
          shadowColor: 'rgba(0, 0, 0, 0.9)',
          shadowBlur: 2,
          shadowOffsetX: 0,
          shadowOffsetY: 16
        }
      },
      {
        uuid: 'far-offset-rect',
        tag: 'Rect',
        position: [160, 10],
        width: 20,
        height: 20,
        style: {
          fillStyle: '#00aa55',
          globalAlpha: 0.6,
          shadowColor: '#111111',
          shadowBlur: 0,
          shadowOffsetX: 56,
          shadowOffsetY: 0
        }
      },
      {
        uuid: 'rot-mirror-group',
        tag: 'Group',
        position: [200, 100],
        rotate: Math.PI / 2,
        scale: [-1, 1],
        style: {
          globalAlpha: 0.6,
          shadowColor: 'rgba(20, 20, 20, 1)',
          shadowBlur: 0,
          shadowOffsetX: 18,
          shadowOffsetY: 18
        },
        children: [
          {
            uuid: 'grp-body',
            tag: 'Rect',
            position: [0, 0],
            width: 30,
            height: 30,
            style: { fillStyle: '#ff8800' }
          }
        ]
      },
      {
        uuid: 'view-clip-img',
        tag: 'Img',
        position: [280, 30],
        size: [40, 40],
        offset: [-20, -20],
        view: { x: 0, y: 0, width: 40, height: 40 },
        src: SPRITE_SVG,
        style: {
          globalAlpha: 0.5,
          shadowColor: 'rgba(0, 0, 0, 1)',
          shadowBlur: 0,
          shadowOffsetX: 16,
          shadowOffsetY: 16
        }
      }
    ]
  }

  await load(page, docA)
  await expect(page.locator('.dx-project-title')).toContainText('半透明阴影一致性甲')
  await expect(page.locator('.dx-status')).toContainText('6 个图形')

  const svgTextA = await downloadFullSvg(page, '透明背景')
  const pngBase64A = await downloadFullPngBase64(page, '透明背景')

  const rasterCheck = await page.evaluate(async ({ svgXml, pngB64 }) => {
    const parser = new DOMParser()
    const svgDoc = parser.parseFromString(svgXml, 'image/svg+xml')
    const parserError = svgDoc.querySelector('parsererror')?.textContent ?? null
    const root = svgDoc.documentElement
    const [vbLeft, vbTop, vbW, vbH] = (root.getAttribute('viewBox') || '0 0 1 1').split(/\s+/).map(Number)

    // 分别以各自原生像素网格解码 PNG (2x, 阴影为设备像素) 与 SVG (1x 世界坐标) 进行采样对账
    const pngImg = new Image()
    pngImg.src = 'data:image/png;base64,' + pngB64
    await pngImg.decode()

    const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' })
    const svgUrl = URL.createObjectURL(svgBlob)
    const svgImg = new Image()
    try {
      svgImg.src = svgUrl
      await svgImg.decode()
    } finally {
      URL.revokeObjectURL(svgUrl)
    }

    const pngCanvas = document.createElement('canvas')
    pngCanvas.width = pngImg.width
    pngCanvas.height = pngImg.height
    const pngCtx = pngCanvas.getContext('2d')!
    pngCtx.drawImage(pngImg, 0, 0)

    const svgCanvas = document.createElement('canvas')
    svgCanvas.width = Math.round(vbW)
    svgCanvas.height = Math.round(vbH)
    const svgCtx = svgCanvas.getContext('2d')!
    svgCtx.drawImage(svgImg, 0, 0, svgCanvas.width, svgCanvas.height)

    const sampleSvgWorld = (wx: number, wy: number) => {
      const px = Math.round(wx - vbLeft)
      const py = Math.round(wy - vbTop)
      const d = svgCtx.getImageData(px, py, 1, 1).data
      return [d[0], d[1], d[2], d[3]]
    }
    // docA 左上极值点为 (0, 0) 无负向阴影，PNG 与 SVG 共享左上原点 (-16, -16)，PNG 以 2x 缩放几何、1x 设备像素偏移阴影
    const samplePngWorld = (wx: number, wy: number) => {
      const px = Math.round((wx - vbLeft) * 2)
      const py = Math.round((wy - vbTop) * 2)
      const d = pngCtx.getImageData(px, py, 1, 1).data
      return [d[0], d[1], d[2], d[3]]
    }

    return {
      parserError,
      vbOrigin: [vbLeft, vbTop],
      svgSize: [svgCanvas.width, svgCanvas.height],
      // 1) alpha-overlap-rect 三个关键分区：仅本体 (6,6)、重叠区 (48,42)、仅阴影区 (SVG: 92,72 / PNG 2x: 86,66)
      bodyOnlySvg: sampleSvgWorld(6, 6),
      bodyOnlyPng: samplePngWorld(6, 6),
      overlapSvg: sampleSvgWorld(48, 42),
      overlapPng: samplePngWorld(48, 42),
      shadowOnlySvg: sampleSvgWorld(92, 72),
      shadowOnlyPng: samplePngWorld(86, 66),
      // 2) 零高水平导线本体 (70, 130) 与下方阴影 (SVG: 70,146 / PNG 2x: 70,138)
      wireBodySvg: sampleSvgWorld(70, 130),
      wireShadowSvg: sampleSvgWorld(70, 146),
      wireShadowPng: samplePngWorld(70, 138),
      // 3) 20×20 小方块远偏移阴影中心 (SVG: 160+56+10=226,20 / PNG 2x: 160+28+10=198,20)
      farShadowSvg: sampleSvgWorld(226, 20),
      farShadowPng: samplePngWorld(198, 20),
      // 4) 旋转 90° + X 镜像组：世界本体 [170..200, 70..100]，右下露出阴影区 (SVG: 210,110 / PNG 2x: 205,105)
      rotGroupShadowSvg: sampleSvgWorld(210, 110),
      rotGroupShadowPng: samplePngWorld(205, 105),
      // 5) 带 view 裁剪图片的右下溢出阴影区 (SVG: 308,58 / PNG 2x: 304,54) —— 若被 clip-path 切掉此处 alpha 会为 0
      clippedImgShadowSvg: sampleSvgWorld(308, 58),
      clippedImgShadowPng: samplePngWorld(304, 54)
    }
  }, { svgXml: svgTextA, pngB64: pngBase64A })

  expect(rasterCheck.parserError).toBeNull()
  expect(rasterCheck.vbOrigin).toEqual([-16, -16])
  expect(rasterCheck.svgSize[0]).toBeGreaterThan(340)
  expect(rasterCheck.svgSize[1]).toBeGreaterThan(170)

  const expectRgbaNear = (actual: number[], expected: number[], tol = 6) => {
    for (let i = 0; i < 4; i++) {
      expect(Math.abs(actual[i] - expected[i]), `actual=[${actual}] vs expected=[${expected}]`).toBeLessThanOrEqual(tol)
    }
  }

  // 1) 核心校验（对照 fabric.js PR #11302）：
  //    重叠区 alpha 必须约为 191 (0.75 * 255) 且红色被底层黑影压暗至 ~170，与 PNG 完全一致（旧缺陷下为 [255, 0, 0, 128]）
  expect(rasterCheck.overlapSvg[3]).toBeGreaterThan(180)
  expect(rasterCheck.overlapSvg[0]).toBeLessThan(185)
  expectRgbaNear(rasterCheck.bodyOnlySvg, rasterCheck.bodyOnlyPng)
  expectRgbaNear(rasterCheck.overlapSvg, rasterCheck.overlapPng)
  expectRgbaNear(rasterCheck.shadowOnlySvg, rasterCheck.shadowOnlyPng)

  // 2) 零高水平导线及其下方阴影在浏览器中均真实可见，未被 0 高度滤镜区吞没
  expect(rasterCheck.wireBodySvg[3]).toBeGreaterThan(150)
  expect(rasterCheck.wireShadowSvg[3]).toBeGreaterThan(100)
  expectRgbaNear(rasterCheck.wireShadowSvg, rasterCheck.wireShadowPng, 18)

  // 3) 大偏移小方块远端阴影完整渲染，且与 PNG 一致
  expect(rasterCheck.farShadowSvg[3]).toBeGreaterThan(140)
  expectRgbaNear(rasterCheck.farShadowSvg, rasterCheck.farShadowPng)

  // 4) 旋转镜像组与 view 裁剪图片的右下方阴影方向正确且未被 clip-path 裁掉
  expect(rasterCheck.rotGroupShadowSvg[3]).toBeGreaterThan(140)
  expectRgbaNear(rasterCheck.rotGroupShadowSvg, rasterCheck.rotGroupShadowPng)
  expect(rasterCheck.clippedImgShadowSvg[3]).toBeGreaterThan(110)
  expectRgbaNear(rasterCheck.clippedImgShadowSvg, rasterCheck.clippedImgShadowPng)

  // 5) 导入第二个带不同阴影色的工程并导出「当前视图 SVG」，将两张 SVG 同时内联挂载到同一 HTML 页面验证零 ID 冲突
  const docB = {
    schemaVersion: 2,
    project: emptyProject('半透明阴影一致性乙'),
    children: [
      {
        uuid: 'other-rect',
        tag: 'Rect',
        position: [40, 40],
        width: 60,
        height: 40,
        style: {
          fillStyle: '#2563eb',
          globalAlpha: 0.5,
          shadowColor: 'rgba(220, 38, 38, 0.8)',
          shadowBlur: 6,
          shadowOffsetX: -12,
          shadowOffsetY: 12
        }
      }
    ]
  }
  await load(page, docB)
  await expect(page.locator('.dx-project-title')).toContainText('半透明阴影一致性乙')

  const [vpSvgFile] = await Promise.all([
    page.waitForEvent('download', { timeout: 6000 }),
    fileMenu(page, '导出当前视图 SVG')
  ])
  const svgTextB = await readFile(await vpSvgFile.path(), 'utf8')

  const inlineCheck = await page.evaluate(({ xmlA, xmlB }) => {
    const host = document.createElement('div')
    const doc1 = new DOMParser().parseFromString(xmlA, 'image/svg+xml')
    const doc2 = new DOMParser().parseFromString(xmlB, 'image/svg+xml')
    host.append(doc1.documentElement, doc2.documentElement)
    document.body.appendChild(host)
    try {
      const allWithId = Array.from(host.querySelectorAll('[id]')).map(el => el.id)
      const uniqueCount = new Set(allWithId).size
      return { totalIds: allWithId.length, uniqueCount }
    } finally {
      host.remove()
    }
  }, { xmlA: svgTextA, xmlB: svgTextB })

  expect(inlineCheck.totalIds).toBeGreaterThanOrEqual(4)
  expect(inlineCheck.uniqueCount).toBe(inlineCheck.totalIds)
})
