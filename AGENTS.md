# DX-Editor 开发指南（AGENTS.md）

## 1. 架构分层与单向依赖边界（W4 收官态）

全仓实现 **0 跨层依赖历史基线、0 运行时循环依赖**，严格遵守单向 DAG：

- `src/dxEditor/`（UI + 编辑器控制器）→ `src/shared/` + `src/monitor/` + `src/dxCanvas/` + `#core/*`
- `src/monitor/`（运行预览、查看器、工程校验与导出）→ `src/shared/` + `src/dxCanvas/` + `#core/*`
- `src/nodemap/`（2500+ 节点地图与 2.5D 潮流沙盘，懒加载插件）→ `src/monitor/model` + `src/dxCanvas/` + `#core/*`
- `src/shared/`（跨模块轻量浏览器/画布共享层：主题存储、焦点判断、懒加载错误边界、导线场景几何）→ `src/dxCanvas/` + `#core/*`
- `scripts/dx-cli.ts`（无头 CLI）→ `#core/*`
- `src/core/`（纯数据与纯算法内核，内部统一走 `#core/*`，可擦除 TS 语法，禁 `enum` 与构造函数参数属性，Node 24 原生直跑）

### `src/core/` 模块地图
- `doc/`：文档存储与结构化补丁引擎（`store.ts`）、增量索引、挂靠标签锚点（`anchor.ts`）、事件名常量（`events.ts`）
- `topology/`：电气连通图、带电推导、导线端点同步与校验（`wireData.ts`）、平行车道与跨线跳弧几何
- `geometry/`：2D 仿射变换（区分 `anchorWorldMatrix` 与 `contentWorldMatrix`）与包围盒计算
- `ai/`：两段式读图摘要（`reader.ts`）、8 种局部改图 `EditOp` 解析/隔离预演/事务编译
- `symbol/` & `svg/`：内置工业/电力符号目录、图片安全自检、`exportSvg`/`bakeSvg` 共享安全辅助（`svgSafe.ts`）
- `theme/`：色彩数学、宋韵双主题画布调色板与白纸打印深墨转换（`printInk.ts`）
- `formula/` & `interlock/` & `delivery/` & `text/`：公式求值 DAG、电气五防闭锁与操作票、BOM/端子表与防注入 CSV、电网文本归一化与拼音索引
- `plugins/`：按需懒加载插件契约与注册表（`gridNodeMapPlugin.ts`）

### `pnpm run guard` 自动检查规则（`scripts/dep-baseline.json` 已清零为 `0` 条）
- `DX-DEP-001`：`src/core/**` 严禁运行时依赖 `react`/`antd`/DOM/样式/`dxCanvas` 或访问 `window`/`document`（零容忍）。
- `DX-DEP-002`：`src/monitor/**` 严禁运行时依赖 `src/dxEditor/**`（0 基线，零容忍）。
- `DX-DEP-003`：`src/monitor/preview/**` 严禁运行时依赖 `src/nodemap/**`（经 `#core/plugins/*` 解耦，0 基线）。
- `DX-DEP-004`：`src/shared/**` 严禁反向运行时依赖 `src/dxEditor/**`、`src/monitor/**` 或 `src/nodemap/**`。
- `DX-CYCLE-001`：基于 AST Tarjan SCC 扫描全仓 `src/**`，严禁任何运行时模块循环依赖（`import type` 除外）。

## 2. 六条硬规矩

1. **修改统一走文档命令**：所有文档增删改统一经 `src/core/doc/store.ts`（`DocStore.transact`）与 `src/dxEditor/commands/` 执行，禁止在面板或工具里直接改画布对象再发事件。
2. **画布图元只由 `sceneSync` 同步**：文档数据到 `dxCanvas` 场景节点的增量同步集中在 `src/dxEditor/sceneSync.ts`，界面组件不直接拼装或篡改画布实例。
3. **端口读写统一走辅助函数**：统一使用 `getSymbolPorts` 与 `setSymbolPorts` 读写端口，禁止业务代码直接读写 `userData.ellipseData`。
4. **区分锚点矩阵与内容矩阵**：定位与接线对齐看 `anchorWorldMatrix`，包围盒与碰撞拾取看 `contentWorldMatrix`，两者不可混用。
5. **临时路由几何绝不写回文档**：跨线跳弧（Jump Arcs）和平行车道偏移只属于画布临时渲染几何，绝不写入保存或导出的工程 JSON。
6. **绝不放松 `checkImage()`**：所有导入或生成的图片与 SVG 必须经过完整安全校验（`src/monitor/document.ts` 的 `checkImage()`），严禁放宽白名单；`exportSvg`（XML 实体转义）与 `bakeSvg`（禁 `&`/`@`/`url(`）安全边界严格分离。

## 3. 「要做 X 改哪里」速查表

| 你要做的事 | 改动位置与做法 |
| :--- | :--- |
| 加纯数据模块 / 搬进 `core/` | 在 `src/core/<领域>/` 新建 `.ts`（单文件 `<= 300` 行），内部走 `#core/*` 引用，配同名 `.test.ts`；旧路径留 1 行 `export *` 兼容调用方。 |
| 改编辑器交互 / 多页 / 导入导出 | 按职责改 `src/dxEditor/` 下的 `interactionController.ts`、`pageController.ts`、`documentIo.ts`、`docRuntimeController.ts`，保持 `index.ts` 轻量装配与 0 循环依赖。 |
| 加校验规则 | 文档结构与图片安全校验（`checkImage`）改 `src/monitor/document.ts`；工程预检改 `src/monitor/inspection.ts`；纯拓扑/公式校验沉入 `src/core/`。 |
| 加图元 | 内置符号改 `src/core/symbol/` 与 `src/dxEditor/customSymbol/builtinSymbols.ts`；自定义图元模板与烘焙改 `src/dxEditor/customSymbol/`，必过 `checkImage()`。 |
| 加命令 / AI 操作 | 编辑动作经 `src/dxEditor/commands/` 调 `DocStore.transact`；局部改图 `EditOp` 改 `src/core/ai/`，AI 抽屉与 DSL 改 `src/dxEditor/ai/` 与 `src/dxEditor/dsl/`。 |
| 加懒加载插件 | 在 `src/core/plugins/` 定义纯数据契约与注册表，外层按需 `import()` 注册，避免重模块回流首屏 `App-*.js`。 |

## 4. 常用验证与无头 CLI 命令

```bash
pnpm run guard       # 检查分层依赖边界（0 基线）+ 全仓 0 运行时循环依赖 + 大文件提示
pnpm run test:core   # Node 24 直跑 src/core 纯内核单测（< 1s）
pnpm typecheck       # 同时检查主 tsconfig.json 与 tsconfig.core.json
pnpm lint            # ESLint 静态检查（要求 0 错误 0 警告）
pnpm test            # 全量单元与集成测试（含 src/core/**/*.test.ts）
pnpm run dx -- validate <file.dx.json>                       # 无头校验 Schema / 端口 / 导线一致性
pnpm run dx -- summary <file.dx.json> [--page <id>] [--json] # 输出零 SVG 泄漏的紧凑拓扑摘要
pnpm run dx -- apply-ops <file.dx.json> --ops <ops.json> [--dry-run] [-o <out.dx.json>]
```

> 构建验证请输出到临时目录（如 `npx vite build --outDir /tmp/dx-v2-w4-build`）并在验证后清理，未获发版指令前严禁覆盖 `docs/`。
