import { EventDispatcher } from "../event/EventDispatcher";
import { Scene } from "../core/Scene";
import { generateUUID } from "../math/MathUtils";
import { Matrix3 } from "../math/Matrix3";
import { Vector2 } from "../math/Vector2";
import { Group } from "./Group";
import { Bounds } from "../math";
import { crtPath } from "./ObjectUtils";
import { BasicStyle, BasicStyleType, StandStyleType } from "../style";


export type Object2DType = {
  position?: [number, number]
  rotate?: number
  scale?: [number, number]
  visible?: boolean
  locked?: boolean
  index?: number
  name?: string
  parent?: Scene | Group | undefined
  enableCamera?: boolean
  userData?: { [key: string]: any }
  hitBounds?: boolean
  hittable?: boolean
  editable?: boolean
  style?: BasicStyleType
  hoverStyle?: BasicStyleType
  selectStyle?: BasicStyleType
  state?: string
  [key: string]: any
}

export interface IObject {
  [key: string]: any;
}

function cloneJsonValue(val: unknown): unknown {
  if (val === null || typeof val === 'boolean' || typeof val === 'string') return val
  if (typeof val === 'number') return Number.isFinite(val) ? (val === 0 ? 0 : val) : null
  if (typeof val !== 'object') return undefined
  if (typeof (val as { toJSON?: unknown }).toJSON === 'function') {
    return cloneJsonValue((val as { toJSON: () => unknown }).toJSON())
  }
  if (Array.isArray(val)) {
    const out = new Array<unknown>(val.length)
    for (let i = 0; i < val.length; i++) {
      const item = cloneJsonValue(val[i])
      out[i] = item === undefined ? null : item
    }
    return out
  }
  return cloneJsonObject(val as Record<string, unknown>)
}

/** 等价于 JSON.parse(JSON.stringify(obj)) 的零序列化纯对象深克隆（自动剥离 undefined 键与函数，非有限数转 null） */
export function cloneJsonObject<T extends Record<string, unknown>>(obj: T): T {
  if (!obj || typeof obj !== 'object') return {} as T
  const keys = Object.keys(obj)
  if (keys.length === 0) return {} as T
  const out: Record<string, unknown> = {}
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    const cloned = cloneJsonValue(obj[key])
    if (cloned !== undefined) {
      if (key === '__proto__') {
        Object.defineProperty(out, '__proto__', {
          value: cloned,
          enumerable: true,
          writable: true,
          configurable: true
        })
      } else {
        out[key] = cloned
      }
    }
  }
  return out as T
}

function computeSingleVisualOverflowPad(node: Object2D, shadowWorldScale: number): number {
  const st = node.style as (BasicStyleType & StandStyleType) | undefined
  const ov = (
    node.state === 'hoverEnter'
      ? node.hoverStyle
      : node.state === 'select'
        ? node.selectStyle
        : undefined
  ) as (BasicStyleType & StandStyleType) | undefined
  const lw = Number(ov?.lineWidth ?? st?.lineWidth) || 0
  const sb = Number(ov?.shadowBlur ?? st?.shadowBlur) || 0
  const sox = Math.abs(Number(ov?.shadowOffsetX ?? st?.shadowOffsetX) || 0)
  const soy = Math.abs(Number(ov?.shadowOffsetY ?? st?.shadowOffsetY) || 0)
  if (lw <= 0 && sb <= 0 && sox <= 0 && soy <= 0) return 0

  let sx = Math.abs(node.scale.x)
  let sy = Math.abs(node.scale.y)
  let p = node.parent
  while (p && p.tag !== 'Scene') {
    sx *= Math.abs(p.scale.x)
    sy *= Math.abs(p.scale.y)
    p = p.parent
  }
  const maxScale = sx > sy ? sx : sy
  const strokePad = lw > 0 ? lw * 0.5 * maxScale : 0
  const shadowPad = (sb > 0 || sox > 0 || soy > 0 ? sb + (sox > soy ? sox : soy) : 0) * shadowWorldScale
  return strokePad + shadowPad
}

function computeVisualOverflowPad(node: Object2D, shadowWorldScale: number): number {
  let maxPad = computeSingleVisualOverflowPad(node, shadowWorldScale)
  const children = (node as unknown as { children?: Object2D[] }).children
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if (!child.visible) continue
      const childPad = computeVisualOverflowPad(child, shadowWorldScale)
      if (childPad > maxPad) maxPad = childPad
    }
  }
  return maxPad
}


