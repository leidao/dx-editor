# DX-Editor UI 外壳设计契约（DESIGN.md）

> 适用范围：仅覆盖 `dx-editor` 外围工作台壳层（约 1 万行：`src/App.*`、`src/dxEditor/components/**`、`src/monitor/manager/**`、`src/monitor/preview/**`、`src/monitor/viewer/**`、`src/monitor/BindingEditor.tsx`、`src/nodemap/index.tsx` 及对应 `.scss`）。

## 1. 产品定位与美学基调

- **视觉定位**：对标 Cursor / Linear / Figma 的**克制、高密度工业工程工具**，服务配电单线图（SLD）、2D/2.5D 组态与电网潮流沙盘的长时间精准作业。
- **核心原则**：画布永远是唯一视觉主角，外壳退后为低饱和中性灰；信息密度优先于装饰留白；控件对齐可预期、数字稳定不抖动。
- **明确禁止（反 AI 味红线）**：
  - 禁止营销页大留白、Hero 标语、装饰性徽章/呼吸脉冲点（真实运行态告警闪烁除外）。
  - 禁止主按钮及面板使用 `linear-gradient` 紫蓝/亮蓝渐变（须移除 `App.scss`、`viewer.scss` 现有渐变）与宽扩散阴影/毛玻璃。
  - 禁止卡片套卡片、同色块重复描边与非语义左侧彩条（`side-tab` 报错/提示框统一改用浅语义底 + 1px 整框 + 前置图标）。

## 2. 锁死禁改区（硬红线）

以下模块与色彩属于 **3.5 万行核心引擎与工业业务语义**，换壳期间**零改动**：

- **冻结代码**：`src/dxCanvas/**`（渲染/命中/几何/对象）、`src/dxEditor/history/**`（撤销重做栈）、拓扑/导线/连接点/平行通道、工程存储与 `normalizeDocument`、PNG/SVG 导出引擎。
- **冻结画布语义色**：所有画布内电力电压等级配色、带电/失电状态色、运行态告警红（如 `#E11D48`）/越限橙黄/健康绿、潮流方向色与工艺设备色板，外壳 Token 严禁侵入或覆写画布绘制上下文。

## 3. 外壳 Design Tokens（唯一真相源）

### 3.1 中性灰表面 4 阶与语义色（亮色工程主题）

| 角色 | CSS 变量 | 色值 | 用途与对比度要求 |
| :--- | :--- | :--- | :--- |
| S0 画布衬底 | `--dx-bg-canvas` | `#F1F5F9` | 画布外围工作区衬底 |
| S1 面板底色 | `--dx-bg-panel` | `#F8FAFC` | 工具栏、侧栏标签头、状态栏、表头 |
| S2 表面/控件 | `--dx-bg-surface` | `#FFFFFF` | 顶栏、属性面板、输入框、主表格区 |
| S3 浮层表面 | `--dx-bg-elevated` | `#FFFFFF` | 下拉菜单、Popover、Modal（配 `0 4px 16px rgba(15,23,42,.10)`） |
| 边框 常规/强调 | `--dx-border` / `--dx-border-strong` | `#E2E8F0` / `#CBD5E1` | 面板分割线、控件描边 |
| 交互主色 | `--dx-accent` / `--dx-accent-soft` | `#1D4ED8` / `#EFF6FF` | 唯一主色，同步绑定 antd `colorPrimary` 与 `colorLink` |
| 文本 主/次/弱 | `--dx-text` / `--dx-text-2` / `--dx-text-3` | `#0F172A` / `#475569` / `#64748B` | 主文 ≥12:1，次文 ≥7:1，弱文/占位 ≥4.6:1（全达 WCAG AA） |
| 壳层状态色 | `--dx-ok` / `--dx-warn` / `--dx-danger` | `#047857` / `#C2410C` / `#DC2626` | 校验条、表单报错、危险确认（浅底文字须 ≥4.5:1） |
| 危险浅底文本 | `--dx-danger-text` | `#B91C1C` | 压在 `--dx-danger-soft`（`#FEF2F2`）上的报错/告警文字（实测 5.91:1，达 WCAG AA） |

> 同步清理历史分裂：全面收敛 `#1767DD` / `#1D4ED8` / antd 默认 `#1677FF` 三套蓝为单一 `--dx-accent: #1D4ED8`；覆写 `colorTextPlaceholder: '#64748B'` 消除 `1.8:1` 低对比占位符；关闭 `.ant-tabs-tab-active` 默认 `text-shadow`。

### 3.2 间距栅格、字号与控件高度

- **4px 间距栅格**：间距/内外边距严格取 `4 / 8 / 12 / 16 / 24px`；壳层高度收敛为顶栏 `48px`、工具栏 `36px`、面板标题 `36px`、状态栏 `24px`。
- **圆角三档**：`4px`（小标签/行内控件）、`6px`（按钮/输入框/下拉）、`8px`（弹窗/浮层容器）；淘汰 21 种碎片圆角。
- **字号三档（淘汰所有 `<12px` 与小数点字号）**：
  - `12px / 1.4`：辅助标签、表头、快捷键提示、状态栏、表单说明。
  - `13px / 1.45`：工具栏、属性项、列表行、正文控件默认字号。
  - `14px / 1.4`：顶栏文档名、面板/弹窗主标题、关键聚合数值。
