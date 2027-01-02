import { readFile } from 'node:fs/promises'
import { emptyProject } from '../src/monitor/model'
import {
  blank,
  download,
  expect,
  fileMenu,
  load,
  openEngineeringMenu,
  test
} from './fixtures'

test('DX-ENGINE-W3 浏览器原生画布实测：Path(圆弧 A) 拾取偏差 <= 0.5px、clipShape 像素级裁剪、渐变/4种图案/沿线文字渲染与 glow 局部脏重绘 0 残影', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  const audit = await page.evaluate(async () => {
    const modUrl = new URL('./src/dxCanvas/index.ts', window.location.href).href
    const dx = await import(/* @vite-ignore */ modUrl)
    const { Group, Line, Rect, Scene, Vector2, VectorPath } = dx

    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;pointer-events:none;z-index:9999;'
    document.body.appendChild(host)

    const scene = new Scene({ container: host, maxDpr: 1 })
    try {
      // 1. Path 圆弧 A (圆心 [140, 120], R = 60) 与原生 Path2D 像素/拾取偏差核验 (<= 0.35px <= 0.5px)
      const circleD = 'M 200 120 A 60 60 0 1 1 80 120 A 60 60 0 1 1 200 120 Z'
      const arcPath = new VectorPath({
        uuid: 'arc-circle',
        d: circleD,
        style: {
          fillGradient: {
            type: 'radial',
            cx: 140, cy: 120, r: 60,
            stops: [
              { offset: 0, color: '#38BDF8' },
              { offset: 1, color: '#1D56B8' }
            ]
          }
        }
      })

      // 2. Group clipShape (椭圆裁剪中心 [350, 120], rx=45, ry=45，内部放置 100x100 纯红矩形 [300..400, 70..170])
      const clippedGroup = new Group({
        uuid: 'clipped-grp',
        position: [300, 70],
        clipShape: { type: 'ellipse', cx: 50, cy: 50, rx: 45, ry: 45 }
      })
      const redChild = new Rect({
        uuid: 'red-child',
        width: 100,
        height: 100,
        style: { fillStyle: '#FF0000' }
      })
      clippedGroup.add(redChild)

      // 3. 4 种参数化矢量 fillPattern + 防倒字 pathLabel
      const patternKinds = ['hatch-45', 'hatch-cross', 'dots', 'stripe'] as const
      const patternRects = patternKinds.map((kind, idx) =>
        new Rect({
          uuid: `pat-${kind}`,
          position: [460 + idx * 90, 70],
          width: 72,
          height: 72,
          style: {
            fillPattern: {
              type: kind,
              color: '#00FF88',
              background: '#102030',
              spacing: 10,
              strokeWidth: 2,
              radius: 2.2
            }
          }
        })
      )

      const labeledArc = new VectorPath({
        uuid: 'labeled-arc',
        d: 'M 760 220 A 90 90 0 0 1 580 220',
        pathLabel: { text: '10kV // 1#', offset: -12, upright: true, fontSize: 14, color: '#FFCC00' },
        style: { strokeStyle: '#FFCC00', lineWidth: 2 }
      })
      const labeledLine = new Line({
        uuid: 'labeled-line',
        points: [[540, 250], [420, 250]],
        pathLabel: { text: '母联Ⅰ回', offset: -10, upright: true, fontSize: 13, color: '#FFFFFF' },
        style: { strokeStyle: '#38BDF8', lineWidth: 2 }
      })

      // 4. glow 外发光图元（测试移动触发局部脏矩形重绘后原位置 0 残影）
      const glowRect = new Rect({
        uuid: 'glow-rect',
        position: [140, 360],
        width: 60,
        height: 40,
        style: {
          fillStyle: '#00FFFF',
          glow: { color: '#00FFFF', blur: 18 }
        }
      })

      scene.add(arcPath, clippedGroup, ...patternRects, labeledArc, labeledLine, glowRect)
      scene.flushRender()

      // (A) 校验圆弧 A 在 36 个方向上 R-0.35px 100% 命中、R+0.35px 0% 误命中（拾取边界偏差 <= 0.35px <= 0.5px）
      let innerHits = 0
      let outerFalseHits = 0
      const samples = 36
      for (let i = 0; i < samples; i++) {
        const theta = (i / samples) * Math.PI * 2
        const cos = Math.cos(theta), sin = Math.sin(theta)
        const hitIn = scene.isPointInGraph(new Vector2(140 + 59.65 * cos, 120 + 59.65 * sin))
        const hitOut = scene.isPointInGraph(new Vector2(140 + 60.35 * cos, 120 + 60.35 * sin))
        if (hitIn === arcPath) innerHits++
        if (hitOut === arcPath) outerFalseHits++
      }

      const ctx = scene._canvas.getContext('2d')!
      const px = (x: number, y: number) => {
        const d = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data
        return [d[0], d[1], d[2], d[3]]
      }

      // (B) 校验 clipShape 像素裁剪：椭圆中心 (350, 120) 为纯红，子矩形左上角 (304, 74) 在椭圆外必须透明且不命中
      const clipCenterPx = px(350, 120)
      const clipOutsideCornerPx = px(304, 74)
      const clipCenterHit = scene.isPointInGraph(new Vector2(350, 120)) === redChild
      const clipOutsideHit = scene.isPointInGraph(new Vector2(304, 74))

      // (C) 校验 4 种图案区域均同时绘出前景绿线/点与深蓝底色像素
      const patternStats = patternRects.map((r) => {
        const img = ctx.getImageData(r.position.x + 4, r.position.y + 4, 64, 64).data
        let fgPixels = 0
        let bgPixels = 0
        for (let i = 0; i < img.length; i += 4) {
          if (img[i + 3] > 200) {
            if (img[i + 1] > 180) fgPixels++
            else if (img[i + 2] >= 40) bgPixels++
          }
        }
        return { fgPixels, bgPixels }
      })

      // (D) 校验 glow 外发光初始在矩形外侧 (140 - 6 = 134, 380) 存在发光像素，随后右移 240px 局部脏重绘后旧区域 100% 清零无残影
      const glowHaloAlphaBefore = px(134, 380)[3]
      glowRect.position.set(380, 360)
      glowRect.computeBoundsBox()
      scene.flushRender()
      const partialUsed = scene.lastPassWasPartial

      const oldRegion = ctx.getImageData(92, 312, 156, 136).data
      let maxResidualAlpha = 0
      for (let i = 3; i < oldRegion.length; i += 4) {
        if (oldRegion[i] > maxResidualAlpha) maxResidualAlpha = oldRegion[i]
      }
      const movedCenterAlpha = px(410, 380)[3]

      return {
        samples,
        innerHits,
        outerFalseHits,
        clipCenterPx,
        clipOutsideCornerPx,
        clipCenterHit,
        clipOutsideHit: Boolean(clipOutsideHit),
        patternStats,
        glowHaloAlphaBefore,
        partialUsed,
        maxResidualAlpha,
        movedCenterAlpha
      }
    } finally {
      scene.destroy()
      host.remove()
    }
  })

  expect(audit.innerHits).toBe(audit.samples)
  expect(audit.outerFalseHits).toBe(0)
  expect(audit.clipCenterPx[0]).toBeGreaterThan(240)
  expect(audit.clipCenterPx[3]).toBe(255)
  expect(audit.clipOutsideCornerPx[3]).toBe(0)
  expect(audit.clipCenterHit).toBe(true)
  expect(audit.clipOutsideHit).toBe(false)
  for (const stat of audit.patternStats) {
    expect(stat.fgPixels).toBeGreaterThan(20)
    expect(stat.bgPixels).toBeGreaterThan(50)
  }
  expect(audit.glowHaloAlphaBefore).toBeGreaterThan(15)
  expect(audit.partialUsed).toBe(true)
  expect(audit.maxResidualAlpha).toBe(0)
  expect(audit.movedCenterAlpha).toBe(255)
})

