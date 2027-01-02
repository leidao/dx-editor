import {
  loadGridNodeMapPlugin,
  type Grid25DBundle,
  type GridNodeMapMeta
} from '#core/plugins/gridNodeMapPlugin'
import type { MessageInstance } from 'antd/es/message/interface'
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef
} from 'react'
import type { Drawing, DrawingPage, PageLink, Project } from '../model'
import type { buildMultiPageReferenceIndex } from '../references'
import type { DeviceTagEntry } from '../tagSearch'

type MultiPageReferenceIndex = ReturnType<typeof buildMultiPageReferenceIndex>
import type { CoLocatedState, HoverPreviewInfo, MapLocation, MonitorBoard } from './board'
import {
  DRILLDOWN_CAP_MESSAGE,
  type PendingPostMountTarget,
  type PreviewTab,
  resolveDrilldownPath
} from './previewHelpers'
import type { PreviewSelection } from './targets'

export interface UsePreviewNavigationParams {
  project: Project
  multiPage: boolean
  multiPageRefs: MultiPageReferenceIndex | null
  pageById: ReadonlyMap<string, DrawingPage>
  currentPageId: string
  setCurrentPageId: Dispatch<SetStateAction<string>>
  navStack: string[]
  setNavStack: Dispatch<SetStateAction<string[]>>
  navStackRef: MutableRefObject<string[]>
  pageMenuOpen: boolean
  setPageMenuOpen: Dispatch<SetStateAction<boolean>>
  pageNavRef: MutableRefObject<HTMLDivElement | null>
  pendingPostMountRef: MutableRefObject<PendingPostMountTarget | null>
  boardRef: MutableRefObject<MonitorBoard | undefined>
  gridMap: boolean
  study: boolean
  motion: boolean
  tab: PreviewTab
  message: MessageInstance
  mountedRef: MutableRefObject<boolean>
  grid25DBuilder:
    | ((dataset: GridNodeMapMeta['dataset'], proj: Drawing['project']) => Grid25DBundle)
    | null
  setGrid25DBuilder: Dispatch<
    SetStateAction<
      ((dataset: GridNodeMapMeta['dataset'], proj: Drawing['project']) => Grid25DBundle) | null
    >
  >
  setGridDimension: Dispatch<SetStateAction<'2d' | '25d'>>
  setGridTheme: Dispatch<SetStateAction<'dark' | 'light'>>
  setHoverInfo: Dispatch<SetStateAction<HoverPreviewInfo | undefined>>
  lastHoverIdentityRef: MutableRefObject<string>
  setCoLocated: Dispatch<SetStateAction<CoLocatedState | undefined>>
  setLocation: Dispatch<SetStateAction<MapLocation | undefined>>
  setBatchFocus: Dispatch<SetStateAction<{ ids: ReadonlySet<string>; label: string } | null>>
  setSelection: Dispatch<SetStateAction<PreviewSelection>>
  setKey: Dispatch<SetStateAction<number>>
  setSide: (open: boolean) => void
  show: (next: PreviewTab, expandSheet?: boolean) => void
  select: (item: PreviewSelection) => void
  followingStudyRef: MutableRefObject<boolean>
  settlePlaybackBeforePageSwitch: () => void
}

