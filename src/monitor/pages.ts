import type { IObject } from '@/dxCanvas'
import { createDiagramTools, ink, left, muted, open, right, type Position } from './diagram'
import {
  createBinding,
  createPoint,
  emptyProject,
  MAX_PAGE_NAME_LENGTH,
  newId,
  SCHEMA_VERSION,
  type Drawing,
  type DrawingPage,
  type PageLink,
  type Point,
  type Project
} from './model'
import { formatValue } from './rules'
import { assertBindings } from './validation'

export const DEFAULT_MAIN_PAGE_ID = 'page-main'
export const DEFAULT_MAIN_PAGE_NAME = '主画面'

const FORBIDDEN_PAGE_IDS = new Set([
  '__proto__',
  'prototype',
  'constructor',
  ...Object.getOwnPropertyNames(Object.prototype)
])
const PAGE_ID_PATTERN = /^[\w:.-]{1,128}$/

/** 校验页面 ID、pageLink.targetPageId 与 focusEntityId 的安全标识符格式 */
export function isValidPageId(id: unknown): id is string {
  return typeof id === 'string' && PAGE_ID_PATTERN.test(id) && !FORBIDDEN_PAGE_IDS.has(id)
}

export function hasPageNameControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/** 去首尾空白后长度需为 1..40 字且无控制字符，不合法返回 null */
export function normalizePageName(name: unknown): string | null {
  if (typeof name !== 'string' || hasPageNameControlChars(name)) return null
  const trimmed = name.trim()
  if (trimmed.length < 1 || trimmed.length > MAX_PAGE_NAME_LENGTH) return null
  return trimmed
}

export function isMultiPageDrawing(drawing: Drawing): boolean {
  return Boolean(drawing && Array.isArray(drawing.pages) && drawing.pages.length > 1)
}

export function getAllDrawingPages(drawing: Drawing): DrawingPage[] {
  if (drawing && Array.isArray(drawing.pages) && drawing.pages.length > 0) {
    return drawing.pages
  }
  return [
    {
      id: DEFAULT_MAIN_PAGE_ID,
      name: DEFAULT_MAIN_PAGE_NAME,
      children: Array.isArray(drawing?.children) ? drawing.children : []
    }
  ]
}

export function getActiveDrawingPage(drawing: Drawing): DrawingPage {
  const pages = getAllDrawingPages(drawing)
  if (drawing?.activePageId) {
    const found = pages.find(page => page.id === drawing.activePageId)
    if (found) return found
  }
  return pages[0]
}

function containsObjectUuid(nodes: IObject[], targetUuid: string): boolean {
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    if (node.uuid === targetUuid) return true
    if (Array.isArray(node.children) && node.children.length > 0) {
      if (containsObjectUuid(node.children, targetUuid)) return true
    }
  }
  return false
}

export function findObjectPage(drawing: Drawing, uuid: string): DrawingPage | null {
  if (!uuid) return null
  for (const page of getAllDrawingPages(drawing)) {
    if (Array.isArray(page.children) && containsObjectUuid(page.children, uuid)) {
      return page
    }
  }
  return null
}

/** 跨全工程所有页面校验测点与设备绑定完整性（多页工程报错自动附带所属页名）。 */
export function assertDrawingBindings(drawing: Drawing, nextProject: Project): void {
  const pages = getAllDrawingPages(drawing)
  const multi = isMultiPageDrawing(drawing)
  for (const page of pages) {
    assertBindings(page.children ?? [], nextProject, multi ? page.name : undefined)
  }
}

export function readObjectPageLink(obj: unknown): PageLink | null {
  if (!obj || typeof obj !== 'object') return null
  const userData = (obj as { userData?: unknown }).userData
  if (!userData || typeof userData !== 'object' || Array.isArray(userData)) return null
  const raw = (userData as { pageLink?: unknown }).pageLink
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const link = raw as Record<string, unknown>
  if (!isValidPageId(link.targetPageId)) return null
  if (link.focusEntityId !== undefined) {
    if (!isValidPageId(link.focusEntityId)) return null
    return { targetPageId: link.targetPageId, focusEntityId: link.focusEntityId }
  }
  return { targetPageId: link.targetPageId }
}

