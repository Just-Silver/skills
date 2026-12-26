# 构建与交付

> 按 `SKILL.md` 的路由读取。工具命令与文件约定见 [workspace.md](workspace.md)。本指南说明章节 HTML 约定、资源与附件边界、离线阅读器行为以及交付检查。

## 命令与产物

```powershell
& $tool build --root $project --doc manual
& $tool build --root $project --doc manual --zip
& $tool build --root $project --doc manual --chapters intro,force --zip
```

- 输出目录为 `.doc-workspace/releases/<文档ID>/<时间戳>/`，其中 `index.html` 可直接双击离线阅读；目录名冲突时自动追加序号，不覆盖历史交付。
- `--zip` 在目录同级额外生成 `<同名>.zip`，压缩包根目录直接包含 `index.html` 与资源目录，无额外顶层文件夹。
- `build` 先恢复中断的提交、处理已确认的对话答复。此步可更新 `parameters.json` 和审阅记录，即使随后构建失败也会保留这些决定。成品在独立暂存目录生成并检查，通过后移入正式位置。构建不改写章节正文，不覆盖既有交付。
- `--chapters` 按 `document.json` 的章节顺序选取节选（与参数书写顺序无关）。节选沿用完整文档的章、节、图、表、公式编号，并在标题、页眉与目录标注「节选版」。
- 成品只包含：生成的 `index.html`、`document.json` 中 `assets` 明确列出的文件（保持 `assets/`、`components/`、`shared/` 相对路径）、`attachments` 中明确获准的 `sources/` 文件（放到 `attachments/`，同名时自动追加序号）。`document.json`、`brief.md`、`parameters.json`、`chapters/`、`reviews/`、未列出的图片/原件/笔记及脚本都不会进入成品。

## 章节 HTML 与显示规则

章节文件位于 `chapters/<章节id>.html`，只写正文片段，不要写 `<html>`、`<h1>` 或完整页面；章标题由工具按 `document.json` 的 `title` 生成。不要手写章、节、图、表、公式编号，构建与预览统一生成并在章节重排后自动更新。

- 小节用 `<h2 id="唯一ID">标题</h2>`、`<h3 id="唯一ID">标题</h3>`，编号分别为 `章.序号` 与 `章.节.序号`。`id` 在全文唯一（包括章节 ID）；省略 `id` 时工具生成占位 ID，但稳定引用必须自己写 `id`。确需不编号的标题加 `class="no-number"`。
- 插图用 `<figure id="fig"><img src="assets/..."><figcaption>说明</figcaption></figure>`，编号「图 章-序」，附到 `figcaption` 开头；无 `figcaption` 时补一个只含编号的说明。
- 表格用 `<table id="tbl">`，编号「表 章-序」：已有 `<caption>` 时把编号加在说明前，否则在表格开头插入带编号的 `<caption>`。
- 公式用 `<div class="formula" id="f">…</div>`，右下显示 `(章-序)`，引用标签为「式 (章-序)」。公式内容用原生 HTML/SVG/MathML 或带 `sup`/`sub` 的文本，不依赖外部数学库。
- 交叉引用写 `<a href="#目标ID">…</a>`。锚文本会自动维护的规则：空文本或写 `<a href="#id" data-ref="label"></a>` 时填入对象标签；`data-ref` 可取 `num`（纯编号，如图 `1-3`）、`label`（带类型，如 `图 1-3`）、`title`、`num-title`、`label-title`；若锚文本本身形如旧编号（`8.2`、`图 8-3`、`表 8-1`、`式 (8-1)`、`第 8 章`），重排后自动改成新编号。锚文本为普通文字（如「推导」「详见下文」）时保持原文不变。
- 正文内联引用也可写 `{{ref:目标ID}}`（生成带链接的标签，如 `8.2`、`图 8-3`）与 `{{refNum:目标ID}}`（纯编号）；目标未收录时显示缺失标记。
- 参数写 `{{名称}}`（如 `12 MPa`）、`{{名称.value}}`（只取数值）、`{{名称.unit}}`（只取单位），值来自 `parameters.json`，预览与构建一致并按 HTML 转义。不要在章节里硬编码已参数化的数值。
- 外部链接自动加 `target="_blank"` 与 `rel="noopener noreferrer"`；`javascript:`、`on*` 事件属性、内联 `<script>` 会从章节片段中剔除，HTML 注释也会移除。脚本与样式请放 `assets/`、`components/` 或 `shared/` 的独立文件并列入 `assets`。
- 可直接使用阅读器已配好的样式类：`.callout`、`.note`、`.tip`、`.warning`、`.key-point`、`.calc-result`、`.calc-error`、`.calculator-grid` 等；表格、引用块、代码块、图片与打印版式已统一。

