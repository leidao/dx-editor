import { memo, useState } from 'react'
import { App, Button, ConfigProvider, Modal } from 'antd'
import { BellOutlined, DownloadOutlined, ReloadOutlined, TableOutlined } from '@ant-design/icons'
import FileSaver from 'file-saver'
import type { Project } from '../model'
import type { MonitorRuntime } from '../runtime'
import { ALARM_HISTORY_LIMIT, alarmState } from '../rules'
import { exportRuntimeCsv, type Recording, type RecordRange } from '../recordCsv'
import './record-export.scss'

type Props = { project: Project, runtime: MonitorRuntime }

function capture(runtime: MonitorRuntime): Recording {
  // The runtime replaces the snapshot for each publication. Keeping one immutable
  // reference lets both downloads use precisely the same values while sampling continues.
  return { at: Date.now(), live: runtime.getSnapshot() }
}

function useDownload(project: Project) {
  const { message } = App.useApp()
  return (record: Recording, range: RecordRange) => {
    try {
      const { text, filename, rowCount } = exportRuntimeCsv(project, record, range)
      if (!rowCount) return message.info('没有可导出的记录')
      FileSaver.saveAs(new Blob([text], { type: 'text/csv;charset=utf-8' }), filename)
      message.success({ key: 'dx-record-export', content: `已发起下载，共 ${rowCount} 条记录`, duration: 1.5 })
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败，请稍后重试')
    }
  }
}

export function TrendExport({ project, runtime, pointId, disabled }: Props & { pointId: string, disabled: boolean }) {
  const download = useDownload(project)
  return <button type="button" disabled={disabled} title="下载当前测点最近的趋势和断点，最多 120 条"
    aria-label="导出趋势 CSV" onClick={() => download(capture(runtime), { pointId })}>
    <DownloadOutlined />导出趋势 CSV
  </button>
}

export default memo(function RecordExport({ project, runtime }: Props) {
  const [record, setRecord] = useState<Recording>()
  const download = useDownload(project)
  const refresh = () => setRecord(capture(runtime))
  const close = () => setRecord(undefined)
  const { points } = project
  const good = record ? Object.values(record.live.samples).filter(s => s.quality === 'good').length : 0
  const manual = record ? Object.keys(record.live.overrides).length : 0
  const alarms = record?.live.alarms ?? []
  const counts = { active: 0, recovered: 0, stopped: 0 }
  for (const alarm of alarms) counts[alarmState(alarm)]++

  return <ConfigProvider theme={{ token: { motion: false } }}>
    <button type="button" className="dx-export-records" title="导出运行记录" aria-label="导出运行记录" onClick={refresh}
      onKeyDown={event => {
        if (!record || event.key !== 'Escape') return
        event.stopPropagation()
        close()
      }}>
      <DownloadOutlined /><span>导出记录</span>
    </button>
    <Modal title="导出运行记录" open={!!record} className="dx-record-export" centered width={556}
      onCancel={close} footer={null}>
      {record && <>
        <div className="dx-record-time">
          <div>快照时间 <time dateTime={new Date(record.at).toISOString()}>
            {new Date(record.at).toLocaleString('zh-CN', { hour12: false })}
          </time></div>
          <Button size="small" type="link" icon={<ReloadOutlined />} onClick={refresh}>更新快照</Button>
        </div>
        <p>两份文件使用同一时刻的数据。采集仍在继续，列表筛选和分页不影响导出。</p>
        <div className="dx-record-row">
          <TableOutlined />
          <div><h3>测点快照</h3>
            <span>{points.length} 个测点 · {good} 个质量正常 · {manual} 项手动模拟</span>
          </div>
          <Button icon={<DownloadOutlined />} aria-label="下载测点快照 CSV" disabled={!points.length}
            onClick={() => download(record, 'samples')}>下载 CSV</Button>
        </div>
        <div className="dx-record-row">
          <BellOutlined />
          <div><h3>告警记录</h3>
            <span>{counts.active} 条活动 · {counts.recovered} 条已恢复
              {counts.stopped > 0 && <> · {counts.stopped} 条采集中止</>}
            </span>
          </div>
          <Button icon={<DownloadOutlined />} aria-label="下载告警记录 CSV" disabled={!alarms.length}
            onClick={() => download(record, 'alarms')}>下载 CSV</Button>
        </div>
        <p>仅含本次预览，已恢复和采集中止各保留最近 {ALARM_HISTORY_LIMIT} 条。文件时间使用 UTC。单点趋势可在实时数据的数值测点详情中导出。</p>
        <footer><span>运行数据仅供获授权人员使用。</span><Button onClick={close}>关闭</Button></footer>
      </>}
    </Modal>
  </ConfigProvider>
})
