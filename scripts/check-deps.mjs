import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_BASELINE = path.join(DEFAULT_ROOT, 'scripts', 'dep-baseline.json')
const SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs'])
const RESOLVE_EXT_ORDER = ['.ts', '.tsx', '.js', '.mjs']
const ASSET_EXT_RE = /\.(?:svg|png|jpe?g|gif|webp|s?css|less|json)$/i
const TEST_FILE_RE = /\.test\.(?:tsx?|m?js)$/
const STRIP_TARGET_EXT_RE = /\.(?:tsx?|m?js)$/
const STRIP_INDEX_RE = /\/index\.(?:tsx?|m?js)$/
const FORBIDDEN_CORE_GLOBALS = new Set(['window', 'document'])
const FORBIDDEN_CORE_PACKAGES = new Set(['react', 'react-dom', 'antd'])
const CORE_LINE_WARN_LIMIT = 300
const CANVAS_LINE_WARN_LIMIT = 350
const DEFAULT_CYCLE_CHECK_PREFIXES = ['src/']

const FIX_GUIDES = {
  'DX-DEP-001':
    '修复指引：src/core/ 必须保持纯数据与纯算法（零 DOM、零 UI、零 dxCanvas 运行时导入，禁止访问全局 window/document）。若仅引用类型请改用 import type；若涉及画布或界面操作请移至外层模块（见 AGENTS.md）。',
  'DX-DEP-002':
    '修复指引：src/monitor/ 禁止对 src/dxEditor/ 产生运行时导入。若目标为纯数据或纯算法，请先迁入 src/core/ 并从 #core/... 导入；若属浏览器轻量共享设施请迁入 src/shared/；若仅引用类型请改用 import type。',
  'DX-DEP-003':
    '修复指引：src/monitor/preview/ 禁止对 src/nodemap/ 产生运行时导入。请经 #core/plugins/ 注册表或纯数据契约解耦，或改用 import type。',
  'DX-DEP-004':
    '修复指引：src/shared/ 作为跨模块共享底层，内部源码运行时依赖采用白名单制（仅允许依赖 src/shared/、src/core/、@dx/canvas 及第三方包），严禁依赖 src/dxEditor/、src/monitor/、src/nodemap/ 或 src/App.tsx、src/main.tsx 等上层入口。',
  'DX-DEP-005':
    '修复指引：src/dxCanvas/ 作为独立零业务依赖渲染引擎，严禁导入 #core/*、@/dxEditor/*、@/monitor/*、@/nodemap/*、@/shared/*、react、antd 等模块；外层生产源码严禁深路径导入 src/dxCanvas/... 内部文件，只允许通过 @dx/canvas 或 @dx/canvas/schema 导入。',
  'DX-CYCLE-001':
    '修复指引：检测到运行时循环依赖（Tarjan SCC）。请将双向共享契约抽离至独立类型/纯数据模块，或将仅类型引用改为 import type，保持严格单向 DAG。'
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
  if (cleanSpec === '@dx/canvas') {
    return {
      kind: 'internal',
      target: 'src/dxCanvas'
    }
  }
  if (cleanSpec.startsWith('@dx/canvas/')) {
    return {
      kind: 'internal',
      target: normalizeInternalTarget('src/dxCanvas/' + cleanSpec.slice('@dx/canvas/'.length))
    }
  }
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

function resolveActualSourceFile(fromRelPosix, rawSpecifier, knownRelFiles) {
  const cleanSpec = String(rawSpecifier).split('?', 1)[0].trim()
  if (ASSET_EXT_RE.test(cleanSpec)) return null

  let candidate = null
  if (cleanSpec === '@dx/canvas') {
    candidate = 'src/dxCanvas/index.ts'
  } else if (cleanSpec.startsWith('@dx/canvas/')) {
    candidate = 'src/dxCanvas/' + cleanSpec.slice('@dx/canvas/'.length)
  } else if (cleanSpec.startsWith('@/')) {
    candidate = 'src/' + cleanSpec.slice(2)
  } else if (cleanSpec.startsWith('#core/')) {
    candidate = 'src/core/' + cleanSpec.slice(6)
  } else if (cleanSpec.startsWith('./') || cleanSpec.startsWith('../')) {
    candidate = path.posix.normalize(path.posix.join(path.posix.dirname(fromRelPosix), cleanSpec))
  }
  if (!candidate) return null

  if (knownRelFiles.has(candidate)) return candidate
  const stripped = candidate.replace(STRIP_TARGET_EXT_RE, '')
  for (const ext of RESOLVE_EXT_ORDER) {
    if (knownRelFiles.has(stripped + ext)) return stripped + ext
  }
  for (const ext of RESOLVE_EXT_ORDER) {
    if (knownRelFiles.has(stripped + '/index' + ext)) return stripped + '/index' + ext
  }
  return null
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
  const allImports = []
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

  function recordAllImport(specNode, via) {
    const spec = extractStringSpecifier(specNode)
    if (spec !== null) {
      allImports.push({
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

  function visitTypeImports(node) {
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      recordAllImport(node.argument.literal, 'import-type')
    }
    ts.forEachChild(node, visitTypeImports)
  }

  function visit(node, parent) {
    if (
      ts.isTypeNode(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node)
    ) {
      visitTypeImports(node)
      return
    }

    if (ts.isImportDeclaration(node)) {
      recordAllImport(node.moduleSpecifier, 'import')
      if (isRuntimeImportClause(node.importClause)) {
        recordImport(node.moduleSpecifier, 'import')
      }
      return
    }

    if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) {
        recordAllImport(node.moduleSpecifier, 'export')
      }
      if (isRuntimeExportDeclaration(node)) {
        recordImport(node.moduleSpecifier, 'export')
      }
      return
    }

    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0) {
        recordAllImport(node.arguments[0], 'dynamic-import')
        recordImport(node.arguments[0], 'dynamic-import')
      } else if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require' &&
        node.arguments.length > 0
      ) {
        recordAllImport(node.arguments[0], 'require')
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
  return { runtimeImports, allImports, coreGlobalHits }
}

function isForbiddenCoreImport(fromRel, rawSpecifier, resolved) {
  const isCoreTest = TEST_FILE_RE.test(fromRel)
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

/**
 * 使用 Tarjan 强连通分量（SCC）算法检测运行时模块循环依赖（自动忽略 import type / export type 及单测文件）。
 */
export function findRuntimeCycles(adjMap) {
  let nextIndex = 0
  const indices = new Map()
  const lowlink = new Map()
  const onStack = new Set()
  const stack = []
  const cycles = []

  function strongConnect(v) {
    indices.set(v, nextIndex)
    lowlink.set(v, nextIndex)
    nextIndex += 1
    stack.push(v)
    onStack.add(v)

    const edges = adjMap.get(v) || []
    for (const edge of edges) {
      const w = edge.target
      if (!adjMap.has(w)) continue
      if (!indices.has(w)) {
        strongConnect(w)
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)))
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)))
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = []
      while (stack.length > 0) {
        const w = stack.pop()
        onStack.delete(w)
        scc.push(w)
        if (w === v) break
      }
      const hasSelfLoop =
        scc.length === 1 && (adjMap.get(v) || []).some(edge => edge.target === v)
      if (scc.length > 1 || hasSelfLoop) {
        scc.sort()
        cycles.push(scc)
      }
    }
  }

  const sortedNodes = [...adjMap.keys()].sort()
  for (const node of sortedNodes) {
    if (!indices.has(node)) {
      strongConnect(node)
    }
  }
  return cycles
}

