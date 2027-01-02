import { saveAs } from 'file-saver'
import {
  planSetOfMark,
  type SetOfMarkPlanResult,
  type ViewportWorldBox
} from '#core/ai/setOfMarkPlan'
import { loadSetOfMarkRenderer } from '@dx/canvas'
import type { EditorView } from '@/dxEditor'
import {
  isDarkCanvasBackground,
  resolveCanvasBackground
} from '@/shared/themeStore'

export interface SetOfMarkCaptureSnapshot {
  readonly plan: SetOfMarkPlanResult
  readonly blob: Blob
  readonly dataUrl: string
  readonly width: number
  readonly height: number
  readonly markCount: number
  readonly includeAllLabels: boolean
}

function resolveEditorViewport(editor: EditorView): {
  viewportWidth: number
  viewportHeight: number
  viewportWorld: ViewportWorldBox | undefined
} {
  const vp = editor.tree?.viewPort
  const rawW = vp?.viewportWidth || editor.domElement?.clientWidth || 1280
  const rawH = vp?.viewportHeight || editor.domElement?.clientHeight || 800
  const viewportWidth = Number.isFinite(rawW) && rawW > 0 ? rawW : 1280
  const viewportHeight = Number.isFinite(rawH) && rawH > 0 ? rawH : 800

  if (editor.tree && typeof editor.tree.getWorldByPage === 'function') {
    const p0 = editor.tree.getWorldByPage(0, 0)
    const p1 = editor.tree.getWorldByPage(viewportWidth, viewportHeight)
    const minX = Math.min(p0.x, p1.x)
    const maxX = Math.max(p0.x, p1.x)
    const minY = Math.min(p0.y, p1.y)
    const maxY = Math.max(p0.y, p1.y)
    if (Number.isFinite(minX) && Number.isFinite(maxX) && maxX > minX && maxY > minY) {
      return {
        viewportWidth,
        viewportHeight,
        viewportWorld: { minX, minY, maxX, maxY }
      }
    }
  }
  return { viewportWidth, viewportHeight, viewportWorld: undefined }
}

/** 按需懒加载 SetOfMarkRenderer 分包，规划并生成当前视口长边 <= 1280px 编号截图 */
export async function captureEditorViewportSetOfMark(
  editor: EditorView,
  options: { readonly includeAllLabels?: boolean; readonly darkTheme?: boolean } = {}
): Promise<SetOfMarkCaptureSnapshot> {
  const includeAllLabels = Boolean(options.includeAllLabels)
  const { viewportWidth, viewportHeight, viewportWorld } = resolveEditorViewport(editor)
  const pageId = editor.getActivePageId()
  const plan = planSetOfMark(editor.docStore.doc, {
    pageId,
    viewportWorld,
    viewportWidth,
    viewportHeight,
    maxImageSide: 1280,
    includeAllLabels
  })

  const { renderSetOfMark } = await loadSetOfMarkRenderer()
  const effectiveBg = resolveCanvasBackground(editor.project?.background)
  const dark =
    typeof effectiveBg === 'string' && effectiveBg.trim()
      ? isDarkCanvasBackground(effectiveBg)
      : Boolean(options.darkTheme)

  const rendered = await renderSetOfMark(editor.tree, plan.marks, {
    width: viewportWidth,
    height: viewportHeight,
    maxSide: 1280,
    dark,
    background: effectiveBg
  })

  return {
    plan,
    blob: rendered.blob,
    dataUrl: rendered.dataUrl,
    width: rendered.width,
    height: rendered.height,
    markCount: rendered.markCount,
    includeAllLabels
  }
}

export function canCopyImageToClipboard(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem === 'function'
  )
}

export async function copySetOfMarkImageToClipboard(blob: Blob): Promise<boolean> {
  if (!canCopyImageToClipboard()) return false
  try {
    const item = new ClipboardItem({ [blob.type || 'image/png']: blob })
    await navigator.clipboard.write([item])
    return true
  } catch {
    return false
  }
}

function stripUnsafeFilenameChars(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    const code = raw.charCodeAt(i)
    if (code < 0x20 || code === 0x7f || '\\/:*?"<>|'.includes(ch)) {
      out += '-'
    } else {
      out += ch
    }
  }
  return out.replace(/-+/g, '-').trim().slice(0, 48)
}

export function downloadSetOfMarkImage(blob: Blob, pageName: string): string {
  const safeBase = stripUnsafeFilenameChars(String(pageName || '组态视口')) || '组态视口'
  const fileName = `${safeBase}-编号截图.png`
  saveAs(blob, fileName)
  return fileName
}