export function usePreviewNavigation({
  project,
  multiPage,
  multiPageRefs,
  pageById,
  currentPageId,
  setCurrentPageId,
  navStack,
  setNavStack,
  navStackRef,
  pageMenuOpen,
  setPageMenuOpen,
  pageNavRef,
  pendingPostMountRef,
  boardRef,
  gridMap,
  study,
  motion,
  tab,
  message,
  mountedRef,
  grid25DBuilder,
  setGrid25DBuilder,
  setGridDimension,
  setGridTheme,
  setHoverInfo,
  lastHoverIdentityRef,
  setCoLocated,
  setLocation,
  setBatchFocus,
  setSelection,
  setKey,
  setSide,
  show,
  select,
  followingStudyRef,
  settlePlaybackBeforePageSwitch
}: UsePreviewNavigationParams) {
  const gridDimensionIntentRef = useRef<{ dim: '2d' | '25d'; seq: number }>({
    dim: '2d',
    seq: 0
  })
  const pending25DLoadRef = useRef<Promise<
    ((dataset: GridNodeMapMeta['dataset'], proj: Drawing['project']) => Grid25DBundle) | undefined
  > | null>(null)

  useEffect(() => {
    if (!pageMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!pageNavRef.current?.contains(event.target as Node | null)) {
        setPageMenuOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [pageMenuOpen, pageNavRef, setPageMenuOpen])

  const resetTransientPageHover = useCallback(() => {
    setPageMenuOpen(false)
    setHoverInfo(undefined)
    lastHoverIdentityRef.current = ''
    setCoLocated(undefined)
    setLocation(undefined)
  }, [setPageMenuOpen, setHoverInfo, lastHoverIdentityRef, setCoLocated, setLocation])

  const locate = useCallback(
    (entityId: string, pointId?: string, step = 0, intent?: 'study' | 'follow' | 'grid') => {
      const smooth = Boolean(gridMap && motion)
      const minZ = study ? 0.92 : gridMap ? 0.72 : 0
      const result = boardRef.current?.focusEntity(entityId, pointId, step, minZ, smooth)
      if (result === 'missing' && multiPage && multiPageRefs) {
        const candidateRefs =
          (pointId ? multiPageRefs.pointObjects.get(pointId)?.map(item => item.ref) : undefined) ??
          multiPageRefs.entityObjects.get(entityId) ??
          []
        const hitPageId = candidateRefs.find(ref => ref.pageId && ref.pageId !== currentPageId)?.pageId
        if (hitPageId) {
          settlePlaybackBeforePageSwitch()
          pendingPostMountRef.current = { kind: 'entity', entityId, pointId, pulseMs: 1600 }
          resetTransientPageHover()
          navStackRef.current = [hitPageId]
          setNavStack([hitPageId])
          setCurrentPageId(hitPageId)
          return
        }
      }
      if (result !== 'ready') {
        const content =
          result === 'hidden'
            ? '关联图形已隐藏，请检查图层或显隐条件'
            : result === 'empty'
              ? '此设备没有可定位的图形，请检查组合内容'
              : '此设备尚未关联可见图形'
        message.info({ key: 'dx-map-location', content })
        return
      }
      if (step) return
      followingStudyRef.current = intent === 'study' || intent === 'follow'
      if (intent === 'follow') {
        setSelection({ entityId, pointId })
        setKey(value => value + 1)
        return
      }
      if (intent === 'grid') {
        setBatchFocus(null)
        setSelection({ entityId, pointId })
        setKey(value => value + 1)
        show('values')
        return
      }
      if (tab !== 'values' || intent) select({ entityId, pointId })
      if (window.innerWidth < 850 && !gridMap) setSide(false)
    },
    [
      gridMap,
      motion,
      study,
      boardRef,
      multiPage,
      multiPageRefs,
      currentPageId,
      settlePlaybackBeforePageSwitch,
      pendingPostMountRef,
      resetTransientPageHover,
      navStackRef,
      setNavStack,
      setCurrentPageId,
      message,
      followingStudyRef,
      setSelection,
      setKey,
      setBatchFocus,
      show,
      tab,
      select,
      setSide
    ]
  )

  const locateFromSearch = useCallback(
    (entry: DeviceTagEntry) => {
      if (multiPage && entry.pageId && entry.pageId !== currentPageId && pageById.has(entry.pageId)) {
        settlePlaybackBeforePageSwitch()
        pendingPostMountRef.current = { kind: 'object', entry }
        resetTransientPageHover()
        navStackRef.current = [entry.pageId]
        setNavStack([entry.pageId])
        setCurrentPageId(entry.pageId)
        return
      }
      const pointId = entry.bindings[0]?.pointId
      const smooth = Boolean(gridMap && motion)
      const result = boardRef.current?.focusObjectById(
        entry.uuid,
        entry.entityId,
        pointId,
        study ? 0.92 : gridMap ? 0.78 : 0.9,
        smooth
      )
      if (result !== 'ready') {
        const content =
          result === 'hidden'
            ? '关联图形已隐藏，请检查图层或显隐条件'
            : result === 'empty'
              ? '此设备没有可定位的图形，请检查组合内容'
              : '此设备尚未关联可见图形'
        message.info({ key: 'dx-map-location', content })
        return
      }
      setBatchFocus(null)
      if (entry.entityId) {
        setSelection({ entityId: entry.entityId, pointId })
        setKey(value => value + 1)
        if (window.innerWidth >= 850 || gridMap) show('values')
      }
      if (window.innerWidth < 850 && !gridMap) setSide(false)
    },
    [
      multiPage,
      currentPageId,
      pageById,
      settlePlaybackBeforePageSwitch,
      pendingPostMountRef,
      resetTransientPageHover,
      navStackRef,
      setNavStack,
      setCurrentPageId,
      gridMap,
      motion,
      boardRef,
      study,
      message,
      setBatchFocus,
      setSelection,
      setKey,
      show,
      setSide
    ]
  )

  const handleDrilldown = useCallback(
    (link: PageLink) => {
      const targetPage = pageById.get(link.targetPageId)
      if (!targetPage) return
      const validFocusEid =
        link.focusEntityId && project.entities.some(entity => entity.id === link.focusEntityId)
          ? link.focusEntityId
          : undefined
      if (targetPage.id === currentPageId) {
        resetTransientPageHover()
        if (validFocusEid) {
          boardRef.current?.focusEntity(validFocusEid, undefined, 0, 0.95, false, 2000)
          select({ entityId: validFocusEid })
        }
        return
      }
      const decision = resolveDrilldownPath(navStackRef.current, targetPage.id)
      if (!decision.ok) {
        message.warning({ key: 'dx-drilldown-cap', content: DRILLDOWN_CAP_MESSAGE })
        return
      }
      settlePlaybackBeforePageSwitch()
      resetTransientPageHover()
      if (validFocusEid) {
        pendingPostMountRef.current = { kind: 'entity', entityId: validFocusEid, pulseMs: 2000 }
      } else {
        pendingPostMountRef.current = null
        setSelection({ entityId: '' })
      }
      navStackRef.current = decision.nextStack
      setNavStack(decision.nextStack)
      setCurrentPageId(targetPage.id)
    },
    [
      pageById,
      project.entities,
      currentPageId,
      resetTransientPageHover,
      boardRef,
      select,
      navStackRef,
      message,
      settlePlaybackBeforePageSwitch,
      pendingPostMountRef,
      setSelection,
      setNavStack,
      setCurrentPageId
    ]
  )

  const handleDirectPageSelect = useCallback(
    (pageId: string) => {
      setPageMenuOpen(false)
      if (!pageById.has(pageId)) return
      navStackRef.current = [pageId]
      setNavStack([pageId])
      if (pageId === currentPageId) return
      settlePlaybackBeforePageSwitch()
      pendingPostMountRef.current = null
      resetTransientPageHover()
      setSelection({ entityId: '' })
      setCurrentPageId(pageId)
    },
    [
      setPageMenuOpen,
      pageById,
      navStackRef,
      setNavStack,
      currentPageId,
      settlePlaybackBeforePageSwitch,
      pendingPostMountRef,
      resetTransientPageHover,
      setSelection,
      setCurrentPageId
    ]
  )

  const handleNavigateToCrumb = useCallback(
    (index: number) => {
      setPageMenuOpen(false)
      const currentStack = navStackRef.current
      const targetId = currentStack[index]
      if (!targetId || index === currentStack.length - 1 || !pageById.has(targetId)) return
      settlePlaybackBeforePageSwitch()
      pendingPostMountRef.current = null
      resetTransientPageHover()
      setSelection({ entityId: '' })
      const truncated = currentStack.slice(0, index + 1)
      navStackRef.current = truncated
      setNavStack(truncated)
      setCurrentPageId(targetId)
    },
    [
      setPageMenuOpen,
      navStackRef,
      pageById,
      settlePlaybackBeforePageSwitch,
      pendingPostMountRef,
      resetTransientPageHover,
      setSelection,
      setNavStack,
      setCurrentPageId
    ]
  )

  const handleNavigateBack = useCallback(() => {
    if (navStack.length > 1) {
      handleNavigateToCrumb(navStack.length - 2)
    }
  }, [navStack.length, handleNavigateToCrumb])

  const requestGrid25DBuilder = useCallback(() => {
    if (!pending25DLoadRef.current) {
      pending25DLoadRef.current = loadGridNodeMapPlugin()
        .then(plugin => plugin?.load25DBuilder())
        .finally(() => {
          pending25DLoadRef.current = null
        })
    }
    return pending25DLoadRef.current
  }, [])

  const handleGridDimensionChange = useCallback(
    (next: '2d' | '25d') => {
      const nextSeq = gridDimensionIntentRef.current.seq + 1
      gridDimensionIntentRef.current = { dim: next, seq: nextSeq }
      if (next === '2d') {
        setGridDimension('2d')
        setGridTheme('light')
        return
      }
      if (grid25DBuilder) {
        setGridDimension('25d')
        setGridTheme('dark')
        return
      }
      void requestGrid25DBuilder()
        .then(builder => {
          if (!mountedRef.current || !builder) return
          setGrid25DBuilder(() => builder)
          if (
            gridDimensionIntentRef.current.dim === '25d' &&
            gridDimensionIntentRef.current.seq === nextSeq
          ) {
            setGridDimension('25d')
            setGridTheme('dark')
          }
        })
        .catch(() => {
          if (!mountedRef.current) return
          if (
            gridDimensionIntentRef.current.dim === '25d' &&
            gridDimensionIntentRef.current.seq === nextSeq
          ) {
            gridDimensionIntentRef.current = {
              dim: '2d',
              seq: gridDimensionIntentRef.current.seq + 1
            }
          }
          message.error('加载节点地图扩展失败，请检查网络后重试')
        })
    },
    [grid25DBuilder, message, mountedRef, requestGrid25DBuilder, setGrid25DBuilder, setGridDimension, setGridTheme]
  )

  return {
    locate,
    locateFromSearch,
    handleDrilldown,
    handleDirectPageSelect,
    handleNavigateToCrumb,
    handleNavigateBack,
    handleGridDimensionChange
  }
}