## 资源与组件

- 仅 `document.json` 的 `assets` 数组列出的文件会打包和预览；路径必须是以 `assets/`、`components/` 或 `shared/` 开头的相对路径，禁止 `..`、绝对路径和越界符号链接。`.css` 自动生成样式表链接，`.js`/`.mjs` 以 `defer` 自动加载；图片等由正文相对路径引用（如 `assets/pic.svg`，共享文件用 `shared/...`）。
- 构建会核对章节里的本地 `src`/`href`/`poster` 以及已复制 CSS 的 `url(...)`/`@import`。引用了未列出或不存在的本地文件会导致构建失败并列出路径；先补入 `assets` 清单或修正引用。不要把网络地址、工作台地址或凭据写进章节和组件。
- 组件脚本（如计算器）放在 `components/` 并列入 `assets`。页面加载时已提供 `window.DocPublication = {id, title, theme, excerpt, preview, params, chapters}`，其中 `params` 为 `parameters.json` 的当前内容，`chapters` 为本次构建按序的 `{id, number, title}`。组件直接读取该对象，不要用 `fetch()` 读取同目录 JSON（离线与 CSP 下不可用）。
- 计算器：给容器加 `data-calculator` 或 `class="calculator"`；初始默认值写在 HTML 的 `value`、`checked`、`selected` 属性中，不要把个人试算记录写进页面。阅读器会给缺少重置按钮的容器自动加「重置为文档默认值」按钮，点击后按 HTML 默认属性恢复所有输入并触发 `input`/`change` 事件，同时派发冒泡的 `calculator:reset` 事件；作者自定义重置按钮加 `data-calculator-reset` 即可复用同一逻辑。不要在组件里使用 `localStorage`/`sessionStorage`/Cookie 保存读者状态，除明确要求外不提供导出。表单提交在正文中会被阻止，按钮请用 `type="button"`。
- 图片优先原生 HTML/SVG/CSS。脱敏与固化遮挡按 `images.md` 处理；构建只保证不复制未获准原件，不代替图片脱敏检查。

## 主题

`document.json` 的 `theme` 可选 `jade`（A 青绿简明，默认）、`blue`（B 工程蓝图）、`book`（C 暖色书刊）。构建只内嵌并输出选定的一个主题；预览会内嵌三套主题以支持工作台即时切换，最终以作者确认的主题构建。主题与内容结构解耦，不要在正文中硬编码主题色。

## 附件与分发

- 只有作者明确勾选、写入 `attachments` 的 `sources/` 原件才会复制到成品的 `attachments/` 并生成正文链接与文末「附件目录」。其余 `sources/`、`shared/sources/` 默认不随包分发。
- 正文链接 `sources/...`：已列入 `attachments` 时改写到 `attachments/<文件名>`（预览中仍指向 `sources/`）；未获准时转为缺失标记，不保留可点击链接。若原件会绕过敏感遮挡，应改用脱敏副本或移除链接，并把决定记录到问题文件。
- 附件是否可用取决于读者本机环境（PDF 定页、PPT 打开方式等），不承诺统一打开行为。

## 缺失引用与节选替代

构建不会静默交付指向缺失目标的引用或未获准附件。产物检查会拦截所有 `xref-missing` 节点，并在错误中列出「章节 + 目标 ID（或资源路径）+ 原文」。处理顺序：

1. **先列问题，不擅自改写。** 把每个缺失目标、所在章节、原文和建议（补入被引用章节 / 改写为文字说明 / 摘录必要内容 / 列入附件 / 改用脱敏副本）写入现有 `reviews/questions/<问题ID>.json`（格式同 `workspace.md`，`chapter` 指向所在章、`target` 指向原目标 ID，`source` 写原文片段），等待作者在工作台确认；不要把建议当成已确认决定。
2. **按确认结果处理。** 优先修订源文档或 `document.json`：补入章节、改写正文引用、把已获准附件加入 `attachments`。这会使完整文档与后续交付都保持一致。
3. **仅本次节选使用临时替代。** 若作者只同意在本次节选版替换引用而不改源文档，确认后写入 `reviews/excerpt.json`：
   ```json
   {"chapters":["force"],"replacements":{"theory":"参见完整版第 1.1 节","sources/secret.pdf":"（未分发）"}}
   ```
   `chapters` 必须与本次 `--chapters` 选中的章节集合一致，否则替代不会生效；`replacements` 以缺失目标 ID（或未获准的 `sources/...` 相对路径）为键，值为作者确认后的纯文本，构建时按 HTML 转义后替换缺失标记，不回写源章节。未在映射中的缺失目标仍会阻止构建。
