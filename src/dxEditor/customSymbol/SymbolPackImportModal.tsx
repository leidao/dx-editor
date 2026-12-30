import { useRef, useState } from 'react'
import { App as AntApp, Button, Modal } from 'antd'
import { UploadOutlined } from '@ant-design/icons'
import type { ImportDiagnosticIssue } from '@/monitor/importDiagnostics'
import { MAX_PACK_BYTES } from './schema'
import { importCustomSymbolPack, type SymbolConflictStrategy } from './store'
import './symbolMaker.scss'

export type SymbolPackImportModalProps = {
  open: boolean
  onClose: () => void
}

const STRATEGIES: Array<{
  value: SymbolConflictStrategy
  label: string
  desc: string
}> = [
  {
    value: 'skip',
    label: '跳过同名（默认）',
    desc: '保留本地已有同名图元，跳过图元包中的同名条目'
  },
  {
    value: 'keepBoth',
    label: '保留两者（自动重命名+新 ID）',
    desc: '为同名图元自动追加 (2)、(3) 后缀并分配新 ID，两边均完整保留'
  },
  {
    value: 'overwrite',
    label: '覆盖同名',
    desc: '用图元包中的定义替换本地同名模板（不影响当前及历史图纸中已放置的旧实例）'
  }
]

export default function SymbolPackImportModal({ open, onClose }: SymbolPackImportModalProps) {
  const { message } = AntApp.useApp()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const busyRef = useRef(false)
  const [strategy, setStrategy] = useState<SymbolConflictStrategy>('skip')
  const [errorDetail, setErrorDetail] = useState<{
    filename: string
    summary: string
    issues: ImportDiagnosticIssue[]
  } | null>(null)

  if (!open) return null

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busyRef.current) return
    busyRef.current = true
    setErrorDetail(null)

    try {
      if (file.size > MAX_PACK_BYTES) {
        const summary = '自定义图元包超过 2 MB 上限，请拆分后导入'
        setErrorDetail({
          filename: file.name,
          summary,
          issues: [{ code: 'PACK_TOO_LARGE', path: '$', message: summary }]
        })
        return
      }

      const rawText = await file.text()
      const res = importCustomSymbolPack(rawText, strategy)
      if (!res.ok) {
        setErrorDetail({
          filename: file.name,
          summary: res.message || '图元包校验未通过',
          issues: res.issues
        })
        return
      }

      message.success({
        key: 'symbol-pack-imported',
        content: `图元包导入完成：新增 ${res.imported} 个，跳过 ${res.skipped} 个，覆盖 ${res.overwritten} 个`,
        duration: 3
      })
      onClose()
    } catch (error) {
      const summary = error instanceof Error ? error.message : '无法读取图元包文件'
      setErrorDetail({
        filename: file.name,
        summary,
        issues: [{ code: 'READ_ERROR', path: '$', message: summary }]
      })
    } finally {
      busyRef.current = false
    }
  }

  return (
    <Modal
      title="导入自定义图元包 (.json)"
      open={open}
      centered
      width={520}
      footer={null}
      destroyOnClose
      transitionName=""
      maskTransitionName=""
      className="dx-symbol-pack-modal"
      onCancel={onClose}
    >
      <div className="dx-sym-pack-dialog">
        <div className="dx-sym-strategy-group" role="radiogroup" aria-label="同名冲突处理策略">
          {STRATEGIES.map(opt => (
            <label
              key={opt.value}
              className={`dx-sym-strategy-option${strategy === opt.value ? ' is-checked' : ''}`}
            >
              <input
                type="radio"
                name="dx-symbol-pack-strategy"
                value={opt.value}
                checked={strategy === opt.value}
                onChange={() => setStrategy(opt.value)}
              />
              <div>
                <strong>{opt.label}</strong>
                <small>{opt.desc}</small>
              </div>
            </label>
          ))}
        </div>

        <div className="dx-sym-pack-picker">
          <span>仅支持标准 dx-custom-symbols 纯矢量 JSON 包（≤ 2 MB）</span>
          <Button
            type="primary"
            icon={<UploadOutlined />}
            aria-label="选择图元包文件并导入"
            onClick={() => fileInputRef.current?.click()}
          >
            选择 JSON 文件
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            accept=".dx-pack.json,application/json,.json"
            aria-label="图元包文件输入"
            data-testid="symbol-pack-file-input"
            onChange={handleFileChange}
          />
        </div>

        {errorDetail && (
          <div className="dx-sym-banner is-error" role="alert" data-testid="symbol-pack-import-error">
            <div className="dx-sym-conflict-card">
              <strong>
                导入被拒绝（{errorDetail.filename}）· 本地个人图元库 0 改动
              </strong>
              <p>{errorDetail.summary}</p>
              {errorDetail.issues.length > 0 && (
                <ul className="dx-sym-pack-issues" aria-label="图元包校验错误列表">
                  {errorDetail.issues.map((issue, idx) => (
                    <li key={`${issue.code}-${issue.path}-${idx}`}>
                      <code>{issue.path && issue.path !== '$' ? issue.path : '根对象'}</code>
                      <span>{issue.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        <div className="dx-sym-footer">
          <span className="dx-sym-footer-meta">沙箱校验未通过时整包拒绝，绝不覆盖现有库</span>
          <div className="dx-sym-footer-btns">
            <Button onClick={onClose}>关闭</Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
