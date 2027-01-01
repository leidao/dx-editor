import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_BASELINE = path.join(DEFAULT_ROOT, 'scripts', 'dep-baseline.json')
const SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs'])
const STRIP_TARGET_EXT_RE = /\.(?:tsx?|m?js)$/
const STRIP_INDEX_RE = /\/index\.(?:tsx?|m?js)$/
const FORBIDDEN_CORE_GLOBALS = new Set(['window', 'document'])
const FORBIDDEN_CORE_PACKAGES = new Set(['react', 'react-dom', 'antd'])
const CORE_LINE_WARN_LIMIT = 300

const FIX_GUIDES = {
  'DX-DEP-001':
    '修复指引：src/core/ 必须保持纯数据与纯算法（零 DOM、零 UI、零 dxCanvas 运行时导入，禁止访问全局 window/document）。若仅引用类型请改用 import type；若涉及画布或界面操作请移至外层模块（见 AGENTS.md）。',
  'DX-DEP-002':
    '修复指引：src/monitor/ 禁止新增对 src/dxEditor/ 的运行时导入。若目标为纯数据或纯算法，请按 AGENTS.md 先迁入 src/core/ 并改为从 #core/... 导入；若仅引用类型请改用 import type。',
  'DX-DEP-003':
    '修复指引：src/monitor/preview/ 禁止新增对 src/nodemap/ 的运行时导入。请按 AGENTS.md 将共享纯数据结构或配置下沉至 src/core/ 并从 #core/... 导入，或改用 import type。'
}

function toPosix(filePath) {
  return filePath.split(path.sep).join('/')
}

function collectSourceFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collectSourceFiles(fullPath, out)
    } else if (entry.isFile() && SCAN_EXTENSIONS.has(path.extname(entry.name))) {
      if (entry.name.endsWith('.d.ts')) continue
      out.push(fullPath)
    }
  }
  return out
}

function normalizeInternalTarget(relPosix) {
  const withoutIndex = relPosix.replace(STRIP_INDEX_RE, '')
  if (withoutIndex !== relPosix) return withoutIndex
  return relPosix.replace(STRIP_TARGET_EXT_RE, '')
}

export function resolveImportTarget(fromRelPosix, rawSpecifier) {
  const cleanSpec = String(rawSpecifier).split('?', 1)[0].trim()
  if (cleanSpec.startsWith('@/')) {
    return {
      kind: 'internal',
      target: normalizeInternalTarget('src/' + cleanSpec.slice(2))
    }
  }
  if (cleanSpec.startsWith('#core/')) {
    return {
      kind: 'internal',
      target: normalizeInternalTarget('src/core/' + cleanSpec.slice(6))
    }
  }
  if (cleanSpec.startsWith('./') || cleanSpec.startsWith('../')) {
    const joined = path.posix.normalize(path.posix.join(path.posix.dirname(fromRelPosix), cleanSpec))
    return {
      kind: 'internal',
      target: normalizeInternalTarget(joined)
    }
  }
  return {
    kind: 'external',
    target: cleanSpec
  }
}

function scriptKindForFile(filePath) {
  if (filePath.endsWith('.tsx')) return ts.ScriptKind.TSX
  if (filePath.endsWith('.ts')) return ts.ScriptKind.TS
  return ts.ScriptKind.JS
}

function isRuntimeImportClause(importClause) {
  if (!importClause) return true
  if (importClause.isTypeOnly) return false
  if (importClause.name) return true
  const bindings = importClause.namedBindings
  if (!bindings) return false
  if (ts.isNamespaceImport(bindings)) return true
  if (ts.isNamedImports(bindings)) {
    return bindings.elements.length === 0 || bindings.elements.some(el => !el.isTypeOnly)
  }
  return true
}

function isRuntimeExportDeclaration(node) {
  if (!node.moduleSpecifier) return false
  if (node.isTypeOnly) return false
  const clause = node.exportClause
  if (!clause) return true
  if (ts.isNamespaceExport(clause)) return true
  if (ts.isNamedExports(clause)) {
    return clause.elements.length === 0 || clause.elements.some(el => !el.isTypeOnly)
  }
  return true
}

function extractStringSpecifier(expr) {
  if (!expr) return null
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text
  }
  return null
}

