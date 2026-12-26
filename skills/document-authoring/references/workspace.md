# 工作区与工具接口

工具在本技能的 `tools/doc-tool.exe`。使用绝对路径调用，`--root` 指向项目根（`.doc-workspace` 的父目录），`--doc` 为文档目录名，与 `id` 一致。标识符只使用 ASCII 字母开头的字母、数字、短横线或下划线，最长 64 字符。

```powershell
& $tool init --root $project --doc manual --title '设备手册'
& $tool serve --root $project --doc manual
& $tool wait --root $project --doc manual --timeout 300
& $tool build --root $project --doc manual --zip
& $tool stop --root $project --doc manual
```

`init` 只用于新文档。`serve` 是前台进程，用宿主后台工具启动。启动时输出本机工作台地址并打开浏览器，可用 `--no-open` 禁止打开。不要把含访问凭据的地址写入文档。工作台已启动时复用，关页后不要自行重开。`wait` 只在需要确认时等待一次，超时静默结束。`build` 默认输出独立目录，`--zip` 额外压缩，`--chapters intro,force` 按原序节选。`stop` 仅停止对应文档实例。

## 项目入口指针

本技能默认手动加载，不出现在模型的自动选择列表中。创建 `.doc-workspace/` 或发现已有项目缺少入口指针时，在项目根（`.doc-workspace` 的父目录）维护 `AGENTS.md` 入口指针，让后续会话知道当前项目是文档创作项目以及技能的加载方式：

```md
## 文档创作项目

本仓库是文档创作项目，项目记录位于 `.doc-workspace/`。

该技能按手动方式加载：仅在用户明确要求使用文档创作技能时，按当前宿主支持的手动加载方式加载 `document-authoring`。
```

- 项目根已有 `AGENTS.md` 时保留原有内容，只追加这一小节；已有同名入口不重复写入。
- 原有内容明显属于其他用途或不确定是否应修改该文件时，先向用户说明并确认后再追加。
- 只写项目性质和入口，不复制技能正文或指南内容。

## 文件约定

`--version` 应显示协议 1.0 和工作区格式 1。遇到版本不兼容先停止写入，使用配套工具读取。只有用户希望重新打开已关闭的页面时，才调用 `open --root $project --doc manual`。`wait` 输出相对项目根的记录路径。唤醒后读取该记录和该文档其余已提交待办，避免遗漏同批批注。

使用 UTF-8。文档根为 `.doc-workspace/documents/manual/`。`brief.md` 保存创作范围、目标和决定。`document.json` 由 Agent 维护，示例：

```json
{"schemaVersion":1,"id":"manual","title":"设备手册","theme":"jade","chapters":[{"id":"intro","title":"概述","status":"已确认"},{"id":"force","title":"推力","status":"编写中"}],"assets":[],"attachments":[]}
```

`theme` 可选 `jade`、`blue`、`book`。`chapters/<id>.html` 是章节片段，工具生成章标题。小节写 `<h2 id="theory">理论推力</h2>`。交叉引用写 `<a href="#theory">推导</a>`。对象 ID 在全文内唯一。插图、表格、公式分别用 `<figure id="piston">`、`<table id="sizes">`、`<div class="formula" id="area">`。参数用 `{{pressure}}` 展示含单位的值，`{{pressure.value}}` 只取数值。

脚本与样式单独存放。`assets` 只列出获准随包交付的资源路径。`assets/`、`components/` 相对文档根，`shared/` 相对工作区。CSS 和 JS 自动加载。`attachments` 为明确获准的 `sources/` 原件路径数组。成品仅使用包内相对路径。

`parameters.json` 为工具维护的 `{ "pressure": {"value":10,"unit":"MPa"} }`。Agent 在 `reviews/questions/<id>.json` 写入问题，修订时递增 revision。示例：

```json
{"id":"pressureChoice","revision":1,"chapter":"force","target":"theory","title":"采用哪个额定压力？","source":"说明书第 12 页","parameter":"pressure","unit":"MPa","options":["10","12"]}
```

省略 `parameter` 即普通问题。仅在作者已明确确认时，Agent 可在 `reviews/inbox/<唯一ID>.json` 写入对话确认。格式与工作台提交相同。`scope` 有条件时保留原值，`extra` 独立待办。不要直接编辑工具维护的草稿、提交或参数。答复示例：

```json
{"id":"response1","answers":[{"id":"pressureChoice","revision":1,"answer":"12","scope":"","extra":"请说明变更原因"}]}
```
