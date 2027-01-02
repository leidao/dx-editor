import { useSyncExternalStore, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { App as AntApp, ConfigProvider, theme as antdTheme, type ThemeConfig } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { getWorkbenchTheme, subscribeWorkbenchTheme } from '@/shared/themeStore'
import '@/css/reset.css'
import '@/css/variables.scss'
import '@/css/common.scss'

const SHARED_FONT_FAMILY = '"Inter", "Public Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif'

const LIGHT_ANTD_THEME: ThemeConfig = {
  algorithm: antdTheme.defaultAlgorithm,
  token: {
    colorPrimary: '#2C5E58',
    colorPrimaryHover: '#224A45',
    colorPrimaryActive: '#1B3B37',
    colorLink: '#2C5E58',
    colorLinkHover: '#224A45',
    colorLinkActive: '#1B3B37',
    colorText: '#162423',
    colorTextSecondary: '#4A625E',
    colorTextTertiary: '#506561',
    colorTextPlaceholder: '#506561',
    colorTextDisabled: '#8C9E9A',
    colorBorder: '#D5D2C8',
    colorBorderSecondary: '#E3DFD5',
    colorBgContainer: '#FFFFFF',
    colorBgElevated: '#FBF9F4',
    colorBgLayout: '#F3EFE6',
    colorBgContainerDisabled: '#F4F1E8',
    colorSuccess: '#1F5C48',
    colorWarning: '#944A15',
    colorError: '#B83B2A',
    borderRadius: 6,
    borderRadiusSM: 4,
    borderRadiusLG: 8,
    fontSize: 13,
    fontSizeSM: 12,
    fontSizeLG: 14,
    controlHeightSM: 24,
    controlHeight: 28,
    controlHeightLG: 32,
    boxShadowSecondary: '0 10px 28px rgba(22, 36, 35, 0.09), 0 2px 6px rgba(22, 36, 35, 0.04)',
    fontFamily: SHARED_FONT_FAMILY
  },
  components: {
    Button: {
      controlHeightSM: 24,
      controlHeight: 28,
      controlHeightLG: 32,
      defaultBg: '#FFFFFF',
      defaultBorderColor: '#CFCBC0',
      defaultColor: '#4A625E',
      defaultHoverBorderColor: '#B8B3A6',
      defaultHoverBg: '#EDE8DC',
      defaultHoverColor: '#162423',
      defaultActiveBg: '#E5DFD2',
      defaultActiveColor: '#162423',
      textHoverBg: '#EDE8DC',
      primaryShadow: 'none',
      defaultShadow: 'none'
    },
    Input: {
      controlHeightSM: 24,
      controlHeight: 28,
      controlHeightLG: 32,
      activeShadow: '0 0 0 2px rgba(44, 94, 88, 0.16)'
    },
    InputNumber: {
      controlHeightSM: 24,
      controlHeight: 28,
      controlHeightLG: 32,
      activeShadow: '0 0 0 2px rgba(44, 94, 88, 0.16)'
    },
    Select: {
      controlHeightSM: 24,
      controlHeight: 28,
      controlHeightLG: 32,
      optionSelectedBg: 'rgba(44, 94, 88, 0.10)',
      optionSelectedColor: '#224A45'
    },
    Tabs: {
      itemColor: '#4A625E',
      itemHoverColor: '#2C5E58',
      itemSelectedColor: '#224A45',
      inkBarColor: '#2C5E58',
      titleFontSize: 13,
      titleFontSizeSM: 13
    },
    Table: {
      headerBg: '#F4F0E6',
      headerColor: '#4A625E',
      borderColor: '#E3DFD5',
      rowHoverBg: '#F7F4EC',
      cellFontSize: 13,
      cellFontSizeSM: 12
    },
    Modal: {
      contentBg: '#FBF9F4',
      headerBg: '#FBF9F4',
      titleFontSize: 14,
      borderRadiusLG: 8
    }
  }
}

const DARK_ANTD_THEME: ThemeConfig = {
  algorithm: antdTheme.darkAlgorithm,
  token: {
    colorPrimary: '#6BA89A',
    colorPrimaryHover: '#7FC0B1',
    colorPrimaryActive: '#579385',
    colorLink: '#96D2C4',
    colorLinkHover: '#B0E0D5',
    colorLinkActive: '#7FC0B1',
    colorText: '#EFECE4',
    colorTextSecondary: '#A2BBB6',
    colorTextTertiary: '#8BA8A2',
    colorTextPlaceholder: '#8BA8A2',
    colorTextDisabled: '#58736E',
    colorBorder: 'rgba(142, 184, 174, 0.22)',
    colorBorderSecondary: 'rgba(142, 184, 174, 0.14)',
    colorBgContainer: '#1A2B29',
    colorBgElevated: '#162624',
    colorBgLayout: '#0E1716',
    colorBgSpotlight: '#223836',
    colorBgContainerDisabled: '#13201F',
    colorSuccess: '#79C7AF',
    colorWarning: '#F0AE75',
    colorError: '#E06250',
    borderRadius: 6,
    borderRadiusSM: 4,
    borderRadiusLG: 8,
    fontSize: 13,
    fontSizeSM: 12,
    fontSizeLG: 14,
    controlHeightSM: 24,
    controlHeight: 28,
    controlHeightLG: 32,
    boxShadowSecondary: '0 12px 32px rgba(4, 10, 9, 0.56), 0 2px 6px rgba(4, 10, 9, 0.38)',
    fontFamily: SHARED_FONT_FAMILY
  },
  components: {
    Button: {
      controlHeightSM: 24,
      controlHeight: 28,
      controlHeightLG: 32,
      defaultBg: '#1A2B29',
      defaultBorderColor: 'rgba(142, 184, 174, 0.22)',
      defaultColor: '#A2BBB6',
      defaultHoverBorderColor: 'rgba(142, 184, 174, 0.34)',
      defaultHoverBg: '#223836',
      defaultHoverColor: '#EFECE4',
      defaultActiveBg: '#294340',
      defaultActiveColor: '#EFECE4',
      textHoverBg: '#223836',
      primaryColor: '#0C1716',
      primaryShadow: 'none',
      defaultShadow: 'none'
    },
    Input: {
      controlHeightSM: 24,
      controlHeight: 28,
      controlHeightLG: 32,
      activeShadow: '0 0 0 2px rgba(107, 168, 154, 0.22)'
    },
    InputNumber: {
      controlHeightSM: 24,
      controlHeight: 28,
      controlHeightLG: 32,
      activeShadow: '0 0 0 2px rgba(107, 168, 154, 0.22)'
    },
    Select: {
      controlHeightSM: 24,
      controlHeight: 28,
      controlHeightLG: 32,
      optionSelectedBg: 'rgba(107, 168, 154, 0.18)',
      optionSelectedColor: '#7FC0B1'
    },
    Tabs: {
      itemColor: '#A2BBB6',
      itemHoverColor: '#7FC0B1',
      itemSelectedColor: '#7FC0B1',
      inkBarColor: '#6BA89A',
      titleFontSize: 13,
      titleFontSizeSM: 13
    },
    Table: {
      headerBg: '#13201F',
      headerColor: '#A2BBB6',
      borderColor: 'rgba(142, 184, 174, 0.14)',
      rowHoverBg: '#223836',
      cellFontSize: 13,
      cellFontSizeSM: 12
    },
    Modal: {
      contentBg: '#162624',
      headerBg: '#162624',
      titleFontSize: 14,
      borderRadiusLG: 8
    },
    Tooltip: {
      colorBgSpotlight: '#223836',
      colorTextLightSolid: '#EFECE4'
    }
  }
}

function ThemedRoot({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  return (
    <ConfigProvider
      locale={zhCN}
      button={{ autoInsertSpace: false }}
      theme={mode === 'dark' ? DARK_ANTD_THEME : LIGHT_ANTD_THEME}
    >
      <AntApp component={false}>{children}</AntApp>
    </ConfigProvider>
  )
}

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
  <ThemedRoot>{screen}</ThemedRoot>
)).catch(error => {
  console.error(error)
  host.textContent = '加载失败，请检查网络和静态资源后刷新页面。'
})
