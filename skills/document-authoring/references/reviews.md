# 审阅记录与处理

本指南补充 [workspace.md](workspace.md)，约定 `.doc-workspace/documents/<id>/reviews/` 下的审阅文件、答复如何生效，以及 Agent 如何确认对话结果和标记已处理事项。路径均相对文档根目录。

## 文件分工

| 路径 | 写入方 | 用途 |
|---|---|---|
| `parameters.json` | 工具 | 当前生效参数，格式为 `{ "pressure": { "value": 10, "unit": "MPa" } }`。Agent 不直接编辑，通过答复或对话确认更新。 |
| `reviews/questions/<id>.json` | Agent | 待确认问题，`id` 与文件名一致。 |
| `reviews/inbox/<id>.json` | Agent | 对话中已明确确认的决定，格式与一次工作台提交相同。 |
| `reviews/handled/submissions/<id>.json`、`reviews/handled/inbox/<id>.json` | Agent | 标记提交中需要 AI 处理的答复已处理。 |
| `reviews/handled/notes/<id>.json` | Agent | 标记批注已处理（解决）。 |
| `reviews/drafts/<id>.json` | 工具 | 工作台草稿，按问题 `id` 保存，自动保存不等于确认。 |
| `reviews/submissions/<id>.json` | 工具 | 工作台明确提交的答复，已补充 `applied` 和 `status`。 |
| `reviews/inbox-results/<id>.json` | 工具 | 对话确认处理后的结果记录，字段与提交记录相同。 |
| `reviews/notes/<id>.json` | 工具 | 批注内容与提交状态。 |
| `reviews/consumed/...` | 工具 | `wait` / `Next` 的消费标记。 |
| `reviews/pending/...` | 工具 | 参数写入中断后的恢复意图；不要手工修改或删除。 |

不要直接编辑工具维护的 `parameters.json`、`drafts`、`submissions`、`inbox-results`、`notes`、`consumed`、`pending`。Agent 只写问题、inbox 确认和 `handled` 标记；需要更新时写新文件，不要改写工具记录。

## 问题与版本

问题文件示例：

```json
{"id":"pressureChoice","revision":1,"chapter":"force","target":"theory","title":"采用哪个额定压力？","source":"说明书第 12 页","parameter":"pressure","unit":"MPa","options":["10","12"]}
```

- `id` 使用有效标识符并与文件名一致；`revision` 为正整数。
- 问题的含义、选项、参数或单位变化时递增 `revision`。提交中答复的 `revision` 必须等于当前问题版本，否则该答复标记为 `stale`，不会生效，也不沿用旧答复。
- 省略 `parameter` 即普通问题，答复只作为待 AI 处理的要求，不修改参数。
- 参数问题可带 `parameter`、`unit`、`options`。工具校验参数名、答案是否在 `options` 中、数值/布尔/字符串类型以及单位是否与已有参数定义一致；任一项不符标记为 `invalid`，不修改参数。
- 明确更改已生效参数时，递增问题 `revision` 后提交新的答复。同一问题、同一 `revision` 已有生效答复且答案值不同时，新答复标记为 `conflict`，保留先前生效值，不覆盖；同一值用不同提交 ID 重复提交允许记录为已生效。一次提交中不同问题指向同一参数且给出不同值时，这些答复都记为 `conflict` 并保留原值；给出相同值则允许。

## 草稿与提交

草稿由 `Draft` 保存，一题一份，仅保存输入，不触发确认、不修改参数，也不唤醒 `wait`。

提交格式：

```json
{"id":"response1","answers":[{"id":"pressureChoice","revision":1,"answer":"12","scope":"","extra":"请说明变更原因"}]}
```

- 提交 `id` 是幂等键：同一 `id` 相同内容重复提交不会重复应用或产生重复记录；同一 `id` 不同内容会被拒绝（`InvalidDataException`）。
- 参数答复的 `scope` 非空表示附带适用条件：保留原生效值，答复标记 `applied:false`、`status:"pending"`，作为待 AI 核对事项。
- `extra` 非空表示另外需要 AI 处理：它是独立待办，不阻止参数本身生效；同批其他独立答复照常生效。
- 可立即生效的参数答复（参数问题、版本匹配、`scope` 为空、通过校验）由工具原子更新 `parameters.json`；没有 `extra` 时 `status:"applied"`，有 `extra` 时 `applied:true`、`status:"pending"`。
- 普通问题的答复不修改参数，`applied:false`、`status:"pending"`，等待 AI 处理。
- 生效值始终以 `parameters.json` 为准；答复记录保存当时的选择和条件。工具先保存提交，再原子替换参数，最后写回状态；中断后由 `Reconcile` 补齐并核对原值，发现当前值已被其他来源改变时记为 `conflict` 并保留当前值。

