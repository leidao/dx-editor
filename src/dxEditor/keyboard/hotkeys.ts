/*
 * @Description: 快捷键
 * @Author: ldx
 * @Date: 2024-08-27 15:19:15
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-05 17:30:52
 */
import { getLabelAnchor } from '#core/doc/anchor'
import { applyPose } from '../transform'
import { transformedPose, worldPose, type Pose } from '../affine'
import { applyPosesCommand, removeNodesCommand, translateNodesInTx } from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { assertEditGeometry } from '@/monitor/document'
import { designChildren, pendingShape, snapshotChildren } from '../design'
import { Bounds, Group, type Object2D } from '@dx/canvas'
import type { EditorView } from "../editorTypes";
import { EditorEvent } from "../event";
import { collectVisibleBoundsNodes, getEditingTextUuid, isVisibleInTree, visibleBounds } from '../visibility';
import { remapCopiedLabelAnchors, remapWireConnections } from '@/shared/wireConnections';

export default class Hotkeys {
  constructor(public editor: EditorView) { }

  private finishText() {
    // Inline editing hides the real text. Restore it before cloning or recording a transform.
    if (this.editor.selector.editing) this.editor.selector.closeInnerEditor()
  }

  private visibleSelection() {
    const editingUuid = getEditingTextUuid(this.editor)
    return this.editor.selector.list.filter(item => isVisibleInTree(item, this.editor.tree, editingUuid))
  }

  /** Keep painter order regardless of selection order. A selected group already
   * contains its descendants, so visiting it completes the whole branch. */
  private selectedRoots() {
    this.finishText()
    const preview = pendingShape(this.editor)
    const list = this.visibleSelection().filter(item => item !== preview)
    if (list.length < 2 || typeof this.editor.tree?.children?.length !== 'number') return list
    const selected = new Set(list)
    const roots: Object2D[] = []
    const collect = (group: Group) => {
      for (const item of group.children) {
        if (selected.has(item)) roots.push(item)
        else if (item instanceof Group) collect(item)
      }
    }
    collect(this.editor.tree)
    return roots
  }

