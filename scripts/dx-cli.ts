import fs from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseEditOpsFromText } from '#core/ai/ops'
import { previewEditOps } from '#core/ai/preview'
import { formatDrawingSummaryText, summarizeDrawing } from '#core/ai/reader'
import { getLabelAnchor } from '#core/doc/anchor'
import { buildDocIndex, resolveDrawingPages } from '#core/doc/indexBuilder'
import { compileDslToDrawing } from '#core/dsl/index'
import { getEffectiveLineRole } from '#core/topology/lineRole'
import { analyzeDrawingTopology } from '#core/topology/topologyCore'
import {
  DEFAULT_WIRE_ENDPOINT_TOLERANCE,
  validateDrawingWireEndpoints
} from '#core/topology/wireValidation'
import type { Drawing } from '#core/types'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC_ROOT_URL = pathToFileURL(path.join(REPO_ROOT, 'src') + path.sep).href

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@dx/canvas/schema') {
      return nextResolve(new URL('dxCanvas/schema.ts', SRC_ROOT_URL).href, context)
    }
    if (specifier === '@dx/canvas') {
      return nextResolve(new URL('dxCanvas/index.ts', SRC_ROOT_URL).href, context)
    }
    if (specifier.startsWith('@/')) {
      const target = new URL(specifier.slice(2) + '.ts', SRC_ROOT_URL).href
      return nextResolve(target, context)
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith(SRC_ROOT_URL) &&
      !/\.[a-z0-9]+$/i.test(specifier)
    ) {
      return nextResolve(specifier + '.ts', context)
    }
    return nextResolve(specifier, context)
  }
})

interface CliValidationIssue {
  readonly code: string
  readonly path?: string
  readonly pageId?: string
  readonly targetId?: string
  readonly message: string
}

interface MonitorDocApi {
  readonly assertFileSize: (raw: string) => void
  readonly normalizeDocument: (input: unknown) => Drawing
  readonly parseJsonWithDiagnostics: (text: string) => unknown
  readonly isImportDiagnosticError: (err: unknown) => err is {
    readonly message: string
    readonly issues: ReadonlyArray<{ readonly code: string; readonly path: string; readonly message: string }>
  }
}

let cachedDocApi: Promise<MonitorDocApi> | null = null

function loadMonitorDocApi(): Promise<MonitorDocApi> {
  if (!cachedDocApi) {
    cachedDocApi = Promise.all([
      import(new URL('monitor/document.ts', SRC_ROOT_URL).href),
      import(new URL('monitor/importDiagnostics.ts', SRC_ROOT_URL).href)
    ]).then(([docMod, diagMod]) => ({
      assertFileSize: docMod.assertFileSize,
      normalizeDocument: docMod.normalizeDocument,
      parseJsonWithDiagnostics: diagMod.parseJsonWithDiagnostics,
      isImportDiagnosticError: diagMod.isImportDiagnosticError
    }))
  }
  return cachedDocApi
}

function writeOut(text: string): void {
  process.stdout.write(text.endsWith('\n') ? text : text + '\n')
}

function writeErr(text: string): void {
  process.stderr.write(text.endsWith('\n') ? text : text + '\n')
}

function printUsage(): void {
  writeErr(
    [
      '用法:',
      '  dx validate <file> [--json]',
      '  dx summary <file> [--page <id>] [--json]',
      '  dx apply-ops <file> <ops-file> --dry-run [--page <id>] [--json]',
      '  dx compile-dsl <dsl-file> [--out <json-file>] [--dry-run] [--json]'
    ].join('\n')
  )
}

function parseFlags(args: readonly string[]): {
  readonly positionals: string[]
  readonly json: boolean
  readonly dryRun: boolean
  readonly pageId?: string
  readonly outFile?: string
  readonly unknownFlags: string[]
} {
  const positionals: string[] = []
  const unknownFlags: string[] = []
  let json = false
  let dryRun = false
  let pageId: string | undefined
  let outFile: string | undefined

  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--json') {
      json = true
    } else if (a === '--dry-run') {
      dryRun = true
    } else if (a === '--page') {
      if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
        pageId = args[++i]
      } else {
        unknownFlags.push('--page(缺少参数)')
      }
    } else if (a === '--out') {
      if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
        outFile = args[++i]
      } else {
        unknownFlags.push('--out(缺少参数)')
      }
    } else if (a.startsWith('-')) {
      unknownFlags.push(a)
    } else {
      positionals.push(a)
    }
  }
  return { positionals, json, dryRun, pageId, outFile, unknownFlags }
}

