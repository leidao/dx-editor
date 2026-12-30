import {
  clamp01,
  findNearestEdge,
  findNearestOpenPortSlot,
  hasPortCollision,
  round6
} from './portOps'
import {
  MAX_PORT_NAME_LENGTH,
  MAX_SYMBOL_PORTS,
  type CustomSymbolPort,
  type PortDir
} from './schema'

export const MAX_PORT_PASTE_CHARS = 16 * 1024
export const MAX_PORT_PASTE_LINES = 200
const MAX_WARNINGS = 64

export type ParsePortPasteOptions = {
  existingPorts?: readonly CustomSymbolPort[]
  baseSize?: readonly [number, number]
  defaultDir?: PortDir
}

export type ParsePortPasteResult = {
  ports: CustomSymbolPort[]
  addedCount: number
  skippedCount: number
  warnings: string[]
}

type PendingParsedPort =
  | {
      kind: 'autoEdge'
      lineNo: number
      rawName: string
      dir: PortDir
    }
  | {
      kind: 'explicit'
      lineNo: number
      rawName: string
      rx: number
      ry: number
      dir?: PortDir
    }

export function parseDirectionToken(raw: string): PortDir | null {
  const token = raw.trim().toLowerCase()
  switch (token) {
    case '左':
    case 'left':
    case 'l':
      return 'left'
    case '右':
    case 'right':
    case 'r':
      return 'right'
    case '上':
    case '顶':
    case 'up':
    case 'top':
    case 'u':
    case 't':
      return 'up'
    case '下':
    case '底':
    case 'down':
    case 'bottom':
    case 'd':
    case 'b':
      return 'down'
    default:
      return null
  }
}

function stripPortControlChars(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (
      code >= 0x20 &&
      code !== 0x7f &&
      !(code >= 0x80 && code <= 0x9f) &&
      code !== 0xfffd &&
      code !== 0xfffe &&
      code !== 0xffff
    ) {
      out += raw[i]
    }
  }
  return out.trim()
}

function isUsablePinName(cleanName: string): boolean {
  return cleanName.length > 0 && /[\p{L}\p{N}]/u.test(cleanName)
}

function hasBinaryGarbage(raw: string): boolean {
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0x7f ||
      code === 0xfffd
    ) {
      return true
    }
  }
  return false
}

/**
 * 解析归一化比例或百分比数值（支持 `0.25`、`25%`、`25` 自动归一化并钳制 `[0, 1]`，零正则回溯）。
 */
function parseNormalizedPosition(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const isPercent = trimmed.endsWith('%')
  const numText = isPercent ? trimmed.slice(0, -1).trim() : trimmed
  if (!numText) return null
  const num = Number(numText)
  if (!Number.isFinite(num)) return null
  if (isPercent) {
    return clamp01(num / 100)
  }
  if (num > 1) {
    return clamp01(num / 100)
  }
  if (num < 0) {
    return 0
  }
  return clamp01(num)
}

function splitColumns(text: string): string[] {
  const out: string[] = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === ',' || ch === '，' || ch === ';' || ch === '；' || ch === '\t') {
      out.push(text.slice(start, i).trim())
      start = i + 1
    }
  }
  out.push(text.slice(start).trim())
  return out
}

function findFirstColonIndex(line: string): number {
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === ':' || ch === '：') return i
  }
  return -1
}

function allocateDeduplicatedName(
  baseName: string,
  takenLower: Set<string>
): { finalName: string; renamedFrom?: string } {
  const clean = baseName.slice(0, MAX_PORT_NAME_LENGTH)
  if (!takenLower.has(clean.toLowerCase())) {
    return { finalName: clean }
  }
  let suffixIdx = 2
  while (true) {
    const suffix = `_${suffixIdx}`
    const maxStem = Math.max(1, MAX_PORT_NAME_LENGTH - suffix.length)
    const candidate = `${clean.slice(0, maxStem)}${suffix}`
    if (!takenLower.has(candidate.toLowerCase())) {
      return { finalName: candidate, renamedFrom: clean }
    }
    suffixIdx += 1
  }
}

/**
 * 确定性批量端口文本解析器（零外部依赖、零复杂回溯正则防 ReDoS）：
 * - 入口硬截断至前 16 KB（16384 字符）/ 前 200 行；
 * - 支持方向分组行、CSV/TSV 明细行、单列上下文纯名称行混排；
 * - 同侧未指定坐标的同批 k 个端口按 (i+1)/(k+1) 等分；
 * - 自动剥离控制字符、重名补 _2/_3、碰撞 <6px 沿边最多 32 步避让、总端口上限 <= 32。
 */
