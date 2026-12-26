# 插图、标注与脱敏

工作台内置原生 Canvas 图片标注与脱敏，不依赖外部库或网络。它区分两类内容：

- **引用标注**：矩形、椭圆、箭头、直线、画笔、文字。每个引用（`chapter` + `target`）独立保存，互不影响。
- **整图遮挡**：同一张原图上新增的敏感区域遮挡对该原图的**全部引用**生效，保存时固化进每个输出 PNG。

原图保持不变，所有编辑结果另存为扁平 PNG。中文界面入口为工作台素材列表、文件查看或预览中的图片「标注」按钮，打开的是 `window.editImage(path, chapter, target)` 弹窗。

## 工作台弹窗操作

- **选择**：点击标注或遮挡选中，拖动移动；`Delete` 或「删除所选」删除。
- **标注**：矩形、椭圆、箭头、直线、画笔、文字。文字工具在图上点击后输入，回车确认、`Esc` 取消。样式可调颜色和粗细/字号。
- **遮挡**：在「遮挡」工具下拖出矩形，可选实心遮挡、马赛克、模糊。撤销 `Ctrl+Z`，重做 `Ctrl+Y` / `Ctrl+Shift+Z`，保存 `Ctrl+S`。
- **缩放**：工具栏 `−` / `+` / `适应`，或按住 `Ctrl` 滚轮缩放；`Esc` 先取消绘制/选择，再关闭弹窗。
- **保存并生成 PNG**：一次写入当前模型，并为**全部引用**重画输出 PNG；随后记录当前引用的插图请求。成功后弹窗列出所有输出路径，关闭弹窗后工作台自动刷新（并重新加载预览）。未保存关闭会先确认。
- 右侧面板分别列出当前引用标注、整图共享遮挡、全部引用及其输出文件，可直接定位或删除项。

弹窗只请求同源 `/api/*`，不加载外部脚本、字体或图片，不发送任何遥测。**禁止将文档材料、图片或标注数据外发到第三方服务。**

## 模型与存储

每张原图的标注模型由工作台统一保存：

- 模型文件：`reviews/images/<原路径 UTF-8 的 SHA-256 小写十六进制>.json`
- Agent 建议文件：`reviews/image-requests/<同一哈希>.json`

`<原路径>` 是图片相对文档根的路径字符串（正斜杠，例如 `assets/pump.png`），必须与 `model.path`、传给 `editImage` 的 `path` 以及 `/api/*?path=` 完全一致；不要附加 `./`、改变大小写或使用反斜杠，否则哈希不同。图片必须在文档目录内且位于 `assets/`、`sources/` 或 `shared/sources/`（输出的引用路径固定为 `assets/marked-<refId>.png`）。

哈希计算示例（PowerShell 7）：

```powershell
$path = 'assets/pump.png'
$bytes = [Text.Encoding]::UTF8.GetBytes($path)
([Security.Cryptography.SHA256]::HashData($bytes) | ForEach-Object { $_.ToString('x2') }) -join ''
```

**Agent 不要直接编辑 `reviews/images/` 中的模型**；那是工作台保存的唯一事实来源。需要调整时写建议文件（见下节）。

### 模型格式

```json
{
  "schemaVersion": 1,
  "path": "assets/pump.png",
  "width": 1200,
  "height": 800,
  "appliedRequest": "",
  "refs": [
    {
      "id": "force_piston_4f1c0a9b2d3e4f50",
      "chapter": "force",
      "target": "piston",
      "output": "assets/marked-force_piston_4f1c0a9b2d3e4f50.png",
      "annotations": [
        {"id": "an-1", "type": "rect", "x": 120, "y": 80, "w": 180, "h": 90, "color": "#e5484d", "width": 5}
      ]
    }
  ],
  "redactions": [
    {"id": "rd-1", "shape": "rect", "style": "solid", "x": 420, "y": 96, "w": 160, "h": 32, "color": "#111827"}
  ]
}
```