function readUtf8FileOrReport(filePath: string): { ok: true; content: string } | { ok: false; issue: CliValidationIssue } {
  try {
    return { ok: true, content: fs.readFileSync(filePath, 'utf8') }
  } catch (err) {
    return {
      ok: false,
      issue: {
        code: 'FILE_READ_ERROR',
        path: filePath,
        message: `无法读取文件 "${filePath}"：${err instanceof Error ? err.message : '读取失败'}`
      }
    }
  }
}

async function loadAndNormalizeDrawing(
  filePath: string
): Promise<{ ok: true; doc: Drawing } | { ok: false; errors: CliValidationIssue[] }> {
  const readRes = readUtf8FileOrReport(filePath)
  if (!readRes.ok) return { ok: false, errors: [readRes.issue] }

  const api = await loadMonitorDocApi()
  try {
    api.assertFileSize(readRes.content)
    const rawObj = api.parseJsonWithDiagnostics(readRes.content)
    const doc = api.normalizeDocument(rawObj)
    return { ok: true, doc }
  } catch (err) {
    if (api.isImportDiagnosticError(err)) {
      return {
        ok: false,
        errors: err.issues.map(it => ({ code: it.code, path: it.path, message: it.message }))
      }
    }
    return {
      ok: false,
      errors: [{ code: 'SCHEMA_VALIDATION_ERROR', message: err instanceof Error ? err.message : '工程校验失败' }]
    }
  }
}

async function runValidateCommand(args: readonly string[]): Promise<number> {
  const { positionals, json, unknownFlags } = parseFlags(args)
  if (unknownFlags.length > 0 || positionals.length !== 1) {
    printUsage()
    return 2
  }
  const filePath = positionals[0]
  const loaded = await loadAndNormalizeDrawing(filePath)
  if (!loaded.ok) {
    if (json) {
      writeOut(JSON.stringify({ ok: false, file: filePath, errors: loaded.errors, warnings: [] }, null, 2))
    } else {
      for (const e of loaded.errors) writeErr(`[${e.code}] ${e.path ? e.path + ': ' : ''}${e.message}`)
    }
    return 1
  }

  const { doc } = loaded
  const index = buildDocIndex(doc)
  const pages = resolveDrawingPages(doc)
  const errors: CliValidationIssue[] = []
  const warnings: CliValidationIssue[] = []

  // 1. 导线端点几何与连接校验（容差 1e-6）
  const wireDiags = validateDrawingWireEndpoints(doc, DEFAULT_WIRE_ENDPOINT_TOLERANCE)
  for (const d of wireDiags) {
    errors.push({
      code: d.code,
      pageId: d.pageId,
      targetId: d.wireId,
      message: d.message
    })
  }

  // 2. 显式挂靠标签同页宿主存在性检查
  for (const [uuid, entry] of index.byUuid.entries()) {
    const anchor = getLabelAnchor(entry.record)
    if (!anchor) continue
    const hostEntry = index.byUuid.get(anchor.id)
    if (!hostEntry || hostEntry.pageId !== entry.pageId) {
      errors.push({
        code: 'ANCHOR_HOST_MISSING',
        pageId: entry.pageId,
        targetId: uuid,
        message: `标签 "${uuid}" 挂靠的宿主图元 "${anchor.id}" 在当前页不存在`
      })
    }
  }

  // 3. 页面拓扑与共线重叠检查
  for (const page of pages) {
    const topo = analyzeDrawingTopology(page.children)
    for (const ov of topo.collinearOverlaps) {
      warnings.push({
        code: 'TOPO_COLLINEAR_OVERLAP',
        pageId: page.id,
        targetId: ov.wireAId,
        message: `导线 "${ov.wireAName}" 与 "${ov.wireBName}" 存在共线重叠（约 ${Math.round(ov.overlapLength)} px）`
      })
    }
  }

  const ok = errors.length === 0
  if (json) {
    writeOut(
      JSON.stringify(
        {
          ok,
          file: filePath,
          pageCount: pages.length,
          objectCount: index.byUuid.size,
          errors,
          warnings
        },
        null,
        2
      )
    )
  } else if (ok) {
    writeOut(
      `[OK] ${filePath} 校验通过（${pages.length} 页，${index.byUuid.size} 个图元，0 错误，${warnings.length} 告警）`
    )
    for (const w of warnings) writeOut(`  [WARN:${w.code}] ${w.message}`)
  } else {
    writeErr(`[FAIL] ${filePath} 检出 ${errors.length} 个错误：`)
    for (const e of errors) writeErr(`  [${e.code}] ${e.message}`)
  }
  return ok ? 0 : 1
}

