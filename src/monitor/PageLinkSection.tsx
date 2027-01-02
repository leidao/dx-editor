import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { App as AntApp, Button, Select } from 'antd'
import { ArrowRightOutlined, ExclamationCircleFilled, PlusOutlined } from '@ant-design/icons'
import { EDITOR_EVENTS } from '#core/doc/events'
import type { IObject, Object2D } from '@dx/canvas'
import type { EditorView } from '@/dxEditor'
import { MAX_PAGE_NAME_LENGTH, type Binding, type DrawingPage, type Entity, type PageLink, type Project } from './model'
import { readObjectPageLink } from './pages'
import { bindingPoints } from './references'
import { visitObjects } from './validation'

const NONE_PAGE_VALUE = '__none__'
const FIT_PAGE_VALUE = '__fit_page__'

function collectTargetPageEntities(children: IObject[], project: Project): Entity[] {
  const pointOwner = new Map<string, string>()
  for (const pt of project.points) {
    pointOwner.set(pt.id, pt.entityId)
  }
  const foundIds = new Set<string>()
  visitObjects(children, item => {
    const data = item.userData
    if (!data || typeof data !== 'object') return
    if (typeof data.entityId === 'string' && data.entityId) {
      foundIds.add(data.entityId)
    }
    if (Array.isArray(data.bindings)) {
      for (const rule of data.bindings as Binding[]) {
        if (!rule || typeof rule !== 'object') continue
        for (const pid of bindingPoints(rule)) {
          const eid = pointOwner.get(pid)
          if (eid) foundIds.add(eid)
        }
      }
    }
  })
  return project.entities.filter(ent => foundIds.has(ent.id))
}

function suggestSubPageName(target: Object2D, project: Project, existingNames: Set<string>): string {
  const entityId = typeof target.userData?.entityId === 'string' ? target.userData.entityId : ''
  const entity = entityId ? project.entities.find(e => e.id === entityId) : undefined
  const rawBase = (entity?.name || target.name || '子画面').trim()
  const cleanBase = rawBase.replace(/\p{Cc}/gu, '').trim() || '子画面'
  const suffix = cleanBase.endsWith('子画面') || cleanBase.endsWith('细节') ? '' : ' · 子画面'
  const maxBaseLen = Math.max(2, MAX_PAGE_NAME_LENGTH - suffix.length)
  const firstCandidate = `${cleanBase.slice(0, maxBaseLen).trimEnd()}${suffix}`
  if (!existingNames.has(firstCandidate)) return firstCandidate
  let idx = 2
  while (true) {
    const numberedSuffix = `${suffix} ${idx}`
    const cap = Math.max(2, MAX_PAGE_NAME_LENGTH - numberedSuffix.length)
    const candidate = `${cleanBase.slice(0, cap).trimEnd()}${numberedSuffix}`
    if (!existingNames.has(candidate)) return candidate
    idx++
  }
}

export type PageLinkSectionProps = {
  editor: EditorView
  target: Object2D
  project: Project
}

