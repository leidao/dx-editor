import { useCallback, useEffect, useRef, useState } from 'react'
import { App, Button, Empty, Modal, Pagination, Spin } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import type DocumentSession from '@/dxEditor/documentSession'
import type { BackupEntry } from '@/dxEditor/documentSession'
import './recovery.scss'

const PAGE_SIZE = 12
const kind = { download: '下载备份', deferred: '稍后恢复的草稿', draft: '自动草稿' }

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MiB'
}

export default function RecoveryDialog({ session, onClose }: { session: DocumentSession, onClose: () => void }) {
  const { message, modal } = App.useApp()
  const [copies, setCopies] = useState<BackupEntry[]>([])
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(true)
  const active = useRef(false)
  const refresh = useCallback(async () => {
    setBusy(true)
    try {
      const results = await session.listBackups()
      if (!active.current) return
      setCopies(results)
      setPage(current => Math.min(current, Math.ceil(results.length / PAGE_SIZE) || 1))
    } catch {
      if (active.current) message.error('无法读取备份列表，请稍后重试')
    } finally {
      if (active.current) setBusy(false)
    }
  }, [session, message])

  useEffect(() => {
    active.current = true
    void refresh()
    return () => { active.current = false }
  }, [refresh])

  const apply = async (entry: BackupEntry, remove = false) => {
    if (busy) return
    setBusy(true)
    try {
      if (remove) {
        if (!await modal.confirm({
          title: '丢弃这份本地备份？', content: <>删除后无法再从这份备份恢复「{entry.name}」。</>,
          okText: '确认丢弃', cancelText: '取消', okButtonProps: { danger: true }, autoFocusButton: 'cancel', centered: true
        }) || !active.current) return
        if (!await session.removeBackup(entry)) message.warning('所选备份已更改或不存在，已刷新列表')
        await refresh()
      } else if (await session.restoreBackup(entry)) {
        message.success('已恢复工程，请保存新的 JSON 文件')
        onClose()
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '本地备份操作失败')
      await refresh()
    } finally {
      if (active.current) setBusy(false)
    }
  }

  const start = (page - 1) * PAGE_SIZE
  return <Modal open title="本地草稿与下载备份" footer={null} onCancel={onClose}
    width={600} className="dx-recovery" closable={!busy} maskClosable={!busy} keyboard={!busy}>
    <header>
      <p>副本仅保存在当前浏览器。请下载 JSON 文件长期保管。</p>
      <Button type="text" size="small" icon={<ReloadOutlined />} disabled={busy} onClick={refresh}>刷新</Button>
    </header>
    <Spin spinning={busy}>
      {copies.length === 0 ? <Empty description={busy ? '正在读取本地备份' : '暂无可恢复的工程'} /> :
        <ul aria-label="可恢复的工程">
          {copies.slice(start, start + PAGE_SIZE).map((entry, i) =>
            <li key={entry.source + entry.id + i}>
              <div>
                <strong title={entry.name}>{entry.name}</strong>
                <small>{kind[entry.kind]} · {entry.source === 'indexed' ? '扩展存储' : '本地存储'} · {size(entry.bytes)}</small>
                <small>{entry.savedAt ? new Date(entry.savedAt).toLocaleString() : '旧版草稿，时间未知'}</small>
              </div>
              <Button size="small" disabled={busy} onClick={() => apply(entry)}>恢复</Button>
              <Button size="small" type="text" danger disabled={busy} onClick={() => apply(entry, true)}>丢弃</Button>
            </li>)}
        </ul>}
    </Spin>
    {copies.length > PAGE_SIZE && <Pagination size="small" current={page} pageSize={PAGE_SIZE} total={copies.length}
      disabled={busy} showSizeChanger={false} onChange={setPage} />}
  </Modal>
}
