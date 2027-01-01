import { resolveDrawingPages } from '#core/doc/indexBuilder'
import type { DocDeriveContext, DocIndex } from '#core/doc/types'
import { isPlainObject, type Drawing, type IObject } from '#core/types'
import { assertBindings, assertProject } from '@/monitor/validation'
import { assertEditGeometry, assertFileSize } from '@/monitor/document'
import { ImportDiagnosticError } from '@/monitor/importDiagnostics'
import { MAX_FILE_BYTES } from '@/monitor/model'

const MAX_DEPTH = 24
const MAX_OBJECTS = 10_000
const UTF8_ENCODER = new TextEncoder()

function utf8Len(text: string): number {
  return UTF8_ENCODER.encode(text).byteLength
}

function measureShallowRecordBytes(record: IObject): number {
  if (!Array.isArray(record.children)) {
    return utf8Len(JSON.stringify(record))
  }
  // 容器节点仅计量自身浅属性壳开销，子孙节点由各自条目独立计量，避免 O(子树) 重复序列化
  const shell: Record<string, unknown> = {}
  for (const key of Object.keys(record)) {
    if (key === 'children') shell.children = []
    else shell[key] = record[key]
  }
  return utf8Len(JSON.stringify(shell))
}

function measureNodeDepth(index: DocIndex, uuid: string): number {
  let depth = 1
  let curr = index.byUuid.get(uuid)?.parentUuid ?? null
  while (curr !== null) {
    depth++
    if (depth > MAX_DEPTH + 1) break
    curr = index.byUuid.get(curr)?.parentUuid ?? null
  }
  return depth
}

/**
 * 增量字节预算与节点几何预检器：
 * - 初始化时扫描一次建立各节点浅层 UTF-8 字节表；
 * - 每次事务提交前仅对 added/changed/removed 的 k 个节点做 O(k) 几何/样式校验与字节差累加；
 * - 仅当估算总字节逼近 16MB 阈值（或涉及页面结构变更）时才触发精确整包大小核对，彻底消灭常规编辑的全页 JSON.stringify。
 */
export class IncrementalDocValidator {
  private readonly bytesByUuid = new Map<string, number>()
  private totalNodeBytes = 0
  private projectBytes = 0
  private initialized = false
  private projectValidated = false

  resetFromIndex(doc: Drawing, index: DocIndex): void {
    this.bytesByUuid.clear()
    let sum = 0
    for (const [uuid, entry] of index.byUuid.entries()) {
      const b = measureShallowRecordBytes(entry.record)
      this.bytesByUuid.set(uuid, b)
      sum += b
    }
    this.totalNodeBytes = sum
    this.projectBytes = utf8Len(JSON.stringify(doc.project))
    this.initialized = true
    this.projectValidated = false
  }

  /** 在每次 Commit（含 transact / undo / redo / rollbackToStop）生效后按 O(k) 增量推进字节缓存 */
  syncAfterCommit(
    doc: Drawing,
    index: DocIndex,
    commit: {
      readonly added: ReadonlySet<string>
      readonly changed: ReadonlySet<string>
      readonly removed: ReadonlySet<string>
      readonly projectChanged: boolean
    }
  ): void {
    if (!this.initialized) {
      this.resetFromIndex(doc, index)
      return
    }
    let nextTotal = this.totalNodeBytes
    for (const id of commit.removed) {
      nextTotal -= this.bytesByUuid.get(id) ?? 0
      this.bytesByUuid.delete(id)
    }
    for (const id of commit.added) {
      const rec = index.byUuid.get(id)?.record
      if (!rec) continue
      const b = measureShallowRecordBytes(rec)
      nextTotal += b - (this.bytesByUuid.get(id) ?? 0)
      this.bytesByUuid.set(id, b)
    }
    for (const id of commit.changed) {
      if (commit.added.has(id) || commit.removed.has(id)) continue
      const rec = index.byUuid.get(id)?.record
      if (!rec) continue
      const b = measureShallowRecordBytes(rec)
      nextTotal += b - (this.bytesByUuid.get(id) ?? 0)
      this.bytesByUuid.set(id, b)
    }
    this.totalNodeBytes = Math.max(0, nextTotal)
    if (commit.projectChanged) {
      this.projectBytes = utf8Len(JSON.stringify(doc.project))
    }
  }