- `schemaVersion` 固定为 `1`；`width` / `height` 是原图像素尺寸。
- `refs` 为引用数组（也接受以 `id` 为键的对象读入，保存时写回数组）；每项含 `id`、`chapter`、`target`、`output`、`annotations`。
- `redactions` 为整图共享遮挡数组。
- `appliedRequest` 由工作台维护，记录已合并保存的建议摘要；Agent 可省略。
- 所有几何坐标均为原图像素坐标，原点在左上角；`width`/`height` 缺省时按原图实际尺寸解释。整数或浮点均可。
- 颜色用 6 位十六进制（如 `#e5484d`），`width` 为线宽像素（1–40）。`shape` 与 `type` 标识类型。
- **引用 ID**：只使用 ASCII 字母开头的字母、数字、短横线或下划线，最长 64 字符。新建引用的 ID 由工作台确定：`<chapter>_<target>_<16位路径摘要>`（章节或对象为空时分别用 `doc`、`img`；过长时截断前缀并保留摘要）。路径摘要保证同一 `chapter` / `target` 在不同原图上不会产生同名输出。**已有模型中合法的 `id` 原样沿用**；Agent 在建议中为新增引用给出的 `id` 会被工作台按上述规则重算，请直接省略或依赖 `chapter`+`target` 匹配。输出路径始终为 `assets/marked-<refId>.png`。
- 同一引用标注修改时复用已有标注 `id`；新增项可省略 `id`，由工作台生成。

### 引用标注 `annotations`

| `type` | 字段 | 说明 |
|---|---|---|
| `rect` | `x`,`y`,`w`,`h` | 矩形框 |
| `ellipse` | `x`,`y`,`w`,`h` | 外接矩形定义的椭圆 |
| `line` | `x1`,`y1`,`x2`,`y2` | 直线 |
| `arrow` | `x1`,`y1`,`x2`,`y2` | 带箭头直线 |
| `pen` | `points: [[x,y], …]` | 自由曲线，至少 2 个点 |
| `text` | `x`,`y`,`text`,`fontSize`（可选） | 文字左上角位置；支持 `\n` 换行 |

所有标注均可带 `id`、`color`、`width`。`text` 未给 `fontSize` 时约为 `width * 4`。

### 整图遮挡 `redactions`

- `shape`：`rect`（或 `ellipse` / `polygon`；多边形用 `points`）。工作台绘制工具生成矩形，后可手动移动/删除。
- `style`：`solid`（实心，默认，字段 `color` 可省略，默认 `#111827`）、`mosaic`（马赛克，可选 `block` 像素块大小）、`blur`（模糊，可选 `radius`）。
- 遮挡按数组顺序绘制在原图上，再绘制各引用的标注；所有输出 PNG 都包含全部遮挡。**敏感信息优先用 `solid`**：马赛克/模糊适合低敏感场景，且不支持 Canvas `filter` 的旧浏览器会退回马赛克。

## Agent 建议文件格式与合并规则

Agent 与用户确认标注或脱敏要求后，不知道像素坐标时可通过以下方式取得尺寸或让用户在工作台绘制：建议先由 Agent 写建议文件，再请用户在工作台打开对应图片审阅并点击「保存并生成 PNG」。工作台打开弹窗时，`GET /api/image?path=…` 会把已保存模型与（若存在）建议文件一并返回（建议位于返回值 `request` 字段）。

建议文件与模型同结构，可只写增量：

```json
{
  "width": 1200,
  "height": 800,
  "redactions": [
    {"id": "rd-1", "shape": "rect", "x": 420, "y": 96, "w": 160, "h": 32, "style": "solid"}
  ],
  "refs": [
    {
      "chapter": "force",
      "target": "piston",
      "annotations": [
        {"id": "an-1", "type": "arrow", "x1": 300, "y1": 400, "x2": 220, "y2": 300, "color": "#2f6fed", "width": 5}
      ]
    }
  ]
}
```

合并规则（只在工作台内存中合并，点击保存后才落盘）：

