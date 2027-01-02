/*
 * @Description: 操作图形
 * @Author: ldx
 * @Date: 2023-12-09 10:21:06
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-05 16:21:13
 */

import type { EditorView } from '../editorTypes'
import ToolBase from './toolBase'
import { canonicalizeDraftObject, insertRecordsCommand } from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { KeyEvent, PointerEvent } from '@/dxEditor/event'
import { IPointerEvent } from '@/dxCanvas/event'
import { getClosestTimesVal } from '../utils'
import { createSymbol } from '../symbol'
import { instantiateCustomSymbol, type CustomSymbolDef } from '../customSymbol/schema'
import globalConfig from '@/dxEditor/config'
import { Img } from '@/dxCanvas'
import { hasRoom } from '../design'
import { checkImage } from '@/monitor/document'

export type AddPicInput = File | string | { src: string; name?: string } | { customSymbol: CustomSymbolDef }

async function bitmap(file: File) {
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
  if (!/^data:image\/(png|jpeg|webp);base64,/i.test(src)) throw new Error('图片格式无效')
  checkImage(src)
  const image = new Image()
  image.src = src
  await image.decode()
  const { naturalWidth: w, naturalHeight: h } = image
  if (!w || !h || w * h > 32_000_000) throw new Error('图片尺寸无效')
  const scale = Math.min(1, 360 / w, 240 / h)
  return new Img({ name: file.name.replace(/\.[^.]*$/, '').trim() || '图片', src, size: [w * scale, h * scale] })
}

export default class ToolAddPic extends ToolBase {
  readonly type = 'addPic'
  image?: Img
  private activationId = 0
  private pendingPoint?: { x: number, y: number }
  constructor(editor: EditorView) {
    super(editor)
  }
  onTap = (event: PointerEvent) => {
    const { clientX, clientY } = event.origin as IPointerEvent
    const point = this.editor.tree.getWorldByClient(clientX, clientY)
    if (this.image) this.place(this.image, point)
    else this.pendingPoint ??= { x: point.x, y: point.y }
  }

  private place(image: Img, worldPoint: { x: number, y: number }) {
    if (!hasRoom(this.editor)) return this.editor.tool.setActiveTool('operationGraph')
    this.pendingPoint = undefined
    const x = getClosestTimesVal(worldPoint.x - image.size.x / 2, globalConfig.moveSize)
    const y = getClosestTimesVal(worldPoint.y - image.size.y / 2, globalConfig.moveSize)
    this.editor.sky.remove(image)
    this.image = undefined
    image.position.set(x, y)
    const rec = canonicalizeDraftObject(image)
    const host = getCommandHost(this.editor)
    host.stagePreparedNode?.(image)
    const committed = insertRecordsCommand(host, [rec], { label: '添加' })
    if (!committed) image.destroy()
    const live = committed ? host.getLiveNode(rec.uuid) : undefined
    this.editor.tree?.render?.()
    this.editor.tool.setActiveTool('operationGraph')
    if (live) this.editor.selector?.select?.(live)
  }
  onMove = (event: PointerEvent) => {
    if (!this.image) return
    const { clientX, clientY } = event.origin as IPointerEvent
    const worldPoint = this.editor.tree.getWorldByClient(clientX, clientY)
    const x = getClosestTimesVal(worldPoint.x - this.image.size.x / 2, globalConfig.moveSize)
    const y = getClosestTimesVal(worldPoint.y - this.image.size.y / 2, globalConfig.moveSize)
    this.image.position.set(x, y)
    this.editor.sky.render()
  }

  onKeydown = (event: KeyEvent) => {
    const { code } = event.origin as KeyboardEvent
    switch (code) {
      case 'Escape':
        this.editor.tool.setActiveTool('operationGraph')
        break;
      default:
        break;
    }
  }
  active(input: AddPicInput) {
    const isCustom = typeof input === 'object' && input !== null && 'customSymbol' in input
    const src = isCustom ? '' : typeof input === 'string' ? input : 'src' in input ? input.src : ''
    const name = isCustom ? undefined : typeof input === 'string' ? undefined : 'name' in input ? input.name : undefined
    const activationId = ++this.activationId
    const loading = isCustom
      ? Promise.resolve().then(() => instantiateCustomSymbol(input.customSymbol))
      : src
        ? createSymbol(src, name)
        : bitmap(input as File)
    loading.then(image => {
      if (activationId !== this.activationId) return
      this.image = image
      this.editor.sky.add(image)
      if (this.pendingPoint) this.place(image, this.pendingPoint)
      else this.editor.sky.render()
    }).catch(() => {
      if (activationId === this.activationId) {
        this.editor.reportError?.(src ? '无法加载图元，请检查 SVG 文件' : '图片无法打开，请使用有效的 PNG、JPEG 或 WebP 图片（最多 3200 万像素）')
        this.editor.tool.setActiveTool('operationGraph')
      }
    }).finally(() => {
      if (src.startsWith('blob:')) URL.revokeObjectURL?.(src)
    })
    this.editor.selector.hittable = false
    this.editor.guideline.visible = true
    this.editor.sky.render()
    this.editor.addEventListener(PointerEvent.TAP, this.onTap)
    this.editor.addEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.addEventListener(KeyEvent.HOLD, this.onKeydown)
  }
  inactive() {
    this.activationId++
    this.pendingPoint = undefined
    if (this.image) {
      this.editor.sky.remove(this.image)
      this.image = undefined
    }
    this.editor.selector.hittable = true
    this.editor.guideline.visible = false
    this.editor.sky.render()
    this.editor.removeEventListener(PointerEvent.TAP, this.onTap)
    this.editor.removeEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.removeEventListener(KeyEvent.HOLD, this.onKeydown)
  }
}
