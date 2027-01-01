

import { Camera } from "../core/Camera";
import { EventDispatcher } from "../event/EventDispatcher";
import { Scene } from "../core/Scene";
import { Vector2 } from "../math/Vector2";
import { OrbitEvent } from "../event/OrbitEvent";
import type { Object2D } from "../objects/Object2D";
import { Bounds } from "../math";

/* 暂存数据类型 */
type Stage = {
  cameraZoom: number
  cameraPosition: Vector2
  panStart: Vector2
}

/* 配置项 */
type Option = {
  enableZoom?: boolean
  zoomSpeed?: number
  enablePan?: boolean
  panSpeed?: number
  /** 最小缩放值 */
  minZoom?: number
  /** 最大缩放值 */
  maxZoom?: number
}

export type FitPadding = number | {
  top: number
  right: number
  bottom: number
  left: number
}

const bounds = new Bounds()

/* 相机轨道控制 */
export class OrbitControler extends EventDispatcher {
  /** 相机 */
  camera: Camera
  scene: Scene
  /** 允许缩放 */
  enableZoom = true
  /** 缩放速度 */
  zoomSpeed = 3.0

  /** 允许位移 */
  enablePan = true
  /** 位移速度 */
  panSpeed = 1.0

  /** 是否正在拖拽中 */
  panning = false
  /** 最小缩放值 */
  minZoom = -Infinity
  /** 最大缩放值 */
  maxZoom = Infinity
  /** 是否以鼠标为中心缩放 */
  scaleForMouse = false
  //变换相机前的暂存数据
  stage: Stage = {
    cameraZoom: 1,
    cameraPosition: new Vector2(),
    panStart: new Vector2()
  }

  constructor(scene: Scene, option: Option = {}) {
    super()
    this.camera = scene.camera
    this.scene = scene
    this.setOption(option)
  }

  /* 设置属性 */
  setOption(option: Option) {
    Object.assign(this, option)
  }

