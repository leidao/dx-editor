import type { IObject } from '@dx/canvas'
import type { EditorView } from '@/dxEditor'
import {
  extractProjectCustomSymbols,
  type CustomSymbolDef
} from '@/dxEditor/customSymbol/schema'
import { listCustomSymbols } from '@/dxEditor/customSymbol/store'
import { assertFileSize, assertObjectCount, normalizeDocument } from '@/monitor/document'
import {
  MAX_PAGE_NAME_LENGTH,
  MAX_PAGES,
  SCHEMA_VERSION,
  type Drawing,
  type DrawingPage
} from '@/monitor/model'
import {
  clonePageWithFreshUuids,
  DEFAULT_MAIN_PAGE_ID,
  DEFAULT_MAIN_PAGE_NAME,
  normalizePageName
} from '@/monitor/pages'
import { visitObjects } from '@/monitor/validation'

export type DslTargetMode = 'current' | 'newPage' | 'replace'

export function allocateUniqueDslPageName(
  desiredRaw: string,
  existingNames: readonly string[]
): string {
  const base = normalizePageName(desiredRaw) ?? 'DSL 接线图'
  const taken = new Set(existingNames.map(n => n.trim()))
  if (!taken.has(base)) return base

  let idx = 2
  while (true) {
    const suffix = ` ${idx}`
    const maxStem = Math.max(1, MAX_PAGE_NAME_LENGTH - suffix.length)
    const candidate = `${base.slice(0, maxStem).trimEnd()}${suffix}`
    if (!taken.has(candidate)) return candidate
    idx++
  }
}

/**
 * 合并个人图元库（「我的图元」）与当前工程全部页面内嵌的自定义图元定义。
 * 个人图元库条目优先保留其正式图元名，工程内嵌图元按 symbolId 去重补齐。
 */
export function collectMergedCustomSymbols(
  editor: EditorView,
  personalSymbols?: readonly CustomSymbolDef[]
): CustomSymbolDef[] {
  const baseList = personalSymbols ? [...personalSymbols] : listCustomSymbols()
  const merged: CustomSymbolDef[] = [...baseList]
  const seenIds = new Set<string>(baseList.map(s => s.id))

  for (const page of editor.getPages()) {
    const pageSymbols = extractProjectCustomSymbols(page.children)
    for (const sym of pageSymbols) {
      if (!seenIds.has(sym.id)) {
        seenIds.add(sym.id)
        merged.push(sym)
      }
    }
  }
  return merged
}

export type CommitCompiledDrawingOptions = {
  children: readonly IObject[]
  pageName: string
  targetMode: DslTargetMode
  sourceTag?: 'DSL' | 'AI'
}

export type CommitCompiledDrawingResult =
  | {
      ok: true
      appliedPageName: string
      targetMode: DslTargetMode
    }
  | {
      ok: false
      message: string
    }

/**
 * 经离屏沙箱预检（UUID 重映射 + 对象上限 + 16MB 体积 + normalizeDocument）后将图纸一次性写入画布，
 * 并打包为单条 HistoryManager 历史记录（支持按 1 次 Ctrl/Cmd+Z 完整复原）。
 */
