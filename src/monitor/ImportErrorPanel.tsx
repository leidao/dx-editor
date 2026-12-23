import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { CloseOutlined, ExclamationCircleOutlined } from '@ant-design/icons'
import { MAX_IMPORT_ISSUES, type ImportDiagnosticIssue } from './importDiagnostics'
import type { ImportProblemDetail } from './openFile'
import './import-error.scss'

function formatLocation(issue: ImportDiagnosticIssue): string {
  if (issue.line !== undefined && issue.column !== undefined) {
    return `第 ${issue.line} 行，第 ${issue.column} 列`
  }
  return issue.path && issue.path !== '$' ? issue.path : '根对象'
}

export function ImportDiagnosticsList({
  issues,
  truncated
}: {
  issues: ImportDiagnosticIssue[]
  truncated: boolean
}) {
  if (!issues.length) return null
  return (
    <div className="dx-import-diag-list-wrap">
      <ul className="dx-import-diag-list" aria-label="导入错误明细列表">
        {issues.map((issue, idx) => (
          <li className="dx-import-diag-item" key={`${issue.code}-${issue.path}-${idx}`}>
            <div className="dx-import-diag-row">
              <code className="dx-import-diag-loc">{formatLocation(issue)}</code>
              <span className="dx-import-diag-msg">{issue.message}</span>
            </div>
            {issue.snippet && (
              <pre className="dx-import-diag-snippet"><code>{issue.snippet}</code></pre>
            )}
          </li>
        ))}
      </ul>
      {truncated && (
        <p className="dx-import-diag-truncated">
          错误数量超过上限，仅展示前 {MAX_IMPORT_ISSUES} 处，请修复后重新导入。
        </p>
      )}
    </div>
  )
}

export function EditorImportErrorCard({
  detail,
  filename,
  onClose
}: {
  detail: ImportProblemDetail
  filename?: string
  onClose: () => void
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const single = detail.issues.length === 1 && !detail.truncated
  const singleIssue = single ? detail.issues[0] : undefined

  return createPortal(
    <section
      className="dx-import-diag-card"
      role="region"
      aria-label="导入诊断详情"
    >
      <header className="dx-import-diag-header">
        <ExclamationCircleOutlined className="dx-import-diag-icon" aria-hidden />
        <div className="dx-import-diag-title-group">
          <strong>导入文件校验失败{filename ? ` · ${filename}` : ''}</strong>
          <span>原工程画布、撤销栈与草稿未受影响</span>
        </div>
        <button
          type="button"
          className="dx-import-diag-close"
          aria-label="关闭导入诊断"
          title="关闭"
          onClick={onClose}
        >
          <CloseOutlined />
        </button>
      </header>
      <div className="dx-import-diag-body">
        {singleIssue ? (
          <>
            <p className="dx-import-diag-summary">打开失败，{detail.summary}</p>
            <div className="dx-import-diag-row">
              <code className="dx-import-diag-loc">{formatLocation(singleIssue)}</code>
            </div>
            {singleIssue.snippet && (
              <pre className="dx-import-diag-snippet"><code>{singleIssue.snippet}</code></pre>
            )}
          </>
        ) : (
          <>
            <p className="dx-import-diag-summary">
              打开失败，共发现 {detail.issues.length}{detail.truncated ? '+' : ''} 处工程文件问题
            </p>
            <ImportDiagnosticsList issues={detail.issues} truncated={detail.truncated} />
          </>
        )}
      </div>
    </section>,
    document.body
  )
}
