import { copyProject } from './document'
import { MAX_FORMULA_LENGTH, parseFormula } from '#core/formula/formulaEngine'
import { createPoint, type Point, type Project } from './model'
import { decodeCsvText, encodeCsvCell } from '#core/delivery/csvSafe'
import { assertProject } from './validation'

const MAX_BYTES = 4 * 1024 * 1024
const MAX_POINTS = 20000
const required = ['设备编码', '数据源名称', '字段路径', '测点名称', '类型'] as const
const baseColumns = [
  '测点ID', ...required, '单位', '小数位', '下限', '上限', '合位文字', '分位文字',
  '模拟模式', '模拟值', '模拟幅度', '模拟周期秒'
] as const
const allColumns = [...baseColumns, '计算公式'] as const
type Column = typeof allColumns[number]
type Fields = Partial<Record<Column, string>>
type Row = { line: number, cells: (string | undefined)[] }

function fail(line: number, message: string): never {
  throw new Error(`第 ${line} 行：${message}`)
}

function baseValues(p: Point, code = p.entityId, source = p.sourceId) {
  const sim = p.simulation
  return [p.id, code, source, p.key, p.name, p.type, p.unit, p.precision, p.low, p.high,
    p.trueText, p.falseText, sim.mode, sim.value, sim.amplitude, sim.periodSec]
}

function fullValues(p: Point, code = p.entityId, source = p.sourceId) {
  return [...baseValues(p, code, source), p.formula]
}

export function exportPointTable(project: Project): string {
  const codes = new Map(project.entities.map(e => [e.id, e.code]))
  const sources = new Map(project.sources.map(s => [s.id, s.name]))
  const hasFormula = project.points.some(p => typeof p.formula === 'string' && p.formula.trim().length > 0)
  const activeColumns = hasFormula ? allColumns : baseColumns
  const rows = [activeColumns.join(',')]
  for (const point of project.points) {
    const rowValues = hasFormula
      ? fullValues(point, codes.get(point.entityId), sources.get(point.sourceId))
      : baseValues(point, codes.get(point.entityId), sources.get(point.sourceId))
    rows.push(rowValues.map(encodeCsvCell).join(','))
  }
  return '\uFEFF' + rows.join('\r\n') + '\r\n'
}

// Only an unquoted empty cell is missing. In particular, "" is a real empty string.
function readRows(csv: string) {
  if (csv.length > MAX_BYTES || new TextEncoder().encode(csv).length > MAX_BYTES) fail(1, '点表不能超过 4 MB')
  const rows: Row[] = []
  let pos = csv.startsWith('\uFEFF') ? 1 : 0
  let line = 1
  function newline() {
    pos += csv[pos] === '\r' && csv[pos + 1] === '\n' ? 2 : 1
    line++
  }

  while (pos < csv.length) {
    if (csv[pos] === '\r' || csv[pos] === '\n') {
      newline()
      continue
    }
    const startLine = line
    if (rows.length > MAX_POINTS) fail(line, `点表不能超过 ${MAX_POINTS} 行数据`)
    const cells: Row['cells'] = []
    while (true) {
      if (cells.length >= allColumns.length) fail(startLine, '列数超过点表表头')
      const quoted = csv[pos] === '"'
      if (quoted) pos++
      const start = pos
      while (pos < csv.length) {
        const char = csv[pos]
        if (char === '"') {
          if (!quoted) fail(startLine, '字段内的双引号需转义')
          if (csv[pos + 1] !== '"') break
          pos += 2
        } else if (char === '\r' || char === '\n') {
          if (!quoted) break
          newline()
        } else if (char === ',' && !quoted) {
          break
        } else {
          pos++
        }
      }
      const raw = csv.slice(start, pos)
      if (/[\0\uFFFD\uD800-\uDFFF]/u.test(raw)) fail(startLine, '包含乱码，请使用 UTF-8 编码')
      if (quoted && csv[pos++] !== '"') fail(startLine, '双引号未闭合')
      const text = quoted ? raw.replaceAll('""', '"') : raw || undefined
      cells.push(decodeCsvText(text))
      if (csv[pos] !== ',') break
      pos++
    }
    if (pos < csv.length) {
      if (csv[pos] !== '\r' && csv[pos] !== '\n') fail(startLine, '双引号后只能是逗号或换行')
      newline()
    }
    rows.push({ line: startLine, cells })
  }
  return rows
}