abstract class Object2D extends EventDispatcher {
  /** 自定义属性 */
  [key: string]: any
  /** 位置 */
  position = new Vector2()
  /** 旋转 */
  rotate = 0
  /** 缩放 */
  scale = new Vector2(1, 1)
  /** 可见性 */
  visible = true
  /** 是否锁住 */
  locked = false
  /** 渲染顺序 */
  index = 0
  /** 名称 */
  abstract name: string
  // 边界盒子
  bounds = new Bounds()
  /** 是否进行包围盒判断 */
  hitBounds = true
  /** 元素是否响应交互事件，默认为 true */
  hittable = true
  /** editable 元素才能被编辑 */
  editable = true
  /** 父级 */
  parent: Scene | Group | undefined
  /** 是否受相机影响 */
  enableCamera = true
  /** 是否会判断包围盒是否在视口内 */
  enableBoundsBoxOptimize = true
  /** UUID */
  uuid = generateUUID()
  /** 自定义数据 */
  userData: { [key: string]: any } = {}
  /** 状态 */
  state = 'none'
  /** 默认样式 */
  style: BasicStyleType = {}
  /** 鼠标hover样式 */
  hoverStyle: BasicStyleType = {}
  /** 鼠标选中样式 */
  selectStyle: BasicStyleType = {}
  /** 样式 */
  _style = new BasicStyle()
  /** 类型 */
  public get tag() { return 'Object2D' }
  /** 外编辑类型 */
  public get editOuter() { return 'EditTool' }
  /** 内编辑类型 */
  public get editInner() { return 'EditTool' }
  static setEditOuter(_toolName: string): void { }
  static setEditInner(_toolName: string): void { }


  /* 本地模型矩阵 */
  get matrix(): Matrix3 {
    const { position, rotate, scale } = this
    return new Matrix3()
      .scale(scale.x, scale.y)
      .rotate(rotate)
      .translate(position.x, position.y)
  }

  /* 世界模型矩阵 */
  get worldMatrix(): Matrix3 {
    const { parent, matrix } = this
    if (parent) {
      return parent.worldMatrix.multiply(matrix)
    } else {
      return matrix
    }
  }

  /* pvm 投影视图模型矩阵 */
  get pvmMatrix(): Matrix3 {
    const scene = this.getScene()
    if (scene) {
      const { camera } = scene
      return new Matrix3().multiplyMatrices(camera.pvMatrix, this.worldMatrix)
    } else {
      return this.worldMatrix
    }
  }

  /* 总缩放量 */
  get worldScale(): Vector2 {
    const { scale, parent } = this
    if (parent && parent instanceof Object2D) {
      return scale.clone().multiply(parent.worldScale)
    } else {
      return scale
    }
  }
  get isEnableCamera() {
    const { parent } = this
    if (!this.enableCamera) return false
    if (!parent?.isEnableCamera) return false
    return this.enableCamera
  }

  get isHitBounds() {
    const { parent } = this
    if (!this.hitBounds || !this.enableBoundsBoxOptimize) return false
    if (!parent?.isHitBounds) return false
    return this.enableCamera
  }

