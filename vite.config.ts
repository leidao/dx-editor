/*
 * @Description:
 * @Author: ldx
 * @Date: 2022-04-06 14:45:22
 * @LastEditors: ldx
 * @LastEditTime: 2024-10-20 11:06:36
 */
import legacy from '@vitejs/plugin-legacy'
import react from '@vitejs/plugin-react'
// import * as fs from 'fs'
import LessPluginImportNodeModules from 'less-plugin-import-node-modules'
// import lessToJS from 'less-vars-to-js'
import path from 'path-browserify'
import { presetUno } from 'unocss'
import Unocss from 'unocss/vite'
import { defineConfig, type PreviewServer, type ViteDevServer } from 'vite'
import svgr from 'vite-plugin-svgr'

// Preserve the original /dx-editor bookmark, including any query parameters.
function redirectBookmark(server: ViteDevServer | PreviewServer) {
  const base = server.config.base
  const bookmark = base.slice(0, -1)
  server.middlewares.use((request, response, next) => {
    const url = request.url || '/'
    if (!bookmark || url.split('?', 1)[0] !== bookmark) return next()
    response.writeHead(302, { Location: base + url.slice(bookmark.length) })
    response.end()
  })
}

export default defineConfig({
  plugins: [
    { name: 'dx-entry', configureServer: redirectBookmark, configurePreviewServer: redirectBookmark },
    react(),
    svgr(),
    // 可以直接使用index.less文件名，会导致debug不准
    // autoCSSModulePlugin(),
    legacy({
      targets: ['ie >= 11'],
      additionalLegacyPolyfills: ['regenerator-runtime/runtime']
    }),
    Unocss({
      presets: [
        presetUno()
        // ...custom presets
      ]
      // safelist: safelist
    })
  ],
  build: {
    outDir: 'docs'
  },
  base: '/dx-editor/',
  server: {
    port: 8004,
    open: !process.env.DX_HEADLESS,
    host:true,
    // 接口代理地址设置
    proxy: {}
  },
  css: {
    preprocessorOptions: {
      scss: { api: 'modern' },
      less: {
        // 全局导入
        additionalData: '@import "./src/css/variables.scss";',
        // 支持内联 JavaScript
        javascriptEnabled: true,
        module: true,
        // 解析第三方包的less样式
        plugins: [new LessPluginImportNodeModules()]
        // 重写 less 变量，定制样式
        // modifyVars: themeVariables
      }
    }
  },
  resolve: {
    alias: {
      // 路径别名设置
      '@': path.resolve(__dirname, 'src'),
      '~': path.resolve(__dirname, 'node_modules/')
    }
  }
})
