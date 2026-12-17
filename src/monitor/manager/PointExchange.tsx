import { useEffect, useRef, useState } from 'react'
import { App, Button, Modal } from 'antd'
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons'
import FileSaver from 'file-saver'
import type { EditorView } from '@/dxEditor'
import { assertBindings } from '../validation'
import { exportPointTable, planPointTable } from '../pointTable'
import type { Project } from '../model'
import type { CommitResult } from './index'

type Plan = ReturnType<typeof planPointTable> & { base: Project, name: string }

export default function PointExchange({ editor, onCommit }: {
  editor: EditorView, onCommit: (next: Project) => CommitResult
}) {
  const { message } = App.useApp()
  const [plan, setPlan] = useState<Plan>()
  const [loading, setLoading] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  useEffect(() => () => { request.current++ }, [])

  const download = () => {
    const csv = exportPointTable(editor.project)
    FileSaver.saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), editor.project.points.length ? '测点点表.csv' : '测点模板.csv')
  }
  const read = async (file: File) => {
    const id = ++request.current
    if (file.size > 4 * 1024 * 1024) { message.error('测点 CSV 文件不能超过 4 MB'); return }
    setLoading(true)
    try {
      const base = editor.project
      const buffer = await file.arrayBuffer()
      if (id !== request.current) return
      let csv: string
      try { csv = new TextDecoder('utf-8', { fatal: true }).decode(buffer) }
      catch { throw new Error('请将点表另存为 UTF-8 编码的 CSV 文件') }
      const next = planPointTable(base, csv)
      assertBindings(editor.getDocument().children, next.project)
      setPlan({ ...next, base, name: file.name })
    } catch (error) {
      if (id === request.current) message.error((error as Error).message, 6)
    } finally {
      if (id === request.current) setLoading(false)
    }
  }

  const apply = () => {
    if (!plan) return
    if (plan.base !== editor.project) {
      message.error('工程已发生变化，请重新选择点表')
      setPlan(undefined)
      return
    }
    const result = onCommit(plan.project)
    if (!result.ok) { message.error(result.error); return }
    message.success('已导入点表，可撤销本次全部更改')
    setPlan(undefined)
  }
  const existing = new Map(plan?.base.points.map(point => [point.id, point]))
  const entities = new Map(plan?.project.entities.map(entity => [entity.id, entity.code]))
  const changes = plan?.project.points.filter(point => JSON.stringify(existing.get(point.id)) !== JSON.stringify(point)) || []
  return <>
    <Button size="small" aria-label="导入点表" icon={<UploadOutlined />} loading={loading}
      onClick={() => input.current?.click()}>导入点表</Button>
    <Button size="small" aria-label="导出点表" icon={<DownloadOutlined />} onClick={download}>
      {editor.project.points.length ? '导出点表' : '下载模板'}
    </Button>
    <input hidden ref={input} type="file" accept=".csv,text/csv" onChange={event => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (file) void read(file)
    }} />
    {plan && <Modal className="dx-exchange-modal" title="确认导入点表" open centered okText="确认导入" cancelText="取消"
      onCancel={() => setPlan(undefined)} onOk={apply} okButtonProps={{ disabled: !plan.added && !plan.updated }}>
      <div className="dx-exchange">
        <p>{plan.name}　新增 {plan.added}　修改 {plan.updated}　未变 {plan.unchanged}</p>
        {changes.slice(0, 10).map(point => <div key={point.id}>
          <b>{existing.has(point.id) ? '修改' : '新增'}</b>
          <span>{entities.get(point.entityId)} · {point.name}</span>
          <code>{point.key}</code>
        </div>)}
        {changes.length > 10 && <p>另有 {changes.length - 10} 项更改</p>}
        <p>未列出的测点将保留。确认后整批写入工程，原有图形绑定按测点 ID 保留。</p>
      </div>
    </Modal>}
  </>
}
