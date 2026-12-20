# 四层代码知识库（L0–L3）

多仓库前端协作最大的痛点，是 Agent 每次排查问题都要跨十几个目录反复搜索，消耗大量上下文且容易找错仓库。`auto-dev-fe` 采用 **L0～L3 四层渐进式代码知识体系**，将静态架构文档、机器索引与历史经验解耦。

```mermaid
flowchart TB
  L0["L0 仓库总览\n<workspaceRoot>/AGENTS.md (<= 150 行)\n定位、别名、域名、技术栈"]
  L1["L1 仓库手册\n.adf/handbook/<repo>.md\n路由、入口、状态、API 规范与注意事项"]
  L2["L2 机器索引\n.adf/index/<repo>/\n页面地图 + 文案索引 + API 封装 + 可选 Swagger"]
  L3["L3 经验记忆\n.adf/memory/\nmatches.jsonl + module-prior.json + lanhu-repo.json"]

  L0 --> L1 --> L2 --> L3
```

## 分层说明

### L0：工作区总览（`AGENTS.md`）

- **位置**：`<workspaceRoot>/AGENTS.md` 中 `<!-- adf:overview:start -->` 与 `<!-- adf:overview:end -->` 标记之间。
- **用途**：给 Agent 提供极简的跨仓库全局地图（每个仓库一段，包含业务定位、主要使用者、业务别名、部署域名、技术栈、公共库）。
- **约束**：总长严格 `<= 150` 行；标记区间之外的用户原有内容一字不动。
- **读取命令**：`adf kb overview --md`。

### L1：单仓库开发手册（`.adf/handbook/<repo>.md`）

- **位置**：`<dataDir>/handbook/<repo>.md`（不写入业务仓库目录）。
- **用途**：描述单个仓库的真实目录与工程结构（路由组织、monorepo/多入口划分、请求封装与 API 位置、状态管理、权限守卫、公共组件、已知注意事项及 Swagger 文档位置）。
- **版本追踪**：文件头部记录撰写时该仓库的 `HEAD` commit hash 与日期，便于在 `kb-maintain` 日常增量检查中判断手册是否落后较多提交。

### L2：机器索引（`.adf/index/<repo>/`）

由 `@adf/kb` 纯静态解析业务代码生成，是高频检索与语义定位的底座：

1. **页面地图（Pages）**：从 Nuxt `pages/`、Vue Router 配置、多入口 HTML 与 Monorepo `apps/*` 提取页面路径、标题（`meta.title`）、面包屑、入口组件、`2` 层子组件引用树以及页面关联 API。
2. **文案与符号索引（Terms）**：提取模板文案、i18n 字典、路由标题、脚本常量与 API 注释，使用 **MiniSearch（BM25）+ 中文 bigram 分词** 进行混合检索。各类来源权重如下：

| 来源类型（`TermKind`） | 检索权重 | 说明 |
| --- | --- | --- |
| `route` | `3.0` | 路由路径、路由名称与 `meta.title` |
| `template` | `1.8` | `.vue` / `.tsx` / `.jsx` 模板中的界面文本、按钮与表头文案 |
| `i18n` | `1.6` | 国际化字典中的中文词条与键值映射 |
| `script` | `1.0` | 脚本逻辑中的常量文本与选项配置 |
| `api-doc` | `1.0` | API 封装文件的路径、函数名与注释说明 |

3. **API 契约与可选 Swagger 对齐**：扫描 `**/api/**/*.{ts,js}`，并与仓库内可选的 `*swagger*.json` / `*openapi*.json` 按路径后缀对齐。未被引用的 Swagger 接口独立存放，默认不混入页面检索结果；仅在传入 `--include-unlinked` 时同时检索。

### L3：经验记忆库（`.adf/memory/`）

由人工确认或验收通过的定位结果持续沉淀而成：

- `matches.jsonl`：记录已确认的 `{ bugId, title, product/project/module, lanhuPids, repo, page, files, confirmedBy, at }`。
- `module-prior.json`：按禅道产品、项目、模块自动统计各仓库命中的先验分布（S4 信号来源）。
- `lanhu-repo.json`：沉淀蓝湖设计稿项目 PID 与代码仓库的对应关系（S6 信号来源）。

## 常用维护命令

```bash
# 全量构建全部仓库索引
adf kb build

# 增量刷新（仅重新解析存在文件变动或 HEAD 变化的仓库）
adf kb refresh

# 轻量级入口（不加载 connectors，适合配置在 git post-merge / post-checkout hook 中）
adf-kb refresh

# 查看覆盖率统计（页面数、标题覆盖率、文案数、API 与 Swagger 关联数、是否过期）
adf kb stats --md

# 查看文件反向依赖与受影响页面（优先读取 graphify-out/graph.json，缺失时回退单层反向 import 扫描）
adf kb impact demo-web src/components/OrderTable.vue
```