  /** 删除选中 */
  deleteSelected = () => {
    const list = this.selectedRoots().filter(item => Boolean(item.parent))
    if (!list.length) return
    this.editor.selector.cancel()
    removeNodesCommand(
      getCommandHost(this.editor),
      list.map(item => item.uuid),
      '删除'
    )
  }
  /** 全选 */
  selectAll = () => {
    this.finishText()
    const graph = designChildren(this.editor)
    this.editor.selector.select(...graph)
  }
  /** 复制（复制宿主设备或含宿主设备的组合时，自动连带同页未锁定的顶层附属标签并重映射 anchor.id） */
  copy = () => {
    const rawList = this.selectedRoots()
    if (!rawList.length) return false
    const selectedSet = new Set<Object2D>(rawList)
    const selectedSubtreeNodes = new Set<Object2D>()
    const subtreeHostUuids = new Set<string>()
    for (const root of rawList) {
      selectedSubtreeNodes.add(root)
      if (root.uuid) subtreeHostUuids.add(root.uuid)
      if (root instanceof Group) {
        root.traverse((node: Object2D) => {
          selectedSubtreeNodes.add(node)
          if (node.uuid) subtreeHostUuids.add(node.uuid)
        })
      }
    }
    const list = [...rawList]
    const editingUuid = getEditingTextUuid(this.editor)
    const store = this.editor.getDocStoreIfInitialized?.()
    if (store) {
      for (const hostUuid of subtreeHostUuids) {
        const linkedLabelIds = store.index.labelsByHost.get(hostUuid)
        if (!linkedLabelIds || linkedLabelIds.size === 0) continue
        for (const lblId of linkedLabelIds) {
          const liveLbl = this.editor.tree?.getObjectById?.(lblId)
          if (
            liveLbl &&
            !selectedSubtreeNodes.has(liveLbl) &&
            !selectedSet.has(liveLbl) &&
            !liveLbl.locked &&
            isVisibleInTree(liveLbl, this.editor.tree, editingUuid)
          ) {
            selectedSet.add(liveLbl)
            selectedSubtreeNodes.add(liveLbl)
            list.push(liveLbl)
          }
        }
      }
    } else if (Array.isArray(this.editor.tree?.children)) {
      for (const sib of this.editor.tree.children) {
        const anchorId = getLabelAnchor(sib)?.id
        if (
          anchorId &&
          subtreeHostUuids.has(anchorId) &&
          !selectedSubtreeNodes.has(sib) &&
          !selectedSet.has(sib) &&
          !sib.locked &&
          isVisibleInTree(sib, this.editor.tree, editingUuid)
        ) {
          selectedSet.add(sib)
          selectedSubtreeNodes.add(sib)
          list.push(sib)
        }
      }
    }
    const copies: Object2D[] = []
    try {
      if (!list.some(item => Number.isFinite(item.bounds.x) && Number.isFinite(item.bounds.y))) {
        throw new Error('所选组合为空，请先加入图形')
      }
      for (const item of list) {
        const pose = worldPose(item)
        const copy = item.clone()
        applyPose(copy, pose)
        // The flattened root list is already in painter order. Its old indices
        // belonged to potentially different parent coordinate systems.
        copy.index = 0
        copies.push(copy)
      }
      remapWireConnections(list, copies)
      remapCopiedLabelAnchors(list, copies)
      assertEditGeometry(snapshotChildren(copies))
    } catch (error) {
      this.editor.reportError('未更改剪贴板。' + (error as Error).message)
      return false
    }
    this.editor.pasteData.clear()
    this.editor.pasteData.position.set(0, 0)
    this.editor.pasteData.add(...copies)
    this.editor.dispatchEvent(EditorEvent.PASTE_CHANGE, new EditorEvent('copy'))
    return true
  }
  /** 剪切 */
  cut = () => {
    if (!this.copy()) return
    this.deleteSelected()
    this.editor.dispatchEvent(EditorEvent.PASTE_CHANGE, new EditorEvent('shear'))
  }
  /** 缩小 */
  zoomOut = () => {
    this.editor.orbitControler.zoomOut()
    this.editor.selector.hoverTarget = null
  }
  /** 放大 */
  zoomIn = () => {
    this.editor.orbitControler.zoomIn()
    this.editor.selector.hoverTarget = null
  }
  /** 适应画布 */
  showAll = () => {
    const editingUuid = getEditingTextUuid(this.editor)
    const raw = designChildren(this.editor) ?? []
    const visibleList = collectVisibleBoundsNodes(raw, this.editor.tree, editingUuid)
    if (visibleList.length > 0) {
      this.editor.fitToWindow = true
      const padding = this.editor.getViewportFitPadding?.() ?? 48
      this.editor.orbitControler.zoomGraph(visibleList, padding, 2)
    }
    this.editor.selector.hoverTarget = null
    this.editor.tree.render()
  }
  /** 适应选中图形 */
  showSelectGraph = () => {
    // 没有选中图形则自适应画布，画布中没有图形则不做任何操作
    const rawList = this.editor.selector.list
    if (rawList.length === 0) return this.showAll()
    const editingUuid = getEditingTextUuid(this.editor)
    const visibleList = collectVisibleBoundsNodes(rawList, this.editor.tree, editingUuid)
    this.editor.fitToWindow = false
    if (visibleList.length > 0) {
      const padding = this.editor.getViewportFitPadding?.() ?? 48
      this.editor.orbitControler.zoomGraph(visibleList, padding, 2)
    }
    this.editor.selector.hoverTarget = null
    this.editor.tree.render()
  }
  /** 画布缩放到100% */
  '50%' = () => {
    const scale = 0.5 / this.editor.camera.zoom
    this.editor.orbitControler.zoom(scale)
  }
  '100%' = () => {
    const scale = 1 / this.editor.camera.zoom
    this.editor.orbitControler.zoom(scale)
  }
  '200%' = () => {
    const scale = 2 / this.editor.camera.zoom
    this.editor.orbitControler.zoom(scale)
  }
  /** 旋转 / 翻转 */
  private transformEach(change: { rotate: number } | { flip: 'x' | 'y' }) {
    this.finishText()
    const list = this.visibleSelection()
    if (!list.length) return
    let poses: Pose[]
    try {
      poses = list.map(item => transformedPose(item, change))
    } catch (error) {
      this.editor.reportError((error as Error).message)
      return
    }
    applyPosesCommand(
      getCommandHost(this.editor),
      list.map((item, index) => ({ uuid: item.uuid, pose: poses[index] })),
      'rotate' in change ? '旋转' : '调整尺寸'
    )
  }

