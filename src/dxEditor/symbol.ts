import { Img, setSymbolPorts } from '@/dxCanvas'
import { checkImage } from '@/monitor/document'
import { loadSVG, toURL } from './utils'

export type SvgPoint = { x: number; y: number }

export type SvgSymbolData = {
  width: number
  height: number
  ellipseData: SvgPoint[]
  portSize: [number, number]
  sourceFile: string
  hoverFile: string
}

/** 2D affine matrix [a, b, c, d, e, f] matching SVG matrix(a, b, c, d, e, f). */
export type Mat2D = [number, number, number, number, number, number]

const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0]

function multiplyMat2D(m1: Mat2D, m2: Mat2D): Mat2D {
  const [a1, b1, c1, d1, e1, f1] = m1
  const [a2, b2, c2, d2, e2, f2] = m2
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ]
}

function applyMat2D(m: Mat2D, x: number, y: number): SvgPoint {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  }
}

export function parseSvgTransform(transform: string | null | undefined): Mat2D {
  if (!transform) return IDENTITY
  let result: Mat2D = IDENTITY
  const pattern = /([a-zA-Z]+)\s*\(([^)]*)\)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(transform)) !== null) {
    const fn = match[1]
    const args = match[2]
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number)
    if (args.some(value => !Number.isFinite(value))) continue
    let next: Mat2D | null = null
    switch (fn) {
      case 'matrix':
        if (args.length === 6) next = [args[0], args[1], args[2], args[3], args[4], args[5]]
        break
      case 'translate':
        if (args.length >= 1) next = [1, 0, 0, 1, args[0], args[1] ?? 0]
        break
      case 'scale':
        if (args.length >= 1) next = [args[0], 0, 0, args[1] ?? args[0], 0, 0]
        break
      case 'rotate':
        if (args.length >= 1) {
          const rad = (args[0] * Math.PI) / 180
          const cos = Math.cos(rad)
          const sin = Math.sin(rad)
          const rot: Mat2D = [cos, sin, -sin, cos, 0, 0]
          if (args.length >= 3) {
            const cx = args[1]
            const cy = args[2]
            next = multiplyMat2D(multiplyMat2D([1, 0, 0, 1, cx, cy], rot), [1, 0, 0, 1, -cx, -cy])
          } else {
            next = rot
          }
        }
        break
      case 'skewX':
        if (args.length >= 1) next = [1, 0, Math.tan((args[0] * Math.PI) / 180), 1, 0, 0]
        break
      case 'skewY':
        if (args.length >= 1) next = [1, Math.tan((args[0] * Math.PI) / 180), 0, 1, 0, 0]
        break
      default:
        break
    }
    if (next) result = multiplyMat2D(result, next)
  }
  return result
}

type SvgElementLike = {
  getAttribute?: (name: string) => string | null
  setAttribute?: (name: string, value: string) => void
  parentElement?: SvgElementLike | null
  parentNode?: SvgElementLike | null
}

function getCumulativeTransform(element: SvgElementLike, stopAt: SvgElementLike): Mat2D {
  const chain: string[] = []
  let current: SvgElementLike | null | undefined = element
  while (current && current !== stopAt) {
    const transform = typeof current.getAttribute === 'function' ? current.getAttribute('transform') : null
    if (transform) chain.push(transform)
    current = current.parentElement ?? current.parentNode
  }
  let matrix: Mat2D = IDENTITY
  for (let i = chain.length - 1; i >= 0; i--) {
    matrix = multiplyMat2D(matrix, parseSvgTransform(chain[i]))
  }
  return matrix
}

function parsePositiveNumber(value: string | null | undefined): number | null {
  if (!value) return null
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function parseViewBox(value: string | null | undefined): [number, number, number, number] | null {
  if (!value) return null
  const parts = value.trim().split(/[\s,]+/).filter(Boolean).map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isFinite(n))) return null
  if (parts[2] <= 0 || parts[3] <= 0) return null
  return [parts[0], parts[1], parts[2], parts[3]]
}