function collectRuntimeImportsAndGlobals(sourceFile, checkCoreGlobals) {
  const runtimeImports = []
  const coreGlobalHits = []

  const lineOf = pos => sourceFile.getLineAndCharacterOfPosition(pos).line + 1

  function recordImport(specNode, via) {
    const spec = extractStringSpecifier(specNode)
    if (spec !== null) {
      runtimeImports.push({
        specifier: spec,
        line: lineOf(specNode.getStart(sourceFile)),
        via
      })
    }
  }

  function isNonReferenceIdentifierPosition(node, parent) {
    if (!parent) return false
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
      const targetExpr = parent.expression
      if (ts.isIdentifier(targetExpr) && (targetExpr.text === 'globalThis' || targetExpr.text === 'self')) {
        return false
      }
      return true
    }
    if (ts.isPropertyAssignment(parent) && parent.name === node) return true
    if (ts.isShorthandPropertyAssignment(parent)) return false
    if (
      (ts.isVariableDeclaration(parent) ||
        ts.isParameter(parent) ||
        ts.isFunctionDeclaration(parent) ||
        ts.isFunctionExpression(parent) ||
        ts.isClassDeclaration(parent) ||
        ts.isClassExpression(parent) ||
        ts.isMethodDeclaration(parent) ||
        ts.isPropertyDeclaration(parent) ||
        ts.isGetAccessorDeclaration(parent) ||
        ts.isSetAccessorDeclaration(parent) ||
        ts.isEnumDeclaration(parent) ||
        ts.isEnumMember(parent) ||
        ts.isImportClause(parent) ||
        ts.isNamespaceImport(parent)) &&
      parent.name === node
    ) {
      return true
    }
    if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return true
    if (ts.isBindingElement(parent) && (parent.propertyName === node || parent.name === node)) return true
    if (ts.isLabeledStatement(parent) && parent.label === node) return true
    if (ts.isBreakOrContinueStatement(parent) && parent.label === node) return true
    return false
  }

  function visit(node, parent) {
    if (
      ts.isTypeNode(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node)
    ) {
      return
    }

    if (ts.isImportDeclaration(node)) {
      if (isRuntimeImportClause(node.importClause)) {
        recordImport(node.moduleSpecifier, 'import')
      }
      return
    }

    if (ts.isExportDeclaration(node)) {
      if (isRuntimeExportDeclaration(node)) {
        recordImport(node.moduleSpecifier, 'export')
      }
      return
    }

    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0) {
        recordImport(node.arguments[0], 'dynamic-import')
      } else if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require' &&
        node.arguments.length > 0
      ) {
        recordImport(node.arguments[0], 'require')
      }
    }

    if (checkCoreGlobals) {
      if (
        ts.isElementAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        (node.expression.text === 'globalThis' || node.expression.text === 'self')
      ) {
        const key = extractStringSpecifier(node.argumentExpression)
        if (key && FORBIDDEN_CORE_GLOBALS.has(key)) {
          coreGlobalHits.push({
            globalName: key,
            line: lineOf(node.getStart(sourceFile))
          })
        }
      } else if (ts.isIdentifier(node) && FORBIDDEN_CORE_GLOBALS.has(node.text)) {
        if (!isNonReferenceIdentifierPosition(node, parent)) {
          coreGlobalHits.push({
            globalName: node.text,
            line: lineOf(node.getStart(sourceFile))
          })
        }
      }
    }

    ts.forEachChild(node, child => visit(child, node))
  }

  visit(sourceFile, undefined)
  return { runtimeImports, coreGlobalHits }
}

