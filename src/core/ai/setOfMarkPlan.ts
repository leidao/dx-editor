import { findNearestHostForFreeLabel } from '#core/ai/opLabelMove'
import { inferAnchoredLabelSide, type DeviceAnchoredLabelItem } from '#core/ai/reader'
import {
  computeBoxIoU,
  estimateBadgePixelSize,
  polylineOverlapsWorldAabb,
  projectWorldBoxToImage,
  solveSingleBadgePlacement
} from '#core/ai/setOfMarkSolver'
import {
  formatSetOfMarkPromptMapping,
  type LeaderSegment,
  type PixelRect,
  type SetOfMarkKind,
  type SetOfMarkPlannedItem,
  type SetOfMarkPlanOptions,
  type SetOfMarkPlanResult,
  type ViewportWorldBox
} from '#core/ai/setOfMarkTypes'
import { getLabelAnchor } from '#core/doc/anchor'
import { buildDocIndex, getActivePageIdOf, resolveDrawingPages } from '#core/doc/indexBuilder'
import { boxesOverlap, computeIndexedWorldAabb, mergeAabbs, type WorldAabb } from '#core/geometry/bounds2d'
import { getEffectiveLineRole, isEffectiveBusbar } from '#core/topology/lineRole'
import { getSymbolPorts, isPlainObject, type Drawing, type IObject } from '#core/types'

export { computeBoxIoU, formatSetOfMarkPromptMapping }
export type {
  LeaderSegment,
  PixelRect,
  SetOfMarkKind,
  SetOfMarkPlannedItem,
  SetOfMarkPlanOptions,
  SetOfMarkPlanResult,
  ViewportWorldBox
}

interface RawCandidate {
  readonly kind: SetOfMarkKind
  readonly rec: IObject
  readonly box: WorldAabb
  readonly priority: number
  readonly text?: string
  readonly hostUuid?: string
  readonly anchoredLabels?: readonly DeviceAnchoredLabelItem[]
  readonly overlapWith?: readonly string[]
}

function collectVisiblePageRecords(nodes: readonly IObject[], out: IObject[]): void {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    if (!n || typeof n.uuid !== 'string' || n.visible === false) continue
    if (n.tag === 'Group' || n.tag === 'Box') {
      if (Array.isArray(n.children)) collectVisiblePageRecords(n.children, out)
      continue
    }
    out.push(n)
  }
}

function resolveViewportAndImageSize(
  allBoxes: readonly WorldAabb[],
  options: SetOfMarkPlanOptions,
  maxSide: number
): { vp: ViewportWorldBox; vpAabb: WorldAabb; imageWidth: number; imageHeight: number } {
  let vp = options.viewportWorld
  if (!vp || !(vp.maxX > vp.minX && vp.maxY > vp.minY)) {
    const merged = mergeAabbs(allBoxes)
    vp = merged
      ? { minX: merged.minX - 32, minY: merged.minY - 32, maxX: merged.maxX + 32, maxY: merged.maxY + 32 }
      : { minX: 0, minY: 0, maxX: 800, maxY: 600 }
  }
  const worldW = Math.max(1, vp.maxX - vp.minX)
  const worldH = Math.max(1, vp.maxY - vp.minY)
  const rawW = options.viewportWidth && options.viewportWidth > 0 ? options.viewportWidth : worldW
  const rawH = options.viewportHeight && options.viewportHeight > 0 ? options.viewportHeight : worldH
  const longest = Math.max(rawW, rawH)
  const ratio = longest > maxSide ? maxSide / longest : 1
  const imageWidth = Math.max(1, Math.min(maxSide, Math.round(rawW * ratio)))
  const imageHeight = Math.max(1, Math.min(maxSide, Math.round(rawH * ratio)))
  return {
    vp,
    vpAabb: {
      minX: vp.minX, minY: vp.minY, maxX: vp.maxX, maxY: vp.maxY,
      cx: (vp.minX + vp.maxX) / 2, cy: (vp.minY + vp.maxY) / 2,
      width: worldW, height: worldH
    },
    imageWidth,
    imageHeight
  }
}

