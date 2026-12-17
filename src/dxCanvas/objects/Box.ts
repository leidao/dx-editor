/*
 * @Description: 矩形
 * @Author: ldx
 * @Date: 2023-11-15 12:21:19
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 09:41:31
 */

import { IObject, Object2DType, type Object2D } from './Object2D'
import { StandStyleType, TextStyle, TextStyleType } from '../style'
import { Bounds, generateUUID, type Matrix3, Vector2 } from '../math'
import { Creator } from '../utils'
import { Group } from './Group'
import { Text, alignRatio, baselineRatio } from './Text'
import { Rect } from './rect'
import { Ellipse } from './Ellipse'
import { Img } from './Img'
import { Line } from './Line'

function includeRect(bounds: Bounds, matrix: Matrix3, x: number, y: number, w: number, h: number) {
  bounds.expand(
    new Vector2(x, y).applyMatrix3(matrix),
    new Vector2(x + w, y).applyMatrix3(matrix),
    new Vector2(x, y + h).applyMatrix3(matrix),
    new Vector2(x + w, y + h).applyMatrix3(matrix)
  )
}

// A rotated world's axis-aligned extent cannot recover the child's original corners.
// Accumulate geometry in the label's own axes, stopping at nested label frames.
function includeContent(frame: Bounds, child: Object2D, matrix: Matrix3) {
  if (child.bounds.minX > child.bounds.maxX) return
  if (child instanceof Box) {
    const local = child.localBounds
    includeRect(frame, matrix, local.minX, local.minY, local.width, local.height)
  } else if (child instanceof Group) {
    for (const nested of child.children) includeContent(frame, nested, matrix.clone().multiply(nested.matrix))
  } else if (child instanceof Text) {
    const { size, offset, _style } = child
    includeRect(frame, matrix, offset.x + size.x * alignRatio[_style.textAlign],
      offset.y + size.y * baselineRatio[_style.textBaseline], size.x, size.y)
  } else if (child instanceof Rect) {
    includeRect(frame, matrix, 0, 0, child.width, child.height)
  } else if (child instanceof Ellipse) {
    includeRect(frame, matrix, -child.width / 2, -child.height / 2, child.width, child.height)
  } else if (child instanceof Img) {
    includeRect(frame, matrix, child.offset.x, child.offset.y, child.size.x, child.size.y)
  } else if (child instanceof Line) {
    for (const [x, y] of child.getPoints()) frame.expand(new Vector2(x, y).applyMatrix3(matrix))
  }
}

/** Measure in the parent's axes, even beneath rotated, non-uniform scales. */
export function boundsInParent(node: Object2D) {
  const frame = new Bounds()
  includeContent(frame, node, node.matrix)
  return frame
}

export type BoxType = Object2DType & {
  style?: StandStyleType
  hoverStyle?: StandStyleType
  selectStyle?: StandStyleType
  padding?: [number, number]
  cornerRadius?: number
  pickingBuffer?: number
}

export class Box extends Group {
  name = '矩形'
  readonly localBounds = new Bounds()
  padding = [0, 0]
  cornerRadius = 0
  _style: TextStyle = new TextStyle();
  style: TextStyleType = {};
  public get tag() { return 'Box' }
  constructor(attr: BoxType = {}) {
    super()
    this.setOption(attr)
  }

  /* 属性设置 */
  setOption(attr: BoxType) {
    for (const [key, val] of Object.entries(attr)) {
      switch (key) {
        case 'position':
        case 'scale':
          this[key].fromArray(val)
          break
        case 'tag':
          break
        default:
          this[key] = val
      }
    }
  }



  private get radius() {
    return Math.max(0, Math.min(this.cornerRadius, this.localBounds.width / 2, this.localBounds.height / 2))
  }

  /* 绘图 */
  drawShape(ctx: CanvasRenderingContext2D) {
    const { minX: x, minY: y, width, height } = this.localBounds
    if (!Number.isFinite(width) || !Number.isFinite(height)) return
    const { children, radius: cornerRadius } = this
    const _style = this.applyStyle(ctx)
    ctx.beginPath();
    ctx.moveTo(x + cornerRadius, y); // 移动到左上角
    ctx.lineTo(x + width - cornerRadius, y); // 画线到右上角
    ctx.arcTo(x + width, y, x + width, y + cornerRadius, cornerRadius); // 圆角
    ctx.lineTo(x + width, y + height - cornerRadius); // 画线到右下角
    ctx.arcTo(x + width, y + height, x + width - cornerRadius, y + height, cornerRadius); // 圆角
    ctx.lineTo(x + cornerRadius, y + height); // 画线到左下角
    ctx.arcTo(x, y + height, x, y + height - cornerRadius, cornerRadius); // 圆角
    ctx.lineTo(x, y + cornerRadius); // 画线到左上角
    ctx.arcTo(x, y, x + cornerRadius, y, cornerRadius); // 圆角
    ctx.closePath(); // 关闭路径
    // 绘图
    for (const method of _style.drawOrder) {
      _style[`${method}Style`] &&
        ctx[method]();
    }
    /* 绘制子对象 */
    for (const obj of children) {
      obj.draw(ctx)
    }
  }

  protected override mergeChildBounds() {
    const { bounds, localBounds: local, padding: [w, h] } = this
    const matrix = this.worldMatrix
    const [a, b, , c, d] = matrix.elements
    local.clear()
    if (!b && !c && a && d) {
      // For axis-aligned labels reuse the batched group union, even with reflections.
      super.mergeChildBounds()
      if (bounds.minX > bounds.maxX) return
      bounds.min.x -= w / 2
      bounds.min.y -= h / 2
      bounds.max.x += w / 2
      bounds.max.y += h / 2
      const inverse = matrix.clone().invert()
      local.expand(bounds.min.clone().applyMatrix3(inverse), bounds.max.clone().applyMatrix3(inverse))
      return
    }

    for (const child of this.children) includeContent(local, child, child.matrix)
    bounds.clear()
    if (local.minX > local.maxX) return
    // Padding was stored in drawing units. Do not multiply it by the parent scale again.
    const dx = w / (2 * (Math.hypot(a, b) || 1))
    const dy = h / (2 * (Math.hypot(c, d) || 1))
    local.min.x -= dx
    local.min.y -= dy
    local.max.x += dx
    local.max.y += dy
    includeRect(bounds, matrix, local.minX, local.minY, local.width, local.height)
  }

  isPointInGraph(point: Vector2) {
    if (!this.isPointInBounds(point)) return false
    const matrix = this.worldMatrix
    if (!matrix.determinant()) return false
    const local = point.clone().applyMatrix3(matrix.invert())
    const frame = this.localBounds
    if (!frame.hitPoint(local)) return false
    const r = this.radius
    if (r === 0) return this
    const dx = Math.max(Math.abs(local.x - frame.x) - frame.width / 2 + r, 0)
    const dy = Math.max(Math.abs(local.y - frame.y) - frame.height / 2 + r, 0)
    return dx * dx + dy * dy <= r * r ? this : false
  }

  protected override groupData() {
    const object = super.groupData()
    object.padding = [...this.padding]
    object.cornerRadius = this.cornerRadius
    return object
  }

  clone(): Box {
    const box = new Box({ ...this.groupData(), uuid: generateUUID() })
    return box.add(...this.children.map(item => item.clone()))
  }
  static one(data: IObject): Box {
    const box = new Box(data)
    box.children = []
    box.add(...data.children.map((item: IObject) => Creator.get(item.tag).one(item)))
    return box
  }
}

Creator.register(Box)
