# 离线测试与评测基准

## 离线单元测试规范（`pnpm test`）

本仓库所有单元测试（Vitest）必须遵守**零网络访问**原则：

- 所有连接器（禅道 REST v1、蓝湖 `mcp-lanhu`、企业微信 `wecom-cli`）测试均使用本地 Mock 或 `tests/fixtures/` 中的**脱敏夹具**；
- 知识库（`@adf/kb`）、工作区（`@adf/ws`）、语义匹配（`@adf/match`）与 MCP Server（`@adf/mcp`）测试在临时目录生成隔离 git 仓库或样本工程，验证结束后清理；
- 严禁向 `tests/fixtures/` 或任何测试代码中写入真实凭证、Cookie、内网域名或个人数据。

### 本地完整质量门禁

```bash
# 运行全部离线单元测试
pnpm test

# ESLint 代码规范与包依赖边界检查
pnpm lint

# 全量 TypeScript 严格类型检查
pnpm typecheck

# 全量构建并链接 ./node_modules/.bin/*
pnpm build
```

如需在本地配置好凭证的情况下做联网真实冒烟检查，可手动执行：

```bash
pnpm smoke
```

---

## P1.5 语义定位评测体系（`adf eval`）

为了持续衡量 `adf match bug` 的文本召回准确率而不依赖盲目调参，`@adf/match` 内置了一套基于历史真实 Bug 提交的离线评测流水线：

### 1. 构建候选数据集（`adf eval build`）

```bash
adf eval build --months 12
```

- 拉取近 `N` 个月（默认 `12`）状态为已解决或已关闭的禅道 Bug；
- 扫描工作区各仓库 git 提交历史（关联提交信息或时间窗口），生成 `<dataDir>/eval/candidates.jsonl` 与作者映射草稿 `authors.json`。

### 2. 人工标注确认金标准（`gold.jsonl`）

从 `candidates.jsonl` 筛选并确认每条 Bug 实际归属的 `repo`、`page` 与 `files`，整理为 `<dataDir>/eval/gold.jsonl`。

### 3. 运行召回评测与对比（`adf eval match`）

```bash
adf eval match --md
```

对 `gold.jsonl` 运行纯文本语义匹配（不依赖现场人工看图），计算并存档以下核心指标：

| 指标 | 含义 |
| --- | --- |
| **Repo Top-1** | 候选第 1 顺位仓库命中的比例 |
| **Page Top-3** | 候选前 3 个页面包含真实页面的比例 |
| **File Top-5** | 候选前 5 个文件包含真实改动文件的比例 |

每次评测结果都会写入 `<dataDir>/eval/results/`，并与上一次运行结果自动对比指标变化，帮助量化评估权重或分词器改进效果。
