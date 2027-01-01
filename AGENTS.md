# DX-Editor 开发指南（AGENTS.md）

## 1. 目标分层（W2 起逐步落地）

全仓目标架构按职责单向依赖，严禁反向引用：

- `ui/` → `editor/` + `core/`
- `editor/` → `sceneSync` + `core/`
- `sceneSync` → `dxCanvas` + `core/`
- `plugins` → `core/`
- `cli` → `core/`

当前真实仓库目录对应关系（其中 `cli/`、`plugins/` 将在后续波次落地）：
- `src/dxEditor/`：编辑器与界面组件（含 `src/dxEditor/sceneSync.ts` 增量画布同步器与 `src/dxEditor/commands/` 文档命令辅助层）
- `src/monitor/`：运行预览、查看器与工程数据模型
- `src/dxCanvas/`：2D 画布渲染底座
- `src/nodemap/`：独立节点地图与电网潮流沙盘模块
- `src/core/`：最底层纯数据结构与纯算法内核（含 `src/core/doc/store.ts` 文档存储与补丁引擎；内部互引统一走 `#core/*`，保持可擦除 TypeScript 语法，禁 `enum` 与构造函数参数属性，由 Node 24 原生直跑快测）

`pnpm run guard` 当前强制执行 3 条分层依赖规则：
- `DX-DEP-001`：`src/core/**` 严禁运行时依赖 `react`、`react-dom`、`antd`、浏览器 DOM/样式模块、`dxCanvas` 类，以及访问全局 `window`/`document`（零容忍）。
- `DX-DEP-002`：`src/monitor/**` 严禁新增对 `src/dxEditor/**` 的运行时依赖（既有历史项只减不增）。
- `DX-DEP-003`：`src/monitor/preview/**` 严禁新增对 `src/nodemap/**` 的运行时依赖（既有历史项只减不增）。

## 2. 六条硬规矩

1. **修改统一走文档命令**：所有文档增删改统一经 `src/core/doc/store.ts`（`DocStore.transact`）与 `src/dxEditor/commands/` 执行，禁止在面板或工具里直接改画布对象再发事件。
2. **画布图元只由 `sceneSync` 同步**：文档数据到 `dxCanvas` 场景节点的增量同步集中在 `src/dxEditor/sceneSync.ts`，界面组件不直接拼装或篡改画布实例。
3. **端口读写统一走辅助函数**：统一使用 `getSymbolPorts` 与 `setSymbolPorts` 读写端口，禁止业务代码直接读写 `userData.ellipseData`。
4. **区分锚点矩阵与内容矩阵**：定位与接线对齐看 `anchorWorldMatrix`，包围盒与碰撞拾取看 `contentWorldMatrix`，两者不可混用。
5. **临时路由几何绝不写回文档**：跨线跳弧（Jump Arcs）和平行车道偏移只属于画布临时渲染几何，绝不写入保存或导出的工程 JSON。
6. **绝不放松 `checkImage()`**：所有导入或生成的图片与 SVG 必须经过完整安全校验（位于 `src/monitor/document.ts` 的 `checkImage()`），严禁放宽白名单或跳过检查。

## 3. 「要做 X 改哪里」速查表

| 你要做的事 | 改动位置与做法 |
| :--- | :--- |
| 加纯数据模块 / 搬进 `core/` | 在 `src/core/<领域>/` 新建 `.ts`（单文件建议 `<= 300` 行），内部走 `#core/*` 引用，配同名 `.test.ts`；旧路径留 1 行 `export * from '#core/...'` 兼容调用方。 |
| 加校验规则 | 文档结构与图片安全校验（`checkImage`）改 `src/monitor/document.ts`；工程预检提示改 `src/monitor/inspection.ts`；纯拓扑/公式校验优先沉入 `src/core/`。 |
| 加图元 | 内置电力与工业标准符号改 `src/dxEditor/customSymbol/builtinSymbols.ts`；自定义图元模板与清洗改 `src/dxEditor/customSymbol/`，必须过 `checkImage()`。 |
| 加命令 / AI 操作 | 编辑动作通过 `src/dxEditor/commands/` 调用 `DocStore.transact`，历史由 `src/dxEditor/history/` 消费补丁；AI 生成与 DSL 协议改 `src/dxEditor/ai/` 与 `src/dxEditor/dsl/`。 |
| 加插件 | 基于 `src/core/` 暴露的纯数据契约扩展，不直接耦合 React 组件状态或 `dxCanvas` 内部私有字段。 |

## 4. 常用验证命令

```bash
pnpm run test:core   # Node 24 直跑 src/core 纯内核单测（目标 < 1s）
pnpm run guard       # 检查分层依赖边界（DX-DEP-001/002/003）与大文件提示
pnpm typecheck       # 同时检查主 tsconfig.json 与 tsconfig.core.json
pnpm lint            # ESLint 静态检查（要求 0 错误 0 警告）
pnpm test            # 全量单元与集成测试（含 src/core/**/*.test.ts）
```

> 构建验证请输出到临时目录（如 `npx vite build --outDir /tmp/dx-verify-build`），未获发版指令前严禁覆盖 `docs/`。
