---
name: kb-maintain
description: 维护前端多仓库的代码知识库（L0 总览、L1 仓库手册、L2 机器索引）。当首次接入工作区、新增前端仓库、路由/页面/API 发生较大变更、或 adf doctor 提示 kb.index 过期时使用。
---

# kb-maintain — 代码知识库构建与维护

> 执行本流程前请遵守 `skills/adf/SKILL.md` 中的全部安全规则（严禁改动业务仓库源码，严禁修改 `AGENTS.md` 标记区间之外的用户内容）。本流程全程无交互，需要用户审核或补充的事项统一在末尾汇总。

## 场景 A：首次构建或全量重建

1. **更新仓库清单与 L2 机器索引**：
   ```bash
   adf ws repos --refresh
   adf kb build
   adf kb stats
   ```
2. **检查索引质量**：
   - 查看 `adf kb stats` 中每个仓库的 `pages`、`titleCoveragePct`、`terms`、`apis`、`specs`、`linkedApis`。
   - 若某仓库页面数异常为 `0` 或标题覆盖率明显偏低，检查其目录结构（是否动态路由/特殊目录），把观察记录在最终报告里。
3. **读取现有总览与仓库自身规范**：
   ```bash
   adf kb overview
   ```
   - 逐个阅读各仓库根目录下已有的 `AGENTS.md` / `CLAUDE.md` / `package.json`（只读），结合 `adf ws repos` 输出与 `adf kb stats` 汇总真实架构。
4. **起草 L0 仓库总览（工作区根 `AGENTS.md`）**：
   - 参照模板 `templates/overview.md`，每个仓库用简练一段写明：业务定位、主要使用者、业务别名（待用户确认项标出）、部署域名、技术栈、关键公共库/组件。
   - **总长严格 ≤ 150 行**。
   - 仅写入 `<!-- adf:overview:start -->` 与 `<!-- adf:overview:end -->` 之间；若文件已存在，标记区间外的内容**一字不动**。
5. **起草各仓库 L1 手册（`.adf/handbook/<repo>.md`）**：
   - 严禁写入业务仓库目录内部，统一写入 `<dataDir>/handbook/<repo>.md`。
   - 参照模板 `templates/handbook.md`，文件头部必须写明基于该仓库当前的 `HEAD` commit hash 与日期。
   - 内容基于真实代码事实（路由结构、多入口/monorepo 划分、请求与 API 封装、状态管理、权限控制、公共组件、已知注意事项及存在的 Swagger 文档位置），禁止编造。
6. **输出待审核摘要并停下**：
   - 列出写入的 L0 总览路径、所有 L1 手册绝对路径、`adf kb stats` 覆盖率表。
   - 在「待确认」中请用户审核 L0/L1 内容，并询问是否需要补充仓库业务别名与部署域名至 `repos.override.yaml`。

## 场景 B：日常增量维护

1. **增量刷新 L2 索引**：
   ```bash
   adf kb refresh
   adf kb stats
   ```
2. **检查 L1 手册是否落后**：
   - 对比每个 `.adf/handbook/<repo>.md` 头部记录的 commit hash 与仓库当前 `HEAD`（可通过 `git -C <repoPath> rev-list --count <recordedCommit>..HEAD` 估算落后提交数）。
   - 若某仓库落后较多（例如 > 30 次提交）或新增了子应用/路由模块，在摘要中提醒用户更新对应 L1 手册，**不擅自覆盖用户已审核的手册内容**。
3. **可选：安装 git hook**：
   - 仅在用户明确要求时，方可为业务仓库追加 `post-merge` / `post-checkout` hook 调用 `adf-kb refresh <repo>`，且必须保留已有 hook 内容（追加而非覆盖）。