function readHeader(row?: Row) {
  if (!row) fail(1, '缺少点表表头')
  const names = row.cells.map(value => value?.trim() as Column)
  for (const name of names) {
    if (!allColumns.includes(name)) fail(row.line, `表头包含未知列「${name ?? ''}」`)
  }
  if (new Set(names).size !== names.length) fail(row.line, '表头列名重复')
  for (const name of required) {
    if (!names.includes(name)) fail(row.line, `表头缺少「${name}」`)
  }
  return names
}

function numberField(text: string | undefined, name: Column) {
  const value = text?.trim()
  if (!value) return undefined
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) || !Number.isFinite(Number(value))) {
    throw new Error(`${name}必须是有限数字`)
  }
  return Number(value)
}

function simulationValue(text: string | undefined, type: Point['type']) {
  if (type === 'string') return text
  if (type === 'number') return numberField(text, '模拟值')
  const value = text?.trim().toLowerCase()
  if (!value) return undefined
  if (value === 'true' || value === 'false') return value === 'true'
  throw new Error('开关模拟值应为 true 或 false')
}

function readPoint(
  fields: Fields,
  previous: Point | undefined,
  entityId: string,
  sourceId: string,
  hasFormulaColumn: boolean
) {
  const type = fields.类型?.trim()
  if (type !== 'number' && type !== 'boolean' && type !== 'string') throw new Error('测点类型应为 number、boolean 或 string')
  if (previous) {
    // Omitted columns keep their values, except simulation settings when changing type.
    const old = fullValues(previous)
    for (const [index, column] of allColumns.entries()) {
      if (column === '模拟模式' && type !== previous.type) {
        for (const simCol of ['模拟模式', '模拟值', '模拟幅度', '模拟周期秒'] as const) {
          void simCol
        }
        continue
      }
      if (
        (column === '模拟值' || column === '模拟幅度' || column === '模拟周期秒') &&
        type !== previous.type
      ) {
        continue
      }
      if (!(column in fields) && old[index] !== undefined) fields[column] = String(old[index])
    }
  }
  const point = createPoint(entityId, sourceId, { type, key: fields.字段路径 ?? '', name: fields.测点名称 ?? '' })
  if (previous) {
    point.id = previous.id
    if (previous.zeroWhenDeenergized) {
      point.zeroWhenDeenergized = true
    }
  }
  point.unit = fields.单位 ?? point.unit
  point.precision = numberField(fields.小数位, '小数位') ?? point.precision
  point.low = numberField(fields.下限, '下限')
  point.high = numberField(fields.上限, '上限')
  point.trueText = fields.合位文字 ?? point.trueText
  point.falseText = fields.分位文字 ?? point.falseText
  const sim = point.simulation
  const mode = fields.模拟模式?.trim()
  if (mode) {
    if (mode !== 'sine' && mode !== 'ramp' && mode !== 'toggle' && mode !== 'constant') {
      throw new Error('模拟模式应为 sine、ramp、toggle 或 constant')
    }
    sim.mode = mode
  }
  sim.value = simulationValue(fields.模拟值, type) ?? sim.value
  sim.amplitude = numberField(fields.模拟幅度, '模拟幅度') ?? sim.amplitude
  sim.periodSec = numberField(fields.模拟周期秒, '模拟周期秒') ?? sim.periodSec

  if (hasFormulaColumn) {
    const rawFormula = fields.计算公式?.trim()
    if (rawFormula) {
      point.formula = rawFormula
    } else {
      delete point.formula
    }
  } else if (previous?.formula) {
    point.formula = previous.formula
  } else {
    delete point.formula
  }

  if (point.formula !== undefined) {
    if (point.formula.length > MAX_FORMULA_LENGTH) {
      throw new Error(`计算公式长度不能超过 ${MAX_FORMULA_LENGTH} 个字符`)
    }
    const parsed = parseFormula(point.formula)
    if (!parsed.ok) {
      throw new Error(`计算公式无效：${parsed.message}`)
    }
  }
  return point
}

