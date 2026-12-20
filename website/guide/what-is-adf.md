<script setup>
import ProductVideo from '../components/ProductVideo.vue'
</script>

# 什么是 auto-dev-fe

<!--@include: ../../README.md#product-intro-->

## 产品介绍视频

<ProductVideo />

## 核心设计原则

1. **工具确定性，Agent 负责推理**
   `adf` 与 `adf-mcp` 不内嵌 LLM，不替用户猜业务逻辑。它们只输出结构化 JSON（或 `--md` Markdown）与绝对文件路径，让不同底座的 Agent 都能得到一致、可复现的上下文。
2. **通用探测，零业务硬编码**
   所有代码知识提取与仓库发现逻辑均基于通用目录结构与配置文件（`package.json`、Nuxt、Vue Router、多入口 HTML、pnpm/npm/yarn/bun workspace 等），不在工具源码中硬编码任何具体业务仓库名、内网 IP 或特定域名。
3. **默认安全，写操作双闸门**
   所有代码修改严格限制在 `.adf/worktrees/` 下的隔离 git worktree 内；所有外部写操作（本地 `git commit`、禅道 `comment` / `resolve`）未传 `--confirm` 时一律仅返回 dry-run 预览与退出码 `3`（`CONFIRM_REQUIRED`）。

## 整体能力版图

```mermaid
flowchart LR
  subgraph Sources["外部数据源（Connectors）"]
    ZT["禅道 REST v1"]
    LH["蓝湖（mcp-lanhu）"]
    WC["企业微信（wecom-cli）"]
  end

  subgraph Core["adf 核心引擎"]
    KB["@adf/kb 代码知识库\n(L0 / L1 / L2)"]
    MATCH["@adf/match 语义定位\n(S1-S6 + L3 经验库)"]
    WS["@adf/ws 隔离工作区\n(Worktree / Dev / UI)"]
    RUN["@adf/core 状态机\n(.adf/runs/ + 脱敏)"]
  end

  subgraph Entry["对外入口"]
    CLI["adf / adf-kb CLI"]
    MCP["adf-mcp (stdio MCP)"]
    SKILLS["7 个标准 SKILL.md"]
  end

  subgraph Agents["多 Agent 生态"]
    AGY["Antigravity"]
    CDX["Codex"]
    PI["Pi / Pi-web"]
  end

  Sources --> MATCH
  KB --> MATCH
  Core --> Entry
  Entry --> Agents
```

## 与传统人工或单一脚本的区别

| 维度           | 传统人工排查                   | 单体自动化脚本               | `auto-dev-fe`                                                             |
| -------------- | ------------------------------ | ---------------------------- | ------------------------------------------------------------------------- |
| 跨仓库找代码   | 靠记忆或全局 grep，易漏子应用  | 硬编码路径规则，换项目失效   | 通用 AST/正则提取页面、文案与 API 契约，支持 BM25 + 中文 bigram 检索      |
| Bug 定位依据   | 人工看截图 + 猜模块            | 纯关键词匹配，准确率低       | 结合禅道元数据、VisualEvidence 与 L3 经验库做 S1～S6 加权打分             |
| 修改与验证环境 | 直接在主工作区切换分支，易冲突 | 无隔离或无浏览器诊断         | 独立 git worktree + 自动探测空闲端口启动 dev server + Playwright 截图诊断 |
| 安全性与可控性 | 全靠人工小心                   | 脚本直接 commit / 写回风险高 | 禁止 push/reset/rebase；`--confirm` 双闸门 + 全链路敏感信息自动脱敏       |

## 下一步

- [快速开始](/guide/getting-started)：完成构建、本地链接与首次知识库索引构建。
- [环境自检（adf doctor）](/guide/doctor)：了解如何在排查前一次性检查全部外部依赖与凭证。
- [多 Agent 接入](/guide/agents)：将 `adf` 与 `adf-mcp` 接入 Antigravity、Codex 或 Pi。