- **字体与数字等宽铁律**：正文字体 `"Inter", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`；所有测点值、坐标/尺寸、缩放比、时间戳、告警与对象计数强制 `font-variant-numeric: tabular-nums`。
- **控件高度三档**：
  - `24px`（`small`）：表格行内操作、紧凑开关、过滤芯片、微调步进器。
  - `28px`（`middle` 默认）：工具栏图标按钮、左右面板输入框/下拉/数字框。
  - `32px`（`large`）：顶栏主操作按钮、弹窗主确认按钮、主搜索框。

### 3.3 五态交互规范

| 状态 | 视觉规则 |
| :--- | :--- |
| `hover` | 浅灰底 `#F1F5F9`（主按钮降阶 `#1E40AF`），边框升至 `#CBD5E1`，过渡 `120ms ease`，严禁引发布局位移 |
| `active` | 按下底 `#E2E8F0`（主按钮 `#1E3A8A`），无缩放抖动 |
| `selected` | 淡蓝底 `--dx-accent-soft` + 蓝字 `--dx-accent` + `inset 0 0 0 1px #BFDBFE`（Tab 底部 `2px` 实线），`font-weight: 600` |
| `disabled` | 文本 `#94A3B8`，底色 `#F8FAFC`，`cursor: not-allowed`，保留可辨识边框，移除 hover 响应 |
| `focus` | 仅 `:focus-visible` 显示 `outline: 2px solid #3B82F6; outline-offset: -1px`，禁止无替代地 `outline: none` |

## 4. 单一实现源与工程约束

- **唯一样式技术栈**：**`antd 5 ConfigProvider theme` + 全局 CSS 变量**。
  - `src/css/variables.scss` 声明全部 `--dx-*` Token（`:root`）；
  - `src/main.tsx` 单点配置 `ConfigProvider theme`（统一 `token` 与 `components.Button/Input/Select/Tabs/Table/Modal` 紧凑高度），局部 `Modal` 仅允许覆写 `motion: false`，不得重设色值。
- **明确禁止**：禁止引入 Tailwind CSS / shadcn/ui / 新 CSS-in-JS 库；禁止新增 UnoCSS 原子类，分批清退现有 14 个文件中的 UnoCSS 残留（收口后移除 `unocss` 依赖）；禁止新增 `!important` 覆盖 antd（现有 37 处随 PR 消化）。
- **134 处内联 `style={{}}` 红线**：
  - **119 处静态内联样式全部清零**，迁移为语义化 SCSS 类 + Token；
  - **15 处运行态动态样式合法保留**（虚拟列表 `top/height`、浮层定位 `left/top`、进度比例 `ratio%`、画布/色板/图例动态色值）。

## 5. 分阶段 PR 清理路线与验收门禁

| 阶段 | 范围与核心交付 | 清理内联数 |
| :--- | :--- | :---: |
| **PR-1 底座统一** | 落地 `src/css/variables.scss` 与 `src/main.tsx` 唯一 `ConfigProvider`（补齐 `colorLink` / `colorTextPlaceholder` 与组件高度） | 0（底座） |
| **PR-2 编辑器主壳** | 重整 `App.scss`、顶栏/菜单、工具栏、左右面板；修复 3 项渲染态低对比度；移除主按钮渐变与菜单栏 UnoCSS | 13 处 |
| **PR-3 数据管理台** | 清理 `PointsPanel.tsx`（34）、`EntitiesPanel.tsx`（25）、`SourcesPanel.tsx`（24）静态内联，统一表格/表单/报错框 | 83 处 |
| **PR-4 绑定与运行态壳** | 清理 `BindingEditor.tsx`（12）、`nodemap/index.tsx`（9 静态）及 `preview/`、`viewer/`、`bays/` 106 处 `<12px` 字号与残余 UnoCSS | 23 处 |

### 合并验收标准（每 PR 必过）

1. **画布像素零差异**：Playwright 对比换壳前后 `<canvas>` 区域像素 **0 差异**，导出 PNG/SVG 与图元交互用例全过。
2. **全量单测全绿**：`npm test`（当前 479 项 / 含新增与 e2e 回归 550+ 验收口径）**100% 通过**，`npm run typecheck` 与 `npm run lint` 零错误。
3. **渲染态自动门禁**：零安装执行 `npx --yes impeccable detect http://localhost:<port>/dx-editor/`，**对比度与 `DESIGN.md` Token 漂移 0 失败**（静态扫描忽略 `.ts` 泛型 `broken-image` 误报）。
4. **人工规则复核**：按 `web-design-guidelines` 核查弹窗表单、键盘焦点环、长文案截断与 `tabular-nums` 一致性。