export function stripDeletedPageLinks(children: IObject[], deletedPageId: string): IObject[] {
  if (!deletedPageId || !Array.isArray(children) || children.length === 0) {
    return Array.isArray(children) ? children : []
  }
  let anyChanged = false
  const nextChildren = children.map(item => {
    if (!item || typeof item !== 'object') return item
    let itemChanged = false
    let nextNested = item.children
    if (Array.isArray(item.children) && item.children.length > 0) {
      const strippedNested = stripDeletedPageLinks(item.children, deletedPageId)
      if (strippedNested !== item.children) {
        nextNested = strippedNested
        itemChanged = true
      }
    }
    const rawUserData = item.userData
    let nextUserData = rawUserData
    if (rawUserData && typeof rawUserData === 'object' && !Array.isArray(rawUserData)) {
      const rawLink = (rawUserData as { pageLink?: unknown }).pageLink
      if (
        rawLink &&
        typeof rawLink === 'object' &&
        !Array.isArray(rawLink) &&
        (rawLink as { targetPageId?: unknown }).targetPageId === deletedPageId
      ) {
        const rest = { ...rawUserData }
        delete rest.pageLink
        nextUserData = rest
        itemChanged = true
      }
    }
    if (!itemChanged) return item
    anyChanged = true
    const copy: IObject = { ...item }
    if (nextUserData !== rawUserData) copy.userData = nextUserData
    if (nextNested !== item.children) copy.children = nextNested
    return copy
  })
  return anyChanged ? nextChildren : children
}

/**
 * 深拷贝页面图元、全量重分全局唯一 uuid、重映射页内导线 connections.targetId，
 * 并清理指向新页自身的自环 pageLink。
 */
export function clonePageWithFreshUuids(
  page: DrawingPage,
  existingUuids: Set<string>,
  newPageId: string,
  newPageName: string
): DrawingPage {
  const clonedChildren: IObject[] = JSON.parse(JSON.stringify(Array.isArray(page.children) ? page.children : []))
  const used = new Set<string>(existingUuids)
  const idMap = new Map<string, string>()

  const allocateUuid = (tag: unknown): string => {
    const prefix = typeof tag === 'string' && /^[A-Za-z][\w-]*$/.test(tag) ? tag.toLowerCase() : 'shape'
    let candidate = newId(prefix)
    while (used.has(candidate)) {
      candidate = newId(prefix)
    }
    used.add(candidate)
    return candidate
  }

  const assignFreshIds = (nodes: IObject[]) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      const oldUuid = typeof node.uuid === 'string' ? node.uuid : ''
      const freshUuid = allocateUuid(node.tag)
      if (oldUuid) idMap.set(oldUuid, freshUuid)
      node.uuid = freshUuid
      if (Array.isArray(node.children) && node.children.length > 0) {
        assignFreshIds(node.children)
      }
    }
  }

  const remapInternalLinks = (nodes: IObject[]) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      if (node.userData && typeof node.userData === 'object' && !Array.isArray(node.userData)) {
        if (
          node.tag === 'Line' &&
          node.userData.connections &&
          typeof node.userData.connections === 'object' &&
          !Array.isArray(node.userData.connections)
        ) {
          const connections = node.userData.connections as Record<string, { targetId?: unknown } | undefined>
          for (const side of ['start', 'end'] as const) {
            const conn = connections[side]
            if (!conn || typeof conn !== 'object') continue
            const mapped = typeof conn.targetId === 'string' ? idMap.get(conn.targetId) : undefined
            if (mapped && mapped !== node.uuid) {
              conn.targetId = mapped
            } else {
              delete connections[side]
            }
          }
        }
        const rawLink = node.userData.pageLink
        if (
          rawLink &&
          typeof rawLink === 'object' &&
          !Array.isArray(rawLink) &&
          (rawLink as { targetPageId?: unknown }).targetPageId === newPageId
        ) {
          delete node.userData.pageLink
        }
      }
      if (Array.isArray(node.children) && node.children.length > 0) {
        remapInternalLinks(node.children)
      }
    }
  }

  assignFreshIds(clonedChildren)
  remapInternalLinks(clonedChildren)

  return {
    id: newPageId,
    name: newPageName,
    children: clonedChildren
  }
}

/**
 * 独立 2 页下钻示范工程（绝不修改现有澄江 110kV 单页默认案例）：
 * - 第 1 页「主接线总图」展示双主变分段总览，1 号主变与下钻卡片配 pageLink 下钻至第 2 页并聚焦 tr1；
 * - 第 2 页「1号主变与馈线细节」复用同一套共享设备台账、测点点表与模拟数据源，并带返回总图跳转入口。
 */
