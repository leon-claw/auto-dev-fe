# 仓库探测与知识提取器

为了做到**零业务仓库硬编码**，`@adf/ws` 与 `@adf/kb` 采用「通用特征探测 + 可组合提取器」的设计。同一仓库往往会命中多个提取器（例如既是 Monorepo 又包含 Vue Router 与 i18n 字典），提取结果会自动合并去重。

## 仓库自动发现（`@adf/ws`）

`discoverRepos()` 扫描 `<workspaceRoot>` 下所有 git 仓库，自动推断：

- **仓库类型（`RepoType`）**：`nuxt` \| `monorepo` \| `multi-entry` \| `vite-vue` \| `unknown`
- **包管理器（`PackageManager`）**：`pnpm` \| `yarn` \| `npm` \| `bun` \| `unknown`
- **常用脚本（`RepoScripts`）**：`dev`、`build`、`lint`、`typeCheck` 及所有 `available` 脚本列表
- **部署特征**：域名（`domains`）、基础路径（`basePaths`，如 `PUBLIC_PATH` / `BASE_URL` / `ROUTER_BASE`）、业务别名（`aliases`）
- **子应用结构**：`apps` 与 `packages` 清单（含 `hasRouter`、`entryHtml`、`entryScript`、`devScript`）
- **文档与图谱探针**：`hasAgentsMd`、`hasClaudeMd`、`hasGraphify`

::: tip 不读取敏感环境值
扫描 `.env*` 提取 `basePaths` 时，会对匹配 `secret|token|password|passwd|cookie|apikey|api_key|private|auth` 的键名直接跳过，绝不读取任何密钥字段。
:::

## 可组合知识提取器（`packages/kb/src/extractors/`）

| 提取器文件 | 负责提取内容 |
| --- | --- |
| `nuxt-pages.ts` | Nuxt 约定式 `pages/` 目录路由与页面映射 |
| `vue-router.ts` | Vue Router 路由表解析（路径、组件、`meta.title`、嵌套子路由与面包屑） |
| `multi-entry.ts` | 多入口项目（多个 HTML / 入口脚本）页面归属 |
| `monorepo-apps.ts` | Monorepo 多子应用下的页面聚合与 `app` 维度归属 |
| `components.ts` | 入口页面的 `2` 层子组件引用树与依赖图构建 |
| `i18n.ts` | 国际化语言包键值解析，将 `$t('...')` 与真实中文文案关联 |
| `terms.ts` | 模板、脚本、路由、API 文档中的文本词条提取与权重标注 |
| `apis.ts` | 前端 `**/api/**/*.{ts,js}` 请求封装提取，及可选 Swagger/OpenAPI 局部契约对齐 |

## API 封装与 Swagger 局部对齐机制

1. **后缀对齐策略**：`apis.ts` 将代码中的请求 URL 与仓库内可选 `*swagger*.json` / `*openapi*.json` 按路径后缀匹配，自动兼容网关前缀差异；
2. **未调用接口隔离**：Swagger 中存在但未被前端封装引用的端点，默认存放在独立集合中，不进入普通 `kb search` 页面检索，避免污染 UI 召回；仅在执行 `adf kb api <query> --include-unlinked` 时参与检索；
3. **仅作重要参考**：返回结果会附带显式提示，提醒 Agent Swagger 文档可能缺失网关前缀或与线上联调存在微调，最终以前端代码封装为准。

## 反向依赖影响面分析（`adf kb impact`）

对修改的源码文件做影响面分析时，优先检索仓库内的 Graphify 图谱（`graphify-out/graph.json`）；若仓库未接入 Graphify，则自动回退至**单层反向 `import` 扫描**，反推出受影响的组件与页面路由列表。
