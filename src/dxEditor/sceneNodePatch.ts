import { clonePlainValue } from '#core/doc/valueUtils'
import {
  Box, Creator, Ellipse, Group, Img, Line, Rect, Text, VectorPath,
  type IObject, type Object2D
} from '@dx/canvas'
import type { ClipSpec, FillRule, PathLabelSpec } from '@dx/canvas/schema'

export interface PatchNodeOptions {
  readonly editingTextUuid?: string
}

/** 按纯数据记录创建隔离引用的 dxCanvas Object2D 实例 */
export function instantiateNode(record: IObject): Object2D {
  const ctor = Creator.get(record.tag) as unknown as { one(data: IObject): Object2D }
  return ctor.one(clonePlainValue(record))
}

/**
 * 将单条 ObjectUpdatePatch 的增量字段精准应用到存活的 dxCanvas Object2D 实例上。
 * 仅触碰实际变更的属性并触发必要的包围盒/空间索引脏标记，绝不扫描或重建其他图元。
 */
export function applyChangesToCanvasNode(
  node: Object2D,
  record: IObject,
  changes: Readonly<Record<string, unknown>>,
  options?: PatchNodeOptions
): void {
  let boundsDirty = false

  if ('position' in changes) {
    const pos = Array.isArray(record.position) ? record.position : [0, 0]
    node.position.set(Number(pos[0]) || 0, Number(pos[1]) || 0)
    boundsDirty = true
  }

  if ('scale' in changes) {
    const sc = Array.isArray(record.scale) ? record.scale : [1, 1]
    node.scale.set(
      typeof sc[0] === 'number' ? sc[0] : 1,
      typeof sc[1] === 'number' ? sc[1] : 1
    )
    boundsDirty = true
  }

  if ('rotate' in changes) {
    node.rotate = typeof record.rotate === 'number' ? record.rotate : 0
    boundsDirty = true
  }

  if ('name' in changes) {
    node.name = typeof record.name === 'string' ? record.name : ''
  }

  if ('index' in changes) {
    node.index = typeof record.index === 'number' ? record.index : 0
    node.getScene()?._markSpatialStructureDirty?.()
  }

  if ('visible' in changes) {
    if (options?.editingTextUuid && node.uuid === options.editingTextUuid) {
      node.visible = false
    } else {
      node.visible = record.visible !== false
    }
  }

  if ('locked' in changes) {
    node.locked = Boolean(record.locked)
  }

  if ('hittable' in changes) {
    node.hittable = record.hittable !== false
  }

  if ('editable' in changes) {
    node.editable = record.editable !== false
  }

  if ('enableCamera' in changes) {
    node.enableCamera = record.enableCamera !== false
    boundsDirty = true
  }

  if ('enableBoundsBoxOptimize' in changes) {
    node.enableBoundsBoxOptimize = record.enableBoundsBoxOptimize !== false
  }

  if ('style' in changes) {
    const nextStyle = clonePlainValue((record.style ?? {}) as Record<string, unknown>)
    if (node instanceof Text) {
      node.setOption({ style: nextStyle })
    } else {
      node.style = nextStyle
      node.updateStateStyle()
      node.markBoundsDirty()
    }
    boundsDirty = true
  }

  if ('hoverStyle' in changes) {
    node.hoverStyle = clonePlainValue((record.hoverStyle ?? {}) as Record<string, unknown>)
    if (node instanceof Img && node.state === 'hoverEnter') {
      node.showTransientSrc(node.hoverStyle.src || node.src)
    }
  }

  if ('selectStyle' in changes) {
    node.selectStyle = clonePlainValue((record.selectStyle ?? {}) as Record<string, unknown>)
    if (node instanceof Img && node.state === 'select') {
      node.showTransientSrc(node.selectStyle.src || node.src)
    }
  }

  if ('userData' in changes) {
    const nextUd = clonePlainValue((record.userData ?? {}) as Record<string, unknown>)
    delete nextUd._points
    delete nextUd._movePoints
    if (node instanceof Line) {
      node.userData = nextUd
      node.markBoundsDirty()
    } else {
      node.userData = nextUd
      if (node instanceof Rect) node.markBoundsDirty()
    }
    boundsDirty = true
  }

  if (node instanceof Img) {
    if ('offset' in changes) {
      const off = Array.isArray(record.offset) ? record.offset : [0, 0]
      node.offset.set(Number(off[0]) || 0, Number(off[1]) || 0)
      boundsDirty = true
    }
    if ('size' in changes) {
      const sz = Array.isArray(record.size) ? record.size : [300, 150]
      node.size.set(
        typeof sz[0] === 'number' ? sz[0] : 300,
        typeof sz[1] === 'number' ? sz[1] : 150
      )
      boundsDirty = true
    }
    if ('src' in changes) {
      const nextSrc = typeof record.src === 'string' ? record.src : ''
      node.setDesignSrc(nextSrc)
      if (node.state === 'hoverEnter' && node.hoverStyle?.src) {
        node.showTransientSrc(node.hoverStyle.src)
      } else if (node.state === 'select' && node.selectStyle?.src) {
        node.showTransientSrc(node.selectStyle.src)
      }
    }
    if ('view' in changes) {
      node.view = record.view ? clonePlainValue(record.view) : undefined
    }
  } else if (node instanceof Line) {
    if ('points' in changes) {
      const pts: [number, number][] = Array.isArray(record.points)
        ? record.points.map((p: [number, number]) => [Number(p[0]), Number(p[1])])
        : []
      if (node.getJumpArcs().length > 0) node.setJumpArcs(undefined)
      node.setPoints(pts)
      boundsDirty = false
    }
    if ('pickingBuffer' in changes && typeof record.pickingBuffer === 'number') {
      node.pickingBuffer = record.pickingBuffer
      boundsDirty = true
    }
    if ('pathLabel' in changes) {
      node.pathLabel = record.pathLabel ? clonePlainValue(record.pathLabel as PathLabelSpec) : undefined
      boundsDirty = true
    }
  } else if (node instanceof VectorPath) {
    if ('d' in changes) {
      node.d = typeof record.d === 'string' ? record.d : ''
      boundsDirty = true
    }
    if ('fillRule' in changes) {
      node.fillRule = (record.fillRule as FillRule | undefined)
    }
    if ('pathLabel' in changes) {
      node.pathLabel = record.pathLabel ? clonePlainValue(record.pathLabel as PathLabelSpec) : undefined
      boundsDirty = true
    }
    if ('pickingBuffer' in changes && typeof record.pickingBuffer === 'number') {
      node.pickingBuffer = record.pickingBuffer
      boundsDirty = true
    }
  } else if (node instanceof Rect) {
    if ('width' in changes) {
      node.width = typeof record.width === 'number' ? record.width : 0
      boundsDirty = true
    }
    if ('height' in changes) {
      node.height = typeof record.height === 'number' ? record.height : 0
      boundsDirty = true
    }
  } else if (node instanceof Ellipse) {
    if ('width' in changes) {
      node.width = typeof record.width === 'number' ? record.width : 0
      boundsDirty = true
    }
    if ('height' in changes) {
      node.height = typeof record.height === 'number' ? record.height : 0
      boundsDirty = true
    }
    if ('innerRadius' in changes) {
      node.innerRadius = typeof record.innerRadius === 'number' ? record.innerRadius : 0
      boundsDirty = true
    }
    if ('startAngle' in changes) {
      node.startAngle = typeof record.startAngle === 'number' ? record.startAngle : 0
      boundsDirty = true
    }
    if ('endAngle' in changes) {
      node.endAngle = typeof record.endAngle === 'number' ? record.endAngle : 360
      boundsDirty = true
    }
  } else if (node instanceof Text) {
    if ('offset' in changes) {
      const off = Array.isArray(record.offset) ? record.offset : [0, 0]
      node.offset.set(Number(off[0]) || 0, Number(off[1]) || 0)
      boundsDirty = true
    }
    if ('maxWidth' in changes) {
      node.maxWidth = typeof record.maxWidth === 'number' ? record.maxWidth : undefined
      boundsDirty = true
    }
    if ('text' in changes) {
      node.setText(typeof record.text === 'string' ? record.text : '')
      boundsDirty = false
    }
  }

  if (node instanceof Group) {
    if ('hitChildren' in changes) {
      node.hitChildren = record.hitChildren !== false
    }
    if ('clipShape' in changes) {
      node.clipShape = record.clipShape ? clonePlainValue(record.clipShape as ClipSpec) : undefined
      boundsDirty = true
    }
    if (node instanceof Box) {
      if ('padding' in changes) {
        node.padding = Array.isArray(record.padding)
          ? [Number(record.padding[0]) || 0, Number(record.padding[1]) || 0]
          : [0, 0]
        boundsDirty = true
      }
      if ('cornerRadius' in changes) {
        node.cornerRadius = typeof record.cornerRadius === 'number' ? record.cornerRadius : 0
        boundsDirty = true
      }
    }
  }

  if (boundsDirty) {
    node.computeBoundsBox(true)
  }
}