async function runSummaryCommand(args: readonly string[]): Promise<number> {
  const { positionals, json, pageId, unknownFlags } = parseFlags(args)
  if (unknownFlags.length > 0 || positionals.length !== 1) {
    printUsage()
    return 2
  }
  const loaded = await loadAndNormalizeDrawing(positionals[0])
  if (!loaded.ok) {
    if (json) {
      writeOut(JSON.stringify({ ok: false, errors: loaded.errors }, null, 2))
    } else {
      for (const e of loaded.errors) writeErr(`[${e.code}] ${e.message}`)
    }
    return 1
  }

  try {
    const summary = summarizeDrawing(loaded.doc, pageId ? { pageId } : {})
    if (json) {
      writeOut(JSON.stringify(summary, null, 2))
    } else {
      writeOut(formatDrawingSummaryText(summary))
    }
    return 0
  } catch (err) {
    const msg = err instanceof Error ? err.message : '生成读图摘要失败'
    if (json) {
      writeOut(JSON.stringify({ ok: false, errors: [{ code: 'PAGE_NOT_FOUND', message: msg }] }, null, 2))
    } else {
      writeErr(`[PAGE_NOT_FOUND] ${msg}`)
    }
    return 1
  }
}

async function runApplyOpsCommand(args: readonly string[]): Promise<number> {
  const { positionals, json, dryRun, pageId, unknownFlags } = parseFlags(args)
  if (unknownFlags.length > 0 || positionals.length !== 2) {
    printUsage()
    return 2
  }
  if (!dryRun) {
    const msg = 'dx apply-ops 必须显式携带 --dry-run 参数执行只读预演，绝不原地覆写原工程文件'
    if (json) {
      writeOut(JSON.stringify({ ok: false, dryRun: false, issues: [{ opIndex: 0, code: 'MISSING_DRY_RUN_FLAG', message: msg }] }, null, 2))
    } else {
      writeErr(`[MISSING_DRY_RUN_FLAG] ${msg}`)
    }
    return 2
  }

  const [docFile, opsFile] = positionals
  const loadedDoc = await loadAndNormalizeDrawing(docFile)
  if (!loadedDoc.ok) {
    const issues = loadedDoc.errors.map(e => ({ opIndex: 0, code: e.code, message: e.message }))
    if (json) {
      writeOut(JSON.stringify({ ok: false, dryRun: true, added: [], modified: [], removed: [], highlightIds: [], issues }, null, 2))
    } else {
      for (const e of issues) writeErr(`[${e.code}] ${e.message}`)
    }
    return 1
  }

  const opsRead = readUtf8FileOrReport(opsFile)
  if (!opsRead.ok) {
    const issue = { opIndex: 0, code: opsRead.issue.code, message: opsRead.issue.message }
    if (json) {
      writeOut(JSON.stringify({ ok: false, dryRun: true, added: [], modified: [], removed: [], highlightIds: [], issues: [issue] }, null, 2))
    } else {
      writeErr(`[${issue.code}] ${issue.message}`)
    }
    return 1
  }

  const parsedOps = parseEditOpsFromText(opsRead.content)
  if (!parsedOps.ok) {
    if (json) {
      writeOut(
        JSON.stringify(
          { ok: false, dryRun: true, added: [], modified: [], removed: [], highlightIds: [], issues: parsedOps.issues },
          null,
          2
        )
      )
    } else {
      for (const iss of parsedOps.issues) writeErr(`[${iss.code}] (op #${iss.opIndex}) ${iss.message}`)
    }
    return 1
  }

  const preview = previewEditOps(loadedDoc.doc, parsedOps.ops, pageId ? { pageId } : {})
  if (preview.ok && preview.nextDoc) {
    const api = await loadMonitorDocApi()
    try {
      api.normalizeDocument(preview.nextDoc)
    } catch (err) {
      const msg = err instanceof Error ? err.message : '预演后文档未通过 Schema 复核'
      const issue = { opIndex: parsedOps.ops.length, code: 'OP_CONSISTENCY_ERROR' as const, message: msg }
      if (json) {
        writeOut(JSON.stringify({ ok: false, dryRun: true, added: [], modified: [], removed: [], highlightIds: [], issues: [issue] }, null, 2))
      } else {
        writeErr(`[${issue.code}] ${issue.message}`)
      }
      return 1
    }
  }

  if (json) {
    writeOut(
      JSON.stringify(
        {
          ok: preview.ok,
          dryRun: true,
          counts: {
            added: preview.added.length,
            modified: preview.modified.length,
            removed: preview.removed.length
          },
          added: preview.added,
          modified: preview.modified,
          removed: preview.removed,
          highlightIds: preview.highlightIds,
          issues: preview.issues
        },
        null,
        2
      )
    )
    return preview.ok ? 0 : 1
  }

  if (!preview.ok) {
    writeErr(`[DRY-RUN REJECTED] 预演未通过（原文件 "${docFile}" 未作任何改动）：`)
    for (const iss of preview.issues) {
      writeErr(`  [${iss.code}] (op #${iss.opIndex}) ${iss.message}`)
    }
    return 1
  }

  writeOut(
    `[DRY-RUN OK] 预演通过：+ 新增 ${preview.added.length} / ~ 修改 ${preview.modified.length} / - 删除 ${preview.removed.length}（原文件未修改）`
  )
  for (const item of preview.added) writeOut(`  ${item.summary}`)
  for (const item of preview.modified) writeOut(`  ${item.summary}`)
  for (const item of preview.removed) writeOut(`  ${item.summary}`)
  return 0
}