  /** 在 DocStore.transact 派生末尾执行：不合规直接抛错触发 DocStore 原子回滚，零画布与缓存污染 */
  validateInTx(ctx: DocDeriveContext): void {
    const { tx, added, changed, removed, pagesChanged, projectChanged } = ctx
    const { index, doc } = tx

    if (!this.initialized) {
      this.resetFromIndex(doc, index)
    }

    // 1. O(1) 总图元数量上限检查
    if (index.byUuid.size > MAX_OBJECTS) {
      const message = `图形数量超过 ${MAX_OBJECTS} 个`
      throw new ImportDiagnosticError(message, [{ code: 'TOO_MANY_OBJECTS', path: 'children', message }], 'schema')
    }

    // 2. O(k) 嵌套深度与被改节点几何/样式合法性检查（不遍历未改动的数千个节点）
    const toValidate: IObject[] = []
    for (const id of added) {
      if (measureNodeDepth(index, id) > MAX_DEPTH) {
        const message = `图形嵌套超过 ${MAX_DEPTH} 层`
        throw new ImportDiagnosticError(message, [{ code: 'MAX_DEPTH_EXCEEDED', path: 'children', message }], 'schema')
      }
      const rec = index.byUuid.get(id)?.record
      if (rec) toValidate.push(this.toShallowCheckTarget(rec))
    }
    for (const id of changed) {
      if (measureNodeDepth(index, id) > MAX_DEPTH) {
        const message = `图形嵌套超过 ${MAX_DEPTH} 层`
        throw new ImportDiagnosticError(message, [{ code: 'MAX_DEPTH_EXCEEDED', path: 'children', message }], 'schema')
      }
      const rec = index.byUuid.get(id)?.record
      if (rec) toValidate.push(this.toShallowCheckTarget(rec))
    }

    if (toValidate.length > 0) {
      assertEditGeometry(toValidate, 0)
    }

    // 3. 校验工程台账定义与跨全工程所有页面测点/实体引用完整性
    if (projectChanged || !this.projectValidated) {
      assertProject(doc.project)
      this.projectValidated = true
    }
    if (projectChanged) {
      const pages = resolveDrawingPages(doc)
      const multi = pages.length > 1
      for (const page of pages) {
        assertBindings(page.children, doc.project, multi ? page.name : undefined)
      }
    }

    // 4. O(k) 增量字节预算预估（仅当预估总字节超过 15.5 MB 或多页结构变化时才跑一次精确全量字节校验）
    let nextTotalNodes = this.totalNodeBytes

    for (const id of removed) {
      nextTotalNodes -= this.bytesByUuid.get(id) ?? 0
    }
    for (const id of added) {
      const rec = index.byUuid.get(id)?.record
      if (!rec) continue
      nextTotalNodes += measureShallowRecordBytes(rec) - (this.bytesByUuid.get(id) ?? 0)
    }
    for (const id of changed) {
      if (added.has(id) || removed.has(id)) continue
      const rec = index.byUuid.get(id)?.record
      if (!rec) continue
      nextTotalNodes += measureShallowRecordBytes(rec) - (this.bytesByUuid.get(id) ?? 0)
    }

    const nextProjectBytes = projectChanged
      ? utf8Len(JSON.stringify(doc.project))
      : this.projectBytes

    const isMulti = Array.isArray(doc.pages) && doc.pages.length > 0
    const conservativeUpperBytes =
      (isMulti ? nextTotalNodes * 2 : nextTotalNodes) +
      nextProjectBytes +
      index.byUuid.size * 2 +
      4096

    if (pagesChanged || conservativeUpperBytes > MAX_FILE_BYTES) {
      assertFileSize(JSON.stringify(doc))
    }
  }

  /** 对 Group/Box 剥离未改动的庞大 children 子树，使 assertEditGeometry 只校验该节点自身坐标与样式 */
  private toShallowCheckTarget(rec: IObject): IObject {
    if ((rec.tag === 'Group' || rec.tag === 'Box') && Array.isArray(rec.children) && rec.children.length > 0) {
      const copy: IObject = { ...rec, children: [] }
      if (isPlainObject(rec.userData)) copy.userData = rec.userData
      return copy
    }
    return rec
  }
}
