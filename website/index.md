---
layout: home

hero:
  name: "auto-dev-fe"
  text: "多 Agent 通用的前端自动化开发套件"
  tagline: "通过四层记忆连接项目结构、业务规则和代码依据，让 AI 编程助手复用业务知识，理解跨项目关系。"
  image:
    src: /logo.svg
    alt: auto-dev-fe logo
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/getting-started
    - theme: alt
      text: 了解设计理念
      link: /guide/what-is-adf
    - theme: alt
      text: CLI / MCP 参考
      link: /reference/cli

features:
  - icon: 🧭
    title: 四层代码知识库（L0–L3）
    details: 自动探测 Nuxt、Vite+Vue、多入口与 Monorepo，提取页面地图、中文 UI 文案、API 封装与可选 Swagger 契约，支持 BM25 + 中文 bigram 混合检索。
  - icon: 🎯
    title: 多信号语义定位（S1–S6）
    details: 融合 URL 路由、业务别名、知识库检索、模块先验、历史记录与蓝湖 PID 六类信号，输出候选评分、证据链与缺失线索（gaps）。
  - icon: 🛡️
    title: 隔离 Worktree 与双闸门安全机制
    details: 严禁改动主工作区或执行 push/fetch/pull/reset --hard；写操作强制通过 --confirm（或 confirm=true）双闸门校验，所有输出自动脱敏。
  - icon: 🔌
    title: 一套工具适配多 Agent
    details: 提供 adf / adf-kb CLI、24 个工具的 adf-mcp（stdio MCP Server）以及 7 个标准 SKILL.md，开箱接入 Antigravity、Codex 与 Pi。
  - icon: 📸
    title: 断点续跑与 Playwright 视觉验收
    details: 基于 .adf/runs/<runId>/state.json 支持断点续跑；自动分配端口拉起隔离 dev server，无头截图并收集 consoleErrors 与失败请求。
  - icon: 🧱
    title: 严格包边界与离线可测
    details: 8 个 TypeScript ESM 包职责清晰，由 ESLint 9 强制约束依赖方向；单元测试全量使用脱敏夹具，零网络即可稳定回归。
---

<script setup>
import ProductVideo from './components/ProductVideo.vue'
</script>

<!--@include: ../README.md#product-intro-->

## 产品介绍视频

<ProductVideo />

## 30 秒看懂工作方式

`auto-dev-fe` 遵循**「工具确定性取数 + Agent 智能推理」**的职责分离：

::: code-group

```bash [CLI 模式（Pi / 终端）]
# 1. 环境自检
adf doctor

# 2. 检索前端页面与中文 UI 文案
adf kb search "订单管理" --limit 10

# 3. 结合视觉证据执行多信号 Bug 定位
adf match bug 1001 --evidence ./visual.json
```

```json [MCP 工具调用（Codex / Antigravity）]
{
  "tool": "match_bug",
  "arguments": {
    "bugId": 1001,
    "visualEvidence": {
      "urls": ["https://portal.example.com/#/orders/list"],
      "pageTitles": ["订单列表"],
      "uiTexts": ["导出报表", "待审核"],
      "annotations": [],
      "description": "切换待审核 Tab 后表格未重新请求"
    }
  }
}
```

```text [标准工作流（Skills）]
fix-bug     → 端到端排查禅道 Bug，隔离修复、检查、截图并生成待审核报告
locate-code → 只读跨仓库精确定位页面路由、组件源码与关联 API
kb-maintain → 构建与增量维护 L0 总览、L1 仓库手册与 L2 机器索引
verify-ui   → 启停隔离 dev server，复用登录态并执行 Playwright 视觉对比
```

:::

## 文档导航

- **初次接入**：阅读 [什么是 auto-dev-fe](/guide/what-is-adf) 与 [快速开始](/guide/getting-started)，完成安装、凭证配置与多 Agent 适配。
- **日常排查**：按 [标准工作流](/workflows/fix-bug) 触发 `fix-bug`、`locate-code`、`kb-maintain` 或 `verify-ui`。
- **精确查阅**：在 [CLI 命令参考](/reference/cli) 与 [MCP Server 工具参考](/reference/mcp) 中检索每个子命令、参数与退出码。
- **二次开发**：通过 [Monorepo 架构与包边界](/architecture/overview) 了解 8 个内部包的依赖规范与扩展方式。
