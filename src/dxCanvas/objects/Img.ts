/*
 * @Description: 图片
 * @Author: ldx
 * @Date: 2023-11-15 12:21:19
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-05 16:56:01
 */
import { Matrix3 } from '../math/Matrix3'
import { Vector2 } from '../math/Vector2'
import { BasicStyle } from '../style/BasicStyle'
import { Object2D, Object2DType, IObject } from './Object2D'
import { ImgEvent } from '../event'
import { Creator } from '../utils'
import { generateUUID } from '../math'
export type ImgType = Object2DType & {
  image?: CanvasImageSource
  offset?: [number, number]
  size?: [number, number]
  view?: View | undefined
  src?: string
}

export type View = {
  x: number
  y: number
  width: number
  height: number
}



export class Img extends Object2D {
  /** 图像 */
  private image = new Image()
  /** 偏移值 */
  public offset: Vector2 = new Vector2()
  /** 图像大小 */
  public size: Vector2 = new Vector2(300, 150)
  /** 图像裁剪范围 */
  public view: View | undefined
  /** 样式 */
  public _style: BasicStyle = new BasicStyle()
  name = '图像'
  /** 类型 */
  public get tag() { return 'Img' }
  constructor(attr: ImgType = {}) {
    super()
    this.setOption(attr)
    // The displayed bitmap can change on hover. Keep its design source in
    // memory for resetting the bitmap and write it only once in the file.
    const source = this.style.src || attr.src
    if (source) {
      this.style = { ...this.style, src: source }
      if (source !== attr.src) this.src = source
    }
    this.image.onload = (event) => {
      const scene = this.getScene()
      if (scene) scene.render()
      this.dispatchEvent(ImgEvent.LOAD, new ImgEvent('load', event))
    }
  }
  get loaded() { return this.image.complete && this.image.naturalWidth > 0 }
  get src() { return this.image.src }
  set src(value: string) {
    if (this.image instanceof Image) {
      this.image.src = value
    }
  }
  /* 属性设置 */
  setOption(attr: ImgType) {
    for (const [key, val] of Object.entries(attr)) {
      switch (key) {
        case 'src':
          if (this.image instanceof Image) {
            this.image.src = val 
          }
          break
        case 'position':
        case 'scale':
        case 'offset':
        case 'size':
          this[key].fromArray(val)
          break
        case 'tag':
          break
        default:
          this[key] = val
      }
    }
  }

  /* 世界模型矩阵*偏移矩阵 */
  get moMatrix(): Matrix3 {
    const {
      offset: { x, y }
    } = this
    return super.worldMatrix.multiply(new Matrix3().makeTranslation(x, y))
  }

  /* 视图投影矩阵*世界模型矩阵*偏移矩阵  */
  get pvmoMatrix(): Matrix3 {
    const {
      offset: { x, y }
    } = this
    return super.pvmMatrix.multiply(new Matrix3().makeTranslation(x, y))
  }
  /* 绘图 */
  drawShape(ctx: CanvasRenderingContext2D) {
    
    const { image, offset, size, view } = this
    if (!this.loaded) return
    // 应用样式
    this.applyStyle(ctx)
    // document.getElementById('root')?.children[0].appendChild(image)
    /**
     * 在画布指定位置绘制原图
      ctx.drawimage(image, dx, dy);
      在画布指定位置按原图大小绘制指定大小的图
      ctx.drawimage(image, dx, dy, dwidth, dheight);
      剪切图像，并在画布上绘制被剪切的部分
      ctx.drawimage(image, sx, sy, swidth, sheight, dx, dy, dwidth, dheight);
     */
    // 绘制图像
    if (view) {
      ctx.drawImage(
        image,
        view.x,
        view.y,
        view.width,
        view.height,
        offset.x,
        offset.y,
        size.x,
        size.y
      )
    } else {
      ctx.drawImage(image, offset.x, offset.y, size.x, size.y)
    }
  }


  /* 计算边界盒子 */
  computeBoundsBox(updateParentBoundsBox = true) {
    this.bounds.clear()
    for (const x of [0, this.size.x]) for (const y of [0, this.size.y]) {
      const point = new Vector2(x, y).applyMatrix3(this.moMatrix)
      this.bounds.expand(point)
    }
    updateParentBoundsBox && this.parent?.computeBoundsBox()
  }

  /** 点位是否在图形中 */
  isPointInGraph(point: Vector2) {
    if (!this.isPointInBounds(point)) return false
    const local = point.clone().applyMatrix3(this.moMatrix.clone().invert())
    return local.x >= Math.min(0, this.size.x) && local.x <= Math.max(0, this.size.x) &&
      local.y >= Math.min(0, this.size.y) && local.y <= Math.max(0, this.size.y) ? this : false
  }

  toJSON() {
    const object = super.toJSON();
    object.offset = this.offset.toArray()
    object.size = this.size.toArray()
    object.src = this.style.src || this.src
    delete object.style.src
    if (this.view) object.view = JSON.parse(JSON.stringify(this.view))
    return object
  }
  clone() {
    const data = this.toJSON()
    data.uuid = generateUUID()
    return Img.one(data)
  }
  static one(data: IObject) {
    return new Img(data)
  }

  /** 显式解绑 Image 回调并释放解码资源，防止切图与撤销/重做累积泄漏。 */
  destroy() {
    if (this.image instanceof Image) {
      this.image.onload = null
      this.image.onerror = null
      this.image.removeAttribute?.('src')
    }
    super.destroy()
  }

}

Creator.register(Img)
