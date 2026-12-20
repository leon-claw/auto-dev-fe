# 代码知识库维护（`kb-maintain`）

`kb-maintain` 负责构建与维护 L0（工作区总览 `AGENTS.md`）、L1（`.adf/handbook/<repo>.md`）与 L2（`.adf/index/<repo>/` 机器索引）。适用于首次接入工作区、新增前端仓库、路由或 API 发生较大重构、以及 `adf doctor` 提示索引过期时。

## 场景 A：首次构建或全量重建

```bash
# 1. 重新发现工作区仓库与配置特征
adf ws repos --refresh

# 2. 全量构建 L2 机器索引
adf kb build

# 3. 检查各仓库页面数、标题覆盖率、文案数、API 与 Swagger 关联数
adf kb stats --md
```

### 质量检查与 L0 / L1 撰写原则

1. **核查索引覆盖率**：若某仓库 `pages` 为 `0` 或 `titleCoveragePct` 明显偏低，检查其是否使用了非标准动态路由或特殊目录，并在总结中如实记录。
2. **只读核对仓库自身文档**：逐个阅读各仓库根目录下原有的 `AGENTS.md`、`CLAUDE.md` 与 `package.json`，结合 `adf ws repos` 与 `adf kb stats` 汇总真实事实。
3. **起草 L0 仓库总览（工作区根 `AGENTS.md`）**：
   - 每个仓库用简练一段写明：业务定位、主要使用者、业务别名（待确认项标出）、部署域名、技术栈、关键公共库；
   - **总长严格 `<= 150` 行**；
   - **仅写入** `<!-- adf:overview:start -->` 与 `<!-- adf:overview:end -->` 之间，标记区间之外内容一字不动。
4. **起草 L1 仓库手册（`.adf/handbook/<repo>.md`）**：
   - 严禁写入业务仓库目录内部，统一写入 `<dataDir>/handbook/<repo>.md`；
   - 头部记录基于该仓库当前的 `HEAD` commit hash 与日期；
   - 覆盖路由结构、多入口/monorepo 划分、请求与 API 封装、状态管理、权限控制、公共组件、已知注意事项及 Swagger 文档位置。
5. **输出待审核摘要**：向用户列出写入的 L0/L1 文件绝对路径与 `adf kb stats` 覆盖率表，请用户审核业务别名与域名并决定是否写入 `repos.override.yaml`。

## 场景 B：日常增量维护

```bash
# 1. 仅重新解析存在变更的仓库
adf kb refresh

# 2. 查看最新覆盖率与过期状态
adf kb stats --md
```

- **检查 L1 手册落后程度**：对比 `.adf/handbook/<repo>.md` 头部记录的 commit hash 与当前 `HEAD`（`git -C <repoPath> rev-list --count <recordedCommit>..HEAD`）；若落后较多（如超过 `30` 次提交）或新增了子应用/路由模块，提示用户按需更新，**不擅自覆盖用户已审核内容**。
- **可选 git hook**：仅在用户明确要求时，才可为业务仓库追加 `post-merge` / `post-checkout` hook 调用轻量入口 `adf-kb refresh <repo>`，且必须保留原有 hook 脚本内容（追加而非覆盖）。
