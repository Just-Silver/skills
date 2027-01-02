## 一键安装/更新

```bash
curl -fsSL https://raw.githubusercontent.com/Just-Silver/skills/main/scripts/install-skills.sh | bash
```

Windows 请在 Git Bash（或任意带 bash 的命令窗）中执行；无需先克隆仓库，自动拉取最新版并原子替换全局 `skills/just-silver-skills/`（Windows 下即 `C:\Users\<你>\.config\opencode\skills\just-silver-skills\`），不动他人技能，幂等可重跑。

## 一键卸载

```bash
curl -fsSL https://raw.githubusercontent.com/Just-Silver/skills/main/scripts/uninstall-skills.sh | bash
```

删除全局 `skills/just-silver-skills/`，并顺带清理安装/更新异常中断可能残留的临时目录。

<!-- AUTO-GENERATED: 技能表格由 scripts\update-readme.ps1 生成，请勿手改 -->

| 技能 | 介绍 | 跳转位置 |
|------|------|----------|
| correct | Use when agents repeat a development mistake or the user asks how to prevent an agent from making it again. | [skills/correct/](skills/correct/) |
| document-authoring | Use when creating, continuing, reviewing, or maintaining technical documents such as manuals, guides, refer... | [skills/document-authoring/](skills/document-authoring/) |
| dotnet-development | Use for C#/.NET development tasks, including architecture, implementation, refactoring, and code review. On... | [skills/dotnet-development/](skills/dotnet-development/) |
| github-actions | Use when creating or editing GitHub Actions or Gitea Actions workflow YAML (.github/workflows/*.yml, .gitea... | [skills/github-actions/](skills/github-actions/) |
| grilling | 当用户希望通过持续追问检验计划、决策或想法是否经得起推敲，或使用「grill me」等含有「grill」的表达要求追问时使用。 | [skills/grilling/](skills/grilling/) |
| mitnc-license | Use when the user asks to convert the current repository from MIT to the MITNC (MIT + No Capture) license. | [skills/mitnc-license/](skills/mitnc-license/) |
| no-prose | Use when auditing or pruning agent instructions to replace enforceable rules and measure which guidance helps. | [skills/no-prose/](skills/no-prose/) |
| performance-analysis | Use when diagnosing or improving software performance, investigating slowdowns, or checking benchmark claims. | [skills/performance-analysis/](skills/performance-analysis/) |
| skill-creator | Use when creating, revising, or evaluating an agent skill or turning a recurring task into a SKILL.md. | [skills/skill-creator/](skills/skill-creator/) |
| systematic-debugging | Use when investigating or fixing unexplained software failures, regressions, or unexpected behavior, includ... | [skills/systematic-debugging/](skills/systematic-debugging/) |
| teach | 在当前工作区内教授用户一项新技能或概念。 | [skills/teach/](skills/teach/) |
| technical-research | Use when asked to verify technical claims, research how software works, or compare technology choices. | [skills/technical-research/](skills/technical-research/) |
| writing-specs | Use when drafting, revising, checking, or resuming work from a software specification, or preserving agreed... | [skills/writing-specs/](skills/writing-specs/) |
| you-understand | 用自己的话复述用户需求，确认是否正确理解用户意图。 | [skills/you-understand/](skills/you-understand/) |

<!-- /AUTO-GENERATED -->