  /* 缩放 */
  wheel = (event: WheelEvent) => {
    const { deltaY, clientX, clientY } = event
    const { enableZoom, camera, stage, scene } = this
    if (!enableZoom) return
    stage.cameraZoom = camera.zoom

    const origin = scene.getPageByClient(clientX, clientY)
    if (deltaY < 0) {
      this.zoomIn(origin, event)
    } else {
      this.zoomOut(origin, event)
    }
  }
  zoom(scale: number, origin?: Vector2, event?: WheelEvent) {
    const { enableZoom, camera, scene } = this
    if (!enableZoom || !Number.isFinite(scale) || scale <= 0 || camera.zoom <= 0) return
    const nextZoom = Math.max(this.minZoom, Math.min(this.maxZoom, camera.zoom * scale))
    if (!Number.isFinite(nextZoom) || nextZoom <= 0 || nextZoom === camera.zoom) return
    const appliedScale = nextZoom / camera.zoom
    camera.zoom = nextZoom
    if (!origin) {
      const { viewportWidth, viewportHeight } = scene.viewPort
      origin = new Vector2().set(viewportWidth / 2, viewportHeight / 2)
    }
    const P1 = new Vector2().addVectors(origin, camera.position)
    const P2 = P1.clone().multiplyScalar(appliedScale)
    camera.position.add(P2.sub(P1))
    // const type = scale > 1 ? 'in' : 'out'
    this.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('wheel', event))
  }
  zoomIn(origin?: Vector2, event?: WheelEvent) {
    const { camera, zoomSpeed } = this
    if (camera.zoom >= this.maxZoom) return
    const scale = Math.pow(0.95, zoomSpeed)
    this.zoom(1 / scale, origin, event)
  }
  zoomOut(origin?: Vector2, event?: WheelEvent) {
    const { camera, zoomSpeed } = this
    if (camera.zoom <= this.minZoom) return
    const scale = Math.pow(0.95, zoomSpeed)
    this.zoom(scale, origin, event)
  }
  zoomGraph(graph: Pick<Object2D, 'bounds'>[], padding: FitPadding = 0, fitLimit = this.maxZoom) {
    if (graph.length === 0) return
    const { camera, scene } = this
    // 计算图形的包围盒
    bounds.clear()
    graph.forEach(item => {
      bounds.include(item.bounds)
    })
    const { x, y, width, height } = bounds
    // 获取画布的宽高
    const { viewportWidth, viewportHeight } = scene.viewPort

    // 计算缩放比例，保持纵横比
    if (!Number.isFinite(x) || !Number.isFinite(y) || viewportWidth <= 0 || viewportHeight <= 0) return

    const isObjectPadding = typeof padding !== 'number'
    let top = 0
    let right = 0
    let bottom = 0
    let left = 0
    if (typeof padding === 'number') {
      const sym = Number.isFinite(padding) ? Math.max(0, padding) : 0
      top = right = bottom = left = sym
    } else {
      top = Number.isFinite(padding.top) ? Math.max(0, padding.top) : 0
      right = Number.isFinite(padding.right) ? Math.max(0, padding.right) : 0
      bottom = Number.isFinite(padding.bottom) ? Math.max(0, padding.bottom) : 0
      left = Number.isFinite(padding.left) ? Math.max(0, padding.left) : 0
    }

    // 极窄视口安全保底夹紧：防止四边遮挡累加后可用宽高 <= 0、除以零、产生负值或中心飞出画布
    const minW = isObjectPadding ? Math.min(80, Math.max(1, viewportWidth * 0.4)) : 1
    const minH = isObjectPadding ? Math.min(80, Math.max(1, viewportHeight * 0.4)) : 1
    const maxPadW = Math.max(0, viewportWidth - minW)
    const sumW = left + right
    if (sumW > maxPadW && sumW > 0) {
      const scaleW = maxPadW / sumW
      left *= scaleW
      right *= scaleW
    }
    const maxPadH = Math.max(0, viewportHeight - minH)
    const sumH = top + bottom
    if (sumH > maxPadH && sumH > 0) {
      const scaleH = maxPadH / sumH
      top *= scaleH
      bottom *= scaleH
    }

    const usableW = Math.max(minW, viewportWidth - left - right)
    const usableH = Math.max(minH, viewportHeight - top - bottom)
    const fitZoom = Math.min(
      width > 0 ? usableW / width : Infinity,
      height > 0 ? usableH / height : Infinity,
      fitLimit
    )
    const zoom = Math.max(
      this.minZoom,
      Math.min(this.maxZoom, Number.isFinite(fitZoom) ? fitZoom : camera.zoom)
    )
    if (!Number.isFinite(zoom) || zoom <= 0) return

    const P1 = new Vector2(x, y).multiplyScalar(zoom)
    const P2 = new Vector2(left + usableW / 2, top + usableH / 2)
    camera.zoom = zoom
    camera.position.copy(P1.sub(P2))

    this.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))

  }

  /* 鼠标按下 */
  pointerdown = (event: PointerEvent) => {
    const { clientX: cx, clientY: cy } = event
    const {
      enablePan,
      stage: { cameraPosition, panStart },
      camera: { position }
    } = this
    if (!enablePan) return
    this.panning = true
    cameraPosition.copy(position)
    panStart.set(cx, cy)
  }

  /* 鼠标抬起 */
  pointerup = () => {
    this.panning = false
  }

  /* 位移 */
  pointermove = (event: PointerEvent) => {
    const { clientX: cx, clientY: cy } = event
    const {
      enablePan,
      camera: { position },
      stage: {
        panStart: { x, y },
        cameraPosition
      },
      panning
    } = this
    if (!enablePan || !panning) return
    // 相机的变换方向和canvas的坐标方向相反的
    position.copy(cameraPosition.clone().add(new Vector2(x - cx, y - cy)))
    this.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('move',event))
  }
}