  /* 设置属性 */
  setOption(attr: Object2DType) {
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
  /** 应用样式 */
  applyStyle(ctx: CanvasRenderingContext2D): this['_style'] {
    const { style, hoverStyle, selectStyle, state, _style } = this
    _style.setOption(style)
    // Hover and selection affect only this draw, never the measured design style.
    const override = state === 'hoverEnter' ? hoverStyle : state === 'select' ? selectStyle : undefined
    const paint = override && Object.keys(override).length ? Object.assign(Object.create(_style), override) : _style
    paint.apply(ctx)
    return paint
  }

  /* 先变换(缩放+旋转)后位移 */
  transform(ctx: CanvasRenderingContext2D) {
    const { position, rotate, scale } = this
    // translate/rotate/scale执行顺序，从后往前执行
    ctx.translate(position.x, position.y)
    ctx.rotate(rotate)
    ctx.scale(scale.x, scale.y)
  }

  /* 从父级中删除自身 */
  remove() {
    const { parent } = this
    if (parent) parent.remove(this)
  }


  /* 获取场景 */
  getScene(): Scene | null {
    if (this.tag === 'Scene') {
      return this as unknown as Scene
    } else if (this.parent) {
      return this.parent.getScene()
    } else {
      return null
    }
  }

  /* 基于矩阵变换 */
	transformByMatrix(ctx: CanvasRenderingContext2D, matrix: Matrix3) {
		const { position, rotate, scale } = matrix.decompose()
		ctx.translate(position.x, position.y)
		ctx.rotate(rotate)
		ctx.scale(scale.x, scale.y)
    return this
	}

	/* 将矩阵分解到当期对象的position, rotate, scale中 */
	decomposeModelMatrix(m: Matrix3) {
		m.decompose(this)
    return this
	}

  /* 绘图 */
  draw(ctx: CanvasRenderingContext2D) {
    if (!this.visible) return
    if (this.isEnableCamera && this.isHitBounds) {
      const scene = this.getScene()
      if (!scene) return
      // 判断是否在视口剔除盒内（计入自身与子树描边半线宽、阴影偏移/模糊半径，0 堆内存分配）
      const cull = scene.cullBounds ?? scene.bounds
      const b = this.bounds
      if (
        b.max.x < cull.min.x ||
        b.min.x > cull.max.x ||
        b.max.y < cull.min.y ||
        b.min.y > cull.max.y
      ) {
        const absZoom = Math.abs(scene.camera.zoom)
        const shadowWorldScale = absZoom > 0 && absZoom < 1 ? 1 / absZoom : 1
        const pad = computeVisualOverflowPad(this, shadowWorldScale)
        if (
          b.max.x + pad < cull.min.x ||
          b.min.x - pad > cull.max.x ||
          b.max.y + pad < cull.min.y ||
          b.min.y - pad > cull.max.y
        ) {
          return
        }
      }
    }
    ctx.save()
    /*  矩阵变换 */
    // this.transformByMatrix(ctx,this.worldMatrix)
    this.transform(ctx)
    /* 绘制图形 */
    this.drawShape(ctx)
    ctx.restore()
  }
  /* 绘制图像边界 */
  crtPath(ctx: CanvasRenderingContext2D, _matrix = this.pvmMatrix) {
    // this.computeBoundsBox()
    const {
      bounds: {
        min: { x: x0, y: y0 },
        max: { x: x1, y: y1 },
      },
    } = this
    crtPath(ctx, [x0, y0, x1, y0, x1, y1, x0, y1])
  }
  /** 点位是否在包围盒 */
  isPointInBounds({ x, y }: Vector2) {
    const {
      bounds: {
        min: { x: minX, y: minY },
        max: { x: maxX, y: maxY },
      },
    } = this
    return x >= minX && x <= maxX && y >= minY && y <= maxY
  }

  /* 绘制图形-接口 */
  abstract drawShape(ctx: CanvasRenderingContext2D): void

  /** 计算包围盒 */
  public computeBoundsBox(_updateParentBoundsBox?: boolean) { }
  /** 数据转换 */
  toJSON() {
    const object: IObject = {};
    object.position = this.position.toArray()
    object.scale = this.scale.toArray()
    object.rotate = this.rotate
    object.tag = this.tag
    object.name = this.name
    object.index = this.index
    object.uuid = this.uuid
    // object.state = this.state
    object.userData = cloneJsonObject(this.userData)
    object.style = cloneJsonObject(this.style as Record<string, unknown>)
    object.hoverStyle = cloneJsonObject(this.hoverStyle as Record<string, unknown>)
    object.selectStyle = cloneJsonObject(this.selectStyle as Record<string, unknown>)
    if (!this.visible) object.visible = this.visible
    if (this.locked) object.locked = this.locked
    if (!this.enableCamera) object.enableCamera = this.enableCamera
    if (!this.hittable) object.hittable = this.hittable
    if (!this.editable) object.editable = this.editable
    if (!this.enableBoundsBoxOptimize) object.enableBoundsBoxOptimize = this.enableBoundsBoxOptimize
    return object
  }

  destroy() {
    // 移除所有事件监听器
    this.removeAllListeners()
    // 从父级中移除
    const parent = this.parent;
    if (parent) {
      parent.remove(this);
    }

    // 将对象置为 null，方便垃圾回收
    this.parent = undefined;
    // 其他属性也根据需要置为 null
  }
}

export { Object2D }