export function commitCompiledDrawingToEditor(
  editor: EditorView,
  options: CommitCompiledDrawingOptions
): CommitCompiledDrawingResult {
  const tag = options.sourceTag ?? 'DSL'
  const targetMode = options.targetMode

  try {
    const allPages = editor.getPages()
    const currentActiveId = editor.getActivePageId()

    if (targetMode === 'newPage') {
      if (allPages.length >= MAX_PAGES) {
        return {
          ok: false,
          message: `工程页面数量已达 ${MAX_PAGES} 页上限，请改选「覆盖当前页」或先删除旧页`
        }
      }

      const existingUuids = new Set<string>()
      let existingTotalObjects = 0
      for (const page of allPages) {
        visitObjects(page.children, item => {
          existingTotalObjects++
          if (typeof item.uuid === 'string' && item.uuid) existingUuids.add(item.uuid)
        })
      }

      const nextPageName = allocateUniqueDslPageName(
        options.pageName,
        allPages.map(p => p.name)
      )
      const freshPage = clonePageWithFreshUuids(
        { id: 'dsl-temp', name: nextPageName, children: [...options.children] },
        existingUuids,
        'page-dsl-preflight',
        nextPageName
      )

      assertObjectCount(freshPage.children, existingTotalObjects)
      const preflightPages: DrawingPage[] = [
        ...allPages,
        { id: 'page-dsl-preflight', name: nextPageName, children: freshPage.children }
      ]
      const preflightDoc: Drawing = {
        schemaVersion: SCHEMA_VERSION,
        project: editor.project,
        children: freshPage.children,
        pages: preflightPages,
        activePageId: 'page-dsl-preflight'
      }
      const snapshotJson = JSON.stringify(preflightDoc)
      assertFileSize(snapshotJson)
      normalizeDocument(preflightDoc)

      editor.finishTool()
      editor.addPage(nextPageName)
      const label = `${tag} 生成 · ${nextPageName}`
      editor.transact(
        label,
        tx => {
          for (const rec of freshPage.children) tx.insert(rec)
        },
        { rethrow: true, focusUuids: freshPage.children.map(c => c.uuid) }
      )
      editor.keyboard.hotkeys.showAll()
      editor.render()

      return {
        ok: true,
        appliedPageName: nextPageName,
        targetMode
      }
    }

    // targetMode === 'current'（空页写入）或 'replace'（覆盖当前页）
    const otherPageUuids = new Set<string>()
    let inactiveObjectCount = 0
    for (const page of allPages) {
      if (page.id === currentActiveId) continue
      visitObjects(page.children, item => {
        inactiveObjectCount++
        if (typeof item.uuid === 'string' && item.uuid) otherPageUuids.add(item.uuid)
      })
    }

    const cleanDesiredName = normalizePageName(options.pageName) ?? `${tag} 接线图`
    const freshPage = clonePageWithFreshUuids(
      {
        id: currentActiveId,
        name: cleanDesiredName,
        children: [...options.children]
      },
      otherPageUuids,
      currentActiveId,
      cleanDesiredName
    )

    assertObjectCount(freshPage.children, inactiveObjectCount)
    const isDefaultSinglePage =
      allPages.length === 1 &&
      allPages[0].id === DEFAULT_MAIN_PAGE_ID &&
      allPages[0].name === DEFAULT_MAIN_PAGE_NAME

    const preflightDoc: Drawing = isDefaultSinglePage
      ? {
          schemaVersion: SCHEMA_VERSION,
          project: editor.project,
          children: freshPage.children
        }
      : {
          schemaVersion: SCHEMA_VERSION,
          project: editor.project,
          children: freshPage.children,
          pages: allPages.map(p =>
            p.id === currentActiveId ? { ...p, children: freshPage.children } : p
          ),
          activePageId: currentActiveId
        }

    const snapshotJson = JSON.stringify(preflightDoc)
    assertFileSize(snapshotJson)
    normalizeDocument(preflightDoc)

    editor.finishTool()
    editor.selector.cancel()
    const historyLabel =
      targetMode === 'replace'
        ? `${tag} 替换当前页 · ${cleanDesiredName}`
        : `${tag} 生成 · ${cleanDesiredName}`
    editor.transact(
      historyLabel,
      tx => {
        const prevTopIds = tx.doc.children.map(c => c.uuid)
        for (const oldId of prevTopIds) tx.remove(oldId)
        for (const rec of freshPage.children) tx.insert(rec)
      },
      { rethrow: true, focusUuids: freshPage.children.map(c => c.uuid) }
    )
    editor.keyboard.hotkeys.showAll()
    editor.render()

    return {
      ok: true,
      appliedPageName: cleanDesiredName,
      targetMode
    }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : '图纸预检未通过，当前画布未受影响'
    }
  }
}
