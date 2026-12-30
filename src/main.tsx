import { createRoot } from 'react-dom/client'
import { App as AntApp, ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import '@/css/reset.css'
import '@/css/variables.scss'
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
      colorPrimary: '#1D4ED8',
      colorPrimaryHover: '#1E40AF',
      colorPrimaryActive: '#1E3A8A',
      colorLink: '#1D4ED8',
      colorLinkHover: '#1E40AF',
      colorLinkActive: '#1E3A8A',
      colorText: '#0F172A',
      colorTextSecondary: '#475569',
      colorTextTertiary: '#64748B',
      colorTextPlaceholder: '#64748B',
      colorTextDisabled: '#94A3B8',
      colorBorder: '#E2E8F0',
      colorBorderSecondary: '#E2E8F0',
      colorBgContainer: '#FFFFFF',
      colorBgElevated: '#FFFFFF',
      colorBgLayout: '#F1F5F9',
      colorBgContainerDisabled: '#F8FAFC',
      colorSuccess: '#047857',
      colorWarning: '#C2410C',
      colorError: '#DC2626',
      borderRadius: 6,
      borderRadiusSM: 4,
      borderRadiusLG: 8,
      fontSize: 13,
      fontSizeSM: 12,
      fontSizeLG: 14,
      controlHeightSM: 24,
      controlHeight: 28,
      controlHeightLG: 32,
      boxShadowSecondary: '0 4px 16px rgba(15, 23, 42, 0.10)',
      fontFamily: '"Inter", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
    },
    components: {
      Button: {
        controlHeightSM: 24,
        controlHeight: 28,
        controlHeightLG: 32,
        defaultBorderColor: '#CBD5E1',
        defaultColor: '#475569',
        defaultHoverBorderColor: '#CBD5E1',
        defaultHoverBg: '#F1F5F9',
        defaultHoverColor: '#0F172A',
        defaultActiveBg: '#E2E8F0',
        defaultActiveColor: '#0F172A',
        textHoverBg: '#F1F5F9',
        primaryShadow: 'none',
        defaultShadow: 'none'
      },
      Input: {
        controlHeightSM: 24,
        controlHeight: 28,
        controlHeightLG: 32,
        activeShadow: '0 0 0 2px rgba(59, 130, 246, 0.16)'
      },
      InputNumber: {
        controlHeightSM: 24,
        controlHeight: 28,
        controlHeightLG: 32,
        activeShadow: '0 0 0 2px rgba(59, 130, 246, 0.16)'
      },
      Select: {
        controlHeightSM: 24,
        controlHeight: 28,
        controlHeightLG: 32,
        optionSelectedBg: '#EFF6FF',
        optionSelectedColor: '#1D4ED8'
      },
      Tabs: {
        itemColor: '#475569',
        itemHoverColor: '#1D4ED8',
        itemSelectedColor: '#1D4ED8',
        inkBarColor: '#1D4ED8',
        titleFontSize: 13,
        titleFontSizeSM: 13
      },
      Table: {
        headerBg: '#F8FAFC',
        headerColor: '#475569',
        borderColor: '#E2E8F0',
        rowHoverBg: '#F8FAFC',
        cellFontSize: 13,
        cellFontSizeSM: 12
      },
      Modal: {
        titleFontSize: 14,
        borderRadiusLG: 8
      }
    }
  }}>
    <AntApp component={false}>{screen}</AntApp>
  </ConfigProvider>
)).catch(error => {
  console.error(error)
  host.textContent = '加载失败，请检查网络和静态资源后刷新页面。'
})
