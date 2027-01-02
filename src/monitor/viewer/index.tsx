import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AlertOutlined, ArrowRightOutlined, FileAddOutlined, GithubOutlined, SafetyOutlined, StarFilled } from '@ant-design/icons'
import { registerGridNodeMapPluginLoader } from '#core/plugins/gridNodeMapPlugin'
import { getWorkbenchTheme, subscribeWorkbenchTheme, toggleWorkbenchTheme } from '@/shared/themeStore'
import { extractImportDiagnostics, readDrawingFile, type ImportProblemDetail } from '../openFile'
import { ImportDiagnosticsList } from '../ImportErrorPanel'
import { stationExample } from '../example'
import { GITHUB_REPO_URL, type Drawing } from '../model'
import Preview from '../preview'
import StationDiagram from './station.svg?react'
import RenewableDiagram from './renewable.svg?react'
import ChengjiangDiagram from './chengjiang.svg?react'
import NodemapDiagram from './nodemap.svg?react'
import HeatstationDiagram from './heatstation.svg?react'
import './viewer.scss'

registerGridNodeMapPluginLoader(async () => (await import('../../nodemap/dxDrawingCase')).gridNodeMapPlugin)

export default function Viewer() {
  const input = useRef<HTMLInputElement>(null)
  const theme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  const [drawing, setDrawing] = useState<Drawing>()
  const [error, setError] = useState<ImportProblemDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [dragging, setDragging] = useState(false)

  async function openNodeMap() {
    setError(null)
    setLoading(true)
    try {
      const { loadGridNodeMapDrawing } = await import('../../nodemap/dxDrawingCase')
      setDrawing(await loadGridNodeMapDrawing())
    } catch (cause) {
      const detail = extractImportDiagnostics(cause)
      setError({ ...detail, summary: '无法打开节点地图示例，' + detail.summary })
    } finally {
      setLoading(false)
    }
  }

  async function openExample(hub: boolean) {
    setError(null)
    setLoading(true)
    try {
      if (hub) {
        const { chengjiangStation } = await import('../chengjiang/drawing')
        setDrawing(chengjiangStation())
      } else {
        const { renewableStation } = await import('../renewableStation')
        setDrawing(renewableStation())
      }
    } catch (cause) {
      const detail = extractImportDiagnostics(cause)
      setError({ ...detail, summary: '无法打开示例，' + detail.summary })
    } finally {
      setLoading(false)
    }
  }

  async function openHeatStation() {
    setError(null)
    setLoading(true)
    try {
      const { heatStationDrawing } = await import('../heatStation/drawing')
      setDrawing(heatStationDrawing())
    } catch (cause) {
      const detail = extractImportDiagnostics(cause)
      setError({ ...detail, summary: '无法打开智慧换热站示例，' + detail.summary })
    } finally {
      setLoading(false)
    }
  }

  async function openMultiPageDemo() {
    setError(null)
    setLoading(true)
    try {
      const { buildDemoMultiPageDrawing } = await import('../pages')
      setDrawing(buildDemoMultiPageDrawing())
    } catch (cause) {
      const detail = extractImportDiagnostics(cause)
      setError({ ...detail, summary: '无法打开多页示范工程，' + detail.summary })
    } finally {
      setLoading(false)
    }
  }

  // A single bookmark for the built-in, local-only case. Never read a URL
  // or an arbitrary project name from the fragment.
  useEffect(() => {
    if (window.location.hash === '#chengjiang') void openExample(true)
    else if (window.location.hash === '#nodemap') void openNodeMap()
    else if (window.location.hash === '#heatstation') void openHeatStation()
    else if (window.location.hash === '#multipage') void openMultiPageDemo()
  }, [])

  function back() {
    if (
      window.location.hash === '#chengjiang' ||
      window.location.hash === '#nodemap' ||
      window.location.hash === '#heatstation' ||
      window.location.hash === '#multipage'
    ) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
    setDrawing(undefined)
  }

  const open = async (files: FileList | null) => {
    if (!files?.length || loading || drawing) return
    if (files.length !== 1) return setError({ summary: '请每次打开一个工程文件', issues: [], truncated: false })
    const file = files[0]
    setError(null)
    setLoading(true)
    try {
      setDrawing(await readDrawingFile(file))
    } catch (cause) {
      const detail = extractImportDiagnostics(cause)
      setError({ ...detail, summary: '打开失败，' + detail.summary })
    } finally {
      setLoading(false)
    }
  }

  return <div className="dx-viewer" onDragOver={event => {
    event.preventDefault()
    if (!drawing && !loading && event.dataTransfer.types.includes('Files')) setDragging(true)
  }} onDragLeave={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
  }} onDrop={event => {
    event.preventDefault()
    setDragging(false)
    void open(event.dataTransfer.files)
  }}>
    {drawing ? <Preview drawing={drawing} onExit={back} exitLabel="返回选图" /> : <>
      <header>
        <span className="dx-viewer-seal" aria-hidden="true">
          <img src={import.meta.env.BASE_URL + 'dx.svg'} alt="" />
        </span>
        <strong>DX 运行查看器</strong>
        <span className="dx-viewer-badge">只读模式</span>
        <div className="dx-viewer-header-actions">
          <button
            type="button"
            className="dx-viewer-theme-toggle"
            aria-label={theme === 'light' ? '切换暗色主题' : '切换亮色主题'}
            title={theme === 'light' ? '切换至深黛玄墨夜间主题' : '切换至宣纸青绿白日主题'}
            onClick={() => toggleWorkbenchTheme()}
          >
            {theme === 'light' ? (
              <svg className="dx-viewer-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            ) : (
              <svg className="dx-viewer-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            )}
            <span className="dx-viewer-theme-label">{theme === 'light' ? '宣纸' : '玄墨'}</span>
          </button>
          <a
            className="dx-viewer-github"
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="前往 GitHub 仓库点 Star"
            title="前往 GitHub 查看源码并点 Star"
          >
            <GithubOutlined aria-hidden />
            <span className="dx-viewer-github-label">GitHub</span>
            <span className="dx-viewer-github-star"><StarFilled aria-hidden />Star</span>
          </a>
        </div>
      </header>
      <main>
        <h1>选择运行工程</h1>
        <p>打开单线图，查看实时测点、趋势和告警。</p>
        <div className="dx-viewer-choices">
          <section className={'dx-viewer-drop' + (dragging ? ' is-dragging' : '')} aria-busy={loading}>
            <FileAddOutlined aria-hidden />
            <h2>{dragging ? '松开以打开工程' : '将工程文件拖到这里'}</h2>
            <p>支持 DX 工程和旧版图纸 · JSON · 最大 16 MiB</p>
            <input ref={input} type="file" hidden accept="application/json,.json" onChange={event => {
              void open(event.target.files)
              event.target.value = ''
            }} />
            <button type="button" autoFocus disabled={loading} onClick={() => input.current?.click()}>
              {loading ? '正在读取…' : '打开工程文件'}
            </button>
          </section>
          <section className="dx-viewer-example">
            <ChengjiangDiagram
              className="dx-viewer-cover is-panorama-dark"
              role="img"
              aria-label="澄江枢纽站 110、35、10 kV 全站主变与十六路进出线全貌图"
              preserveAspectRatio="xMidYMid meet"
              focusable="false"
            />
            <div>
              <h2>澄江枢纽站 <span>7 工况 · 2D / 2.5D</span></h2>
              <p>110 / 35 / 10 kV · 转供故障与立体变电站</p>
              <button type="button" disabled={loading} onClick={() => openExample(true)}>
                运行澄江示例 <ArrowRightOutlined aria-hidden />
              </button>
            </div>
          </section>
          <section className="dx-viewer-example">
            <StationDiagram
              className="dx-viewer-cover is-panorama-light"
              role="img"
              aria-label="东港配电室双主变、分段母联与四路 10kV 馈线完整全貌图"
              preserveAspectRatio="xMidYMid meet"
              focusable="false"
            />
            <div>
              <h2>东港配电室 <span>本地模拟</span></h2>
              <p>10 kV · 双进线、母联与四路馈线</p>
              <button type="button" disabled={loading}
                onClick={() => { setError(null); setDrawing(stationExample()) }}>
                运行东港示例 <ArrowRightOutlined aria-hidden />
              </button>
            </div>
          </section>
          <section className="dx-viewer-example">
            <RenewableDiagram
              className="dx-viewer-cover is-panorama-light"
              role="img"
              aria-label="云岚光储充站公共并网点与光伏、风电、储能、超充四支路完整全貌图"
              preserveAspectRatio="xMidYMid meet"
              focusable="false"
            />
            <div>
              <h2>云岚光储充站 <span>本地模拟</span></h2>
              <p>0.4 kV · 双向功率与开关分合</p>
              <button type="button" disabled={loading} onClick={() => openExample(false)}>
                运行光储充示例 <ArrowRightOutlined aria-hidden />
              </button>
            </div>
          </section>
          <section className="dx-viewer-example">
            <NodemapDiagram
              className="dx-viewer-cover is-nodemap-cover"
              role="img"
              aria-label="跨江特高压交直流、燃机电源与多电压等级完整节点地图"
              preserveAspectRatio="xMidYMid meet"
              focusable="false"
            />
            <div>
              <h2>长洲主网节点地图 <span>6 工况 · 2D / 2.5D</span></h2>
              <p>燃机 / 换流站 / 架空跨江飞线 · 立体沙盘</p>
              <button type="button" disabled={loading} onClick={() => void openNodeMap()}>
                运行节点地图示例 <ArrowRightOutlined aria-hidden />
              </button>
            </div>
          </section>
          <section className="dx-viewer-example">
            <HeatstationDiagram
              className="dx-viewer-cover is-scada-cover"
              role="img"
              aria-label="双线板式换热器、四泵直点控制与透明视窗动态波浪液位组态大屏"
              preserveAspectRatio="xMidYMid meet"
              focusable="false"
            />
            <div>
              <h2>长洲智慧换热站 <span>2D / 2.5D</span></h2>
              <p>泵阀画布直控 · 旋转叶轮 · 波浪液位与趋势</p>
              <button type="button" disabled={loading} onClick={() => void openHeatStation()}>
                运行换热站示例 <ArrowRightOutlined aria-hidden />
              </button>
            </div>
          </section>
        </div>
        <div className="dx-viewer-subcases">
          <div className="dx-viewer-subcase-info">
            <strong>东港配电示范 · 多画面下钻（2 页）</strong>
            <span className="dx-viewer-subcase-tag">多页工程 · 下钻聚焦</span>
            <p>主接线总图下钻至 1 号主变细部子画面，支持返回面包屑与跨页共享实时测点</p>
          </div>
          <button type="button" className="dx-viewer-subcase-btn" disabled={loading} onClick={() => void openMultiPageDemo()}>
            运行多页下钻示范 <ArrowRightOutlined aria-hidden />
          </button>
        </div>
        {error && (
          <div role="alert" className="dx-viewer-alert">
            <div className="dx-viewer-alert-head">
              <AlertOutlined aria-hidden />
              <span>{error.summary}</span>
            </div>
            <ImportDiagnosticsList issues={error.issues} truncated={error.truncated} />
          </div>
        )}
        <aside>
          <SafetyOutlined aria-hidden />
          <span>工程只在本机读取。外部数据源需逐一确认后才会连接。退出运行会断开连接并清空本次记录。</span>
        </aside>
      </main>
    </>}
  </div>
}