function isForbiddenCoreImport(fromRel, rawSpecifier, resolved) {
  const isCoreTest = /\.test\.(?:tsx?|m?js)$/.test(fromRel)
  const cleanSpec = String(rawSpecifier).split('?', 1)[0].trim()

  if (/\.(?:s?css|less)$/i.test(cleanSpec)) {
    return `禁止在 src/core/ 中导入样式模块 "${rawSpecifier}"`
  }

  if (resolved.kind === 'external') {
    const pkgBase = resolved.target.startsWith('@')
      ? resolved.target.split('/').slice(0, 2).join('/')
      : resolved.target.split('/')[0]

    if (
      FORBIDDEN_CORE_PACKAGES.has(pkgBase) ||
      pkgBase.startsWith('@ant-design/') ||
      pkgBase.includes('dom')
    ) {
      return `禁止在 src/core/ 中运行时导入 UI/DOM 依赖 "${rawSpecifier}"`
    }

    if (resolved.target.startsWith('node:')) {
      if (isCoreTest) return null
      return `非测试内核文件禁止依赖 Node 宿主模块 "${rawSpecifier}"`
    }

    return `src/core/ 禁止引入外部运行时包 "${rawSpecifier}"`
  }

  if (resolved.target === 'src/dxCanvas' || resolved.target.startsWith('src/dxCanvas/')) {
    return `禁止在 src/core/ 中运行时导入 dxCanvas 模块 "${rawSpecifier}"`
  }

  if (resolved.target !== 'src/core' && !resolved.target.startsWith('src/core/')) {
    return `禁止在 src/core/ 中跨层运行时导入外部模块 "${rawSpecifier}"（解析目标：${resolved.target}）`
  }

  return null
}

function entryKey(rule, from, target) {
  return `${rule}|${from}|${target}`
}

export function checkDeps({
  rootDir = DEFAULT_ROOT,
  baselinePath = DEFAULT_BASELINE,
  ignoreBaseline = false
} = {}) {
  const srcDir = path.join(rootDir, 'src')
  const files = collectSourceFiles(srcDir)

  let baselineEntries = []
  const errors = []
  const warnings = []
  const staleBaselineEntries = []

  if (!ignoreBaseline && fs.existsSync(baselinePath)) {
    const rawText = fs.readFileSync(baselinePath, 'utf8').trim()
    if (rawText) {
      const parsed = JSON.parse(rawText)
      baselineEntries = Array.isArray(parsed.entries) ? parsed.entries : []
    }
  }

  const baselineMap = new Map()
  for (const item of baselineEntries) {
    if (!item || typeof item !== 'object') continue
    if (item.rule === 'DX-DEP-001') {
      errors.push({
        rule: 'DX-DEP-001',
        from: toPosix(path.relative(rootDir, baselinePath)),
        line: 1,
        detail: 'DX-DEP-001 属于零容忍规则，严禁写入 dep-baseline.json 基线豁免清单',
        guide: FIX_GUIDES['DX-DEP-001']
      })
      continue
    }
    const key = entryKey(item.rule, item.from, item.target)
    baselineMap.set(key, item)
  }

  const observedBaselineCandidates = new Map()

  for (const absFile of files) {
    const fromRel = toPosix(path.relative(rootDir, absFile))
    const content = fs.readFileSync(absFile, 'utf8')
    const inCore = fromRel.startsWith('src/core/')
    const inMonitor = fromRel.startsWith('src/monitor/')
    const inPreview = fromRel.startsWith('src/monitor/preview/')

    if (inCore) {
      const lineCount = content.split(/\r?\n/).length
      if (lineCount > CORE_LINE_WARN_LIMIT) {
        warnings.push(
          `${fromRel} 当前 ${lineCount} 行（超过 ${CORE_LINE_WARN_LIMIT} 行建议阈值），建议按职责拆分为小文件。`
        )
      }
    }

    if (!inCore && !inMonitor) continue

    const sourceFile = ts.createSourceFile(
      absFile,
      content,
      ts.ScriptTarget.Latest,
      false,
      scriptKindForFile(absFile)
    )

    const { runtimeImports, coreGlobalHits } = collectRuntimeImportsAndGlobals(sourceFile, inCore)

    if (inCore) {
      for (const hit of coreGlobalHits) {
        errors.push({
          rule: 'DX-DEP-001',
          from: fromRel,
          line: hit.line,
          detail: `禁止在 src/core/ 中直接访问浏览器全局对象 "${hit.globalName}"`,
          guide: FIX_GUIDES['DX-DEP-001']
        })
      }

      for (const imp of runtimeImports) {
        const resolved = resolveImportTarget(fromRel, imp.specifier)
        const reason = isForbiddenCoreImport(fromRel, imp.specifier, resolved)
        if (reason) {
          errors.push({
            rule: 'DX-DEP-001',
            from: fromRel,
            line: imp.line,
            detail: reason,
            guide: FIX_GUIDES['DX-DEP-001']
          })
        }
      }
    }

    if (inMonitor) {
      for (const imp of runtimeImports) {
        const resolved = resolveImportTarget(fromRel, imp.specifier)
        if (resolved.kind !== 'internal') continue

        if (resolved.target === 'src/dxEditor' || resolved.target.startsWith('src/dxEditor/')) {
          const key = entryKey('DX-DEP-002', fromRel, resolved.target)
          if (!observedBaselineCandidates.has(key)) {
            observedBaselineCandidates.set(key, {
              rule: 'DX-DEP-002',
              from: fromRel,
              target: resolved.target,
              line: imp.line,
              specifier: imp.specifier
            })
          }
          if (!baselineMap.has(key)) {
            errors.push({
              rule: 'DX-DEP-002',
              from: fromRel,
              line: imp.line,
              target: resolved.target,
              detail: `发现未登记的跨层运行时依赖：${fromRel} -> ${resolved.target}（原导入 "${imp.specifier}"）`,
              guide: FIX_GUIDES['DX-DEP-002']
            })
          }
        }

        if (
          inPreview &&
          (resolved.target === 'src/nodemap' || resolved.target.startsWith('src/nodemap/'))
        ) {
          const key = entryKey('DX-DEP-003', fromRel, resolved.target)
          if (!observedBaselineCandidates.has(key)) {
            observedBaselineCandidates.set(key, {
              rule: 'DX-DEP-003',
              from: fromRel,
              target: resolved.target,
              line: imp.line,
              specifier: imp.specifier
            })
          }
          if (!baselineMap.has(key)) {
            errors.push({
              rule: 'DX-DEP-003',
              from: fromRel,
              line: imp.line,
              target: resolved.target,
              detail: `发现未登记的跨层运行时依赖：${fromRel} -> ${resolved.target}（原导入 "${imp.specifier}"）`,
              guide: FIX_GUIDES['DX-DEP-003']
            })
          }
        }
      }
    }
  }

  for (const [key, item] of baselineMap.entries()) {
    if (!observedBaselineCandidates.has(key)) {
      staleBaselineEntries.push(item)
    }
  }

  const currentBaselineCandidates = [...observedBaselineCandidates.values()]
    .map(({ rule, from, target }) => ({ rule, from, target }))
    .sort((a, b) =>
      a.rule !== b.rule
        ? a.rule.localeCompare(b.rule)
        : a.from !== b.from
          ? a.from.localeCompare(b.from)
          : a.target.localeCompare(b.target)
    )

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    staleBaselineEntries,
    baselineCount: baselineMap.size,
    currentBaselineCandidates
  }
}

