import path from 'node:path'
import {
  blank,
  expect,
  expectDrawing,
  fileMenu,
  load,
  openEditor,
  openEngineeringMenu,
  test,
  type Page
} from './fixtures'
import type { Drawing, IObject } from '../src/monitor/model'

const SAFE_BREAKER_SVG =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><rect x="8" y="6" width="32" height="36" rx="4" fill="#EBF5F3" stroke="#0F766E" stroke-width="2.4"/><line x1="24" y1="0" x2="24" y2="6" stroke="#0F766E" stroke-width="2.4"/><line x1="24" y1="42" x2="24" y2="48" stroke="#0F766E" stroke-width="2.4"/><line x1="17" y1="16" x2="31" y2="32" stroke="#DC2626" stroke-width="2.6"/></svg>'
  )

function buildAnchorInteractionFixture() {
  return {
    schemaVersion: 2 as const,
    project: {
      name: 'W3 标签挂靠联动验证站',
      description: '验证设备与附属标签显式挂靠、悬停虚线连接、旋转不倒字、检查器四方位快选与右键拆离',
      background: '#FAF8F4',
      sources: [],
      entities: [],
      points: []
    },
    children: [
      {
        tag: 'Img',
        uuid: 'dev-qf1',
        name: 'QF101出线开关',
        position: [260, 240],
        size: [48, 48],
        src: SAFE_BREAKER_SVG,
        userData: {
          topologyRole: { role: 'switch', defaultClosed: true },
          symbolId: '断路器2',
          portSize: [48, 48],
          ellipseData: [
            { x: 24, y: 0, dir: 'up' },
            { x: 24, y: 48, dir: 'down' }
          ]
        }
      },
      {
        tag: 'Text',
        uuid: 'lbl-qf1',
        name: 'QF101标签',
        text: 'QF101出线开关',
        position: [336, 206],
        rotate: 0,
        style: {
          fillStyle: '#1E293B',
          fontSize: 14,
          fontFamily: 'sans-serif',
          textBaseline: 'top'
        },
        userData: {
          anchor: {
            id: 'dev-qf1',
            dx: 52,
            dy: -58
          }
        }
      },
      {
        tag: 'Text',
        uuid: 'lbl-free',
        name: '独立说明文字',
        text: '10kV配电室运行说明',
        position: [520, 250],
        rotate: 0,
        style: {
          fillStyle: '#475569',
          fontSize: 14,
          fontFamily: 'sans-serif',
          textBaseline: 'top'
        }
      }
    ]
  }
}

type BrowserEditorHandle = {
  tree: {
    getObjectById: (uuid: string) => (IObject & { position: { x: number; y: number }; rotate: number }) | null
    getPageByWorld: (wx: number, wy: number) => { x: number; y: number }
  }
  selector: {
    select: (target: unknown) => void
    cancel: () => void
  }
  orbitControler: {
    zoomGraph: (targets: unknown[], padding?: unknown, maxZoom?: number) => void
  }
  getDocument: () => Drawing
  getActiveAnchorTethers: () => Array<{
    labelUuid: string
    hostUuid: string
    hostWorld: [number, number]
    labelBounds: [number, number, number, number]
  }>
  getAiPreviewOverlay: () => Array<{
    id: string
    kind: 'added' | 'modified' | 'removed'
    label?: string
    minX: number
    minY: number
    maxX: number
    maxY: number
  }>
  transact: (
    label: string,
    fn: (tx: { update: (uuid: string, patch: Record<string, unknown>) => void }) => void
  ) => unknown
  render: () => void
}

async function getClientPointForObjectCenter(page: Page, uuid: string) {
  return page.evaluate(targetId => {
    const container = document.querySelector('#dx_container') as HTMLElement & {
      __dxEditor?: BrowserEditorHandle
    }
    const ed = container.__dxEditor!
    const doc = ed.getDocument()
    const rec = doc.children.find(c => c.uuid === targetId)
    if (!rec) throw new Error(`未找到对象: ${targetId}`)
    let wx = rec.position?.[0] ?? 0
    let wy = rec.position?.[1] ?? 0
    if (rec.tag === 'Img' && Array.isArray(rec.size)) {
      wx += Number(rec.size[0] ?? 0) / 2
      wy += Number(rec.size[1] ?? 0) / 2
    } else if (rec.tag === 'Text') {
      wx += 36
      wy += 9
    } else if (rec.tag === 'Line' && Array.isArray(rec.points) && rec.points.length >= 2) {
      const p0 = rec.points[0]
      const p1 = rec.points[rec.points.length - 1]
      wx += (p0[0] + p1[0]) / 2
      wy += (p0[1] + p1[1]) / 2
    }
    const rect = container.getBoundingClientRect()
    const pt = ed.tree.getPageByWorld(wx, wy)
    return { x: Math.round(rect.left + pt.x), y: Math.round(rect.top + pt.y) }
  }, uuid)
}

async function ensurePropertyPanelOpen(page: Page) {
  const btn = page.getByRole('button', { name: '属性面板', exact: true })
  if ((await btn.getAttribute('aria-pressed')) !== 'true') {
    await btn.click()
  }
  await expect(page.locator('aside.dx-property-side')).toBeVisible()
}