1. 打开弹窗时加载已保存模型；若存在 `request`，自动合并并显示黄色提示，用户可「还原为已保存内容」，也可直接保存。
2. `redactions` 按 `id` 合并：相同 `id` 替换，新 `id` 追加。
3. `refs` 先按 `chapter` + `target` 匹配，再按 `id` 匹配；匹配后其 `annotations` 按 `id` 替换或追加。未匹配的引用作为新引用加入（输出路径按新规则生成，需要 `chapter` 和 `target` 以便记录插入请求）。
4. 建议未列出的既有项保持不变；建议不支持删除条目，删除请由用户在工作台完成。
5. 保存成功后模型写入 `appliedRequest` 摘要，**同一份建议文件不会在下次打开时重复合并**；更新建议内容（或删除该建议文件）后再次打开即可再次合并。工作台不主动删除建议文件，Agent 可在确认建议已处理后删除或覆盖它。
6. `reviews/image-requests/` 一次只放当前待处理建议；写入前最好先确认没有未处理的用户修改。

模型/建议中可省略 `width`、`height`；若给出且与原图尺寸不同，几何与线宽按比例缩放。

## 工作台与后端接口

前端 `src/DocTool/Web/image.js` 暴露 `window.editImage(path, chapter, target)`，返回 Promise，关闭时以 `{ saved, outputs }` 结束。`chapter`、`target` 可为空字符串（工作台在未定位到具体对象时会传空 `target`，仍会记录插入请求）。保存和关闭时派发事件：保存成功 `doc:image-saved`（详情含 `path`、`chapter`、`target`、`refId`、`outputs`）；关闭时 `doc:image-closed`；保存过则额外派发 `doc:refresh`，工作台据此刷新状态和预览。**关闭后工作台刷新。**

工作台对 POST 请求附带 `X-Doc: 1` 请求头并携带同源 Cookie；GET 仅需同源 Cookie。所有接口均为同源相对路径：

| 请求 | 用途 |
|---|---|
| `GET /api/file?path=<图片路径>` | 读取原图字节（Canvas 绘图来源） |
| `GET /api/image?path=<图片路径>` | 读取已保存模型；无模型返回 `{}`；有建议时附带 `request` 字段 |
| `POST /api/image?path=<图片路径>` | 写入新模型与全部引用的扁平 PNG。请求体 `{"model": {...}, "renders": [{"path": "assets/marked-xxx.png", "data": "<base64 PNG，无 data: 前缀>"}]}` |
| `POST /api/insert` | 记录当前引用的插图请求：`{"chapter": "...", "target": "...", "path": "assets/marked-xxx.png"}` |

保存流程：先渲染并提交 `/api/image`（全部引用，每张为「原图 → 全部整图遮挡 → 该引用标注」的扁平 PNG，尺寸等于原图），成功后再提交当前引用的 `/api/insert`。若 `/api/insert` 失败，图片和模型仍已保存，界面会提示警告。Agent 收到插图请求后，把对应的 `assets/marked-*.png` 加入 `document.json` 的 `assets`，并在目标章节/对象处引用输出路径。

## 交付与检查

- 交付的 HTML 使用 `assets/marked-*.png` 输出图；正文引用的插图必须带脱敏后的输出，不能指向未遮挡原图。
- 交付包不得包含未脱敏原图、`reviews/images/` 模型、`reviews/image-requests/` 建议文件或编辑控件；若只交付部分章节，仍使用对应引用的输出图。
- 同一原图在多处被引用时，交付包可只保留被使用引用对应的若干输出 PNG；不同引用的普通标注互不影响，整图遮挡在所有输出中一致。
- 图片标注只由本地工作台处理；不要为生成或修改标注而调用外部服务或上传图片。
- 大图或引用很多时单次保存的 base64 PNG 体积较大，若后端请求体上限不足会保存失败；此时减少同图引用或压缩原图后重试。含敏感信息的遮挡应使用实心样式并在导出后人工复核输出文件。