function findRepresentativeCyclePath(scc, adjMap) {
  if (scc.length === 1) return [scc[0], scc[0]]
  const memberSet = new Set(scc)
  const start = scc[0]
  const visited = new Set([start])
  const parent = new Map()

  const queue = [start]
  let backNode = null
  while (queue.length > 0 && !backNode) {
    const u = queue.shift()
    for (const edge of adjMap.get(u) || []) {
      const v = edge.target
      if (!memberSet.has(v)) continue
      if (v === start) {
        backNode = u
        break
      }
      if (!visited.has(v)) {
        visited.add(v)
        parent.set(v, u)
        queue.push(v)
      }
    }
  }
  if (!backNode) return [...scc, scc[0]]
  const pathNodes = [start]
  let cur = backNode
  const rev = []
  while (cur && cur !== start) {
    rev.push(cur)
    cur = parent.get(cur)
  }
  rev.reverse()
  pathNodes.push(...rev, start)
  return pathNodes
}

export function checkDeps({
  rootDir = DEFAULT_ROOT,
  baselinePath = DEFAULT_BASELINE,
  ignoreBaseline = false,
  cycleCheckPrefixes = DEFAULT_CYCLE_CHECK_PREFIXES
} = {}) {
  const srcDir = path.join(rootDir, 'src')
  const files = collectSourceFiles(srcDir)
  const knownRelFiles = new Set(files.map(abs => toPosix(path.relative(rootDir, abs))))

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
    if (item.rule === 'DX-DEP-001' || item.rule === 'DX-DEP-005') {
      errors.push({
        rule: item.rule,
        from: toPosix(path.relative(rootDir, baselinePath)),
        line: 1,
        detail: `${item.rule} 属于零容忍规则，严禁写入 dep-baseline.json 基线豁免清单`,
        guide: FIX_GUIDES[item.rule]
      })
      continue
    }
    const key = entryKey(item.rule, item.from, item.target)
    baselineMap.set(key, item)
  }

  const observedBaselineCandidates = new Map()
  const runtimeAdjMap = new Map()

  for (const absFile of files) {
    const fromRel = toPosix(path.relative(rootDir, absFile))
    const content = fs.readFileSync(absFile, 'utf8')
    const inCore = fromRel.startsWith('src/core/')
    const inCanvas = fromRel.startsWith('src/dxCanvas/')
    const inMonitor = fromRel.startsWith('src/monitor/')
    const inPreview = fromRel.startsWith('src/monitor/preview/')
    const inShared = fromRel.startsWith('src/shared/')
    const isTestFile = TEST_FILE_RE.test(fromRel)
    const checkCycleForFile =
      !isTestFile &&
      Array.isArray(cycleCheckPrefixes) &&
      cycleCheckPrefixes.some(prefix => fromRel.startsWith(prefix))

    if (inCore) {
      const lineCount = content.split(/\r?\n/).length
      if (lineCount > CORE_LINE_WARN_LIMIT) {
        warnings.push(
          `${fromRel} 当前 ${lineCount} 行（超过 ${CORE_LINE_WARN_LIMIT} 行建议阈值），建议按职责拆分为小文件。`
        )
      }
    }

    if (inCanvas && !isTestFile) {
      const lineCount = content.replace(/\r?\n$/, '').split(/\r?\n/).length
      if (lineCount > CANVAS_LINE_WARN_LIMIT) {
        warnings.push(
          `${fromRel} 当前 ${lineCount} 行（超过 ${CANVAS_LINE_WARN_LIMIT} 行上限），建议按职责拆分为小文件。`
        )
      }
    }

    if (isTestFile && !inCore && !inMonitor && !inShared) continue

    const sourceFile = ts.createSourceFile(
      absFile,
      content,
      ts.ScriptTarget.Latest,
      false,
      scriptKindForFile(absFile)
    )

    const { runtimeImports, allImports, coreGlobalHits } = collectRuntimeImportsAndGlobals(sourceFile, inCore)

    if (!isTestFile) {
      if (inCanvas) {
        for (const imp of allImports) {
          const cleanSpec = String(imp.specifier).split('?', 1)[0].trim()
          const resolved = resolveImportTarget(fromRel, imp.specifier)
          if (resolved.kind === 'external') {
            errors.push({
              rule: 'DX-DEP-005',
              from: fromRel,
              line: imp.line,
              target: resolved.target,
              detail: `禁止在 src/dxCanvas/ 中导入外部包或 UI 依赖 "${imp.specifier}"`,
              guide: FIX_GUIDES['DX-DEP-005']
            })
          } else if (
            resolved.target !== 'src/dxCanvas' &&
            !resolved.target.startsWith('src/dxCanvas/')
          ) {
            errors.push({
              rule: 'DX-DEP-005',
              from: fromRel,
              line: imp.line,
              target: resolved.target,
              detail: `禁止在 src/dxCanvas/ 中跨层导入业务或内核模块 "${imp.specifier}"（解析目标：${resolved.target}）`,
              guide: FIX_GUIDES['DX-DEP-005']
            })
          } else if (cleanSpec.startsWith('@/')) {
            errors.push({
              rule: 'DX-DEP-005',
              from: fromRel,
              line: imp.line,
              target: resolved.target,
              detail: `src/dxCanvas/ 内部禁止使用业务路径别名 "${imp.specifier}"，请改用相对路径`,
              guide: FIX_GUIDES['DX-DEP-005']
            })
          }
        }
      } else {
        const runtimeSpecSet = new Set(runtimeImports.map(r => `${r.line}|${r.specifier}`))
        for (const imp of allImports) {
          const cleanSpec = String(imp.specifier).split('?', 1)[0].trim()
          const resolved = resolveImportTarget(fromRel, imp.specifier)
          if (resolved.kind !== 'internal') continue
          const targetsCanvas =
            resolved.target === 'src/dxCanvas' || resolved.target.startsWith('src/dxCanvas/')
          if (!targetsCanvas) continue
          if (cleanSpec === '@dx/canvas' || cleanSpec === '@dx/canvas/schema') continue
          // src/core 运行时导入 dxCanvas 已由 DX-DEP-001 报错，不重复叠加
          if (inCore && runtimeSpecSet.has(`${imp.line}|${imp.specifier}`)) continue
          errors.push({
            rule: 'DX-DEP-005',
            from: fromRel,
            line: imp.line,
            target: resolved.target,
            detail: `禁止在 src/dxCanvas/ 以外通过非公共入口导入 "${imp.specifier}"（解析目标：${resolved.target}），请统一从 @dx/canvas 或 @dx/canvas/schema 导入`,
            guide: FIX_GUIDES['DX-DEP-005']
          })
        }
      }
    }

    if (checkCycleForFile) {
      const edges = []
      const seenTargets = new Set()
      for (const imp of runtimeImports) {
        // 动态按需 import() 不构成模块初始化期静态求值死锁环，仅对静态 import / re-export 构建运行时 SCC
        if (imp.via === 'dynamic-import') continue
        const targetRel = resolveActualSourceFile(fromRel, imp.specifier, knownRelFiles)
        if (!targetRel || TEST_FILE_RE.test(targetRel)) continue
        if (!seenTargets.has(targetRel)) {
          seenTargets.add(targetRel)
          edges.push({ target: targetRel, line: imp.line, specifier: imp.specifier })
        }
      }
      runtimeAdjMap.set(fromRel, edges)
    }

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

    if (inShared) {
      for (const imp of runtimeImports) {
        const resolved = resolveImportTarget(fromRel, imp.specifier)
        if (resolved.kind !== 'internal') continue
        const allowedInShared =
          resolved.target === 'src/shared' ||
          resolved.target.startsWith('src/shared/') ||
          resolved.target === 'src/core' ||
          resolved.target.startsWith('src/core/') ||
          resolved.target === 'src/dxCanvas' ||
          resolved.target.startsWith('src/dxCanvas/')
        if (!allowedInShared) {
          errors.push({
            rule: 'DX-DEP-004',
            from: fromRel,
            line: imp.line,
            target: resolved.target,
            detail: `发现超出白名单的跨层运行时依赖：${fromRel} -> ${resolved.target}（原导入 "${imp.specifier}"，src/shared/ 仅允许引用 src/shared/、src/core/、src/dxCanvas/）`,
            guide: FIX_GUIDES['DX-DEP-004']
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

  const runtimeCycles = findRuntimeCycles(runtimeAdjMap)
  for (const scc of runtimeCycles) {
    const cyclePath = findRepresentativeCyclePath(scc, runtimeAdjMap)
    const entryFile = cyclePath[0]
    const nextFile = cyclePath[1]
    const hitEdge = (runtimeAdjMap.get(entryFile) || []).find(e => e.target === nextFile)
    errors.push({
      rule: 'DX-CYCLE-001',
      from: entryFile,
      line: hitEdge ? hitEdge.line : 1,
      detail: `发现运行时循环依赖（${scc.length} 个模块）：${cyclePath.join(' -> ')}`,
      guide: FIX_GUIDES['DX-CYCLE-001']
    })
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
    runtimeCycles,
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
    `[DX-DEP-GUARD] 检查通过：0 新增违规（历史基线 ${result.currentBaselineCandidates.length}/${result.baselineCount} 条，运行时循环依赖 ${result.runtimeCycles.length} 处）。`
  )
}
