# auto-dev-fe (`adf`)

<!-- #region product-intro -->

## 项目介绍

auto-dev-fe（简称 ADF）是一套面向 AI 编程助手的前端自动化开发套件，通过 CLI、MCP 和 Skills 提供长期项目记忆与跨项目协作能力，支持 Codex、Antigravity、Pi 和 Pi-web。

### 四层记忆，建立项目上下文

ADF 将项目知识组织为四层，帮助 Agent 按需了解项目结构、业务规则和代码依据。

| 记忆层      | 内容与作用                                                 |
| ----------- | ---------------------------------------------------------- |
| L0 项目总览 | 记录各个仓库的用途、业务分工和协作关系，建立跨项目地图。   |
| L1 项目手册 | 记录工程约定、业务规则、角色权限和业务流程。               |
| L2 代码索引 | 关联页面、组件、界面文案与 API，为检索和定位提供代码依据。 |
| L3 定位经验 | 保留已确认的问题定位结果，为后续排查相似问题提供参考。     |

### 用自然语言补充业务知识

业务别名、跨项目约定和流程规则可以通过自然语言补充。Agent 核对源码后，将确认的知识写入项目手册，供后续会话和不同编程助手复用，减少重复解释项目背景的成本。

### 连接业务逻辑与项目关系

以商品上架为例，商家端负责创建商品，运营后台负责审核，商城负责展示。ADF 通过项目总览、业务手册和代码索引，辅助 Agent 跨项目查找审核状态、预定上架时间与展示逻辑，并将“开卖”等业务别名对应到“上架”规则。

视频使用模拟业务案例展示这一过程。商品需要审核通过，且到达预定上架时间，才会在商城展示。

### 从问题定位到隔离修复

ADF 支持接入禅道、蓝湖和企业微信文档，为 Agent 提供工单、截图、设计稿和业务资料。Agent 结合这些资料检索代码、定位问题，在独立工作区完成修复和检查，并生成待审核报告。提交代码和回写外部系统均需明确确认。

<!-- #endregion product-intro -->

## 产品介绍视频

[![auto-dev-fe 产品介绍视频封面](./website/public/media/auto-dev-fe-intro.png)](https://media.githubusercontent.com/media/leon-claw/auto-dev-fe/main/website/public/media/auto-dev-fe-intro.mp4)

[观看或下载产品介绍视频](https://media.githubusercontent.com/media/leon-claw/auto-dev-fe/main/website/public/media/auto-dev-fe-intro.mp4) · 2 分 05 秒 · 1080P · 中文字幕与轻快背景音乐，无旁白。

视频通过 Git LFS 管理。需要在本地查看视频或构建包含视频的文档站时，安装 Git LFS 并拉取媒体文件。

```bash
git lfs install
git lfs pull --include="website/public/media/*.mp4"
```

## 环境要求

- Node.js >= 22
- pnpm >= 10
- macOS / Linux（不要使用需要 `/usr/local` 写权限的全局安装，直接使用本仓库 `node_modules/.bin`）

## 安装与构建

```bash
pnpm install
pnpm build
pnpm test
pnpm lint
```

构建完成后可通过本仓库的二进制入口运行：

```bash
./node_modules/.bin/adf --help
./node_modules/.bin/adf-kb --help
./node_modules/.bin/adf-mcp
```

开发模式也可通过 `tsx` 直接运行：

```bash
pnpm adf --help
pnpm adf-kb --help
```

## 包结构

| 包                | 说明                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------- |
| `@adf/config`     | 凭证与配置加载、路径常量                                                                |
| `@adf/core`       | 错误类型、退出码、JSON/Markdown 输出、脱敏日志、子进程封装                              |
| `@adf/connectors` | 禅道 REST v1、蓝湖（`mcp-lanhu` 客户端）、企业微信（`wecom-cli` 封装）                  |
| `@adf/kb`         | 通用代码知识提取（页面地图、文案索引、API 契约与可选 Swagger 对齐）、混合检索与增量更新 |
| `@adf/ws`         | 仓库自动发现、隔离 worktree、dev server、检查与本地提交                                 |
| `@adf/match`      | 语义匹配召回、经验库与评测                                                              |
| `@adf/cli`        | `adf` 与轻量级 `adf-kb` CLI 入口                                                        |
| `@adf/mcp`        | `adf-mcp` stdio MCP server                                                              |

## 常用脚本

- `pnpm build`：全量构建所有包及单文件 CLI 入口
- `pnpm test`：运行离线单元测试（不访问网络）
- `pnpm lint`：检查代码规范与包依赖边界规则
- `pnpm typecheck`：全量 TypeScript 类型检查
- `pnpm smoke`：手动联网冒烟检查（需要本机凭证）

## 文档站（VitePress）

面向使用者与开发者的 VitePress 文档站位于 `website/` 目录：

```bash
pnpm docs:dev      # 本地启动文档开发预览服务器
pnpm docs:build    # 构建静态文档站并检查死链（输出至 website/.vitepress/dist）
pnpm docs:preview  # 本地预览构建后的静态文档站
```