  rotate = (angle: number) => this.transformEach({ rotate: angle })
  flip = (axis: 'x' | 'y') => this.transformEach({ flip: axis })

  /** 隐藏/显示标尺 */
  setRulerVisible = () => {
    this.editor.ruler.visible = !this.editor.ruler.visible
  }
  private align(axis: 'x' | 'y', anchor: 'minX' | 'maxX' | 'x' | 'minY' | 'maxY' | 'y') {
    const editingUuid = getEditingTextUuid(this.editor)
    const entries = this.visibleSelection()
      .map(item => ({ item, bounds: visibleBounds(item, this.editor.tree, editingUuid) }))
      .filter((entry): entry is { item: Object2D; bounds: Bounds } => Boolean(entry.bounds))
    if (entries.length < 2) return
    const union = new Bounds()
    for (const entry of entries) union.include(entry.bounds)
    const target = union[anchor]
    const focusUuids = entries.map(e => e.item.uuid)
    getCommandHost(this.editor).transact(
      '移动',
      tx => {
        for (const { item, bounds } of entries) {
          const distance = target - bounds[anchor]
          translateNodesInTx(tx, [item.uuid], axis === 'x' ? distance : 0, axis === 'y' ? distance : 0)
        }
      },
      { focusUuids }
    )
  }

  alignLeft = () => this.align('x', 'minX')
  alignRight = () => this.align('x', 'maxX')
  alignTop = () => this.align('y', 'minY')
  alignBottom = () => this.align('y', 'maxY')
  verticalCenter = () => this.align('x', 'x')
  horizontalCenter = () => this.align('y', 'y')

  private distribute(axis: 'x' | 'y') {
    const editingUuid = getEditingTextUuid(this.editor)
    const entries = this.visibleSelection()
      .map(item => ({ item, bounds: visibleBounds(item, this.editor.tree, editingUuid) }))
      .filter((entry): entry is { item: Object2D; bounds: Bounds } =>
        Boolean(entry.bounds && Number.isFinite(entry.bounds[axis]))
      )
    if (entries.length < 3) return
    const size = axis === 'x' ? 'width' : 'height'
    const start = axis === 'x' ? 'minX' : 'minY'
    const end = axis === 'x' ? 'maxX' : 'maxY'
    const sorted = entries.slice().sort((a, b) => a.bounds[axis] - b.bounds[axis])
    const used = sorted.reduce((sum, entry) => sum + entry.bounds[size], 0)
    const origin = sorted[0].bounds[start]
    const gap = (sorted[sorted.length - 1].bounds[end] - origin - used) / (sorted.length - 1)
    let edge = origin
    const moves: Array<{ uuid: string; dx: number; dy: number }> = []
    for (const { item, bounds } of sorted.slice(0, -1)) {
      const delta = edge - bounds[start]
      moves.push({ uuid: item.uuid, dx: axis === 'x' ? delta : 0, dy: axis === 'y' ? delta : 0 })
      edge += bounds[size] + gap
    }
    const focusUuids = sorted.map(e => e.item.uuid)
    getCommandHost(this.editor).transact(
      '移动',
      tx => {
        for (const m of moves) translateNodesInTx(tx, [m.uuid], m.dx, m.dy)
      },
      { focusUuids }
    )
  }

  horizontalEquidistance = () => this.distribute('x')
  verticalEquidistance = () => this.distribute('y')
}
