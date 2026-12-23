import { defineConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";

export default withMermaid(
  defineConfig({
    base: process.env.VITEPRESS_BASE || "/",
    lang: "zh-CN",
    title: "auto-dev-fe",
    description: "多 Agent 通用的前端自动化开发 CLI、MCP Server 与 Skills 套件",
    cleanUrls: true,
    lastUpdated: false,
    ignoreDeadLinks: false,
    head: [["link", { rel: "icon", type: "image/svg+xml", href: "/logo.svg" }]],

    themeConfig: {
      logo: "/logo.svg",
      siteTitle: "auto-dev-fe",

      nav: [
        { text: "指南", link: "/guide/what-is-adf", activeMatch: "/guide/" },
        { text: "工作流", link: "/workflows/fix-bug", activeMatch: "/workflows/" },
        { text: "参考", link: "/reference/cli", activeMatch: "/reference/" },
        { text: "架构", link: "/architecture/overview", activeMatch: "/architecture/" },
        {
          text: "v0.1.0",
          items: [
            { text: "实施决策记录", link: "/architecture/decisions" },
            { text: "文档维护规范", link: "/workflows/update-docs" },
          ],
        },
      ],

      sidebar: {
        "/guide/": [
          {
            text: "入门",
            items: [
              { text: "什么是 auto-dev-fe", link: "/guide/what-is-adf" },
              { text: "快速开始", link: "/guide/getting-started" },
              { text: "环境自检（adf doctor）", link: "/guide/doctor" },
            ],
          },
          {
            text: "配置与接入",
            items: [
              { text: "凭证与配置文件", link: "/guide/configuration" },
              { text: "多 Agent 接入", link: "/guide/agents" },
              { text: "安全红线与双闸门", link: "/guide/security" },
            ],
          },
          {
            text: "核心概念",
            items: [
              { text: "四层代码知识库（L0–L3）", link: "/guide/knowledge-base" },
              { text: "多信号语义定位（S1–S6）", link: "/guide/semantic-matching" },
              { text: "隔离 Worktree 与任务状态机", link: "/guide/worktree-and-runs" },
            ],
          },
        ],
        "/workflows/": [
          {
            text: "标准工作流（Skills）",
            items: [
              { text: "端到端修复禅道 Bug（fix-bug）", link: "/workflows/fix-bug" },
              { text: "跨仓库代码定位（locate-code）", link: "/workflows/locate-code" },
              { text: "代码知识库维护（kb-maintain）", link: "/workflows/kb-maintain" },
              { text: "对话学习与更新记忆（kb-learn）", link: "/workflows/kb-learn" },
              { text: "本地页面视觉验收（verify-ui）", link: "/workflows/verify-ui" },
              { text: "文档同步维护（update-docs）", link: "/workflows/update-docs" },
            ],
          },
        ],
        "/reference/": [
          {
            text: "接口与规范",
            items: [
              { text: "CLI 命令参考（adf / adf-kb）", link: "/reference/cli" },
              { text: "MCP Server 工具参考（adf-mcp）", link: "/reference/mcp" },
              { text: "配置文件与环境变量", link: "/reference/config-schema" },
              { text: "退出码、错误码与输出约定", link: "/reference/exit-codes" },
            ],
          },
        ],
        "/architecture/": [
          {
            text: "架构与开发",
            items: [
              { text: "Monorepo 架构与包边界", link: "/architecture/overview" },
              { text: "仓库探测与知识提取器", link: "/architecture/extractors" },
              { text: "离线测试与评测基准", link: "/architecture/testing-and-eval" },
              { text: "实施决策记录", link: "/architecture/decisions" },
            ],
          },
        ],
      },

      search: {
        provider: "local",
        options: {
          translations: {
            button: {
              buttonText: "搜索文档",
              buttonAriaLabel: "搜索文档",
            },
            modal: {
              noResultsText: "未找到相关内容",
              resetButtonTitle: "清除搜索条件",
              footer: {
                selectText: "选择",
                navigateText: "切换",
                closeText: "关闭",
              },
            },
          },
        },
      },

      outline: {
        level: [2, 3],
        label: "本页目录",
      },
      docFooter: {
        prev: "上一页",
        next: "下一页",
      },
      darkModeSwitchLabel: "外观",
      lightModeSwitchTitle: "切换到浅色模式",
      darkModeSwitchTitle: "切换到深色模式",
      sidebarMenuLabel: "导航菜单",
      returnToTopLabel: "返回顶部",
    },

    mermaid: {
      theme: "neutral",
    },
  }),
);