async function runCompileDslCommand(args: readonly string[]): Promise<number> {
  const { positionals, json, dryRun, outFile, pageId, unknownFlags } = parseFlags(args)
  if (unknownFlags.length > 0 || pageId !== undefined || positionals.length !== 1) {
    printUsage()
    return 2
  }

  const dslFile = positionals[0]
  const readRes = readUtf8FileOrReport(dslFile)
  if (!readRes.ok) {
    const errItem = { line: 1, code: readRes.issue.code, message: readRes.issue.message }
    if (json) {
      writeOut(
        JSON.stringify(
          { ok: false, file: dslFile, dryRun, errors: [errItem], warnings: [] },
          null,
          2
        )
      )
    } else {
      writeErr(`[${errItem.code}] ${errItem.message}`)
    }
    return 1
  }

  const api = await loadMonitorDocApi()
  const compiled = compileDslToDrawing(readRes.content, undefined, {
    validateDrawing: api.normalizeDocument
  })
  if (!compiled.ok) {
    if (json) {
      writeOut(
        JSON.stringify(
          {
            ok: false,
            file: dslFile,
            dryRun,
            errors: compiled.issues,
            warnings: []
          },
          null,
          2
        )
      )
    } else {
      writeErr(`[FAIL] ${dslFile} 编译失败（检出 ${compiled.issues.length} 个错误）：`)
      for (const iss of compiled.issues) {
        const hasLinePrefix = iss.message.startsWith(`第 ${iss.line} 行`)
        writeErr(
          `  [${iss.code}] ${hasLinePrefix ? iss.message : `第 ${iss.line} 行：${iss.message}`}`
        )
      }
    }
    return 1
  }

  const pages = resolveDrawingPages(compiled.drawing)
  const errors: Array<{ readonly line: number; readonly code: string; readonly message: string }> = []
  const warnings: CliValidationIssue[] = []

  for (const d of validateDrawingWireEndpoints(compiled.drawing, DEFAULT_WIRE_ENDPOINT_TOLERANCE)) {
    errors.push({ line: 1, code: d.code, message: d.message })
  }
  for (const page of pages) {
    const topo = analyzeDrawingTopology(page.children)
    for (const ov of topo.collinearOverlaps) {
      warnings.push({
        code: 'TOPO_COLLINEAR_OVERLAP',
        pageId: page.id,
        targetId: ov.wireAId,
        message: `导线 "${ov.wireAName}" 与 "${ov.wireBName}" 存在共线重叠（约 ${Math.round(ov.overlapLength)} px）`
      })
    }
  }

  let serializedJson = ''
  try {
    const normalizedDoc = api.normalizeDocument(compiled.drawing)
    serializedJson = JSON.stringify(normalizedDoc, null, 2) + '\n'
    api.assertFileSize(serializedJson)
  } catch (err) {
    if (api.isImportDiagnosticError(err)) {
      for (const it of err.issues) {
        errors.push({ line: 1, code: it.code, message: it.message })
      }
    } else {
      errors.push({
        line: 1,
        code: 'SCHEMA_VALIDATION_ERROR',
        message: err instanceof Error ? err.message : '编译产物文档校验失败'
      })
    }
  }

  if (errors.length > 0) {
    if (json) {
      writeOut(JSON.stringify({ ok: false, file: dslFile, dryRun, errors, warnings }, null, 2))
    } else {
      writeErr(`[FAIL] ${dslFile} 编译产物校验未通过：`)
      for (const e of errors) writeErr(`  [${e.code}] 第 ${e.line} 行：${e.message}`)
    }
    return 1
  }

  let written = false
  if (outFile && !dryRun) {
    try {
      fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true })
      fs.writeFileSync(outFile, serializedJson, 'utf8')
      written = true
    } catch (err) {
      const writeErrItem = {
        line: 1,
        code: 'FILE_WRITE_ERROR',
        message: `无法写入输出文件 "${outFile}"：${err instanceof Error ? err.message : '写入失败'}`
      }
      if (json) {
        writeOut(
          JSON.stringify(
            { ok: false, file: dslFile, dryRun, errors: [writeErrItem], warnings },
            null,
            2
          )
        )
      } else {
        writeErr(`[${writeErrItem.code}] ${writeErrItem.message}`)
      }
      return 1
    }
  }

  const counts = {
    pages: pages.length,
    devices: compiled.ast.devices.length,
    busbars: compiled.ast.buses.length,
    wires: compiled.children.filter(c => c.tag === 'Line' && getEffectiveLineRole(c) === 'wire').length,
    ties: compiled.ast.ties.length,
    objects: compiled.children.length
  }

  if (json) {
    writeOut(
      JSON.stringify(
        {
          ok: true,
          file: dslFile,
          dryRun,
          outFile: outFile ?? null,
          written,
          pageName: compiled.pageName,
          direction: compiled.direction,
          counts,
          errors: [],
          warnings
        },
        null,
        2
      )
    )
    return 0
  }

  const tag = dryRun ? '[DRY-RUN OK]' : '[OK]'
  const suffix = written ? ` -> 已写入 ${outFile}` : dryRun ? '（仅校验未写盘）' : ''
  writeOut(
    `${tag} ${dslFile} 编译通过（页面「${compiled.pageName}」，${counts.pages} 页，${counts.devices} 台设备，${counts.busbars} 条母线，${counts.wires} 条导线，0 错误，${warnings.length} 告警）${suffix}`
  )
  for (const w of warnings) writeOut(`  [WARN:${w.code}] ${w.message}`)
  return 0
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2)
  while (rawArgs[0] === '--') rawArgs.shift()
  const [subcmd, ...rest] = rawArgs
  if (!subcmd || subcmd === '--help' || subcmd === '-h') {
    printUsage()
    process.exitCode = subcmd ? 0 : 2
    return
  }
  if (subcmd === 'validate') {
    process.exitCode = await runValidateCommand(rest)
    return
  }
  if (subcmd === 'summary') {
    process.exitCode = await runSummaryCommand(rest)
    return
  }
  if (subcmd === 'apply-ops') {
    process.exitCode = await runApplyOpsCommand(rest)
    return
  }
  if (subcmd === 'compile-dsl') {
    process.exitCode = await runCompileDslCommand(rest)
    return
  }
  writeErr(`未知子命令 "${subcmd}"`)
  printUsage()
  process.exitCode = 2
}

void main()
