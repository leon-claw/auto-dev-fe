# 实施决策记录（DECISIONS）

> 记录实施过程中对 [DESIGN.md](./DESIGN.md) 的补充细节、技术权衡及待用户确认事项。不推翻 DESIGN.md 已定决策（D1～D12）。

---

## 2026-12-13

### DEC-001：`@adf/config` 与 `@adf/core` 保持互相无依赖
- **背景**：DESIGN.md §5 要求 `config` 与 `core` 不依赖任何其他内部包。
- **决策**：`@adf/config` 定义轻量 `ConfigError`（包含 `code`、`message`、`hint`、`exitCode: 3` 字段），`@adf/core` 的错误归一化工具以结构化鸭子类型识别任何包含 `{ code, message, hint?, exitCode }` 的错误对象，因此 `@adf/config` 无需反向依赖 `@adf/core`，严格满足零内部依赖边界。

### DEC-002：ESLint 9 Flat Config 强制包依赖边界
- **决策**：在根目录 `eslint.config.mjs` 中使用 `@typescript-eslint/no-restricted-imports` 按 `packages/<pkg>/src/**/*.ts` 精确限制跨包 `@adf/*` 导入及相对路径逃逸导入；同时对 `adf-kb` 入口单独禁止导入 `@adf/connectors`、`@adf/ws`、`@adf/match`、`@adf/mcp`，确保轻量启动。

### DEC-003：`kb` 层新增只读 API 契约与可选 Swagger 对齐（已与用户确认）
- **决策**：不改动任何业务仓库源码。`adf kb` 扫描 `**/api/**/*.{ts,js}` 与可选的 `*swagger*.json` / `*openapi*.json`，按路径后缀对齐网关前缀，支持 `adf kb api` 按需展开查询；未调用的 Swagger 接口与页面检索隔离，避免污染页面召回。

## 2026-12-19

### DEC-004 项目科普视频的制作与交付

- 视频用模拟工单、示意页面与简化代码展示定位和修复过程，避免暴露真实业务信息。配音在本地合成。
- Remotion 工程独立于 pnpm 工作区。成片、封面、字幕及含音轨的源码包放在 Git 已忽略的 `dist/video/` 下，保留现有包边界和构建流程。

## 2026-12-20

### DEC-005 产品介绍视频与文档发布

- 定稿的纯音乐版视频复制到 `website/public/media/auto-dev-fe-intro.mp4`，由随仓库提交的 `.gitattributes` 交给 Git LFS 管理，原始制作文件继续保留在忽略目录中。
- README 展示封面并链接到 GitHub LFS 媒体地址。VitePress 通过带原生播放控件的组件引用同一视频，使用 `withBase` 兼容子路径部署，不自动播放或预加载视频。
- 产品介绍以 README 的 `product-intro` 区域为单一来源，文档站首页及入门介绍页通过 Markdown include 复用。