export const PageLinkSection: React.FC<PageLinkSectionProps> = ({ editor, target, project }) => {
  const { message } = AntApp.useApp()
  const [pages, setPages] = useState<DrawingPage[]>(() => editor.getPages())
  const [activePageId, setActivePageId] = useState<string>(() => editor.getActivePageId())
  const [, bump] = useState(0)

  const sync = useCallback(() => {
    setPages(editor.getPages())
    setActivePageId(editor.getActivePageId())
    bump(v => v + 1)
  }, [editor])

  useEffect(() => {
    sync()
    const events = [EDITOR_EVENTS.PAGE_CHANGE, EDITOR_EVENTS.HISTORY_CHANGE, EDITOR_EVENTS.UPDATE]
    for (const ev of events) editor.addEventListener(ev, sync)
    return () => {
      for (const ev of events) editor.removeEventListener(ev, sync)
    }
  }, [editor, sync])

  // 仅对单个非导线、非连接点图元开放下钻配置
  const eligible = target.tag !== 'Line' && !target.userData?.junction

  const rawLink = eligible ? readObjectPageLink(target) : null
  const otherPages = useMemo(
    () => pages.filter(p => p.id !== activePageId),
    [pages, activePageId]
  )
  const targetPage = useMemo(
    () => (rawLink ? otherPages.find(p => p.id === rawLink.targetPageId) : undefined),
    [rawLink, otherPages]
  )
  const isBrokenPage = Boolean(rawLink && !targetPage)
  const isBrokenFocusEntity = Boolean(
    rawLink?.focusEntityId && !project.entities.some(e => e.id === rawLink.focusEntityId)
  )

  const targetPageEntities = useMemo(
    () => (targetPage ? collectTargetPageEntities(targetPage.children, project) : []),
    [targetPage, project]
  )

  if (!eligible) return null

  const writePageLink = (nextLink: PageLink | null) => {
    if (!target.parent || editor.tree.getObjectById(target.uuid) !== target) return
    const nextUserData: Record<string, unknown> = { ...(target.userData || {}) }
    if (nextLink) {
      nextUserData.pageLink = nextLink.focusEntityId
        ? { targetPageId: nextLink.targetPageId, focusEntityId: nextLink.focusEntityId }
        : { targetPageId: nextLink.targetPageId }
    } else {
      delete nextUserData.pageLink
    }
    editor.transact(
      '修改页面跳转',
      tx => tx.update(target.uuid, { userData: nextUserData }),
      { focusUuids: [target.uuid] }
    )
    editor.render()
  }

  const handleQuickCreateAndBind = () => {
    try {
      const originPageId = editor.getActivePageId()
      const targetUuid = target.uuid
      const usedNames = new Set(pages.map(p => p.name))
      const subName = suggestSubPageName(target, project, usedNames)
      const created = editor.addPage(subName)
      editor.switchPage(originPageId)
      const liveNode = editor.tree.getObjectById(targetUuid)
      if (liveNode) {
        editor.selector.select(liveNode)
        const nextUserData: Record<string, unknown> = {
          ...(liveNode.userData || {}),
          pageLink: { targetPageId: created.id }
        }
        editor.transact(
          '修改页面跳转',
          tx => tx.update(liveNode.uuid, { userData: nextUserData }),
          { rethrow: true, focusUuids: [liveNode.uuid] }
        )
        editor.render()
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '新建子页失败')
    }
  }

  const handleChangeTargetPage = (val: string) => {
    if (!val || val === NONE_PAGE_VALUE) {
      writePageLink(null)
      return
    }
    const chosen = otherPages.find(p => p.id === val)
    if (!chosen) return
    const entitiesInChosen = collectTargetPageEntities(chosen.children, project)
    const keepFocus =
      rawLink?.focusEntityId && entitiesInChosen.some(e => e.id === rawLink.focusEntityId)
        ? rawLink.focusEntityId
        : undefined
    writePageLink({ targetPageId: chosen.id, ...(keepFocus ? { focusEntityId: keepFocus } : {}) })
  }

  const handleChangeFocusEntity = (val: string) => {
    if (!targetPage) return
    if (!val || val === FIT_PAGE_VALUE) {
      writePageLink({ targetPageId: targetPage.id })
      return
    }
    writePageLink({ targetPageId: targetPage.id, focusEntityId: val })
  }

  const pageOptions = [
    { value: NONE_PAGE_VALUE, label: '不跳转' },
    ...otherPages.map(p => ({ value: p.id, label: p.name }))
  ]

  const focusOptions = [
    { value: FIT_PAGE_VALUE, label: '居中显示整页' },
    ...targetPageEntities.map(e => ({
      value: e.id,
      label: `${e.code} · ${e.name}`
    }))
  ]

  return (
    <div className="dx-binding-editor__section dx-page-link-section">
      <div className="dx-binding-editor__head">
        <span className="dx-binding-editor__title">页面跳转（下钻）</span>
        {targetPage && (
          <button
            type="button"
            className="dx-binding-editor__link dx-page-link-section__goto"
            aria-label={`前往 ${targetPage.name}`}
            title={`切换画布到「${targetPage.name}」核对子画面`}
            onClick={() => editor.switchPage(targetPage.id)}
          >
            <span>前往</span>
            <ArrowRightOutlined />
          </button>
        )}
      </div>

      {targetPage && (
        <div className="dx-page-link-section__badge" title={`运行态点击将跳转至「${targetPage.name}」`}>
          <span className="dx-page-link-section__badge-text">跳转 → {targetPage.name}</span>
        </div>
      )}

      {isBrokenPage && rawLink && (
        <div className="dx-page-link-section__broken" role="alert">
          <div className="dx-page-link-section__broken-main">
            <ExclamationCircleFilled className="dx-binding-editor__alert-icon" />
            <span>
              <strong>失效跳转目标</strong>：目标页已不存在或指向当前页（<code>{rawLink.targetPageId}</code>）
            </span>
          </div>
          <button
            type="button"
            className="dx-page-link-section__clear-btn"
            aria-label="清除失效跳转"
            onClick={() => writePageLink(null)}
          >
            清除
          </button>
        </div>
      )}

      {pages.length <= 1 ? (
        <div className="dx-page-link-section__single-guide">
          <span>新建子画面页面后，可在运行监控与查看器中点击此图元下钻进入细节页。</span>
          <Button
            size="small"
            icon={<PlusOutlined />}
            aria-label="新建子页并绑定"
            onClick={handleQuickCreateAndBind}
          >
            + 新建子页并绑定
          </Button>
        </div>
      ) : (
        <>
          <div className="dx-binding-editor__field">
            <span className="dx-binding-editor__label">目标页面</span>
            <Select
              size="small"
              className="dx-binding-editor__full-width"
              aria-label="目标页面"
              value={targetPage ? targetPage.id : NONE_PAGE_VALUE}
              options={pageOptions}
              onChange={handleChangeTargetPage}
            />
          </div>

          {targetPage && (
            <div className="dx-binding-editor__field">
              <span className="dx-binding-editor__label">
                <span>可选聚焦设备</span>
              </span>
              {isBrokenFocusEntity && rawLink?.focusEntityId && (
                <div className="dx-page-link-section__broken" role="alert">
                  <div className="dx-page-link-section__broken-main">
                    <ExclamationCircleFilled className="dx-binding-editor__alert-icon" />
                    <span>原聚焦设备（{rawLink.focusEntityId}）已删除</span>
                  </div>
                  <button
                    type="button"
                    className="dx-page-link-section__clear-btn"
                    onClick={() => writePageLink({ targetPageId: targetPage.id })}
                  >
                    重置为整页
                  </button>
                </div>
              )}
              <Select
                size="small"
                className="dx-binding-editor__full-width"
                aria-label="可选聚焦设备"
                value={
                  rawLink?.focusEntityId && targetPageEntities.some(e => e.id === rawLink.focusEntityId)
                    ? rawLink.focusEntityId
                    : FIT_PAGE_VALUE
                }
                options={focusOptions}
                onChange={handleChangeFocusEntity}
              />
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default PageLinkSection
