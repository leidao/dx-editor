import { createRoot } from 'react-dom/client'
import { App as AntApp, ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import '@/css/reset.css'
import '@/css/common.scss'
import 'uno.css'

const host = document.getElementById('root')!
// Keep the two imports in separate statements. Merging them into one
// conditional expression can give Vite the editor preload list in both modes.
async function entry() {
  const mode = new URL(window.location.href).searchParams.get('mode')
  if (mode === 'nodemap') {
    document.title = 'DX 电网节点地图'
    const { default: NodeMap } = await import('./nodemap')
    return <NodeMap />
  }
  if (mode === 'viewer') {
    document.title = 'DX 运行查看器'
    const { default: Viewer } = await import('./monitor/viewer')
    return <Viewer />
  }
  const { default: App } = await import('./App')
  return <App />
}

entry().then(screen => createRoot(host).render(
  <ConfigProvider locale={zhCN} button={{ autoInsertSpace: false }} theme={{
    token: {
      colorPrimary: '#1767DD', colorText: '#183452', colorTextSecondary: '#617895', colorBorder: '#D3DFEC',
      colorSuccess: '#008879', colorWarning: '#CE5B18', borderRadius: 6,
      fontFamily: '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
    }
  }}>
    <AntApp component={false}>{screen}</AntApp>
  </ConfigProvider>
)).catch(error => {
  console.error(error)
  host.textContent = '加载失败，请检查网络和静态资源后刷新页面。'
})
