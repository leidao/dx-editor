import { Ellipse, Group, type IPointerEvent } from '@dx/canvas'
import { bayDiagram } from '@/monitor/bays/diagram'
import { planBay, type BayInput } from '@/monitor/bays/model'
import type { Position } from '@/monitor/diagram'
import { copyProject } from '@/monitor/document'
import { canonicalizeDraftObject } from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { PointerEvent } from '../event'
import { findWirePort, isBusbarConnection } from '@/shared/wireConnections'
import { getClosestTimesVal } from '../utils'
import globalConfig from '../config'
import ToolBase from './toolBase'

export default class ToolPlaceBay extends ToolBase {
  readonly type = 'placeBay'
  private input?: BayInput
  private ghost?: Group
  private marker = new Ellipse({
    width: 13, height: 13, index: 10, visible: false,
    style: { strokeStyle: '#FFFFFF', fillStyle: '#008879', lineWidth: 2 }
  })

  active(input: BayInput) {
    const { editor } = this
    this.input = input
    this.ghost = Group.one(bayDiagram(input.kind, planBay(editor.project, input), [0, 0]))
    this.ghost.visible = false
    editor.selector.hittable = false
    editor.guideline.visible = true
    editor.sky.add(this.ghost, this.marker)
    editor.domElement.addEventListener('pointerleave', this.onLeave)
    editor.addEventListener(PointerEvent.MOVE, this.onMove)
    editor.addEventListener(PointerEvent.TAP, this.onTap)
    editor.sky.render()
  }

  private anchor(event: PointerEvent) {
    const { tree, camera } = this.editor
    const { clientX, clientY } = event.origin as IPointerEvent
    const page = tree.getPageByClient(clientX, clientY)
    const { viewportWidth, viewportHeight } = tree.viewPort
    if (page.x < 0 || page.x >= viewportWidth || page.y < 0 || page.y >= viewportHeight) return
    const point = tree.getWorldByPage(page.x, page.y)
    const port = this.input?.kind !== 'tie' && findWirePort(tree, point, 10 / camera.zoom, undefined, 'busbar')
    if (port && isBusbarConnection(port.connection)) {
      return { position: [port.position.x, port.position.y] as Position, ref: port.connection }
    }
    const grid = globalConfig.moveSize
    return { position: [getClosestTimesVal(point.x, grid), getClosestTimesVal(point.y, grid)] as Position }
  }

  private onLeave = () => {
    if (!this.ghost) return
    this.ghost.visible = this.marker.visible = false
    this.editor.guideline.coord.set(-1, -1)
    this.editor.sky.render()
  }

  private onMove = (event: PointerEvent) => {
    if (!this.ghost) return
    const anchor = this.anchor(event)
    if (!anchor) return this.onLeave()
    const { position, ref } = anchor
    this.ghost.visible = true
    this.ghost.position.fromArray(position)
    for (const item of this.ghost.children) {
      if (item.userData.role === 'busbar') item.visible = !ref
    }
    this.marker.visible = !!ref
    if (ref) {
      this.marker.position.fromArray(position)
      const scale = 1 / this.editor.camera.zoom
      this.marker.scale.set(scale, scale)
    }
    this.editor.sky.render()
  }

  private onTap = (event: PointerEvent) => {
    if (!this.input) return
    const { editor, input } = this
    const anchor = this.anchor(event)
    if (!anchor) return
    const { position, ref } = anchor
    let groupUuid = ''
    try {
      const nextProject = copyProject(editor.project)
      const plan = planBay(nextProject, input)
      nextProject.entities.push(plan.entity)
      nextProject.points.push(...plan.points)
      const draftGroup = Group.one(bayDiagram(input.kind, plan, position, ref))
      const groupRec = canonicalizeDraftObject(draftGroup)
      groupUuid = groupRec.uuid
      draftGroup.destroy()

      getCommandHost(editor).transact(
        '添加',
        tx => {
          tx.updateProject(nextProject)
          tx.insert(groupRec)
        },
        { rethrow: true, focusUuids: [groupUuid] }
      )
    } catch (error) {
      editor.finishTool()
      editor.reportError('未放置间隔。' + (error as Error).message)
      return
    }
    editor.finishTool()
    const liveGroup = getCommandHost(editor).getLiveNode(groupUuid)
    if (liveGroup && liveGroup.parent === editor.tree) editor.selector.select(liveGroup)
    editor.render()
  }

  inactive() {
    const { editor } = this
    editor.domElement.removeEventListener('pointerleave', this.onLeave)
    editor.removeEventListener(PointerEvent.MOVE, this.onMove)
    editor.removeEventListener(PointerEvent.TAP, this.onTap)
    this.ghost?.destroy()
    this.ghost = undefined
    this.input = undefined
    this.marker.visible = false
    editor.sky.remove(this.marker)
    editor.selector.hittable = true
    editor.guideline.visible = false
    editor.sky.render()
  }
}