4. **构建后移除临时映射。** 交付成功后删除 `reviews/excerpt.json`，避免后续节选误用；如果确认同时改变了完整文档的当前事实，应把决定落到源章节或记录中，而不是长期保留临时映射。

## 交付版阅读器行为

- `index.html` 内嵌阅读脚本、样式与选定主题；正文、导航、搜索、交叉引用返回、计算器默认离线可用，不从网络加载，也不使用 `fetch()` 读取本地 JSON。
- 连续滚动阅读全部章节；目录始终列出全书章名，初始只展开当前章。点击章名可独立展开/收起多章，提供全部展开/收起；点击小节跳转、高亮并只保留目标章展开。目录随滚动高亮当前章与小节。
- 全文搜索在浏览器内基于已渲染正文和表格建立索引，不持久化。结果按章、节分组并显示命中数；单条命中直接显示上下文摘要，多条可展开，支持全部展开/收起、上一处/下一处、清除；跳转后保留结果列表与展开状态，并以覆盖层高亮当前命中。
- 交叉引用跳转后显示「返回 <来源小节>」按钮（如「返回 8.2」），返回时回到原句并短暂高亮；支持浏览器前进/后退。跳转记录仅在当前页面打开期间有效。
- **交付版不实现读者状态持久化**：不使用 localStorage、sessionStorage、IndexedDB 或 Cookie，不保存/恢复阅读位置、计算器输入、搜索或目录状态；跨次打开仅遵循浏览器原生行为。
- 窄屏下侧栏改为抽屉，顶部提供目录与搜索入口；支持键盘焦点样式、跳过导航链接、`prefers-reduced-motion` 与打印样式。

## 工作台预览隔离与消息约定

- 预览页面在 `sandbox="allow-scripts"` 的 iframe 中加载，工作台不能直接读取其 DOM，预览中的作者脚本也没有工作台写入权限。预览资源地址由工作台映射到 `document.json` 已列出的 `assets`；未列出的资源在预览中不可访问。
- 工作台向 iframe 发送：`{type:'goto', id}`（跳转到元素并短暂高亮，切换当前章展开状态）与 `{type:'mark', enabled:true|false}`（开关圈选模式；`false` 时不再捕获指针）。
- iframe 向父页面发送（`postMessage`，父页面须校验 `event.source === iframe.contentWindow`）：
  - `{type:'position', chapter, target}`：滚动位置变化或定位后上报当前章 ID 与当前标题 ID（章标题或小节标题 `id`）；`goto` 到小节标题时 `target` 为该标题。
  - `{type:'selection', chapter, target, text, rect}`：圈选结束上报。`chapter` 为章 ID；`target` 为命中的对象 ID（`figure[id]`、`table[id]`、`.formula[id]`）或所在 `chapter-part` 的 `data-scope`（小节 `h2` 的 ID，章首内容为章 ID）；`rect` 为 `[x, y, w, h]`，是相对该目标区域左上角的百分比（0–100）；`text` 为选区文字（无文字时退化为目标文字，最长约 320 字）。`target` 消失时工作台应保留原批注并提示重新定位。
- 正文 DOM 约定：每章 `<article class="chapter" data-chapter="章节ID">`，章标题 `<h1 id="章节ID">`，正文按 `h2` 切为 `<section class="chapter-part" data-scope="小节ID或章ID">`；编号 span 带 `num` 类且不进入搜索文本。工作台插入定位/高亮时不要修改这些属性。

## 构建自检清单

- [ ] 预览与构建渲染的章节、参数值、编号、引用和主题一致；章节重排后编号和自动引用文字已更新。
- [ ] 节选保留完整文档编号并显示「节选版」；缺失引用、未获准附件均已有作者确认的处理（补入、改写或临时替代），且构建后已删除临时 `reviews/excerpt.json`。
- [ ] 成品只含 `index.html`、清单内资源、获准附件；解压到新路径、断网、关闭工作台后，在 Edge/Chrome 中可阅读、搜索、定位、返回和试算。
- [ ] 确认本次构建未改写章节正文、资源源文件和旧交付。检查成品中无内部批注、编辑控件、未脱敏原件、未选资源、工作台地址或凭据。