test.describe('DX-V2-W3 阶段 T2：标签显式挂靠交互 + 统一「智能出图」抽屉 + 澄江局部改图确认卡', () => {
  test('验收 1：标签挂靠全链路（sky 虚线连接与多出口清除、拖拽/旋转不倒字、单拖改偏移、检查器 4 方位快选与重置、双击改字、右键拆离 + 复制粘贴 + 级联删除 1 步撤销）', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)
    await load(page, buildAnchorInteractionFixture())
    await expect(page.locator('.dx-project-title')).toContainText('W3 标签挂靠联动验证站')
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

    // 1) 鼠标悬停在带 userData.anchor 的附属标签上 -> sky 层渲染虚线连接，绝不污染 DocStore
    const lblPt0 = await getClientPointForObjectCenter(page, 'lbl-qf1')
    await page.mouse.move(lblPt0.x, lblPt0.y)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle })
            .__dxEditor
          return ed.getActiveAnchorTethers().map(t => `${t.labelUuid}->${t.hostUuid}`)
        })
      )
      .toEqual(['lbl-qf1->dev-qf1'])

    // 移出画布容器（pointerleave）后无条件清除虚线连接
    await page.mouse.move(10, 10)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle })
            .__dxEditor
          return ed.getActiveAnchorTethers().length
        })
      )
      .toBe(0)

    // 点击选中附属标签 -> 激活虚线连接；切工具 -> 立即清除；按 Escape -> 立即清除；进入运行预览 -> 立即清除
    await page.mouse.click(lblPt0.x, lblPt0.y)
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getActiveAnchorTethers()
              .length
        )
      )
      .toBe(1)

    await page.locator('.dx-floating-dock').getByRole('button', { name: /矩形/ }).click()
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getActiveAnchorTethers()
            .length
      )
    ).toBe(0)
    await page.keyboard.press('Escape')

    await page.mouse.click(lblPt0.x, lblPt0.y)
    await page.keyboard.press('Escape')
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getActiveAnchorTethers()
            .length
      )
    ).toBe(0)

    await page.mouse.click(lblPt0.x, lblPt0.y)
    await page.getByRole('button', { name: '运行预览', exact: true }).click()
    const runDialog = page.getByRole('dialog', { name: '运行预览' })
    await expect(runDialog).toBeVisible()
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getActiveAnchorTethers()
            .length
      )
    ).toBe(0)
    await runDialog.getByRole('button', { name: '返回编辑' }).click()
    await expect(runDialog).toBeHidden()

    // 2) 拖动宿主设备 -> 附属标签联动跟随；旋转宿主 90° / 180° -> 附属标签始终保持 rotate === 0 水平正向不倒字
    const beforeHostDrag = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      return {
        host: doc.children.find(c => c.uuid === 'dev-qf1')!.position!,
        label: doc.children.find(c => c.uuid === 'lbl-qf1')!.position!
      }
    })
    const hostPt = await getClientPointForObjectCenter(page, 'dev-qf1')
    await page.mouse.move(hostPt.x, hostPt.y)
    await page.mouse.down()
    await page.mouse.move(hostPt.x + 80, hostPt.y + 40, { steps: 6 })
    await page.mouse.up()

    const afterHostDrag = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      const host = doc.children.find(c => c.uuid === 'dev-qf1')!
      const label = doc.children.find(c => c.uuid === 'lbl-qf1')!
      return {
        hostPos: host.position!,
        labelPos: label.position!,
        labelRotate: label.rotate ?? 0,
        anchor: label.userData?.anchor
      }
    })
    const hostDeltaX = afterHostDrag.hostPos[0] - beforeHostDrag.host[0]
    const hostDeltaY = afterHostDrag.hostPos[1] - beforeHostDrag.host[1]
    expect(Math.abs(hostDeltaX)).toBeGreaterThan(30)
    expect(afterHostDrag.labelPos[0] - beforeHostDrag.label[0]).toBeCloseTo(hostDeltaX, 3)
    expect(afterHostDrag.labelPos[1] - beforeHostDrag.label[1]).toBeCloseTo(hostDeltaY, 3)

    for (const deg of [90, 180]) {
      const rotSnap = await page.evaluate(angle => {
        const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
        ed.transact(`旋转宿主 ${angle}`, tx => {
          tx.update('dev-qf1', { rotate: (angle * Math.PI) / 180 })
        })
        ed.render()
        const doc = ed.getDocument()
        const lbl = doc.children.find(c => c.uuid === 'lbl-qf1')!
        return { rotate: lbl.rotate ?? 0, anchor: lbl.userData?.anchor }
      }, deg)
      expect(rotSnap.rotate).toBe(0)
      expect(rotSnap.anchor?.id).toBe('dev-qf1')
    }
    // 旋回 0° 便于后续方位断言
    await page.evaluate(() => {
      const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
      ed.transact('恢复宿主角度', tx => tx.update('dev-qf1', { rotate: 0 }))
      ed.render()
    })

    // 3) 单独拖拽附属标签微调偏移 -> 自动反算更新 userData.anchor.dx/dy，不断开归属关系
    const lblPtBeforeSolo = await getClientPointForObjectCenter(page, 'lbl-qf1')
    await page.mouse.move(lblPtBeforeSolo.x, lblPtBeforeSolo.y)
    await page.mouse.down()
    await page.mouse.move(lblPtBeforeSolo.x + 36, lblPtBeforeSolo.y + 28, { steps: 5 })
    await page.mouse.up()

    const afterSoloDrag = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      return doc.children.find(c => c.uuid === 'lbl-qf1')!.userData?.anchor
    })
    expect(afterSoloDrag?.id).toBe('dev-qf1')
    expect(afterSoloDrag?.dx).not.toBe(52)

    // 4) 右侧检查器 4 方位快选与重置（自由文字不显示该区块，宿主或附属标签选中时均显示，1 步可撤销）
    await ensurePropertyPanelOpen(page)
    const freePt = await getClientPointForObjectCenter(page, 'lbl-free')
    await page.mouse.click(freePt.x, freePt.y)
    await expect(page.getByTestId('inspector-anchor-section')).toHaveCount(0)

    const hostPtNow = await getClientPointForObjectCenter(page, 'dev-qf1')
    await page.mouse.click(hostPtNow.x, hostPtNow.y)
    const anchorSection = page.getByTestId('inspector-anchor-section')
    await expect(anchorSection).toBeVisible()

    await anchorSection.getByTestId('anchor-side-top').click()
    const topState = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      return {
        host: doc.children.find(c => c.uuid === 'dev-qf1')!.position!,
        lbl: doc.children.find(c => c.uuid === 'lbl-qf1')!.position!
      }
    })
    expect(topState.lbl[1]).toBeLessThan(topState.host[1])

    await anchorSection.getByTestId('anchor-side-bottom').click()
    const bottomState = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      return {
        host: doc.children.find(c => c.uuid === 'dev-qf1')!.position!,
        lbl: doc.children.find(c => c.uuid === 'lbl-qf1')!.position!
      }
    })
    expect(bottomState.lbl[1]).toBeGreaterThan(bottomState.host[1] + 40)

    await anchorSection.getByTestId('anchor-side-left').click()
    const leftState = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      return {
        host: doc.children.find(c => c.uuid === 'dev-qf1')!.position!,
        lbl: doc.children.find(c => c.uuid === 'lbl-qf1')!.position!
      }
    })
    expect(leftState.lbl[0]).toBeLessThan(leftState.host[0])

    await anchorSection.getByTestId('anchor-side-right').click()
    const rightState = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      return {
        host: doc.children.find(c => c.uuid === 'dev-qf1')!.position!,
        lbl: doc.children.find(c => c.uuid === 'lbl-qf1')!.position!
      }
    })
    expect(rightState.lbl[0]).toBeGreaterThan(rightState.host[0] + 40)

    await anchorSection.getByTestId('anchor-side-top').click()
    const beforeResetTopPos = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      return doc.children.find(c => c.uuid === 'lbl-qf1')!.position!
    })
    await anchorSection.getByTestId('anchor-side-reset').click()
    const afterResetPos = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      return doc.children.find(c => c.uuid === 'lbl-qf1')!.position!
    })
    expect(afterResetPos[0]).toBeCloseTo(rightState.lbl[0], 3)

    await page.keyboard.press('Control+z')
    const undoSidePos = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      return doc.children.find(c => c.uuid === 'lbl-qf1')!.position!
    })
    expect(undoSidePos[1]).toBeCloseTo(beforeResetTopPos[1], 3)

    // 5) 双击附属标签原地改字保持挂靠 + 右键「拆分为独立文字」拆离并支持 1 步撤销恢复归属
    const lblPtForEdit = await getClientPointForObjectCenter(page, 'lbl-qf1')
    await page.mouse.dblclick(lblPtForEdit.x, lblPtForEdit.y)
    const inlineTextbox = page.getByRole('textbox', { name: '编辑图形文字' })
    await expect(inlineTextbox).toBeVisible()
    await inlineTextbox.fill('QF101总馈线')
    await inlineTextbox.press('Control+Enter')

    const afterRename = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      const lbl = doc.children.find(c => c.uuid === 'lbl-qf1')!
      return { text: lbl.text, anchorId: lbl.userData?.anchor?.id }
    })
    expect(afterRename.text).toBe('QF101总馈线')
    expect(afterRename.anchorId).toBe('dev-qf1')

    const lblPtForCtx = await getClientPointForObjectCenter(page, 'lbl-qf1')
    await page.mouse.click(lblPtForCtx.x, lblPtForCtx.y, { button: 'right' })
    const detachBtn = page.getByTestId('ctx-detach-anchor')
    await expect(detachBtn).toBeVisible()
    await detachBtn.click()

    expect(
      await page.evaluate(() => {
        const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
        return doc.children.find(c => c.uuid === 'lbl-qf1')!.userData?.anchor
      })
    ).toBeUndefined()

    // 按 1 次 Ctrl+Z 立即恢复 userData.anchor 归属
    await page.keyboard.press('Control+z')
    expect(
      await page.evaluate(() => {
        const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
        return doc.children.find(c => c.uuid === 'lbl-qf1')!.userData?.anchor?.id
      })
    ).toBe('dev-qf1')

    // 6) 仅选中宿主按 Ctrl+C / Ctrl+V 粘贴 -> 自动连带复制挂靠标签并把 anchor.id 重映射到新克隆宿主，独立移动不串宿主
    await page.mouse.click(hostPtNow.x, hostPtNow.y)
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Control+v')
    await page.mouse.click(hostPtNow.x + 150, hostPtNow.y + 110)
    await page.keyboard.press('Escape')

    const cloneCheck = await page.evaluate(() => {
      const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
      const doc = ed.getDocument()
      const hosts = doc.children.filter(c => c.tag === 'Img')
      const clonedHost = hosts.find(h => h.uuid !== 'dev-qf1')
      if (!clonedHost) return null
      const clonedLabel = doc.children.find(
        c => c.tag === 'Text' && c.uuid !== 'lbl-qf1' && c.userData?.anchor?.id === clonedHost.uuid
      )
      if (!clonedLabel) return null
      const origLabelBefore = [...doc.children.find(c => c.uuid === 'lbl-qf1')!.position!]
      ed.transact('移动克隆宿主', tx => {
        tx.update(clonedHost.uuid, {
          position: [clonedHost.position![0] + 40, clonedHost.position![1] + 20]
        })
      })
      ed.render()
      const docAfter = ed.getDocument()
      const origLabelAfter = docAfter.children.find(c => c.uuid === 'lbl-qf1')!.position!
      const clonedLabelAfter = docAfter.children.find(c => c.uuid === clonedLabel.uuid)!.position!
      return {
        clonedHostId: clonedHost.uuid,
        clonedAnchorId: clonedLabel.userData?.anchor?.id,
        origUnchanged:
          origLabelBefore[0] === origLabelAfter[0] && origLabelBefore[1] === origLabelAfter[1],
        clonedMoved:
          clonedLabelAfter[0] === clonedLabel.position![0] + 40 &&
          clonedLabelAfter[1] === clonedLabel.position![1] + 20
      }
    })
    expect(cloneCheck).not.toBeNull()
    expect(cloneCheck!.clonedAnchorId).toBe(cloneCheck!.clonedHostId)
    expect(cloneCheck!.origUnchanged).toBe(true)
    expect(cloneCheck!.clonedMoved).toBe(true)

    // 7) 删除原宿主 dev-qf1 -> 级联一并删除 lbl-qf1；按 1 次 Ctrl+Z 连宿主带挂靠标签完整恢复
    await page.mouse.click(hostPtNow.x, hostPtNow.y)
    await page.keyboard.press('Delete')
    expect(
      await page.evaluate(() => {
        const ids = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
          .getDocument()
          .children.map(c => c.uuid)
        return { hasHost: ids.includes('dev-qf1'), hasLbl: ids.includes('lbl-qf1') }
      })
    ).toEqual({ hasHost: false, hasLbl: false })

    await page.keyboard.press('Control+z')
    expect(
      await page.evaluate(() => {
        const children = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
          .children
        return {
          hasHost: children.some(c => c.uuid === 'dev-qf1'),
          restoredAnchorId: children.find(c => c.uuid === 'lbl-qf1')?.userData?.anchor?.id
        }
      })
    ).toEqual({ hasHost: true, restoredAnchorId: 'dev-qf1' })
  })

  test('验收 2：统一「智能出图」抽屉（左侧单入口、顶栏菜单单入口、Ctrl+J 输入框不误拦、双分页切换与「改代码」无损跳转）', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

    // 1) 左侧图标栏仅保留 1 个「智能出图」按钮，不再残留「AI 助手」或「文本生成」重复入口
    const smartRailBtn = page.getByRole('button', { name: '智能出图', exact: true })
    await expect(smartRailBtn).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'AI 助手', exact: true })).toHaveCount(0)

    // 顶部「放置」菜单也只保留 1 个「智能出图」入口
    await openEngineeringMenu(page, '放置')
    const insertMenu = page.locator('.dx-insert-menu')
    await expect(insertMenu.getByRole('button', { name: '智能出图' })).toHaveCount(1)
    await expect(insertMenu.getByRole('button', { name: /从文本 DSL|AI 助手/ })).toHaveCount(0)
    await insertMenu.getByRole('button', { name: '智能出图' }).click()

    const drawer = page.getByTestId('ai-assistant-drawer')
    await expect(drawer).toBeVisible()
    await expect(drawer.getByTestId('smart-tab-ai')).toHaveAttribute('aria-selected', 'true')

    // 2) 输入框/文本域聚焦时按 Ctrl/Cmd+J 绝不误拦截关闭抽屉；失焦后按 Ctrl/Cmd+J 正常开关抽屉
    const askInput = drawer.getByTestId('ai-ask-input')
    await askInput.focus()
    await askInput.fill('测试输入框焦点内按快捷键不关闭抽屉')
    await page.keyboard.press('Control+j')
    await expect(drawer).toBeVisible()
    await expect(askInput).toHaveValue('测试输入框焦点内按快捷键不关闭抽屉')

    await smartRailBtn.focus()
    await page.keyboard.press('Control+j')
    await expect(drawer).toBeHidden()

    await page.keyboard.press('Control+j')
    await expect(drawer).toBeVisible()

    // 3) AI 对话分页与文本代码分页自由切换，在整页 DSL 结果卡点击「改代码」直接切到文本代码分页并带入同一份文本
    await drawer.getByTestId('ai-mode-nokey').click()
    await drawer.getByTestId('ai-scope-full').click()
    const sampleDsl = [
      '页面 "统一抽屉改代码跳转站"',
      '方向: 上下',
      '电源 S1 "10kV进线"',
      '断路器 QF1 "进线开关"',
      '负荷 LD1 "1#动力负荷"',
      'S1 -> QF1 -> LD1'
    ].join('\n')
    await drawer
      .getByTestId('ai-paste-reply-input')
      .fill(['```dx-dsl', sampleDsl, '```'].join('\n'))
    await drawer.getByTestId('ai-parse-reply-btn').click()
    await expect(drawer.getByTestId('ai-result-confirm-card')).toBeVisible()

    await drawer.getByTestId('ai-open-in-dsl-btn').click()
    await expect(drawer.getByTestId('smart-tab-dsl')).toHaveAttribute('aria-selected', 'true')
    await expect(drawer.getByTestId('dsl-source-input')).toHaveValue(sampleDsl)
    await expect(drawer.getByTestId('dsl-live-preview-svg')).toBeVisible()
  })

  test('验收 3：澄江 110kV 局部改图全链路（非空默认局部改图、选区聚焦芯片、非法 ID / 重叠整批拦下与修正、确认卡 + 画布高亮 + 247 原图元 100% 不变 + 3 秒 [撤销] 1 步完整还原）', async ({
    page,
    context
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
    await page.evaluate(() => localStorage.removeItem('dx-editor-ai-settings-v1'))

    // 记录澄江 110kV 原始 247 个图元完整快照
    const baselineDoc = await page.evaluate(() => {
      const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
      return ed.getDocument()
    })
    expect(baselineDoc.children.length).toBe(247)

    // 先在空页验证默认「新建整页」，再回到非空澄江页验证默认「局部改图」
    await blank(page)
    await page.getByRole('button', { name: '智能出图', exact: true }).click()
    const drawer = page.getByTestId('ai-assistant-drawer')
    await expect(drawer).toBeVisible()
    await expect(drawer.getByTestId('ai-scope-full')).toHaveAttribute('aria-checked', 'true')
    await drawer.getByTestId('ai-drawer-close-btn').click()

    await openEditor(page)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

    // 在画布选中 10kV I 段母线 b10-1，打开智能出图 -> 默认选中「局部改图」并自动挂出「聚焦选区」芯片
    await page.evaluate(() => {
      const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
      const bus = ed.tree.getObjectById('b10-1')
      ed.selector.select(bus)
    })

    await page.getByRole('button', { name: '智能出图', exact: true }).click()
    await expect(drawer).toBeVisible()
    await expect(drawer.getByTestId('ai-scope-patch')).toHaveAttribute('aria-checked', 'true')

    const focusChip = drawer.getByTestId('ai-selection-chip')
    await expect(focusChip).toBeVisible()
    await expect(focusChip).toContainText('聚焦选区：')
    await expect(focusChip).toContainText('10 kV')

    await drawer.getByTestId('ai-ask-input').fill('在 10kV I 段母线旁新增一路充电站馈线开关与负荷并连线')
    await drawer.getByTestId('ai-copy-prompt-btn').click()
    const stage1Prompt = await page.evaluate(() => navigator.clipboard.readText())
    expect(stage1Prompt).toContain('当前选区(1): b10-1')
    expect(stage1Prompt).not.toContain('data:image/svg+xml')

    // 1) 粘贴含非法 ID 与重叠冲突的 EditOp -> 整批原子拦下标红、原画布 0 改动、展示「让 AI 自动修正」
    await drawer
      .getByTestId('ai-paste-reply-input')
      .fill(
        JSON.stringify([
          { op: 'rename', id: 'non-existent-breaker-999', name: '幽灵开关' }
        ])
      )
    await drawer.getByTestId('ai-parse-reply-btn').click()
    const errCard = drawer.getByTestId('ai-patch-error-card')
    await expect(errCard).toBeVisible()
    await expect(errCard).toContainText('第 1 条操作')
    await expect(errCard).toContainText('OP_TARGET_NOT_FOUND')
    await expect(drawer.getByTestId('ai-patch-auto-fix-btn')).toBeVisible()
    await expect(drawer.getByTestId('ai-patch-apply-partial-btn')).toHaveCount(0)

    await drawer.getByTestId('ai-patch-auto-fix-btn').click()
    const repairClip = await page.evaluate(() => navigator.clipboard.readText())
    expect(repairClip).toContain('OP_TARGET_NOT_FOUND')

    // 验证重叠冲突拦截 OP_OVERLAP_CONFLICT（在 q111 下方紧贴处放置三卷变，必与下方 1 号主变 t1 发生外框碰撞）
    await drawer
      .getByTestId('ai-paste-reply-input')
      .fill(
        JSON.stringify([
          {
            op: 'addDevice',
            symbol: '三卷变',
            id: 'tx-overlap-bad',
            name: '重叠冲突主变',
            near: 'q111',
            side: 'bottom',
            gap: 2
          }
        ])
      )
    await drawer.getByTestId('ai-parse-reply-btn').click()
    await expect(errCard).toBeVisible()
    await expect(errCard).toContainText('OP_OVERLAP_CONFLICT')

    // 验证混合批次（1 条合法 + 1 条错误）且剔除错误项后二次预演 0 错误时，才展示次选按钮「跳过错误项，应用其余修改」
    await drawer
      .getByTestId('ai-paste-reply-input')
      .fill(
        JSON.stringify([
          {
            op: 'addDevice',
            symbol: '断路器',
            id: 'qf-partial-ok',
            name: '备用间隔开关',
            near: 'b10-1',
            side: 'bottom'
          },
          { op: 'disconnect', wire: 'missing-wire-404' }
        ])
      )
    await drawer.getByTestId('ai-parse-reply-btn').click()
    await expect(errCard).toBeVisible()
    await expect(errCard).toContainText('第 2 条操作')
    await expect(drawer.getByTestId('ai-patch-apply-partial-btn')).toBeVisible()

    // 确认所有失败批次均未改动原画布
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
            .children.length
      )
    ).toBe(247)

    // 2) 粘贴合法新增馈线 EditOp -> 确认卡展示 + 新增列表 + 主画布 sky 虚线高亮框；点取消立即清除高亮
    const validFeederOps = [
      {
        op: 'addDevice',
        symbol: '断路器',
        id: 'qf-ev1',
        name: '10kV充电站开关',
        near: 'b10-1',
        side: 'bottom'
      },
      {
        op: 'addDevice',
        symbol: '负荷',
        id: 'ld-ev1',
        name: '充电站总负荷',
        near: 'qf-ev1',
        side: 'bottom',
        gap: 44
      },
      {
        op: 'connect',
        from: 'b10-1',
        to: 'qf-ev1:0',
        wireId: 'w-ev-bus',
        name: '充电站进线'
      },
      {
        op: 'connect',
        from: 'qf-ev1:1',
        to: 'ld-ev1:0',
        wireId: 'w-ev-load',
        name: '充电站馈线'
      }
    ]
    await drawer.getByTestId('ai-paste-reply-input').fill(JSON.stringify(validFeederOps, null, 2))
    await drawer.getByTestId('ai-parse-reply-btn').click()

    const confirmCard = drawer.getByTestId('ai-patch-confirm-card')
    await expect(confirmCard).toBeVisible()
    await expect(drawer.getByTestId('ai-patch-group-added')).toContainText('+ 新增')
    await expect(drawer.getByTestId('ai-patch-group-added')).toContainText('10kV充电站开关')
    await expect(drawer.getByTestId('ai-patch-group-added')).toContainText('充电站总负荷')

    // 确认期间画布 sky 虚线预览高亮已激活，且底层文档仍为 247 个图元未静默落盘
    const activePreviewCount = await page.evaluate(() => {
      const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
      return {
        overlays: ed.getAiPreviewOverlay().length,
        docCount: ed.getDocument().children.length
      }
    })
    expect(activePreviewCount.overlays).toBeGreaterThanOrEqual(2)
    expect(activePreviewCount.docCount).toBe(247)

    // 点击「取消」立即清除画布虚线高亮
    await drawer.getByTestId('ai-patch-cancel-btn').click()
    await expect(confirmCard).toBeHidden()
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getAiPreviewOverlay()
            .length
      )
    ).toBe(0)

    // 重新解析并点击「确认应用」：1 次事务落盘、清除高亮、原 247 图元 100% 不变、弹出 3 秒 [撤销] 提示
    await drawer.getByTestId('ai-parse-reply-btn').click()
    await expect(confirmCard).toBeVisible()
    await drawer.getByTestId('ai-patch-apply-btn').click()

    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getAiPreviewOverlay()
            .length
      )
    ).toBe(0)

    const appliedVerification = await page.evaluate(origChildren => {
      const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
      const nextDoc = ed.getDocument()
      const byUuid = new Map(nextDoc.children.map(c => [c.uuid, c]))
      let unchangedCount = 0
      const diffs: string[] = []
      for (const orig of origChildren) {
        const cur = byUuid.get(orig.uuid)
        if (cur && JSON.stringify(cur) === JSON.stringify(orig)) {
          unchangedCount++
        } else {
          diffs.push(orig.uuid)
        }
      }
      const qfAnchorLbl = nextDoc.children.find(
        c => c.tag === 'Text' && c.userData?.anchor?.id === 'qf-ev1'
      )
      const ldAnchorLbl = nextDoc.children.find(
        c => c.tag === 'Text' && c.userData?.anchor?.id === 'ld-ev1'
      )
      return {
        totalCount: nextDoc.children.length,
        unchangedCount,
        diffs,
        hasQfAnchor: Boolean(qfAnchorLbl),
        hasLdAnchor: Boolean(ldAnchorLbl)
      }
    }, baselineDoc.children)

    expect(appliedVerification.diffs).toEqual([])
    expect(appliedVerification.unchangedCount).toBe(247)
    expect(appliedVerification.totalCount).toBe(253)
    expect(appliedVerification.hasQfAnchor).toBe(true)
    expect(appliedVerification.hasLdAnchor).toBe(true)

    // 底部弹出 3 秒 [撤销] 轻提示，点击 [撤销] 1 步逐字节恢复原始 247 图元
    const undoToast = page.getByTestId('ai-undo-toast')
    await expect(undoToast).toBeVisible()
    await expect(undoToast).toContainText('已应用')
    await page.getByTestId('ai-undo-toast-btn').click()
    await expect(undoToast).toBeHidden()

    const restoredDoc = await page.evaluate(() =>
      (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
    )
    expect(restoredDoc.children.length).toBe(247)
    expect(JSON.stringify(restoredDoc)).toBe(JSON.stringify(baselineDoc))
  })

  test('验收 4：390×844 移动端底部 72vh 智能出图抽屉（单列排布、0 横向溢出、双分页切换流畅）', async ({
    page
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openEditor(page)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

    await fileMenu(page, '智能出图')
    const drawer = page.getByTestId('ai-assistant-drawer')
    await expect(drawer).toBeVisible()
    await expect(drawer).toHaveClass(/is-mobile-sheet/)

    const aiTabMetrics = await page.evaluate(() => {
      const sheet = document.querySelector('[data-testid="ai-assistant-drawer"]') as HTMLElement
      const rect = sheet.getBoundingClientRect()
      return {
        docScrollW: document.documentElement.scrollWidth,
        sheetOverflowX: sheet.scrollWidth - sheet.clientWidth,
        width: rect.width,
        height: rect.height,
        bottom: rect.bottom
      }
    })
    expect(aiTabMetrics.docScrollW).toBeLessThanOrEqual(390)
    expect(aiTabMetrics.sheetOverflowX).toBeLessThanOrEqual(0)
    expect(aiTabMetrics.width).toBeLessThanOrEqual(390)
    expect(Math.abs(aiTabMetrics.height - 844 * 0.72)).toBeLessThanOrEqual(20)
    expect(aiTabMetrics.bottom).toBeCloseTo(844, 0)

    // 切到「文本代码」分页核验单列排布与 0 横向溢出
    await drawer.getByTestId('smart-tab-dsl').click()
    await expect(drawer.getByTestId('dsl-live-preview-svg')).toBeVisible()
    const dslTabMetrics = await page.evaluate(() => {
      const sheet = document.querySelector('[data-testid="ai-assistant-drawer"]') as HTMLElement
      const tools = sheet.querySelector('.dx-smart-dsl-tools')!.getBoundingClientRect()
      const preview = sheet.querySelector('.dx-smart-dsl-preview-card')!.getBoundingClientRect()
      const footer = sheet.querySelector('[data-testid="dsl-modal-footer"]')!.getBoundingClientRect()
      return {
        docScrollW: document.documentElement.scrollWidth,
        sheetOverflowX: sheet.scrollWidth - sheet.clientWidth,
        singleColumn: preview.top >= tools.bottom - 1,
        footerBottom: footer.bottom
      }
    })
    expect(dslTabMetrics.docScrollW).toBeLessThanOrEqual(390)
    expect(dslTabMetrics.sheetOverflowX).toBeLessThanOrEqual(0)
    expect(dslTabMetrics.singleColumn).toBe(true)
    expect(dslTabMetrics.footerBottom).toBeLessThanOrEqual(844)
  })

  test('验收 5（R1 红队防回归）：Blocking-1 [撤销] 提示条绑定版本防误撤用户新编辑 + Blocking-2 Escape/切工具立即清空 AI 预览框 + Minor-3 画布变更失效过期预演', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
    await page.evaluate(() => localStorage.removeItem('dx-editor-ai-settings-v1'))

    await page.getByRole('button', { name: '智能出图', exact: true }).click()
    const drawer = page.getByTestId('ai-assistant-drawer')
    await expect(drawer).toBeVisible()

    const singleAddJson = JSON.stringify([
      {
        op: 'addDevice',
        symbol: '断路器',
        id: 'qf-r1-guard',
        name: '红队防回归开关',
        near: 'b10-1',
        side: 'bottom'
      }
    ])

    // 1) Blocking-2a：预演局部改图出现画布虚线框后，按 Escape 必须立即清空 getAiPreviewOverlay() 与确认卡
    await drawer.getByTestId('ai-paste-reply-input').fill(singleAddJson)
    await drawer.getByTestId('ai-parse-reply-btn').click()
    await expect(drawer.getByTestId('ai-patch-confirm-card')).toBeVisible()
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getAiPreviewOverlay()
            .length
      )
    ).toBeGreaterThan(0)

    await page.keyboard.press('Escape')
    await expect(drawer.getByTestId('ai-patch-confirm-card')).toHaveCount(0)
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getAiPreviewOverlay()
            .length
      )
    ).toBe(0)

    // 2) Blocking-2b：重新预演出现画布虚线框后，切到矩形绘制工具，getAiPreviewOverlay().length 必须立即归 0 且不回弹
    await drawer.getByTestId('ai-parse-reply-btn').click()
    await expect(drawer.getByTestId('ai-patch-confirm-card')).toBeVisible()
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getAiPreviewOverlay()
            .length
      )
    ).toBeGreaterThan(0)

    await page.locator('.dx-floating-dock').getByRole('button', { name: /矩形/ }).click()
    await expect(drawer.getByTestId('ai-patch-confirm-card')).toHaveCount(0)
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getAiPreviewOverlay()
            .length
      )
    ).toBe(0)
    await page.keyboard.press('Escape')

    // 3) Minor-3：预演后关闭抽屉并在画布产生新编辑（revision 推进），再次打开抽屉时旧 stagedLocalEdit 已失效、绝不重绘旧预览框
    await drawer.getByTestId('ai-parse-reply-btn').click()
    await expect(drawer.getByTestId('ai-patch-confirm-card')).toBeVisible()
    await drawer.getByTestId('ai-drawer-close-btn').click()
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getAiPreviewOverlay()
            .length
      )
    ).toBe(0)

    await page.evaluate(() => {
      const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
      ed.transact('用户手动重命名 q101', tx => {
        tx.update('q101', { name: '江北线进线断路器-手动改1' })
      })
      ed.render()
    })

    await page.getByRole('button', { name: '智能出图', exact: true }).click()
    await expect(drawer).toBeVisible()
    await expect(drawer.getByTestId('ai-patch-confirm-card')).toHaveCount(0)
    expect(
      await page.evaluate(
        () =>
          (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getAiPreviewOverlay()
            .length
      )
    ).toBe(0)

    // 4) Blocking-1：应用局部改图弹出 3 秒 [撤销] 提示条后，用户手动修改另一图元 q102 名称 -> 提示条立即自动消失，AI 新增与用户手动修改均完好保留不被误撤
    await drawer.getByTestId('ai-parse-reply-btn').click()
    await expect(drawer.getByTestId('ai-patch-confirm-card')).toBeVisible()
    await drawer.getByTestId('ai-patch-apply-btn').click()

    const undoToast = page.getByTestId('ai-undo-toast')
    await expect(undoToast).toBeVisible()

    await page.evaluate(() => {
      const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
      ed.transact('用户后续手动修改 q102 名称', tx => {
        tx.update('q102', { name: '南岭线进线断路器-用户新编辑' })
      })
      ed.render()
    })

    await expect(undoToast).toHaveCount(0)

    const finalCheck = await page.evaluate(() => {
      const doc = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      return {
        hasAiDevice: doc.children.some(c => c.uuid === 'qf-r1-guard'),
        q102Name: doc.children.find(c => c.uuid === 'q102')?.name
      }
    })
    expect(finalCheck.hasAiDevice).toBe(true)
    expect(finalCheck.q102Name).toBe('南岭线进线断路器-用户新编辑')
  })

  const shotsDir = process.env.DX_W3_SHOTS_DIR
  if (shotsDir) {
    test('采集阶段 T2 四张验收实拍截图', async ({ page }) => {
      // 1) v2-w3-smart-drawer-local-edit-light.png（1440×900 亮色，统一「智能出图」抽屉 + 局部改图确认卡 + 主画布虚线高亮）
      await page.setViewportSize({ width: 1440, height: 900 })
      await openEditor(page)
      await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
      await page.evaluate(() => localStorage.removeItem('dx-editor-ai-settings-v1'))

      await page.evaluate(() => {
        const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
        const bus = ed.tree.getObjectById('b10-1')
        ed.selector.select(bus)
      })
      await page.getByRole('button', { name: '智能出图', exact: true }).click()
      const drawer = page.getByTestId('ai-assistant-drawer')
      await expect(drawer).toBeVisible()

      await drawer
        .getByTestId('ai-ask-input')
        .fill('在 10kV I 段母线旁新增一路充电站馈线开关与负荷并连线')
      await drawer.getByTestId('ai-paste-reply-input').fill(
        JSON.stringify([
          {
            op: 'addDevice',
            symbol: '断路器',
            id: 'qf-ev1',
            name: '10kV充电站开关',
            near: 'b10-1',
            side: 'bottom'
          },
          {
            op: 'addDevice',
            symbol: '负荷',
            id: 'ld-ev1',
            name: '充电站总负荷',
            near: 'qf-ev1',
            side: 'bottom',
            gap: 44
          },
          {
            op: 'connect',
            from: 'b10-1',
            to: 'qf-ev1:0',
            wireId: 'w-ev-bus',
            name: '充电站进线'
          },
          {
            op: 'connect',
            from: 'qf-ev1:1',
            to: 'ld-ev1:0',
            wireId: 'w-ev-load',
            name: '充电站馈线'
          }
        ])
      )
      await drawer.getByTestId('ai-parse-reply-btn').click()
      await expect(drawer.getByTestId('ai-patch-confirm-card')).toBeVisible()

      // 将画布镜头聚焦到 10kV I 段母线与新增馈线预览虚线框区域，确保截图中主画布高亮框清晰醒目
      await page.evaluate(() => {
        const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
        const boxes = ed.getAiPreviewOverlay()
        if (boxes.length > 0) {
          let minX = Infinity
          let minY = Infinity
          let maxX = -Infinity
          let maxY = -Infinity
          for (const b of boxes) {
            minX = Math.min(minX, b.minX)
            minY = Math.min(minY, b.minY)
            maxX = Math.max(maxX, b.maxX)
            maxY = Math.max(maxY, b.maxY)
          }
          ed.orbitControler.zoomGraph(
            [
              {
                bounds: {
                  min: { x: minX - 80, y: minY - 90 },
                  max: { x: maxX + 80, y: maxY + 80 }
                }
              }
            ],
            { top: 72, right: 410, bottom: 72, left: 80 },
            1.35
          )
          ed.render()
        }
      })
      await drawer.getByTestId('ai-patch-confirm-card').scrollIntoViewIfNeeded()
      await page.waitForTimeout(260)
      await page.screenshot({
        path: path.join(shotsDir, 'v2-w3-smart-drawer-local-edit-light.png'),
        animations: 'disabled'
      })

      // 2) v2-w3-smart-drawer-dsl-dark.png（1440×900 暗色，统一「智能出图」抽屉「文本代码」分页）
      await drawer.getByTestId('ai-patch-cancel-btn').click()
      await page.getByRole('button', { name: '切换暗色主题' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      await drawer.getByTestId('smart-tab-dsl').click()
      await expect(drawer.getByTestId('dsl-live-preview-svg')).toBeVisible()
      await page.waitForTimeout(260)
      await page.screenshot({
        path: path.join(shotsDir, 'v2-w3-smart-drawer-dsl-dark.png'),
        animations: 'disabled'
      })

      // 3) v2-w3-smart-drawer-mobile-390.png（390×844 移动端底部 72vh 智能出图抽屉）
      await page.getByRole('button', { name: '切换亮色主题' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      await page.setViewportSize({ width: 390, height: 844 })
      await drawer.getByTestId('smart-tab-ai').click()
      await expect(drawer).toHaveClass(/is-mobile-sheet/)
      await page.waitForTimeout(260)
      await page.screenshot({
        path: path.join(shotsDir, 'v2-w3-smart-drawer-mobile-390.png'),
        animations: 'disabled'
      })

      // 4) v2-w3-anchor-label-tether-light.png（1440×900 亮色，附属标签悬停虚线连接 + 右侧检查器 4 方位快选）
      await drawer.getByTestId('ai-drawer-close-btn').click()
      await page.setViewportSize({ width: 1440, height: 900 })
      await load(page, buildAnchorInteractionFixture())
      await expect(page.locator('.dx-project-title')).toContainText('W3 标签挂靠联动验证站')
      await ensurePropertyPanelOpen(page)

      await page.evaluate(() => {
        const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
        ed.orbitControler.zoomGraph(
          [
            {
              bounds: {
                min: { x: 180, y: 140 },
                max: { x: 460, y: 340 }
              }
            }
          ],
          { top: 80, right: 320, bottom: 80, left: 80 },
          1.45
        )
        ed.render()
      })
      const lblCenter = await getClientPointForObjectCenter(page, 'lbl-qf1')
      await page.mouse.move(lblCenter.x, lblCenter.y)
      await page.mouse.click(lblCenter.x, lblCenter.y)
      await expect(page.getByTestId('inspector-anchor-section')).toBeVisible()
      await page.waitForTimeout(260)
      await page.screenshot({
        path: path.join(shotsDir, 'v2-w3-anchor-label-tether-light.png'),
        animations: 'disabled'
      })
    })
  }
})