function lookup<T>(items: T[], key: (item: T) => string, label: string) {
  const index = new Map<string, T | null>()
  for (const item of items) {
    const name = key(item)
    index.set(name, index.has(name) ? null : item)
  }
  return (name: string) => {
    const item = index.get(name)
    if (item === null) throw new Error(`${label}「${name}」不唯一`)
    if (!item) throw new Error(`${label}「${name}」不存在`)
    return item
  }
}

const normalizeCode = (value: string) => value.trim().toUpperCase()
const pathKey = (p: Point) => JSON.stringify([p.entityId, p.sourceId, p.key])

export function planPointTable(project: Project, csv: string) {
  const rows = readRows(csv)
  const names = readHeader(rows.shift())
  const hasFormulaColumn = names.includes('计算公式')
  const findEntity = lookup(project.entities, e => normalizeCode(e.code), '设备编码')
  const findSource = lookup(project.sources, s => s.name, '数据源名称')
  const points = [...project.points]
  const indices = new Map(points.map((p, i) => [p.id, i]))
  const seen = new Set<string>()
  const moved = new Map<Point, number>()
  let added = 0, updated = 0, unchanged = 0
  for (const { line, cells } of rows) {
    if (cells.length !== names.length) fail(line, '列数与表头不一致')
    const fields: Fields = Object.fromEntries(names.map((name, i) => [name, cells[i]]))
    const id = fields.测点ID?.trim()
    const index = id ? indices.get(id) : undefined
    if (id && index === undefined) fail(line, `测点 ID「${id}」不存在`)
    if (id && seen.has(id)) fail(line, `测点 ID「${id}」重复`)
    if (id) seen.add(id)
    const previous = index === undefined ? undefined : points[index]
    let point: Point
    try {
      const entity = findEntity(normalizeCode(fields.设备编码 ?? ''))
      const source = findSource(fields.数据源名称 ?? '')
      point = readPoint(fields, previous, entity.id, source.id, hasFormulaColumn)
      // 单行校验基础测点字段；跨测点公式引用与环检测在全部行合并后由 copyProject 统一校验
      const singlePointCopy: Point = { ...point }
      delete singlePointCopy.formula
      assertProject({ ...project, sources: [source], entities: [entity], points: [singlePointCopy] })
    } catch (error) {
      fail(line, (error as Error).message)
    }
    if (!previous || pathKey(point) !== pathKey(previous)) moved.set(point, line)
    if (!previous || index === undefined) {
      if (points.length >= MAX_POINTS) fail(line, `工程测点不能超过 ${MAX_POINTS} 个`)
      points.push(point)
      added++
    } else {
      const old = fullValues(previous)
      if (fullValues(point).every((value, i) => value === old[i])) {
        unchanged++
      } else {
        points[index] = point
        updated++
      }
    }
  }

  // Check the final assignment, so existing points can exchange paths regardless of row order.
  const paths = new Set(points.filter(p => !moved.has(p)).map(pathKey))
  for (const [point, line] of moved) {
    const path = pathKey(point)
    if (paths.has(path)) fail(line, `同一设备和数据源的字段路径「${point.key}」重复`)
    paths.add(path)
  }
  try {
    return { project: copyProject({ ...project, points }), added, updated, unchanged }
  } catch (error) {
    fail(1, (error as Error).message)
  }
}