function parseCliArgs(argv) {
  let rootDir = DEFAULT_ROOT
  let baselinePath = null
  let printCandidates = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--root' && argv[i + 1]) {
      rootDir = path.resolve(argv[++i])
    } else if (arg === '--baseline' && argv[i + 1]) {
      baselinePath = path.resolve(argv[++i])
    } else if (arg === '--print-candidates') {
      printCandidates = true
    }
  }

  return {
    rootDir,
    baselinePath: baselinePath ?? path.join(rootDir, 'scripts', 'dep-baseline.json'),
    printCandidates
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { rootDir, baselinePath, printCandidates } = parseCliArgs(process.argv.slice(2))
  const result = checkDeps({ rootDir, baselinePath, ignoreBaseline: printCandidates })

  if (printCandidates) {
    console.log(JSON.stringify({ entries: result.currentBaselineCandidates }, null, 2))
    process.exit(0)
  }

  for (const warn of result.warnings) {
    console.warn(`\x1b[33m[WARN] ${warn}\x1b[0m`)
  }

  if (result.staleBaselineEntries.length > 0) {
    console.warn(
      `\x1b[33m[TIP] scripts/dep-baseline.json 中有 ${result.staleBaselineEntries.length} 条历史违规已消除，建议从基线移除以收紧边界：\x1b[0m`
    )
    for (const item of result.staleBaselineEntries) {
      console.warn(`  - [${item.rule}] ${item.from} -> ${item.target}`)
    }
  }

  if (!result.ok) {
    for (const err of result.errors) {
      console.error(`\x1b[31m[${err.rule}]\x1b[0m ${err.from}:${err.line} — ${err.detail}`)
      console.error(`  ${err.guide}`)
    }
    process.exit(1)
  }

  console.log(
    `[DX-DEP-GUARD] 检查通过：0 新增违规（历史基线 ${result.currentBaselineCandidates.length}/${result.baselineCount} 条）。`
  )
}
