import { arcToCubicCommands } from './pathArc'
import { hasIllegalPathControlChar, SvgPathScanner } from './pathScanner'
import {
  utf8ByteCount,
  VECTOR_LIMITS,
  type NormalizedPathCommand,
  type PathParseResult
} from './vectorSchema'

const ALLOWED_CMD_SET = new Set([
  'M', 'm', 'L', 'l', 'H', 'h', 'V', 'v',
  'C', 'c', 'Q', 'q', 'A', 'a', 'Z', 'z'
])

function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return '0'
  const r = Math.abs(v) < 1e-6 ? 0 : Math.round(v * 1000) / 1000
  return Object.is(r, -0) ? '0' : String(r)
}

/** 将归一化三次贝塞尔路径序列格式化为紧凑标准 SVG d 字符串（仅含 M L C Z） */
export function formatNormalizedPathD(commands: readonly NormalizedPathCommand[]): string {
  const parts: string[] = []
  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i]
    switch (cmd.op) {
      case 'M':
        parts.push(`M${fmtNum(cmd.x)} ${fmtNum(cmd.y)}`)
        break
      case 'L':
        parts.push(`L${fmtNum(cmd.x)} ${fmtNum(cmd.y)}`)
        break
      case 'C':
        parts.push(
          `C${fmtNum(cmd.x1)} ${fmtNum(cmd.y1)} ${fmtNum(cmd.x2)} ${fmtNum(cmd.y2)} ${fmtNum(cmd.x)} ${fmtNum(cmd.y)}`
        )
        break
      case 'Z':
        parts.push('Z')
        break
    }
  }
  return parts.join(' ')
}

/**
 * 受控 SVG 路径 d 解析器（零 DOM、零副作用）：
 * - 仅允许 M m L l H h V v C c Q q A a Z z；
 * - UTF-8 字节长度 <= 16,384 B，展开前/后段数均 <= 1,024；
 * - 完整支持 A 指令紧贴标志位（如 A10 10 0 0120 20）并统一展开为纯 M / L / C / Z。
 */