export function parsePortPasteText(
  rawText: string,
  options: ParsePortPasteOptions = {}
): ParsePortPasteResult {
  const baseSize: readonly [number, number] = options.baseSize ?? [96, 96]
  const workingPorts: CustomSymbolPort[] = (options.existingPorts ?? [])
    .slice(0, MAX_SYMBOL_PORTS)
    .map(p => ({
      rx: round6(clamp01(p.rx)),
      ry: round6(clamp01(p.ry)),
      ...(p.name ? { name: p.name } : {}),
      ...(p.dir ? { dir: p.dir } : {})
    }))

  const warnings: string[] = []
  const pushWarning = (msg: string) => {
    if (warnings.length < MAX_WARNINGS) {
      warnings.push(msg)
    }
  }

  if (typeof rawText !== 'string' || !rawText) {
    return {
      ports: workingPorts,
      addedCount: 0,
      skippedCount: 0,
      warnings
    }
  }

  let slicedText = rawText
  if (slicedText.length > MAX_PORT_PASTE_CHARS) {
    slicedText = slicedText.slice(0, MAX_PORT_PASTE_CHARS)
    pushWarning(`粘贴文本超过 16 KB 上限，已自动截断至前 ${MAX_PORT_PASTE_CHARS} 个字符`)
  }

  const allLines = slicedText.split(/\r\n|\r|\n/)
  const lines =
    allLines.length > MAX_PORT_PASTE_LINES
      ? allLines.slice(0, MAX_PORT_PASTE_LINES)
      : allLines
  if (allLines.length > MAX_PORT_PASTE_LINES) {
    pushWarning(`粘贴行数超过 ${MAX_PORT_PASTE_LINES} 行上限，超出的 ${allLines.length - MAX_PORT_PASTE_LINES} 行已忽略`)
  }

  let currentDir: PortDir = options.defaultDir ?? 'left'
  let skippedCount = 0
  const pending: PendingParsedPort[] = []

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = idx + 1
    const rawLine = lines[idx]
    const trimmed = rawLine.trim()

    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue
    }

    const colonIdx = findFirstColonIndex(trimmed)
    if (colonIdx >= 0) {
      const head = trimmed.slice(0, colonIdx).trim()
      const tail = trimmed.slice(colonIdx + 1).trim()
      const dir = parseDirectionToken(head)
      if (!dir) {
        skippedCount += 1
        pushWarning(`第 ${lineNo} 行方向标识「${stripPortControlChars(head).slice(0, 16) || '?'}」无效，已跳过`)
        continue
      }
      currentDir = dir
      if (!tail) {
        continue
      }
      const tokens = splitColumns(tail)
      let pushedInGroup = 0
      for (const token of tokens) {
        if (!token) continue
        const clean = stripPortControlChars(token)
        if (!isUsablePinName(clean)) {
          skippedCount += 1
          pushWarning(`第 ${lineNo} 行存在无效或乱码引脚名，已跳过`)
          continue
        }
        pending.push({ kind: 'autoEdge', lineNo, rawName: clean, dir })
        pushedInGroup += 1
      }
      if (pushedInGroup === 0) {
        skippedCount += 1
        pushWarning(`第 ${lineNo} 行方向分组未包含有效端口名称，已跳过`)
      }
      continue
    }

    const rawCols = splitColumns(trimmed)
    // 移除末尾单个多余空分隔列（如 `IN1, left,`）
    while (rawCols.length > 1 && rawCols[rawCols.length - 1] === '') {
      rawCols.pop()
    }

    if (rawCols.length === 1) {
      const hadBinary = hasBinaryGarbage(rawCols[0])
      const cleanName = stripPortControlChars(rawCols[0])
      if (!isUsablePinName(cleanName)) {
        skippedCount += 1
        pushWarning(`第 ${lineNo} 行包含乱码或无有效引脚名，已跳过`)
        continue
      }
      if (hadBinary) {
        pushWarning(`第 ${lineNo} 行已自动剥离控制字符`)
      }
      pending.push({ kind: 'autoEdge', lineNo, rawName: cleanName, dir: currentDir })
      continue
    }

    const cleanName = stripPortControlChars(rawCols[0])
    if (!isUsablePinName(cleanName)) {
      skippedCount += 1
      pushWarning(`第 ${lineNo} 行缺少有效端口名称，已跳过`)
      continue
    }

    if (rawCols.length === 2) {
      const dir = parseDirectionToken(rawCols[1])
      if (!dir) {
        skippedCount += 1
        pushWarning(`第 ${lineNo} 行方向「${stripPortControlChars(rawCols[1]).slice(0, 16)}」无效，已跳过`)
        continue
      }
      pending.push({ kind: 'autoEdge', lineNo, rawName: cleanName, dir })
      continue
    }

    if (rawCols.length === 3) {
      const maybeDir = parseDirectionToken(rawCols[1])
      if (maybeDir) {
        const pos = parseNormalizedPosition(rawCols[2])
        if (pos === null) {
          skippedCount += 1
          pushWarning(`第 ${lineNo} 行沿边位置「${stripPortControlChars(rawCols[2]).slice(0, 16)}」无效，已跳过`)
          continue
        }
        const rx = maybeDir === 'left' ? 0 : maybeDir === 'right' ? 1 : pos
        const ry = maybeDir === 'up' ? 0 : maybeDir === 'down' ? 1 : pos
        pending.push({
          kind: 'explicit',
          lineNo,
          rawName: cleanName,
          rx,
          ry,
          dir: maybeDir
        })
      } else {
        const rx = parseNormalizedPosition(rawCols[1])
        const ry = parseNormalizedPosition(rawCols[2])
        if (rx === null || ry === null) {
          skippedCount += 1
          pushWarning(`第 ${lineNo} 行方向或坐标格式无效，已跳过`)
          continue
        }
        const inferredDir = findNearestEdge(rx, ry, baseSize)
        pending.push({
          kind: 'explicit',
          lineNo,
          rawName: cleanName,
          rx,
          ry,
          dir: inferredDir
        })
      }
      continue
    }

    if (rawCols.length === 4) {
      const rx = parseNormalizedPosition(rawCols[1])
      const ry = parseNormalizedPosition(rawCols[2])
      const dir = rawCols[3] === '' ? findNearestEdge(rx ?? 0.5, ry ?? 0.5, baseSize) : parseDirectionToken(rawCols[3])
      if (rx === null || ry === null || !dir) {
        skippedCount += 1
        pushWarning(`第 ${lineNo} 行坐标或出线方向无效，已跳过`)
        continue
      }
      pending.push({
        kind: 'explicit',
        lineNo,
        rawName: cleanName,
        rx,
        ry,
        dir
      })
      continue
    }

    skippedCount += 1
    pushWarning(`第 ${lineNo} 行列数过多（${rawCols.length} 列），已跳过`)
  }

  // 统计同侧未指定坐标的同批端口总数 k，按 (i+1)/(k+1) 等分
  const autoCounts: Record<PortDir, number> = { up: 0, right: 0, down: 0, left: 0 }
  for (const item of pending) {
    if (item.kind === 'autoEdge') {
      autoCounts[item.dir] += 1
    }
  }
  const autoCursor: Record<PortDir, number> = { up: 0, right: 0, down: 0, left: 0 }

  const takenLower = new Set<string>(
    workingPorts.map(p => (p.name ?? '').trim().toLowerCase()).filter(Boolean)
  )

  let addedCount = 0
  let hitCapWarned = false

  for (const item of pending) {
    let targetRx: number
    let targetRy: number
    let targetDir: PortDir | undefined

    if (item.kind === 'autoEdge') {
      const k = autoCounts[item.dir]
      const i = autoCursor[item.dir]
      autoCursor[item.dir] += 1
      const t = (i + 1) / (k + 1)
      targetDir = item.dir
      if (item.dir === 'left') {
        targetRx = 0
        targetRy = t
      } else if (item.dir === 'right') {
        targetRx = 1
        targetRy = t
      } else if (item.dir === 'up') {
        targetRx = t
        targetRy = 0
      } else {
        targetRx = t
        targetRy = 1
      }
    } else {
      targetRx = item.rx
      targetRy = item.ry
      targetDir = item.dir
    }

    if (workingPorts.length >= MAX_SYMBOL_PORTS) {
      skippedCount += 1
      if (!hitCapWarned) {
        pushWarning(`端口总数已达 ${MAX_SYMBOL_PORTS} 个上限，后续端口已自动跳过`)
        hitCapWarned = true
      }
      continue
    }

    const slot = findNearestOpenPortSlot(
      workingPorts,
      { rx: targetRx, ry: targetRy, dir: targetDir },
      baseSize,
      32
    )
    if (!slot || hasPortCollision(workingPorts, slot, baseSize)) {
      skippedCount += 1
      pushWarning(`第 ${item.lineNo} 行端口「${item.rawName.slice(0, 16)}」周围间距不足 6px 且无可用空位，已跳过`)
      continue
    }
    if (slot.shifted) {
      pushWarning(`端口「${item.rawName.slice(0, 16)}」与已有端口过近，已沿边自动微移避让`)
    }

    const { finalName, renamedFrom } = allocateDeduplicatedName(item.rawName, takenLower)
    if (renamedFrom) {
      pushWarning(`端口名称「${renamedFrom}」重复，已自动重命名为「${finalName}」`)
    }
    takenLower.add(finalName.toLowerCase())

    workingPorts.push({
      rx: round6(clamp01(slot.rx)),
      ry: round6(clamp01(slot.ry)),
      name: finalName,
      ...(targetDir ? { dir: targetDir } : {})
    })
    addedCount += 1
  }

  return {
    ports: workingPorts,
    addedCount,
    skippedCount,
    warnings
  }
}

export const parsePastedPorts = parsePortPasteText