/** 规划当前视口主体编号 [1]..[N] 与碰撞标签自动标号 T1..Tk，并求解 IoU = 0 角标避让坐标 */
export function planSetOfMark(doc: Drawing, options: SetOfMarkPlanOptions = {}): SetOfMarkPlanResult {
  const pages = resolveDrawingPages(doc)
  const pageId = options.pageId ?? getActivePageIdOf(doc)
  const page = pages.find(p => p.id === pageId) ?? pages[0]
  const maxMarks = Math.max(1, Math.min(200, Math.trunc(options.maxMarks ?? 60)))
  const maxPrimary = Math.max(0, Math.min(maxMarks, Math.trunc(options.maxPrimary ?? 45)))
  const maxColliding = Math.max(0, Math.min(maxMarks, Math.trunc(options.maxCollidingLabels ?? 15)))
  const maxImageSide = Math.max(64, Math.min(4096, Math.trunc(options.maxImageSide ?? 1280)))

  const index = buildDocIndex(doc)
  const visibleRecords: IObject[] = []
  if (page && Array.isArray(page.children)) collectVisiblePageRecords(page.children, visibleRecords)

  const boxByUuid = new Map<string, WorldAabb>()
  for (const rec of visibleRecords) {
    const b = computeIndexedWorldAabb(index, rec.uuid, rec.tag === 'Line')
    if (b) boxByUuid.set(rec.uuid, b)
  }

  const { vp, vpAabb, imageWidth, imageHeight } = resolveViewportAndImageSize(
    [...boxByUuid.values()],
    options,
    maxImageSide
  )
  const scaleX = imageWidth / vpAabb.width
  const scaleY = imageHeight / vpAabb.height

  const inViewPrimaries: RawCandidate[] = []
  const inViewTexts: IObject[] = []
  const inViewObstacles: Array<{ rec: IObject; box: WorldAabb; isPoly: boolean }> = []

  for (const rec of visibleRecords) {
    const box = boxByUuid.get(rec.uuid)
    if (!box || !boxesOverlap(box, vpAabb, 0)) continue
    const ud = isPlainObject(rec.userData) ? rec.userData : {}
    const isBus = isEffectiveBusbar(rec)
    const isWire = !isBus && rec.tag === 'Line' && getEffectiveLineRole(rec) === 'wire'
    const isJunc = ud.junction === true
    const isDev = rec.tag === 'Img' && !isJunc

    if (isBus || isDev || isJunc) {
      const tier = isBus
        ? 3_000_000
        : isDev
          ? getSymbolPorts(rec).length > 0 || ud.symbolId ? 2_000_000 : 1_500_000
          : 1_000_000
      const area = Math.min(900_000, Math.max(1, box.width) * Math.max(1, box.height))
      const anchoredSet = index.labelsByHost.get(rec.uuid)
      const anchoredLabels: DeviceAnchoredLabelItem[] = []
      if (anchoredSet) {
        for (const lId of anchoredSet) {
          const lRec = index.byUuid.get(lId)?.record
          const txt = typeof lRec?.text === 'string' ? lRec.text.trim() : ''
          if (lRec && lRec.visible !== false && txt) {
            anchoredLabels.push({ uuid: lId, text: txt, side: inferAnchoredLabelSide(index, box, lRec) })
          }
        }
      }
      inViewPrimaries.push({
        kind: 'primary', rec, box, priority: tier + area,
        ...(anchoredLabels.length > 0 ? { anchoredLabels } : {})
      })
      inViewObstacles.push({ rec, box, isPoly: isBus })
    } else if (isWire) {
      inViewObstacles.push({ rec, box, isPoly: true })
    } else if (rec.tag === 'Text') {
      const txt = typeof rec.text === 'string' ? rec.text.trim() : ''
      if (txt) {
        inViewTexts.push(rec)
        inViewObstacles.push({ rec, box, isPoly: false })
      }
    }
  }

  inViewPrimaries.sort((a, b) => b.priority - a.priority)

  const collidingTextCands: RawCandidate[] = []
  const cleanTextCands: RawCandidate[] = []
  for (const tRec of inViewTexts) {
    const tBox = boxByUuid.get(tRec.uuid)!
    const overlaps: string[] = []
    for (const obs of inViewObstacles) {
      if (obs.rec.uuid === tRec.uuid) continue
      const hit = obs.isPoly ? polylineOverlapsWorldAabb(index, obs.rec, obs.box, tBox) : boxesOverlap(tBox, obs.box, 0)
      if (hit) overlaps.push(obs.rec.uuid)
    }
    const anchor = getLabelAnchor(tRec)
    let hostUuid = anchor && index.byUuid.get(anchor.id)?.pageId === pageId ? anchor.id : undefined
    if (!hostUuid) {
      const nearHost = findNearestHostForFreeLabel(index, pageId, tRec.uuid, tBox)
      const hb = nearHost ? boxByUuid.get(nearHost.record.uuid) : undefined
      if (nearHost && hb) {
        const dist = Math.hypot(
          Math.max(0, tBox.minX - hb.maxX, hb.minX - tBox.maxX),
          Math.max(0, tBox.minY - hb.maxY, hb.minY - tBox.maxY)
        )
        if (dist <= 120) hostUuid = nearHost.record.uuid
      }
    }
    const text = String(tRec.text ?? '').trim()
    if (overlaps.length > 0) {
      collidingTextCands.push({
        kind: 'colliding-label', rec: tRec, box: tBox, priority: 2_500_000 + overlaps.length * 10_000,
        text, ...(hostUuid ? { hostUuid } : {}), overlapWith: overlaps.slice(0, 4)
      })
    } else {
      cleanTextCands.push({
        kind: 'label', rec: tRec, box: tBox, priority: 500_000,
        text, ...(hostUuid ? { hostUuid } : {})
      })
    }
  }

  collidingTextCands.sort((a, b) => b.priority - a.priority)
  const totalVisibleObjects = inViewPrimaries.length + inViewTexts.length
  const shouldIncludeExtraLabels = Boolean(options.includeAllLabels) || totalVisibleObjects <= 25
  const chosenColliding = collidingTextCands.slice(0, Math.min(maxColliding, maxMarks))
  const chosenPrimaries = inViewPrimaries.slice(0, Math.min(maxPrimary, maxMarks - chosenColliding.length))
  const remainingSlots = Math.max(0, maxMarks - chosenPrimaries.length - chosenColliding.length)
  const chosenExtraLabels = shouldIncludeExtraLabels ? cleanTextCands.slice(0, remainingSlots) : []

  let truncatedCount =
    (inViewPrimaries.length - chosenPrimaries.length) +
    (collidingTextCands.length - chosenColliding.length) +
    (shouldIncludeExtraLabels ? cleanTextCands.length - chosenExtraLabels.length : 0)

  const textImgBoxes = inViewTexts.map(r => projectWorldBoxToImage(boxByUuid.get(r.uuid)!, vp.minX, vp.minY, scaleX, scaleY))
  const primaryImgBoxes = inViewPrimaries.map(c => projectWorldBoxToImage(c.box, vp.minX, vp.minY, scaleX, scaleY))
  const placedBadges: WorldAabb[] = []
  const placedPrimaries: Array<{ cand: RawCandidate; rect: PixelRect; aabb: WorldAabb; leader?: LeaderSegment }> = []
  const placedLabels: Array<{ cand: RawCandidate; rect: PixelRect; aabb: WorldAabb; leader?: LeaderSegment }> = []

  for (const cand of [...chosenColliding, ...chosenPrimaries, ...chosenExtraLabels]) {
    const isPrimary = cand.kind === 'primary'
    const [bw, bh] = estimateBadgePixelSize(isPrimary ? '88' : 'T88')
    const solved = solveSingleBadgePlacement({
      targetImgBox: projectWorldBoxToImage(cand.box, vp.minX, vp.minY, scaleX, scaleY),
      badgeWidth: bw, badgeHeight: bh, imageWidth, imageHeight,
      isLabelTarget: !isPrimary, placedBadges, textImgBoxes, primaryImgBoxes
    })
    if (!solved) {
      truncatedCount += 1
      continue
    }
    placedBadges.push(solved.aabb)
    if (isPrimary) placedPrimaries.push({ cand, ...solved })
    else placedLabels.push({ cand, ...solved })
  }

  const buildItem = (
    item: { cand: RawCandidate; rect: PixelRect; aabb: WorldAabb; leader?: LeaderSegment },
    label: string,
    token: string
  ): SetOfMarkPlannedItem => {
    const minWX = vp.minX + item.aabb.minX / scaleX
    const maxWX = vp.minX + item.aabb.maxX / scaleX
    const minWY = vp.minY + item.aabb.minY / scaleY
    const maxWY = vp.minY + item.aabb.maxY / scaleY
    const worldX = (minWX + maxWX) / 2
    const worldY = (minWY + maxWY) / 2
    return {
      label, token, kind: item.cand.kind, uuid: item.cand.rec.uuid,
      tag: String(item.cand.rec.tag ?? ''),
      name: typeof item.cand.rec.name === 'string' && item.cand.rec.name ? item.cand.rec.name : item.cand.rec.uuid,
      ...(item.cand.text !== undefined ? { text: item.cand.text } : {}),
      ...(item.cand.hostUuid ? { hostUuid: item.cand.hostUuid } : {}),
      ...(item.cand.anchoredLabels ? { anchoredLabels: item.cand.anchoredLabels } : {}),
      ...(item.cand.overlapWith ? { overlapWith: item.cand.overlapWith } : {}),
      targetWorldBox: item.cand.box,
      badgeBox: item.rect,
      badgeWorldBox: { minX: minWX, minY: minWY, maxX: maxWX, maxY: maxWY, cx: worldX, cy: worldY, width: maxWX - minWX, height: maxWY - minWY },
      worldX, worldY,
      ...(item.leader ? { leader: item.leader } : {})
    }
  }

  const marks: SetOfMarkPlannedItem[] = [
    ...placedPrimaries.map((it, i) => buildItem(it, String(i + 1), `[${i + 1}]`)),
    ...placedLabels.map((it, i) => buildItem(it, `T${i + 1}`, `T${i + 1}`))
  ]

  return {
    pageId: page?.id ?? pageId,
    viewportWorld: vp,
    imageWidth,
    imageHeight,
    marks,
    primaryCount: placedPrimaries.length,
    collidingLabelCount: marks.filter(m => m.kind === 'colliding-label').length,
    extraLabelCount: marks.filter(m => m.kind === 'label').length,
    truncatedCount,
    totalVisibleObjects,
    promptMappingText: formatSetOfMarkPromptMapping({ marks, truncatedCount })
  }
}
