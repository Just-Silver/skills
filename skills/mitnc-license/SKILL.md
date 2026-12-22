---
name: mitnc-license
description: Use when the user asks to convert the current repository from MIT to the MITNC (MIT + NO CLAUDE) license.
disable-model-invocation: true
---

# 将当前仓库转换为 MITNC 许可

## 适用与停止条件

- 目标：把当前 git 仓库根目录的 MIT 许可证换成官方最新版 MITNC（MIT + NO CLAUDE，`MITNC-<主>.<次>`），并同步仓库自己的包许可元数据。
- 前提是根许可证确实是标准 MIT。以下情况停止，不写任何文件，说明原因和看到的依据：
  - 找不到根许可证（只认仓库根目录的 `LICENSE` / `LICENSE.md` / `LICENSE.txt` / `COPYING`，不拿子目录的当仓库许可）。
  - 许可证不是标准 MIT（Apache、GPL、MIT-0、带附加限制的 MIT 变体、双许可等）。包清单里写着 `"license": "MIT"` 不算证据，须核对根许可证全文。
  - 无法提取原版权行，或根许可证已含其他名称的附加限制。
  - 根许可证已是 MITNC：只报告当前版本；仅当用户明确要求升级时才按本流程替换为最新版。
- 不负责：换成 MITNC 以外的许可证、剥离第三方版权声明、替无权重许可的仓库做决定。根许可证的版权人明显不是仓库所有者或维护者（例如上游项目原样 fork）时，先提示确认有权重新许可，确认后才继续。

## 流程

1. **核对 MIT 前提**
   - 用 `git rev-parse --show-toplevel` 确定仓库根目录。
   - 阅读根许可证全文。标准 MIT 的特征：标题为 MIT License，包含 `Permission is hereby granted, free of charge` 和 `THE SOFTWARE IS PROVIDED "AS IS"`，且没有额外限制性条款。
   - 逐行提取 `Copyright (c) <年份> <版权人>` 原文（可能多行）。保留原年份与版权人，不改成自己，也不使用模板里的 The Shop。

2. **获取最新 MITNC 许可证文本**
   - 官方来源：`https://github.com/the-shop/mitnc`，最新文本是该仓库默认分支根目录的 `LICENSE`：
     `https://raw.githubusercontent.com/the-shop/mitnc/main/LICENSE`
   - 每次执行都重新下载（curl / `Invoke-WebRequest` / webfetch 均可），不靠记忆拼条文。该仓库没有 tag 或 release，以默认分支 LICENSE 首行的 `MIT + NO CLAUDE License (MITNC-x.y)` 作为版本号。
   - 校验下载内容：首行为 `MIT + NO CLAUDE License (MITNC-<数字>.<数字>)`，正文含 `NO CLAUDE EXCLUSION` 与 `DISCLAIMER` 两节；不符合就当作获取失败。
   - 获取失败时，才可用随附快照 `references/MITNC-1.0.LICENSE` 兜底，并明确告知用户用的是本技能内置的 MITNC-1.0 快照、不保证是最新；用户坚持要最新而网络不可用时暂停并说明。
   - 下载到的版本与快照不同（例如更高版本）时以官方下载为准，并在汇报中写出实际版本号。

3. **替换根许可证**
   - 写入原根许可证的同一路径（例如原本是 `LICENSE.md` 就覆盖 `LICENSE.md`），不并存两个许可证文件。
   - 官方文本逐字保留，只把模板版权行 `Copyright (c) 2026 The Shop` 换成第 1 步提取的原版权行（多行时逐行放入）。模板版权行格式有变时定位 `Copyright (c) ...` 行替换，不改其他条款。
   - 不要改动 MITNC 的条款、节号和 SPDX 行。

4. **同步包许可元数据（文件存在才改）**

   | 文件 | 改法 |
   |---|---|
   | `package.json` | `"license": "SEE LICENSE IN <根许可证文件名>"` |
   | `Cargo.toml` | 删除 `license = ...`，写 `license-file = "<根许可证文件名>"`（两者互斥） |
   | `pyproject.toml` | `license = "LicenseRef-MITNC-<版本>"`，并设 `license-files = ["<根许可证文件名>"]`（PEP 639） |

   - 其他清单中的 MIT 声明（如 `composer.json`、`*.csproj` / `*.nuspec` 的 `PackageLicenseExpression` 等）没有官方写法：不要臆造，把文件与位置列给用户确认。
   - 搜索仓库中其他 `"license": "MIT"` 之类声明，核对有无遗漏的包清单，不凭印象。

5. **保持不动的内容**
   - 子目录许可证和第三方随附许可证（vendor、依赖脚本的 `LICENSE` / `LICENSE.txt` 等）保持原样，不得剥离或改写。
   - 除非用户明确要求，不顺手改 README 徽章或文档里的 MIT 字样。

6. **验证并汇报**
   - 核对根许可证首行版本号、版权行已是原版权人、`NO CLAUDE EXCLUSION` 与 `DISCLAIMER` 仍在；元数据只改了第 4 步列出的字段；`git diff` 没有改到其他 LICENSE。
   - 汇报：使用的 MITNC 版本与来源（官方或快照）、替换后的版权行、修改文件清单、发现但未处理的许可声明、未验证或失败项。
   - 除非用户要求，不自动 `git commit` 或 push。

## 常见错误

- 只看到包清单里 `"license": "MIT"` 就动手，没核对根许可证全文。
- 忘记把模板里的 The Shop 版权行换成原仓库版权人，或把年份改成当前年。
- 把根目录旁边的第三方 `LICENSE.txt` 一起改掉。
- 对 `Cargo.toml` 同时保留 `license` 与 `license-file`。
- 离线时悄悄套用旧快照，不说明来源和版本。
