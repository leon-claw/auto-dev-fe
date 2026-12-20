# 多信号语义定位（S1–S6）

`@adf/match` 将禅道 Bug 文本、Agent 读图产出的视觉证据与 L0～L3 代码知识库融合，给出**仓库（Repos）**、**页面（Pages）**、**文件（Files）** 三级候选排序、证据链与缺口提示（`gaps`）。

## 六维信号与默认权重

`DEFAULT_MATCH_WEIGHTS` 定义了 6 类独立信号的权重：

| 信号 | 说明 | 默认权重 |
| --- | --- | --- |
| **S1（URL / 路由精确匹配）** | 从 Bug 描述或视觉证据 `urls` 中提取域名与路由路径，直接匹配仓库域名/basePath 与页面路由 | `s1Repo: 10` / `s1Page: 8` |
| **S2（业务别名与标题标签匹配）** | 解析 L0 `AGENTS.md` 中的「业务别名」及 Bug 标题中的方括号标签（如 `【订单中心】`） | `s2Alias: 5` |
| **S3（知识库混合检索）** | 用 `VisualEvidence.pageTitles`、`uiTexts`、`annotations` 与 Bug 核心文本查询 L2 索引（页面 + 文案） | `s3Kb: 6` |
| **S4（模块先验概率）** | 读取 L3 `module-prior.json`，根据 Bug 所属禅道产品 / 项目 / 模块统计历史仓库倾向 | `s4Prior: 4` |
| **S5（历史相似 Bug 召回）** | 读取 L3 `matches.jsonl`，与历史已确认 Bug 标题计算 token Jaccard 相似度 | `s5History: 5` |
| **S6（蓝湖 PID 映射）** | 解析 Bug 内包含的蓝湖链接 `pid`，匹配 L3 `lanhu-repo.json` 映射关系 | `s6LanhuPid: 6` |

最终原始分 `rawScore` 会通过平滑归一化函数转换为 `0.00` ～ `1.00` 区间得分，供上层置信度判断使用。

## VisualEvidence 视觉证据结构

由于 `adf` 自身不调用多模态大模型，看图由 Agent 完成。Agent 阅读禅道附件截图后，整理为 `VisualEvidence` JSON 传入 `adf match bug` 或 MCP `match_bug`：

```json
{
  "urls": ["https://portal.example.com/#/orders/list"],
  "pageTitles": ["订单列表", "订单管理"],
  "uiTexts": ["待审核", "导出报表", "订单编号"],
  "annotations": ["红框标注：切换 Tab 后列表未刷新"],
  "description": "在订单列表页切换到待审核 Tab 时未触发重新查询"
}
```

## 置信度闸门与证据缺口（`gaps`）

- **`gaps` 字段**：当缺乏 URL 线索、缺少视觉证据、或 L2 知识库未命中明确页面时，引擎会在 `gaps` 数组里指出具体缺失项，提示 Agent 使用 `adf kb search` / `adf kb api` / 只读源码查找补充验证。
- **`< 0.75` 置信度闸门**：在 `fix-bug` 标准流程中，如果综合置信度低于 `0.75`，**禁止创建 worktree 或修改代码**，必须直接输出候选分析报告并停在 `awaiting_review` 等待人工确认。

## 经验闭环（`adf match confirm`）

当用户确认定位结果或 Bug 修复验收通过后，调用 `adf match confirm`（或 MCP `match_confirm`）将结果写入 L3 经验库：

```bash
adf match confirm 1001 \
  --repo demo-web \
  --page "/orders/list" \
  --files "src/views/orders/List.vue,src/components/OrderTabs.vue" \
  --confirmed-by user
```

该操作会自动追加一条记录到 `.adf/memory/matches.jsonl`，并同步增量更新 `module-prior.json` 与 `lanhu-repo.json`，让后续同类 Bug 的 S4 / S5 / S6 命中率越来越高。
