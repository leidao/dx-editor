# DX-Editor 开发指南（AGENTS.md）

## 1. 分层与依赖方向

全仓代码按职责单向依赖，严禁反向引用：

- `ui/` → `editor/` + `core/`
- `editor/` → `sceneSync` + `core/`
- `sceneSync` → `dxCanvas` + `core/`
- `plugins` → `core/`
- `cli` → `core/`

`src/core/` 处于最底层，只放纯数据结构与纯算法：
- `src/core/` 内部互引统一走 `#core/*`；
- `src/core/` 严禁运行时导入 `react`、`react-dom`、`antd`、`dxCanvas`、`dxEditor`、`monitor`、`nodemap`，严禁访问 `window` 或 `document`；
- `src/core/` 必须保持可擦除 TypeScript 语法（禁 `enum`、禁构造函数参数属性），由 Node 24 原生直跑快测。

## 2. 六条硬规矩

1. **修改统一走文档命令**：W2 命令层落地后，所有文档增删改统一经文档命令执行，禁止在面板或工具里直接改文档对象。
2. **画布图元只由 `sceneSync` 同步**：文档数据到 `dxCanvas` 场景节点的同步集中在 `sceneSync`，界面组件不直接拼装或篡改画布实例。
3. **端口读写统一走辅助函数**：统一使用 `getSymbolPorts` 与 `setSymbolPorts` 读写端口，禁止业务代码直接读写 `userData.ellipseData`。
4. **区分锚点矩阵与内容矩阵**：定位与接线对齐看 `anchorWorldMatrix`，包围盒与碰撞拾取看 `contentWorldMatrix`，两者不可混用。
5. **临时路由几何绝不写回文档**：跨线跳弧（Jump Arcs）和平行车道偏移只属于画布临时渲染几何，绝不写入保存或导出的工程 JSON。
6. **绝不放松 `validateImage()`**：所有导入或生成的图片与 SVG 必须经过完整安全校验（见 `checkImage`），严禁放宽白名单或跳过检查。

## 3. 「要做 X 改哪里」速查表

| 你要做的事 | 改动位置与做法 |
| :--- | :--- |
| 加纯数据模块 / 搬进 `core/` | 在 `src/core/<领域>/` 新建 `.ts`（单文件建议 `<= 300` 行），内部走 `#core/*` 引用，配同名 `.test.ts`；旧路径留 1 行 `export * from '#core/...'` 兼容调用方。 |
| 加校验规则 | 文档结构与安全校验改 `src/monitor/document.ts`；工程预检提示改 `src/monitor/inspection.ts`；纯拓扑/公式校验优先沉入 `src/core/`。 |
| 加图元 | 内置电力与工业标准符号改 `src/dxEditor/customSymbol/builtinSymbols.ts`；自定义图元模板与清洗改 `src/dxEditor/customSymbol/`，必须过 `checkImage`。 |
| 加命令 / AI 操作 | 编辑动作与历史记录接入 `src/dxEditor/history/`（W2 起归口文档命令）；AI 生成与 DSL 协议改 `src/dxEditor/ai/` 与 `src/dxEditor/dsl/`。 |
| 加插件 | 基于 `src/core/` 暴露的纯数据契约扩展，不直接耦合 React 组件状态或 `dxCanvas` 内部私有字段。 |

## 4. 常用验证命令

```bash
pnpm run test:core   # Node 24 直跑 src/core 纯内核单测（目标 < 1s）
pnpm run guard       # 检查分层依赖边界（DX-DEP-001/002/003）与大文件提示
pnpm typecheck       # 同时检查主 tsconfig.json 与 tsconfig.core.json
pnpm lint            # ESLint 静态检查（要求 0 错误 0 警告）
pnpm test            # 全量单元与集成测试
```

> 构建验证请输出到临时目录（如 `npx vite build --outDir /tmp/dx-verify-build`），未获发版指令前严禁覆盖 `docs/`。