export function buildDemoMultiPageDrawing(): Drawing {
  const overviewPageId = 'page-overview'
  const detailPageId = 'page-tr1-detail'

  const project = emptyProject('东港变电站 · 多页分级监控示范工程')
  project.description = '总图 + 子画面分级监控示例：总图可一键下钻至 1 号主变与馈线细节页并自动聚焦主变，两页共享统一设备台账与实时模拟测点。'

  const addDevice = (id: string, code: string, name: string, kind: string, voltage: string, location: string) => {
    project.entities.push({ id, code, name, kind, voltage, location })
  }
  const addAnalog = (
    entityId: string,
    field: string,
    name: string,
    value: number,
    unit: string,
    amplitude: number,
    low: number,
    high: number,
    precision = 2
  ): Point => {
    const pt = createPoint(entityId, 'sim', {
      id: `${entityId}-${field}`,
      key: `${entityId}.${field}`,
      name,
      unit,
      low,
      high,
      precision,
      simulation: { mode: 'sine', value, amplitude, periodSec: 12 + project.points.length * 2 }
    })
    project.points.push(pt)
    return pt
  }
  const addSwitch = (entityId: string, closed: boolean): Point => {
    const pt = createPoint(entityId, 'sim', {
      id: `${entityId}-closed`,
      key: `${entityId}.closed`,
      type: 'boolean',
      name: '开关位置',
      precision: 0,
      simulation: { mode: 'constant', value: closed, amplitude: 0, periodSec: 30 }
    })
    project.points.push(pt)
    return pt
  }

  addDevice('tr1', 'T01', '1 号主变', '变压器', '110 / 10 kV', '主变场地')
  addDevice('tr2', 'T02', '2 号主变', '变压器', '110 / 10 kV', '主变场地')
  addDevice('qf101', 'QF101', '1 号进线断路器', '断路器', '10 kV', '10 kV Ⅰ段')
  addDevice('qf102', 'QF102', '2 号进线断路器', '断路器', '10 kV', '10 kV Ⅱ段')
  addDevice('qf100', 'QF100', '10 kV 母联开关', '母联', '10 kV', '10 kV 母联间隔')
  addDevice('qf111', 'QF111', '智能制造一线馈线', '断路器', '10 kV', '10 kV Ⅰ段')
  addDevice('qf112', 'QF112', '储能变流器专线', '断路器', '10 kV', '10 kV Ⅰ段')
  addDevice('qf121', 'QF121', '综合动力中心馈线', '断路器', '10 kV', '10 kV Ⅱ段')

  const tr1Voltage = addAnalog('tr1', 'voltage', '线电压', 10.46, 'kV', 0.08, 9.5, 11.0, 2)
  const tr1Temp = addAnalog('tr1', 'temp', '绕组油温', 62.4, '°C', 2.6, 20, 85, 1)
  const tr1Load = addAnalog('tr1', 'load', '主变负载率', 68.5, '%', 4.5, 0, 95, 1)
  const tr2Voltage = addAnalog('tr2', 'voltage', '线电压', 10.34, 'kV', 0.09, 9.5, 11.0, 2)

  const qf101Power = addAnalog('qf101', 'power', '有功功率', 2.86, 'MW', 0.14, 0, 3.5, 2)
  const qf101Closed = addSwitch('qf101', true)
  const qf102Power = addAnalog('qf102', 'power', '有功功率', 2.04, 'MW', 0.12, 0, 3.5, 2)
  const qf102Closed = addSwitch('qf102', true)
  const qf100Closed = addSwitch('qf100', false)

  const qf111Current = addAnalog('qf111', 'current', '负荷电流', 132.5, 'A', 7.2, 0, 180, 1)
  const qf111Closed = addSwitch('qf111', true)
  const qf112Current = addAnalog('qf112', 'current', '负荷电流', 96.4, 'A', 5.8, 0, 150, 1)
  const qf112Closed = addSwitch('qf112', true)
  const qf121Current = addAnalog('qf121', 'current', '负荷电流', 112.0, 'A', 6.4, 0, 160, 1)
  const qf121Closed = addSwitch('qf121', true)

  const addScopedReadout = (
    tools: ReturnType<typeof createDiagramTools>,
    prefix: string,
    point: Point,
    at: Position,
    color: string,
    size = 18
  ) => {
    const bindings = [createBinding(point.id, 'value', { activeColor: color })]
    if (point.type === 'number') {
      bindings.push(createBinding(point.id, 'color', { when: 'alarm', activeColor: '#C64626', inactiveColor: color }))
      bindings.push(createBinding(point.id, 'blink', { when: 'alarm', speed: 0.7 }))
    }
    tools.label(
      `${prefix}-${point.id}`,
      formatValue(point, point.simulation.value),
      at,
      size,
      color,
      'left',
      600,
      { entityId: point.entityId, bindings, widget: 'readout' }
    )
  }

  // ==================== 第 1 页：主接线总图 ====================
  const page1Children: IObject[] = []
  const p1 = createDiagramTools(page1Children)
  const p1BusA = p1.bus('p1-bus-a', '10 kV Ⅰ段母线', 36, 405, left, 260)
  const p1BusB = p1.bus('p1-bus-b', '10 kV Ⅱ段母线', 515, 884, right, 260)

  // 1 号主变进线（支持点击主变或下钻卡片进入第 2 页并自动聚焦 tr1）
  const [p1In1] = p1.symbol('p1-in-tr1', 'tr1', '1 号电源', [206, 12], [28, 27], [[14, 27]], 'incoming', left)
  const [p1Tr1Top, p1Tr1Bot] = p1.symbol(
    'p1-coil-tr1',
    'tr1',
    '1 号主变',
    [190, 64],
    [60, 78],
    [[30, 0], [30, 78]],
    'transformer',
    left
  )
  const p1Tr1Obj = page1Children.find(item => item.uuid === 'p1-coil-tr1')
  if (p1Tr1Obj?.userData) {
    p1Tr1Obj.userData.pageLink = { targetPageId: detailPageId, focusEntityId: 'tr1' }
  }
  const [p1Qf101A, p1Qf101B] = p1.breaker('p1-qf101', '1 号进线断路器', 220, 166, qf101Closed, left)
  p1.wire('p1-w-tr1-supply', p1In1, p1Tr1Top, tr1Voltage, left)
  p1.wire('p1-w-tr1-high', p1Tr1Bot, p1Qf101A, qf101Closed, left)
  p1.wire('p1-w-tr1-low', p1Qf101B, p1BusA(220), qf101Closed, left)
  p1.label('p1-tr1-title', '1 号主变 T01', [172, 92], 19, ink, 'right', 600, { entityId: 'tr1' })
  p1.label('p1-tr1-ratio', '110 / 10 kV', [172, 118], 15, muted, 'right')
  addScopedReadout(p1, 'p1', tr1Voltage, [268, 102], left, 20)
  p1.label('p1-qf101-code', 'QF101', [172, 194], 17, ink, 'right', 600, { entityId: 'qf101' })
  addScopedReadout(p1, 'p1', qf101Power, [268, 194], ink, 18)
  p1.label('p1-bus-a-title', '10 kV Ⅰ段母线', [36, 236], 17, left, 'left', 600)

  p1.add('Box', 'p1-nav-tr1-detail', '下钻：1号主变与馈线细节', [56, 336], {
    index: 5,
    padding: [12, 8],
    cornerRadius: 6,
    style: { fillStyle: '#EBF3FF', strokeStyle: left, lineWidth: 1.5 },
    userData: {
      entityId: 'tr1',
      pageLink: { targetPageId: detailPageId, focusEntityId: 'tr1' }
    },
    children: [
      {
        tag: 'Text',
        uuid: 'p1-nav-tr1-detail-text',
        name: '下钻入口文字',
        position: [0, 0],
        text: '下钻：1号主变与馈线细节 →',
        style: {
          fontSize: 15,
          fontWeight: 600,
          fillStyle: left,
          fontFamily: 'Arial, PingFang SC, sans-serif'
        }
      }
    ]
  })

  // 2 号主变进线
  const [p1In2] = p1.symbol('p1-in-tr2', 'tr2', '2 号电源', [676, 12], [28, 27], [[14, 27]], 'incoming', right)
  const [p1Tr2Top, p1Tr2Bot] = p1.symbol(
    'p1-coil-tr2',
    'tr2',
    '2 号主变',
    [660, 64],
    [60, 78],
    [[30, 0], [30, 78]],
    'transformer',
    right
  )
  const [p1Qf102A, p1Qf102B] = p1.breaker('p1-qf102', '2 号进线断路器', 690, 166, qf102Closed, right)
  p1.wire('p1-w-tr2-supply', p1In2, p1Tr2Top, tr2Voltage, right)
  p1.wire('p1-w-tr2-high', p1Tr2Bot, p1Qf102A, qf102Closed, right)
  p1.wire('p1-w-tr2-low', p1Qf102B, p1BusB(690), qf102Closed, right)
  p1.label('p1-tr2-title', '2 号主变 T02', [642, 92], 19, ink, 'right', 600, { entityId: 'tr2' })
  p1.label('p1-tr2-ratio', '110 / 10 kV', [642, 118], 15, muted, 'right')
  addScopedReadout(p1, 'p1', tr2Voltage, [738, 102], right, 20)
  p1.label('p1-qf102-code', 'QF102', [642, 194], 17, ink, 'right', 600, { entityId: 'qf102' })
  addScopedReadout(p1, 'p1', qf102Power, [738, 194], ink, 18)
  p1.label('p1-bus-b-title', '10 kV Ⅱ段母线', [884, 236], 17, right, 'right', 600)

  // 母联开关 QF100
  const [p1TieA, p1TieB] = p1.symbol(
    'p1-qf100',
    'qf100',
    '10 kV 母联开关',
    [426, 241],
    [68, 38],
    [[0, 19], [68, 19]],
    'tie',
    open,
    [createBinding(qf100Closed.id, 'color', { activeColor: left, inactiveColor: open })]
  )
  p1.wire('p1-w-tie-a', p1BusA(405), p1TieA, qf100Closed, left)
  p1.wire('p1-w-tie-b', p1TieB, p1BusB(515), qf100Closed, right)
  p1.label('p1-qf100-title', '母联 QF100', [460, 210], 16, ink, 'center', 600, { entityId: 'qf100' })
  addScopedReadout(p1, 'p1', qf100Closed, [443, 296], open, 16)

  // Ⅱ段代表馈线 QF121
  const [p1Qf121A, p1Qf121B] = p1.breaker('p1-qf121', '综合动力中心断路器', 690, 336, qf121Closed, right)
  const [p1Out121] = p1.symbol('p1-out-qf121', 'qf121', '综合动力中心出线', [676, 474], [28, 28], [[14, 0]], 'outgoing', right)
  p1.wire('p1-w-qf121-bus', p1BusB(690), p1Qf121A, qf121Closed, right)
  p1.wire('p1-w-qf121-out', p1Qf121B, p1Out121, qf121Closed, right)
  p1.label('p1-qf121-code', 'QF121', [724, 348], 16, muted, 'left', 500, { entityId: 'qf121' })
  addScopedReadout(p1, 'p1', qf121Current, [724, 378], ink, 19)
  p1.add('Rect', 'p1-bar-qf121', '综合动力中心负荷率', [724, 402], {
    width: 88,
    height: 6,
    style: { fillStyle: right },
    userData: {
      entityId: 'qf121',
      widget: 'bar',
      bindings: [createBinding(qf121Current.id, 'bar', { activeColor: right, inactiveColor: '#DCE5EF' })]
    }
  })
  addScopedReadout(p1, 'p1', qf121Closed, [724, 436], right, 15)
  p1.label('p1-qf121-name', '综合动力中心', [690, 528], 18, ink, 'center', 600, { entityId: 'qf121' })

  // ==================== 第 2 页：1号主变与馈线细节 ====================
  const page2Children: IObject[] = []
  const p2 = createDiagramTools(page2Children)

  p2.add('Box', 'p2-nav-back-overview', '返回主接线总图', [36, 18], {
    index: 5,
    padding: [12, 8],
    cornerRadius: 6,
    style: { fillStyle: '#F0F5FF', strokeStyle: left, lineWidth: 1.5 },
    userData: {
      pageLink: { targetPageId: overviewPageId, focusEntityId: 'tr1' }
    },
    children: [
      {
        tag: 'Text',
        uuid: 'p2-nav-back-overview-text',
        name: '返回总图文字',
        position: [0, 0],
        text: '← 返回主接线总图',
        style: {
          fontSize: 15,
          fontWeight: 600,
          fillStyle: left,
          fontFamily: 'Arial, PingFang SC, sans-serif'
        }
      }
    ]
  })

  const p2BusA = p2.bus('p2-bus-a', '10 kV Ⅰ段母线（细部）', 60, 660, left, 276)
  const [p2In1] = p2.symbol('p2-in-tr1', 'tr1', '110 kV 进线电源', [346, 16], [28, 27], [[14, 27]], 'incoming', left)
  const [p2Tr1Top, p2Tr1Bot] = p2.symbol(
    'p2-coil-tr1',
    'tr1',
    '1 号主变（细部）',
    [330, 72],
    [60, 78],
    [[30, 0], [30, 78]],
    'transformer',
    left
  )
  const [p2Qf101A, p2Qf101B] = p2.breaker('p2-qf101', '1 号进线断路器（细部）', 360, 178, qf101Closed, left)
  p2.wire('p2-w-tr1-supply', p2In1, p2Tr1Top, tr1Voltage, left)
  p2.wire('p2-w-tr1-high', p2Tr1Bot, p2Qf101A, qf101Closed, left)
  p2.wire('p2-w-tr1-low', p2Qf101B, p2BusA(360), qf101Closed, left)

  p2.label('p2-tr1-title', '1 号主变 T01 · 本体监测', [312, 88], 19, ink, 'right', 600, { entityId: 'tr1' })
  p2.label('p2-tr1-temp-caption', '绕组油温', [412, 78], 14, muted, 'left', 500, { entityId: 'tr1' })
  addScopedReadout(p2, 'p2', tr1Temp, [482, 78], ink, 18)
  p2.label('p2-tr1-volt-caption', '低压侧电压', [412, 108], 14, muted, 'left', 500, { entityId: 'tr1' })
  addScopedReadout(p2, 'p2', tr1Voltage, [496, 108], left, 18)
  p2.label('p2-tr1-load-caption', '主变负载率', [412, 138], 14, muted, 'left', 500, { entityId: 'tr1' })
  addScopedReadout(p2, 'p2', tr1Load, [496, 138], left, 18)
  p2.add('Rect', 'p2-bar-tr1-load', '1 号主变负载率条', [412, 156], {
    width: 148,
    height: 7,
    style: { fillStyle: left },
    userData: {
      entityId: 'tr1',
      widget: 'bar',
      bindings: [createBinding(tr1Load.id, 'bar', { activeColor: left, inactiveColor: '#DCE5EF' })]
    }
  })
  p2.label('p2-qf101-code', '进线 QF101', [312, 206], 17, ink, 'right', 600, { entityId: 'qf101' })
  addScopedReadout(p2, 'p2', qf101Power, [412, 206], ink, 18)
  p2.label('p2-bus-a-title', '10 kV Ⅰ段母线 · 馈线间隔细部', [60, 250], 17, left, 'left', 600)

  const detailFeeders = [
    { x: 180, id: 'qf111', code: 'QF111', title: '智能制造一线', amps: qf111Current, closed: qf111Closed },
    { x: 500, id: 'qf112', code: 'QF112', title: '储能变流器专线', amps: qf112Current, closed: qf112Closed }
  ] as const
  for (const feeder of detailFeeders) {
    const [fa, fb] = p2.breaker(`p2-${feeder.id}`, `${feeder.title}断路器`, feeder.x, 348, feeder.closed, left)
    const [fOut] = p2.symbol(
      `p2-out-${feeder.id}`,
      feeder.id,
      `${feeder.title}出线`,
      [feeder.x - 14, 486],
      [28, 28],
      [[14, 0]],
      'outgoing',
      left
    )
    p2.wire(`p2-w-${feeder.id}-bus`, p2BusA(feeder.x), fa, feeder.closed, left)
    p2.wire(`p2-w-${feeder.id}-out`, fb, fOut, feeder.closed, left)
    p2.label(`p2-code-${feeder.id}`, feeder.code, [feeder.x + 34, 360], 16, muted, 'left', 600, { entityId: feeder.id })
    addScopedReadout(p2, 'p2', feeder.amps, [feeder.x + 34, 390], ink, 19)
    p2.add('Rect', `p2-bar-${feeder.id}`, `${feeder.title}负荷率`, [feeder.x + 34, 414], {
      width: 96,
      height: 6,
      style: { fillStyle: left },
      userData: {
        entityId: feeder.id,
        widget: 'bar',
        bindings: [createBinding(feeder.amps.id, 'bar', { activeColor: left, inactiveColor: '#DCE5EF' })]
      }
    })
    addScopedReadout(p2, 'p2', feeder.closed, [feeder.x + 34, 448], left, 15)
    p2.label(`p2-name-${feeder.id}`, feeder.title, [feeder.x, 540], 18, ink, 'center', 600, { entityId: feeder.id })
  }

  const pages: DrawingPage[] = [
    { id: overviewPageId, name: '主接线总图', children: page1Children },
    { id: detailPageId, name: '1号主变与馈线细节', children: page2Children }
  ]

  return {
    schemaVersion: SCHEMA_VERSION,
    project,
    children: JSON.parse(JSON.stringify(page1Children)),
    pages,
    activePageId: overviewPageId
  }
}