function mapViewBoxPoint(
  point: SvgPoint,
  viewBox: [number, number, number, number] | null,
  width: number,
  height: number,
  preserveAspectRatio: string | null | undefined
): SvgPoint {
  if (!viewBox) return point
  const [minX, minY, vbW, vbH] = viewBox
  const sx = width / vbW
  const sy = height / vbH
  const par = (preserveAspectRatio || 'xMidYMid meet').trim()
  if (par === 'none') {
    return { x: (point.x - minX) * sx, y: (point.y - minY) * sy }
  }
  const tokens = par.split(/\s+/)
  const align = tokens[0] || 'xMidYMid'
  const meetOrSlice = tokens[1] === 'slice' ? 'slice' : 'meet'
  const scale = meetOrSlice === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy)
  const extraX = width - vbW * scale
  const extraY = height - vbH * scale
  let offsetX = extraX / 2
  if (align.startsWith('xMin')) offsetX = 0
  else if (align.startsWith('xMax')) offsetX = extraX
  let offsetY = extraY / 2
  if (align.endsWith('YMin')) offsetY = 0
  else if (align.endsWith('YMax')) offsetY = extraY
  return {
    x: (point.x - minX) * scale + offsetX,
    y: (point.y - minY) * scale + offsetY,
  }
}

function buildHoverSvg(sourceFile: string): string {
  let updateFile = sourceFile
  if (/stroke="#A00100"/i.test(updateFile)) {
    updateFile = updateFile.replace(/stroke="#A00100"/gi, 'stroke="#ff0000"')
  }
  if (/fill="#A00100"/i.test(updateFile)) {
    updateFile = updateFile.replace(/fill="#A00100"/gi, 'fill="#ff0000"')
  }
  if (/fill="none"/i.test(updateFile)) {
    updateFile = updateFile.replace(/fill="none"/gi, 'fill="#4f4f4f4d"')
  }
  return updateFile
}

export function extractSvgSymbolData(svgDocument: Document): SvgSymbolData {
  const svgs = svgDocument.querySelectorAll('svg')
  const svg = (svgs && svgs[0]) as SvgElementLike | undefined
  if (!svg || typeof svg.getAttribute !== 'function') {
    throw new Error('SVG 缺少根节点')
  }
  const viewBox = parseViewBox(svg.getAttribute('viewBox'))
  const width = parsePositiveNumber(svg.getAttribute('width')) ?? viewBox?.[2] ?? 70
  const height = parsePositiveNumber(svg.getAttribute('height')) ?? viewBox?.[3] ?? 50
  const preserveAspectRatio = svg.getAttribute('preserveAspectRatio')

  const circles = svgDocument.querySelectorAll('ellipse[fill="#4F4F4F"], ellipse[fill="#4f4f4f"]')
  const ellipseData: SvgPoint[] = []
  circles.forEach((raw) => {
    const circle = raw as unknown as SvgElementLike
    circle.setAttribute?.('fillOpacity', '0')
    circle.setAttribute?.('fill', 'none')
    const cx = Number.parseFloat(circle.getAttribute?.('cx') || '0')
    const cy = Number.parseFloat(circle.getAttribute?.('cy') || '0')
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return
    const matrix = getCumulativeTransform(circle, svg)
    const userPoint = applyMat2D(matrix, cx, cy)
    const localPoint = mapViewBoxPoint(userPoint, viewBox, width, height, preserveAspectRatio)
    if (Number.isFinite(localPoint.x) && Number.isFinite(localPoint.y)) {
      ellipseData.push(localPoint)
    }
  })

  const serializer = new XMLSerializer()
  const sourceFile = serializer.serializeToString(svgDocument)
  const hoverFile = buildHoverSvg(sourceFile)
  return {
    width,
    height,
    ellipseData,
    portSize: [width, height],
    sourceFile,
    hoverFile,
  }
}

export async function createSymbol(src: string, name?: string): Promise<Img> {
  const svgDocument = await loadSVG(src)
  const { width, height, ellipseData, portSize, sourceFile, hoverFile } = extractSvgSymbolData(svgDocument)
  const defaultSrc = toURL(sourceFile, 'svg')
  const hoverSrc = toURL(hoverFile, 'svg')
  checkImage(defaultSrc)
  if (hoverSrc !== defaultSrc) checkImage(hoverSrc)
  const img = new Img({
    name: name?.trim() || '图片',
    src: defaultSrc,
    size: [width, height],
    style: {
      src: defaultSrc,
    },
    hoverStyle: {
      src: hoverSrc,
    },
    selectStyle: {
      src: hoverSrc,
    },
    userData: {
      portSize,
    },
  })
  return setSymbolPorts(img, ellipseData)
}