答复状态：`applied`（已生效）、`pending`（待 AI 处理/核对）、`handled`（AI 已标记处理）、`stale`（问题已变更或不存在）、`invalid`（校验未通过）、`conflict`（与已生效答复、同批参数或恢复时当前值冲突，未覆盖）。`applied` 独立表示参数是否已生效。

## Agent 标记已处理

需要 AI 处理的答复（`status:"pending"`，例如普通问题、`extra` 待办、带 `scope` 待核对的参数）在 Agent 完成正文修改或核对后，由 Agent 写独立标记文件；不要修改提交记录。

提交答复：

`reviews/handled/submissions/<提交id>.json`

```json
{"id":"response1","answers":["pressureChoice","explain"]}
```

对话确认的答复写 `reviews/handled/inbox/<id>.json`，格式相同。`answers` 只列实际已处理的答复问题 ID；可一次列多项，也可在后续处理完其他项时更新该文件。标记后这些答复的 `status` 变为 `handled`，已生效的参数保持 `applied:true`；`stale`、`invalid`、`conflict` 不会被该标记改变。

批注在修改完成后写 `reviews/handled/notes/<批注id>.json`（例如 `{"id":"note1"}`）。已处理的批注不再出现在工作台状态中，也不会被 `wait` 返回。若之后同一批注内容被修改并重新提交，工具会清除旧的处理/消费标记。

## 对话确认（inbox）

作者在对话中明确确认决定后，Agent 可在 `reviews/inbox/<唯一ID>.json` 写入确认。格式与提交相同，`id` 使用新的唯一有效标识符并与文件名一致：

```json
{"id":"dialog1","answers":[{"id":"pressureChoice","revision":1,"answer":"12","scope":"","extra":""}]}
```

- 仅在作者已明确确认时写入；不要在未确认时代替提交。
- 与工作台提交共用同一套校验、版本、冲突和参数生效规则，但会单独保存结果到 `reviews/inbox-results/<id>.json`，不覆盖工作台答复。
- 工具在启动、文件监听触发或 `Reconcile` 时处理 inbox。处理后同一 `id` 不重复应用；需要再次确认时写新的唯一 ID，问题变更时使用新 `revision`。
- 格式无效的 inbox 文件不会生效，原因显示在状态 `issues` 中；修正文件内容后重新写入即可。

## 批注与等待

- 批注由工具保存为 `reviews/notes/<id>.json`；`submitted:false` 是未提交草稿，不唤醒 `wait`，`submitted:true` 才可提交给 `wait`。
- `wait` 的输出以项目根为起点，例如 `.doc-workspace/documents/manual/reviews/submissions/<id>.json`。返回一条未消费的提交或已提交批注，同时写入 `reviews/consumed/...` 标记。超时无输出。草稿、已处理批注和 Agent 自己写入的 inbox 确认不唤醒等待。
- 未消费的提交先于批注返回，同类记录按落盘时间排序；已消费的批注若文字、位置或提交状态变化后再次提交，会产生新的未消费记录。
- 文档级请求（如切换主题、插入图片）也可写成批注：`chapter` 可用 `"document"` 或当前章节 ID，`target` 可为空字符串，`rect` 可为数组（如 `[0,0,100,100]`）。Agent 处理后同样写 `handled` 标记。

## 状态与恢复

工作台状态中的 `issues` 汇总损坏文件、无效问题/答复、版本过期、校验失败、冲突以及中断未完成的提交。重名问题或无效 id 会被忽略并在 `issues` 中说明；不要用它们作为确认依据。

服务启动、工作区事件或显式 `Reconcile` 会补完未完成提交并处理新 inbox：已有处理结果或已生效标记不会重复应用；写入中断时按保存的待处理意图比较参数原值与目标值，当前值已是目标值则补齐记录，仍是原值则写入目标值，已被其他来源改变则保留当前值并记为 `conflict`。再次核对前不要手工改 `parameters.json` 或删除 `pending` 文件。