export function parseSvgPathD(d: unknown): PathParseResult {
  if (typeof d !== 'string') {
    return { ok: false, code: 'EMPTY_PATH', message: 'SVG 路径 d 必须为字符串' }
  }
  if (utf8ByteCount(d) > VECTOR_LIMITS.maxPathDBytes) {
    return {
      ok: false,
      code: 'PATH_TOO_LARGE',
      message: `SVG 路径 d 超过 ${VECTOR_LIMITS.maxPathDBytes} 字节上限`
    }
  }
  if (hasIllegalPathControlChar(d)) {
    return { ok: false, code: 'CONTROL_CHAR', message: 'SVG 路径 d 包含非法控制字符' }
  }

  const scanner = new SvgPathScanner(d)
  if (scanner.eof()) {
    return { ok: false, code: 'EMPTY_PATH', message: 'SVG 路径 d 不能为空' }
  }

  const firstCmd = scanner.peekCommand()
  if (firstCmd !== 'M' && firstCmd !== 'm') {
    return { ok: false, code: 'INVALID_COMMAND', message: 'SVG 路径必须以 M 或 m 指令开头' }
  }

  const commands: NormalizedPathCommand[] = []
  let rawSegments = 0
  let curX = 0
  let curY = 0
  let startX = 0
  let startY = 0

  const readN = (count: number, buf: number[]): boolean => {
    for (let i = 0; i < count; i++) {
      const v = scanner.readNumber()
      if (v === null) return false
      buf[i] = v
    }
    return true
  }
  const okCoord = (v: number): boolean => Number.isFinite(v) && Math.abs(v) <= VECTOR_LIMITS.maxCoordAbs
  const numBuf = [0, 0, 0, 0, 0, 0]

  while (!scanner.eof()) {
    const cmd = scanner.peekCommand()
    if (!cmd || !ALLOWED_CMD_SET.has(cmd)) {
      return { ok: false, code: 'INVALID_COMMAND', message: 'SVG 路径包含不支持的指令或字符' }
    }
    scanner.pos++

    if (cmd === 'Z' || cmd === 'z') {
      if (++rawSegments > VECTOR_LIMITS.maxPathSegments) {
        return { ok: false, code: 'TOO_MANY_SEGMENTS', message: 'SVG 路径段数超过 1024 上限' }
      }
      commands.push({ op: 'Z' })
      if (commands.length > VECTOR_LIMITS.maxPathSegments) {
        return { ok: false, code: 'TOO_MANY_SEGMENTS', message: 'SVG 路径展开后段数超过 1024 上限' }
      }
      curX = startX
      curY = startY
      continue
    }

    let activeCmd = cmd
    let tupleCount = 0
    do {
      if (++rawSegments > VECTOR_LIMITS.maxPathSegments) {
        return { ok: false, code: 'TOO_MANY_SEGMENTS', message: 'SVG 路径段数超过 1024 上限' }
      }
      const rel = activeCmd >= 'a' && activeCmd <= 'z'
      const upper = activeCmd.toUpperCase()

      if (upper === 'M') {
        if (!readN(2, numBuf)) return { ok: false, code: 'INVALID_NUMBER', message: 'M 指令坐标无效' }
        const nx = (rel ? curX : 0) + numBuf[0]
        const ny = (rel ? curY : 0) + numBuf[1]
        if (!okCoord(nx) || !okCoord(ny)) {
          return { ok: false, code: 'INVALID_NUMBER', message: 'M 指令累加坐标超出上限' }
        }
        commands.push({ op: 'M', x: nx, y: ny })
        curX = startX = nx
        curY = startY = ny
        activeCmd = rel ? 'l' : 'L'
      } else if (upper === 'L') {
        if (!readN(2, numBuf)) return { ok: false, code: 'INVALID_NUMBER', message: 'L 指令坐标无效' }
        curX = (rel ? curX : 0) + numBuf[0]
        curY = (rel ? curY : 0) + numBuf[1]
        if (!okCoord(curX) || !okCoord(curY)) {
          return { ok: false, code: 'INVALID_NUMBER', message: 'L 指令累加坐标超出上限' }
        }
        commands.push({ op: 'L', x: curX, y: curY })
      } else if (upper === 'H') {
        if (!readN(1, numBuf)) return { ok: false, code: 'INVALID_NUMBER', message: 'H 指令坐标无效' }
        curX = (rel ? curX : 0) + numBuf[0]
        if (!okCoord(curX)) {
          return { ok: false, code: 'INVALID_NUMBER', message: 'H 指令累加坐标超出上限' }
        }
        commands.push({ op: 'L', x: curX, y: curY })
      } else if (upper === 'V') {
        if (!readN(1, numBuf)) return { ok: false, code: 'INVALID_NUMBER', message: 'V 指令坐标无效' }
        curY = (rel ? curY : 0) + numBuf[0]
        if (!okCoord(curY)) {
          return { ok: false, code: 'INVALID_NUMBER', message: 'V 指令累加坐标超出上限' }
        }
        commands.push({ op: 'L', x: curX, y: curY })
      } else if (upper === 'C') {
        if (!readN(6, numBuf)) return { ok: false, code: 'INVALID_NUMBER', message: 'C 指令控制点无效' }
        const ox = rel ? curX : 0, oy = rel ? curY : 0
        const x1 = ox + numBuf[0], y1 = oy + numBuf[1]
        const x2 = ox + numBuf[2], y2 = oy + numBuf[3]
        const nx = ox + numBuf[4], ny = oy + numBuf[5]
        if (!okCoord(x1) || !okCoord(y1) || !okCoord(x2) || !okCoord(y2) || !okCoord(nx) || !okCoord(ny)) {
          return { ok: false, code: 'INVALID_NUMBER', message: 'C 指令累加坐标超出上限' }
        }
        commands.push({ op: 'C', x1, y1, x2, y2, x: nx, y: ny })
        curX = nx
        curY = ny
      } else if (upper === 'Q') {
        if (!readN(4, numBuf)) return { ok: false, code: 'INVALID_NUMBER', message: 'Q 指令控制点无效' }
        const ox = rel ? curX : 0, oy = rel ? curY : 0
        const qx = ox + numBuf[0], qy = oy + numBuf[1]
        const nx = ox + numBuf[2], ny = oy + numBuf[3]
        if (!okCoord(qx) || !okCoord(qy) || !okCoord(nx) || !okCoord(ny)) {
          return { ok: false, code: 'INVALID_NUMBER', message: 'Q 指令累加坐标超出上限' }
        }
        commands.push({
          op: 'C',
          x1: curX + (2 / 3) * (qx - curX),
          y1: curY + (2 / 3) * (qy - curY),
          x2: nx + (2 / 3) * (qx - nx),
          y2: ny + (2 / 3) * (qy - ny),
          x: nx,
          y: ny
        })
        curX = nx
        curY = ny
      } else if (upper === 'A') {
        if (!readN(3, numBuf)) return { ok: false, code: 'INVALID_NUMBER', message: 'A 指令半径或旋转角无效' }
        const largeArc = scanner.readFlag()
        const sweep = scanner.readFlag()
        if (largeArc === null || sweep === null) {
          return { ok: false, code: 'INVALID_FLAG', message: 'A 指令标志位必须为 0 或 1' }
        }
        const ex = scanner.readNumber()
        const ey = scanner.readNumber()
        if (ex === null || ey === null) return { ok: false, code: 'INVALID_NUMBER', message: 'A 指令终点坐标无效' }
        const nx = (rel ? curX : 0) + ex, ny = (rel ? curY : 0) + ey
        if (!okCoord(nx) || !okCoord(ny)) {
          return { ok: false, code: 'INVALID_NUMBER', message: 'A 指令终点坐标超出上限' }
        }
        arcToCubicCommands(curX, curY, numBuf[0], numBuf[1], numBuf[2], largeArc, sweep, nx, ny, commands)
        curX = nx
        curY = ny
      }

      if (commands.length > VECTOR_LIMITS.maxPathSegments) {
        return { ok: false, code: 'TOO_MANY_SEGMENTS', message: 'SVG 路径展开后段数超过 1024 上限' }
      }
      tupleCount++
    } while (scanner.hasNextNumberOrFlag())

    if (tupleCount === 0) {
      return { ok: false, code: 'INVALID_NUMBER', message: 'SVG 路径指令缺少坐标参数' }
    }
  }

  return { ok: true, rawSegmentCount: rawSegments, commands }
}