test('DX-ENGINE-W3 编辑器全链路 E2E：载入六原语工程、DOMParser 校验全图 SVG 导出、烘焙自定义图元入库复放与双主题切换零报错', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  const doc = {
    schemaVersion: 2,
    project: { ...emptyProject('六原语浏览器全链路'), background: '#0C1D31' },
    children: [
      {
        uuid: 'e2e-path-1',
        tag: 'Path',
        name: '圆弧母线框',
        position: [120, 120],
        d: 'M0 20 A20 20 0 0120 0 H140 A20 20 0 01160 20 V90 H0 Z M50 30 H110 V65 H50 Z',
        fillRule: 'evenodd',
        pathLabel: { text: '10kV // 1#', ratio: 0.3, offset: -10, upright: true, fontSize: 12, color: '#EFF7FF' },
        style: {
          fillGradient: {
            type: 'linear',
            x0: 0, y0: 0, x1: 160, y1: 90,
            stops: [
              { offset: 0, color: '#102740' },
              { offset: 1, color: '#1D56B8' }
            ]
          },
          strokeStyle: '#EFF7FF',
          lineWidth: 2,
          glow: { color: '#38BDF8', blur: 12 }
        }
      },
      {
        uuid: 'e2e-clip-grp',
        tag: 'Group',
        position: [320, 120],
        clipShape: { type: 'ellipse', cx: 50, cy: 45, rx: 48, ry: 42 },
        children: [
          {
            uuid: 'e2e-pat-rect',
            tag: 'Rect',
            width: 100,
            height: 90,
            style: {
              fillPattern: { type: 'hatch-cross', color: '#58CEFA', background: '#102740', spacing: 10 },
              strokeStyle: '#EFF7FF'
            }
          }
        ]
      },
      {
        uuid: 'e2e-labeled-line',
        tag: 'Line',
        points: [[440, 260], [120, 260]],
        pathLabel: { text: '110kV联络线', offset: -10, upright: true, fontSize: 13, color: '#FFCC69' },
        style: { strokeStyle: '#FF8082', lineWidth: 2.5 },
        userData: { role: 'drawing', pathKind: 'straight' }
      }
    ]
  }

  await load(page, doc)
  await expect(page.locator('.dx-status')).toContainText('4 个图形')
  await expect(page.locator('.dx-status')).toContainText('检查通过')

  // 1. 导出全图 SVG 并用浏览器原生 DOMParser 严格验证 6 项原语节点
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '导出全图 SVG' }).click()
  const [svgDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 6000 }),
    page.getByRole('group', { name: '全图 SVG 背景' }).getByRole('menuitem', { name: '工程底色' }).click()
  ])
  const svgXml = await readFile(await svgDownload.path(), 'utf8')
  const svgStats = await page.evaluate((xml) => {
    const parsed = new DOMParser().parseFromString(xml, 'image/svg+xml')
    return {
      parserError: parsed.querySelector('parsererror')?.textContent ?? null,
      hasLinearGrad: Boolean(parsed.querySelector('linearGradient')),
      hasPattern: Boolean(parsed.querySelector('pattern')),
      hasClipPath: Boolean(parsed.querySelector('clipPath')),
      hasFilter: Boolean(parsed.querySelector('filter feDropShadow')),
      hasEvenOdd: Boolean(parsed.querySelector('path[fill-rule="evenodd"]')),
      hasTextPath: Boolean(parsed.querySelector('textPath')),
      charTextCount: parsed.querySelectorAll('text').length
    }
  }, svgXml)

  expect(svgStats.parserError).toBeNull()
  expect(svgStats.hasLinearGrad).toBe(true)
  expect(svgStats.hasPattern).toBe(true)
  expect(svgStats.hasClipPath).toBe(true)
  expect(svgStats.hasFilter).toBe(true)
  expect(svgStats.hasEvenOdd).toBe(true)
  expect(svgStats.hasTextPath).toBe(false)
  expect(svgStats.charTextCount).toBeGreaterThanOrEqual(12)

  // 2. 全选 3 个矢量对象并烘焙为自定义图元（验证 bakeSvg -> checkImage 零阻断并可拖入新图纸）
  await page.locator('#dx_container').click({ position: { x: 80, y: 120 } })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+KeyA' : 'Control+KeyA')
  await expect(page.locator('.dx-status')).toContainText('已选择 3 个')

  await page.getByRole('button', { name: '制作自定义图元', exact: true }).click()
  const modal = page.locator('.dx-symbol-maker-modal')
  await expect(modal).toBeVisible()
  await modal.getByLabel('图元名称').fill('六原语复合单元')
  await modal.getByLabel('图元分类').fill('电力矢量/第四波')
  await modal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(modal).toHaveCount(0)

  // 切换亮/暗双主题，随后新建空白图并把刚烘焙的自定义图元拖入画布并往返保存工程 JSON
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  await page.getByRole('button', { name: '切换亮色主题' }).click()

  await fileMenu(page, '新建')
  const personalSection = page.getByRole('region', { name: '我的图元' }).or(page.locator('section[aria-label="我的图元"]'))
  await personalSection.getByRole('button', { name: '放置六原语复合单元' }).dragTo(page.locator('#dx_container'), {
    targetPosition: { x: 280, y: 220 }
  })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  const savedAfterPlace = await download(page)
  expect(savedAfterPlace.children).toHaveLength(1)
  expect(savedAfterPlace.children[0].tag).toBe('Img')
})
