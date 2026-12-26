using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace DocTool;

public sealed class Reviews(Workspace w)
{
    private const string QuestionsDir = "reviews/questions";
    private const string DraftsDir = "reviews/drafts";
    private const string SubmissionsDir = "reviews/submissions";
    private const string InboxDir = "reviews/inbox";
    private const string InboxResultsDir = "reviews/inbox-results";
    private const string NotesDir = "reviews/notes";
    private const string PendingDir = "reviews/pending";
    private const string HandledDir = "reviews/handled";
    private const string ConsumedDir = "reviews/consumed";
    private const string ParametersFile = "parameters.json";

    private sealed record QuestionInfo(string Id, int Revision, string? Parameter, string? Unit, List<string>? Options, JsonObject Raw);

    private sealed class AnswerRecord
    {
        public string Id = "";
        public int Revision;
        public JsonNode Answer = null!;
        public string Scope = "";
        public string Extra = "";
        public bool Applied;
        public string Status = "";
    }

    private sealed class NoteRecord
    {
        public string Id = "";
        public string Chapter = "";
        public string Target = "";
        public string Text = "";
        public JsonNode? Rect;
        public bool Submitted;
    }

    private sealed class PendingChange
    {
        public string AnswerId = "";
        public string Parameter = "";
        public JsonNode? Before;
        public JsonObject After = null!;
    }

    private sealed class PendingIntent
    {
        public string Id = "";
        public List<AnswerRecord> Answers = null!;
        public List<PendingChange> Changes = new();
    }

    public JsonObject State()
    {
        var issues = new List<string>();
        var parameters = LoadParameters(issues);
        var questions = LoadQuestions(issues);
        var state = new JsonObject
        {
            ["parameters"] = parameters.DeepClone(),
            ["questions"] = BuildQuestions(questions),
            ["drafts"] = LoadDraftsState(issues),
            ["submissions"] = LoadSubmissionsState(issues),
            ["notes"] = LoadNotesState(issues)
        };
        LoadInboxIssues(issues);
        LoadPendingIssues(issues);
        var issueArray = new JsonArray();
        foreach (var issue in issues) issueArray.Add((JsonNode)JsonValue.Create(issue)!);
        state["issues"] = issueArray;
        return state;
    }

    public void Draft(JsonObject item)
    {
        var id = RequireId(item, "id");
        if (!item.TryGetPropertyValue("revision", out var revisionNode) || !TryInt(revisionNode, out var revision) || revision < 1)
            throw new InvalidDataException("草稿 revision 应为正整数。");
        item.TryGetPropertyValue("answer", out var answerNode);
        if (answerNode is null) answerNode = JsonValue.Create("");
        if (!IsScalar(answerNode)) throw new InvalidDataException("草稿 answer 应为字符串、数值或布尔值。");
        var scope = OptionalText(item, "scope");
        var extra = OptionalText(item, "extra");
        var record = new JsonObject
        {
            ["id"] = id,
            ["revision"] = revision,
            ["answer"] = answerNode.DeepClone(),
            ["scope"] = scope,
            ["extra"] = extra
        };
        w.Write(DraftPath(id), record);
    }

    public void Submit(JsonObject submission)
    {
        if (!TryParseIncoming(submission, null, out var id, out var answers, out var error))
            throw new InvalidDataException(error);
        var relative = SubmissionPath(id);
        if (File.Exists(w.FilePath(relative)))
        {
            JsonObject existing;
            try { existing = w.Read(relative); }
            catch (Exception ex) when (IsDataException(ex)) { throw new InvalidDataException("已有提交记录无法读取。", ex); }
            if (!TryParseStored(existing, id, out var stored, out _))
                throw new InvalidDataException("已有提交记录格式无效。");
            if (!SameCore(stored, answers))
                throw new InvalidDataException("提交标识已存在且内容不同。");
            if (stored.Any(a => a.Status == "received")) ProcessRecord("submissions", id, existing);
            return;
        }
        var record = CreateReceivedRecord(id, answers);
        w.Write(relative, record);
        ProcessRecord("submissions", id, record);
    }

    public void Note(JsonObject item)
    {
        var id = RequireId(item, "id");
        if (!item.TryGetPropertyValue("chapter", out var chapterNode) || !TryString(chapterNode, out var chapter) || chapter.Length == 0)
            throw new InvalidDataException("批注 chapter 应为非空字符串。");
        var target = OptionalText(item, "target");
        var text = OptionalText(item, "text");
        JsonNode? rect = null;
        if (item.TryGetPropertyValue("rect", out var rectNode) && rectNode is not null)
        {
            if (rectNode is not JsonObject and not JsonArray)
                throw new InvalidDataException("批注 rect 应为对象、数组或空值。");
            rect = rectNode.DeepClone();
        }
        var submitted = false;
        if (item.TryGetPropertyValue("submitted", out var submittedNode) && submittedNode is not null)
        {
            if (!TryBool(submittedNode, out submitted))
                throw new InvalidDataException("批注 submitted 应为布尔值。");
        }

        var existingExists = false;
        var existingSubmitted = false;
        var contentChanged = true;
        var relative = NotePath(id);
        if (File.Exists(w.FilePath(relative)))
        {
            try
            {
                var existing = w.Read(relative);
                if (TryReadNote(existing, id, out var old))
                {
                    existingExists = true;
                    existingSubmitted = old.Submitted;
                    contentChanged = !string.Equals(old.Chapter, chapter, StringComparison.Ordinal) ||
                                     !string.Equals(old.Target, target, StringComparison.Ordinal) ||
                                     !string.Equals(old.Text, text, StringComparison.Ordinal) ||
                                     !JsonNode.DeepEquals(old.Rect, rect);
                }
            }
            catch (Exception ex) when (IsDataException(ex)) { /* 损坏的旧批注按新批注覆盖。 */ }
        }

        if (submitted)
        {
            if (!existingExists || !existingSubmitted || contentChanged)
            {
                DeleteIfExists(ConsumedNotePath(id));
                DeleteIfExists(HandledNotePath(id));
            }
        }
        else
        {
            DeleteIfExists(ConsumedNotePath(id));
            if (contentChanged) DeleteIfExists(HandledNotePath(id));
        }

        var record = new JsonObject
        {
            ["id"] = id,
            ["chapter"] = chapter,
            ["target"] = target,
            ["text"] = text,
            ["rect"] = rect,
            ["submitted"] = submitted
        };
        w.Write(relative, record);
    }

    public void Reconcile()
    {
        foreach (var kind in new[] { "submissions", "inbox" })
        {
            foreach (var file in ListFiles(PendingDirectory(kind)))
                RecoverPending(kind, file);
        }
        foreach (var file in ListFiles(SubmissionsDir))
            CompleteIfReceived("submissions", file.Relative, file.Id);
        foreach (var file in ListFiles(InboxResultsDir))
            CompleteIfReceived("inbox", file.Relative, file.Id);
        foreach (var file in ListFiles(InboxDir))
        {
            if (File.Exists(w.FilePath(InboxResultPath(file.Id)))) continue;
            if (File.Exists(w.FilePath(PendingPath("inbox", file.Id)))) continue;
            JsonObject root;
            try { root = w.Read(file.Relative); }
            catch (Exception ex) when (IsDataException(ex)) { continue; }
            if (!TryParseIncoming(root, file.Id, out var id, out var answers, out _)) continue;
            var record = CreateReceivedRecord(id, answers);
            w.Write(InboxResultPath(id), record);
            ProcessRecord("inbox", id, record);
        }
    }

    public static string? Next(Workspace w) => new Reviews(w).NextCore();

    private string? NextCore()
    {
        var submissions = ListFiles(SubmissionsDir)
            .OrderBy(f => WriteTime(f.Full)).ThenBy(f => f.Id, StringComparer.Ordinal);
        foreach (var file in submissions)
        {
            if (File.Exists(w.FilePath(ConsumedSubmissionPath(file.Id)))) continue;
            JsonObject root;
            try { root = w.Read(file.Relative); }
            catch (Exception ex) when (IsDataException(ex)) { continue; }
            if (!TryParseStored(root, file.Id, out var answers, out _)) continue;
            if (answers.Any(a => a.Status == "received")) continue;
            w.Write(ConsumedSubmissionPath(file.Id), new JsonObject { ["id"] = file.Id, ["kind"] = "submission" });
            return file.Relative;
        }
        var notes = ListFiles(NotesDir)
            .OrderBy(f => WriteTime(f.Full)).ThenBy(f => f.Id, StringComparer.Ordinal);
        foreach (var file in notes)
        {
            if (File.Exists(w.FilePath(HandledNotePath(file.Id)))) continue;
            if (File.Exists(w.FilePath(ConsumedNotePath(file.Id)))) continue;
            JsonObject root;
            try { root = w.Read(file.Relative); }
            catch (Exception ex) when (IsDataException(ex)) { continue; }
            if (!TryReadNote(root, file.Id, out var note) || !note.Submitted) continue;
            w.Write(ConsumedNotePath(file.Id), new JsonObject { ["id"] = file.Id, ["kind"] = "note" });
            return file.Relative;
        }
        return null;
    }

    private void ProcessRecord(string kind, string id, JsonObject received)
    {
        if (!TryParseStored(received, id, out var answers, out var error))
            throw new InvalidDataException(error);
        var questions = LoadQuestions(new List<string>());
        var parameters = LoadParametersForUpdate();
        var updated = (JsonObject)parameters.DeepClone();
        var existingApplied = LoadExistingAppliedAnswers();
        var statuses = new string[answers.Count];
        var entries = new JsonObject?[answers.Count];
        var parametersOf = new string?[answers.Count];
        var alreadyApplied = new bool[answers.Count];
        var eligible = new bool[answers.Count];

        for (var i = 0; i < answers.Count; i++)
        {
            var answer = answers[i];
            if (!questions.TryGetValue(answer.Id, out var question) || question.Revision != answer.Revision)
            {
                statuses[i] = "stale";
                continue;
            }
            if (existingApplied.TryGetValue((answer.Id, answer.Revision), out var prior) &&
                TryScalarText(answer.Answer, out var answerText) &&
                prior.Any(previous => !string.Equals(previous, answerText, StringComparison.Ordinal)))
            {
                statuses[i] = "conflict";
                continue;
            }
            if (question.Parameter is null)
            {
                statuses[i] = "pending";
                continue;
            }
            if (!string.IsNullOrWhiteSpace(answer.Scope))
            {
                statuses[i] = "pending";
                continue;
            }
            if (!TryBuildParameterEntry(question, answer, parameters, out var entry, out _))
            {
                statuses[i] = "invalid";
                continue;
            }
            statuses[i] = "ok";
            entries[i] = entry;
            parametersOf[i] = question.Parameter;
            eligible[i] = true;
            alreadyApplied[i] = existingApplied.ContainsKey((answer.Id, answer.Revision));
        }

        var groups = new Dictionary<string, List<int>>(StringComparer.Ordinal);
        for (var i = 0; i < answers.Count; i++)
        {
            if (!eligible[i]) continue;
            var parameter = parametersOf[i]!;
            if (!groups.TryGetValue(parameter, out var group))
            {
                group = new List<int>();
                groups[parameter] = group;
            }
            group.Add(i);
        }
        foreach (var group in groups.Values)
        {
            var differs = false;
            for (var i = 1; i < group.Count; i++)
                if (!JsonNode.DeepEquals(entries[group[0]], entries[group[i]])) differs = true;
            if (!differs) continue;
            foreach (var index in group)
            {
                statuses[index] = "conflict";
                eligible[index] = false;
            }
        }

        var changes = new JsonArray();
        var appliedFlags = new bool[answers.Count];
        for (var i = 0; i < answers.Count; i++)
        {
            if (!eligible[i]) continue;
            var answer = answers[i];
            var parameter = parametersOf[i]!;
            var entry = entries[i]!;
            if (!alreadyApplied[i])
            {
                parameters.TryGetPropertyValue(parameter, out var before);
                if (!JsonNode.DeepEquals(before, entry))
                {
                    updated[parameter] = entry.DeepClone();
                    changes.Add((JsonNode)new JsonObject
                    {
                        ["answer"] = answer.Id,
                        ["parameter"] = parameter,
                        ["before"] = before?.DeepClone(),
                        ["after"] = entry.DeepClone()
                    });
                }
            }
            appliedFlags[i] = true;
            statuses[i] = string.IsNullOrWhiteSpace(answer.Extra) ? "applied" : "pending";
        }

        var results = new List<AnswerRecord>();
        for (var i = 0; i < answers.Count; i++)
        {
            var answer = answers[i];
            results.Add(new AnswerRecord
            {
                Id = answer.Id,
                Revision = answer.Revision,
                Answer = answer.Answer.DeepClone(),
                Scope = answer.Scope,
                Extra = answer.Extra,
                Applied = appliedFlags[i],
                Status = statuses[i]
            });
        }

        var finalRecord = BuildRecord(id, results);
        if (changes.Count > 0)
        {
            var intent = new JsonObject
            {
                ["id"] = id,
                ["record"] = finalRecord.DeepClone(),
                ["changes"] = changes.DeepClone()
            };
            var pendingPath = PendingPath(kind, id);
            w.Write(pendingPath, intent);
            w.Write(ParametersFile, updated);
            w.Write(RecordPath(kind, id), finalRecord);
            DeleteIfExists(pendingPath);
        }
        else
        {
            w.Write(RecordPath(kind, id), finalRecord);
        }
    }

    private void CompleteIfReceived(string kind, string relative, string id)
    {
        if (File.Exists(w.FilePath(PendingPath(kind, id))))
            throw new InvalidDataException($"提交 {id} 仍有待恢复记录，完成核对前不能重新处理。");
        JsonObject root;
        try { root = w.Read(relative); }
        catch (Exception ex) when (IsDataException(ex)) { return; }
        if (!TryParseStored(root, id, out var answers, out _)) return;
        if (!answers.Any(a => a.Status == "received")) return;
        ProcessRecord(kind, id, root);
    }

    private void RecoverPending(string kind, (string Id, string Relative, string Full) file)
    {
        var pending = LoadPendingIntent(kind, file);
        var parameters = LoadParametersForUpdate();
        var modified = false;
        var conflicts = new HashSet<string>(StringComparer.Ordinal);
        foreach (var change in pending.Changes)
        {
            var current = parameters.TryGetPropertyValue(change.Parameter, out var currentNode) ? currentNode : null;
            if (JsonNode.DeepEquals(current, change.After)) continue;
            if (JsonNode.DeepEquals(current, change.Before))
            {
                parameters[change.Parameter] = change.After.DeepClone();
                modified = true;
            }
            else
            {
                conflicts.Add(change.AnswerId);
            }
        }
        if (modified) w.Write(ParametersFile, parameters);
        if (conflicts.Count > 0)
        {
            foreach (var answer in pending.Answers)
            {
                if (!conflicts.Contains(answer.Id)) continue;
                answer.Applied = false;
                answer.Status = "conflict";
            }
        }
        w.Write(RecordPath(kind, pending.Id), BuildRecord(pending.Id, pending.Answers));
        DeleteIfExists(PendingPath(kind, pending.Id));
    }

    private PendingIntent LoadPendingIntent(string kind, (string Id, string Relative, string Full) file)
    {
        JsonObject intent;
        try { intent = w.Read(file.Relative); }
        catch (Exception ex) when (IsDataException(ex))
        {
            throw new InvalidDataException($"待恢复记录 {file.Relative} 无法读取：{ex.Message}", ex);
        }
        if (!TryString(intent["id"], out var id) || id != file.Id || !IsValidId(id))
            throw new InvalidDataException($"待恢复记录 {file.Relative} 的 id 缺失、无效或与文件名不一致。");
        if (intent["record"] is not JsonObject record)
            throw new InvalidDataException($"待恢复记录 {file.Relative} 缺少有效的提交记录。");
        if (!TryParseStored(record, id, out var answers, out var recordError))
            throw new InvalidDataException($"待恢复记录 {file.Relative} 的提交记录无效：{recordError}");
        if (answers.Any(a => a.Status == "received"))
            throw new InvalidDataException($"待恢复记录 {file.Relative} 的提交记录仍未完成，不能作为恢复结果。");
        if (intent["changes"] is not JsonArray changesArray || changesArray.Count == 0)
            throw new InvalidDataException($"待恢复记录 {file.Relative} 缺少有效的参数变更列表。");

        var pending = new PendingIntent { Id = id, Answers = answers };
        var seenAnswers = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in changesArray)
        {
            if (item is not JsonObject change)
                throw new InvalidDataException($"待恢复记录 {file.Relative} 含无效的参数变更条目。");
            if (!TryString(change["parameter"], out var parameter) || !IsValidId(parameter))
                throw new InvalidDataException($"待恢复记录 {file.Relative} 的参数变更缺少有效 parameter。");
            if (!TryString(change["answer"], out var answerId) || !IsValidId(answerId))
                throw new InvalidDataException($"待恢复记录 {file.Relative} 的参数变更缺少有效 answer。");
            if (!seenAnswers.Add(answerId))
                throw new InvalidDataException($"待恢复记录 {file.Relative} 重复引用答复 {answerId}。");
            var target = answers.FirstOrDefault(a => a.Id == answerId);
            if (target is null || !target.Applied || target.Status is not ("applied" or "pending"))
                throw new InvalidDataException($"待恢复记录 {file.Relative} 的参数变更引用了不存在或未生效的答复 {answerId}。");
            if (!change.TryGetPropertyValue("before", out var beforeNode))
                throw new InvalidDataException($"待恢复记录 {file.Relative} 的参数变更缺少 before 字段。");
            if (beforeNode is not null and not JsonObject)
                throw new InvalidDataException($"待恢复记录 {file.Relative} 的参数变更 before 无效。");
            var after = change["after"] as JsonObject;
            if (after is null || !after.TryGetPropertyValue("value", out var afterValue) || !IsScalar(afterValue) ||
                (after.TryGetPropertyValue("unit", out var afterUnit) && afterUnit is not null && !TryString(afterUnit, out _)))
                throw new InvalidDataException($"待恢复记录 {file.Relative} 的参数变更 after 无效。");
            pending.Changes.Add(new PendingChange
            {
                AnswerId = answerId,
                Parameter = parameter,
                Before = beforeNode?.DeepClone(),
                After = (JsonObject)after.DeepClone()
            });
        }
        return pending;
    }

    private void LoadPendingIssues(List<string> issues)
    {
        foreach (var kind in new[] { "submissions", "inbox" })
        {
            foreach (var file in ListFiles(PendingDirectory(kind), issues))
            {
                try { LoadPendingIntent(kind, file); }
                catch (InvalidDataException ex) { issues.Add(ex.Message); }
            }
        }
    }

    private JsonObject LoadDraftsState(List<string> issues)
    {
        var drafts = new JsonObject();
        foreach (var file in ListFiles(DraftsDir, issues))
        {
            JsonObject root;
            try { root = w.Read(file.Relative); }
            catch (Exception ex) when (IsDataException(ex)) { issues.Add($"无法读取 {file.Relative}：{ex.Message}"); continue; }
            if (!TryReadDraft(root, file.Id, out var revision, out var answer, out var scope, out var extra, out var error))
            {
                issues.Add($"{file.Relative}：{error}");
                continue;
            }
            drafts[file.Id] = new JsonObject
            {
                ["revision"] = revision,
                ["answer"] = answer.DeepClone(),
                ["scope"] = scope,
                ["extra"] = extra
            };
        }
        return drafts;
    }

    private JsonArray LoadSubmissionsState(List<string> issues)
    {
        var loaded = new List<(string Kind, string Id, List<AnswerRecord> Answers)>();
        foreach (var (kind, directory) in new[] { ("submissions", SubmissionsDir), ("inbox", InboxResultsDir) })
        {
            foreach (var file in ListFiles(directory, issues))
            {
                JsonObject root;
                try { root = w.Read(file.Relative); }
                catch (Exception ex) when (IsDataException(ex)) { issues.Add($"无法读取 {file.Relative}：{ex.Message}"); continue; }
                if (!TryParseStored(root, file.Id, out var answers, out var error))
                {
                    issues.Add($"{file.Relative}：{error}");
                    continue;
                }
                loaded.Add((kind, file.Id, answers));
            }
        }
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var record in loaded)
            if (!seen.Add(record.Id)) issues.Add($"提交标识 {record.Id} 同时出现在工作站提交和对话确认中。");

        var result = new JsonArray();
        foreach (var record in loaded.OrderBy(r => r.Id, StringComparer.Ordinal).ThenBy(r => r.Kind, StringComparer.Ordinal))
        {
            var handled = ReadHandledAnswers(record.Kind, record.Id, issues);
            var answerArray = new JsonArray();
            foreach (var answer in record.Answers)
            {
                var status = answer.Status;
                var applied = answer.Applied;
                if (status == "received")
                {
                    status = "pending";
                    issues.Add($"提交 {record.Id} 尚未完成处理，请重启工作台或核对参数。");
                }
                if (status == "pending" && handled.Contains(answer.Id)) status = "handled";
                if (status == "stale") issues.Add($"答复 {record.Id}/{answer.Id} 对应的题目不存在或版本已变更，需重新确认。");
                else if (status == "invalid") issues.Add($"答复 {record.Id}/{answer.Id} 的参数值、选项或单位未通过校验，未生效。");
                else if (status == "conflict") issues.Add($"答复 {record.Id}/{answer.Id} 与当前参数冲突，已保留当前值，待核对。");
                answerArray.Add((JsonNode)new JsonObject
                {
                    ["id"] = answer.Id,
                    ["revision"] = answer.Revision,
                    ["answer"] = answer.Answer.DeepClone(),
                    ["scope"] = answer.Scope,
                    ["extra"] = answer.Extra,
                    ["applied"] = applied,
                    ["status"] = status
                });
            }
            result.Add((JsonNode)new JsonObject { ["id"] = record.Id, ["answers"] = answerArray });
        }
        return result;
    }

    private JsonArray LoadNotesState(List<string> issues)
    {
        var notes = new JsonArray();
        foreach (var file in ListFiles(NotesDir, issues))
        {
            if (File.Exists(w.FilePath(HandledNotePath(file.Id)))) continue;
            JsonObject root;
            try { root = w.Read(file.Relative); }
            catch (Exception ex) when (IsDataException(ex)) { issues.Add($"无法读取 {file.Relative}：{ex.Message}"); continue; }
            if (!TryReadNote(root, file.Id, out var note))
            {
                issues.Add($"{file.Relative}：批注格式无效。");
                continue;
            }
            notes.Add((JsonNode)new JsonObject
            {
                ["id"] = note.Id,
                ["chapter"] = note.Chapter,
                ["target"] = note.Target,
                ["text"] = note.Text,
                ["rect"] = note.Rect?.DeepClone(),
                ["submitted"] = note.Submitted
            });
        }
        return notes;
    }

    private void LoadInboxIssues(List<string> issues)
    {
        foreach (var file in ListFiles(InboxDir, issues))
        {
            if (File.Exists(w.FilePath(InboxResultPath(file.Id)))) continue;
            JsonObject root;
            try { root = w.Read(file.Relative); }
            catch (Exception ex) when (IsDataException(ex))
            {
                issues.Add($"无法读取 {file.Relative}：{ex.Message}");
                continue;
            }
            if (!TryParseIncoming(root, file.Id, out _, out _, out var error))
                issues.Add($"{file.Relative}：{error}");
        }
    }

    private SortedDictionary<string, QuestionInfo> LoadQuestions(List<string> issues)
    {
        var questions = new SortedDictionary<string, QuestionInfo>(StringComparer.Ordinal);
        foreach (var file in ListFiles(QuestionsDir, issues))
        {
            JsonObject root;
            try { root = w.Read(file.Relative); }
            catch (Exception ex) when (IsDataException(ex)) { issues.Add($"无法读取 {file.Relative}：{ex.Message}"); continue; }
            if (!TryString(root["id"], out var id) || !IsValidId(id) || id != file.Id)
            {
                issues.Add($"{file.Relative}：问题 id 缺失、无效或与文件名不一致。");
                continue;
            }
            if (!root.TryGetPropertyValue("revision", out var revisionNode) || !TryInt(revisionNode, out var revision) || revision < 1)
            {
                issues.Add($"{file.Relative}：问题 revision 应为正整数。");
                continue;
            }
            string? parameter = null;
            if (root.TryGetPropertyValue("parameter", out var parameterNode) && parameterNode is not null)
            {
                if (!TryString(parameterNode, out var parameterText) || !IsValidId(parameterText))
                {
                    issues.Add($"{file.Relative}：parameter 不是有效标识符。");
                    continue;
                }
                parameter = parameterText;
            }
            string? unit = null;
            if (root.TryGetPropertyValue("unit", out var unitNode) && unitNode is not null)
            {
                if (!TryString(unitNode, out unit))
                {
                    issues.Add($"{file.Relative}：unit 应为字符串。");
                    continue;
                }
                if (string.IsNullOrWhiteSpace(unit)) unit = null;
            }
            List<string>? options = null;
            if (root.TryGetPropertyValue("options", out var optionsNode) && optionsNode is not null)
            {
                if (optionsNode is not JsonArray optionArray)
                {
                    issues.Add($"{file.Relative}：options 应为数组。");
                    continue;
                }
                options = new List<string>();
                var bad = false;
                foreach (var option in optionArray)
                {
                    if (!TryScalarText(option, out var optionText))
                    {
                        bad = true;
                        break;
                    }
                    options.Add(optionText);
                }
                if (bad)
                {
                    issues.Add($"{file.Relative}：options 只能包含标量值。");
                    continue;
                }
                if (options.Count == 0) options = null;
            }
            if (questions.ContainsKey(id))
            {
                issues.Add($"{file.Relative}：问题 id {id} 重复。");
                continue;
            }
            questions[id] = new QuestionInfo(id, revision, parameter, unit, options, root);
        }
        return questions;
    }

    private static JsonArray BuildQuestions(SortedDictionary<string, QuestionInfo> questions)
    {
        var array = new JsonArray();
        foreach (var question in questions.Values) array.Add(question.Raw.DeepClone());
        return array;
    }

    private static bool TryBuildParameterEntry(QuestionInfo question, AnswerRecord answer, JsonObject parameters, out JsonObject entry, out string? error)
    {
        entry = null!;
        error = null;
        var parameter = question.Parameter!;
        JsonObject? existing = null;
        JsonNode? existingValue = null;
        string? existingUnit = null;
        if (parameters.TryGetPropertyValue(parameter, out var current) && current is not null)
        {
            if (current is not JsonObject currentObject)
            {
                error = "参数定义不是对象";
                return false;
            }
            existing = currentObject;
            if (existing.TryGetPropertyValue("value", out var valueNode)) existingValue = valueNode;
            if (existing.TryGetPropertyValue("unit", out var unitNode) && unitNode is not null)
            {
                if (!TryString(unitNode, out var unitText))
                {
                    error = "参数单位无效";
                    return false;
                }
                if (!string.IsNullOrWhiteSpace(unitText)) existingUnit = unitText;
            }
        }
        if (!TryScalarText(answer.Answer, out var answerText))
        {
            error = "答案不是标量值";
            return false;
        }
        if (question.Options is { } options && !options.Any(option => string.Equals(option, answerText, StringComparison.Ordinal)))
        {
            error = "答案不在可选项中";
            return false;
        }
        if (question.Unit is not null && existingUnit is not null && !string.Equals(question.Unit, existingUnit, StringComparison.Ordinal))
        {
            error = "单位与参数定义不一致";
            return false;
        }

        JsonNode? newValue;
        var existingKind = existingValue is JsonValue value ? value.GetValueKind() : (JsonValueKind?)null;
        if (existingKind == JsonValueKind.Number)
        {
            if (!TryDecimal(answerText, out var number))
            {
                error = "答案应为数值";
                return false;
            }
            newValue = JsonValue.Create(number);
        }
        else if (existingKind == JsonValueKind.String)
        {
            newValue = JsonValue.Create(answerText);
        }
        else if (existingKind is JsonValueKind.True or JsonValueKind.False)
        {
            if (!bool.TryParse(answerText.Trim(), out var flag))
            {
                error = "答案应为布尔值";
                return false;
            }
            newValue = JsonValue.Create(flag);
        }
        else
        {
            if (!TryInferValue(answer.Answer, answerText, out newValue))
            {
                error = "无法识别参数类型";
                return false;
            }
        }

        JsonObject copy;
        if (existing is not null) copy = (JsonObject)existing.DeepClone();
        else copy = new JsonObject();
        copy["value"] = newValue;
        copy["unit"] = existingUnit ?? question.Unit ?? "";
        entry = copy;
        return true;
    }

    private static bool TryInferValue(JsonNode answerNode, string answerText, out JsonNode? value)
    {
        value = null;
        if (answerNode is JsonValue valueNode)
        {
            var kind = valueNode.GetValueKind();
            if (kind == JsonValueKind.Number)
            {
                value = answerNode.DeepClone();
                return true;
            }
            if (kind == JsonValueKind.True || kind == JsonValueKind.False)
            {
                value = JsonValue.Create(kind == JsonValueKind.True);
                return true;
            }
        }
        if (TryDecimal(answerText, out var number))
        {
            value = JsonValue.Create(number);
            return true;
        }
        value = JsonValue.Create(answerText);
        return true;
    }

    private static bool TryDecimal(string text, out decimal value) =>
        decimal.TryParse(text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out value);

    private static JsonObject CreateReceivedRecord(string id, List<AnswerRecord> answers)
    {
        var received = answers.Select(answer => new AnswerRecord
        {
            Id = answer.Id,
            Revision = answer.Revision,
            Answer = answer.Answer.DeepClone(),
            Scope = answer.Scope,
            Extra = answer.Extra,
            Applied = false,
            Status = "received"
        }).ToList();
        return BuildRecord(id, received);
    }

    private static JsonObject BuildRecord(string id, List<AnswerRecord> answers)
    {
        var array = new JsonArray();
        foreach (var answer in answers)
        {
            array.Add((JsonNode)new JsonObject
            {
                ["id"] = answer.Id,
                ["revision"] = answer.Revision,
                ["answer"] = answer.Answer.DeepClone(),
                ["scope"] = answer.Scope,
                ["extra"] = answer.Extra,
                ["applied"] = answer.Applied,
                ["status"] = answer.Status
            });
        }
        return new JsonObject { ["id"] = id, ["answers"] = array };
    }

    private static bool TryParseIncoming(JsonObject root, string? expectedId, out string id, out List<AnswerRecord> answers, out string error)
    {
        id = "";
        answers = new List<AnswerRecord>();
        error = "";
        if (!TryString(root["id"], out id) || !IsValidId(id))
        {
            error = "提交缺少有效 id。";
            return false;
        }
        if (expectedId is not null && id != expectedId)
        {
            error = "提交 id 与文件名不一致。";
            return false;
        }
        if (root["answers"] is not JsonArray array)
        {
            error = "提交 answers 应为数组。";
            return false;
        }
        if (array.Count == 0)
        {
            error = "提交至少应包含一个答复。";
            return false;
        }
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in array)
        {
            if (item is not JsonObject answer)
            {
                error = "答复应为对象。";
                return false;
            }
            if (!TryString(answer["id"], out var answerId) || !IsValidId(answerId))
            {
                error = "答复缺少有效 id。";
                return false;
            }
            if (!seen.Add(answerId))
            {
                error = $"答复 id {answerId} 重复。";
                return false;
            }
            if (!answer.TryGetPropertyValue("revision", out var revisionNode) || !TryInt(revisionNode, out var revision) || revision < 1)
            {
                error = $"答复 {answerId} 的 revision 应为正整数。";
                return false;
            }
            if (!answer.TryGetPropertyValue("answer", out var answerNode) || !IsScalar(answerNode))
            {
                error = $"答复 {answerId} 的 answer 应为字符串、数值或布尔值。";
                return false;
            }
            string scope;
            string extra;
            try
            {
                scope = OptionalText(answer, "scope");
                extra = OptionalText(answer, "extra");
            }
            catch (InvalidDataException ex)
            {
                error = $"答复 {answerId}：{ex.Message}";
                return false;
            }
            answers.Add(new AnswerRecord
            {
                Id = answerId,
                Revision = revision,
                Answer = answerNode!.DeepClone(),
                Scope = scope,
                Extra = extra,
                Applied = false,
                Status = ""
            });
        }
        return true;
    }

    private static bool TryParseStored(JsonObject root, string expectedId, out List<AnswerRecord> answers, out string error)
    {
        answers = new List<AnswerRecord>();
        error = "";
        if (!TryString(root["id"], out var id) || !IsValidId(id) || id != expectedId)
        {
            error = "记录 id 缺失、无效或与文件名不一致。";
            return false;
        }
        if (root["answers"] is not JsonArray array)
        {
            error = "记录 answers 应为数组。";
            return false;
        }
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in array)
        {
            if (item is not JsonObject answer)
            {
                error = "答复应为对象。";
                return false;
            }
            if (!TryString(answer["id"], out var answerId) || !IsValidId(answerId) || !seen.Add(answerId))
            {
                error = "答复 id 缺失、无效或重复。";
                return false;
            }
            if (!answer.TryGetPropertyValue("revision", out var revisionNode) || !TryInt(revisionNode, out var revision) || revision < 1)
            {
                error = $"答复 {answerId} 的 revision 无效。";
                return false;
            }
            if (!answer.TryGetPropertyValue("answer", out var answerNode) || !IsScalar(answerNode))
            {
                error = $"答复 {answerId} 的 answer 无效。";
                return false;
            }
            if (!TryString(answer["scope"], out var scope) && answer.TryGetPropertyValue("scope", out var scopeNode) && scopeNode is not null)
            {
                error = $"答复 {answerId} 的 scope 无效。";
                return false;
            }
            if (!TryString(answer["extra"], out var extra) && answer.TryGetPropertyValue("extra", out var extraNode) && extraNode is not null)
            {
                error = $"答复 {answerId} 的 extra 无效。";
                return false;
            }
            var applied = false;
            if (answer.TryGetPropertyValue("applied", out var appliedNode) && appliedNode is not null && !TryBool(appliedNode, out applied))
            {
                error = $"答复 {answerId} 的 applied 无效。";
                return false;
            }
            if (!TryString(answer["status"], out var status) || status.Length == 0)
            {
                error = $"答复 {answerId} 的 status 无效。";
                return false;
            }
            answers.Add(new AnswerRecord
            {
                Id = answerId,
                Revision = revision,
                Answer = answerNode!.DeepClone(),
                Scope = scope,
                Extra = extra,
                Applied = applied,
                Status = status
            });
        }
        return true;
    }

    private static bool TryReadDraft(JsonObject root, string expectedId, out int revision, out JsonNode answer, out string scope, out string extra, out string error)
    {
        revision = 0;
        answer = null!;
        scope = "";
        extra = "";
        error = "";
        if (!TryString(root["id"], out var id) || id != expectedId || !IsValidId(id))
        {
            error = "草稿 id 缺失、无效或与文件名不一致。";
            return false;
        }
        if (!root.TryGetPropertyValue("revision", out var revisionNode) || !TryInt(revisionNode, out revision) || revision < 1)
        {
            error = "草稿 revision 应为正整数。";
            return false;
        }
        if (!root.TryGetPropertyValue("answer", out var answerNode) || !IsScalar(answerNode))
        {
            error = "草稿 answer 无效。";
            return false;
        }
        answer = answerNode!.DeepClone();
        try
        {
            scope = OptionalText(root, "scope");
            extra = OptionalText(root, "extra");
        }
        catch (InvalidDataException ex)
        {
            error = ex.Message;
            return false;
        }
        return true;
    }

    private static bool TryReadNote(JsonObject root, string expectedId, out NoteRecord note)
    {
        note = null!;
        if (!TryString(root["id"], out var id) || id != expectedId || !IsValidId(id)) return false;
        if (!TryString(root["chapter"], out var chapter)) return false;
        var target = "";
        if (root.TryGetPropertyValue("target", out var targetNode) && targetNode is not null && !TryString(targetNode, out target)) return false;
        var text = "";
        if (root.TryGetPropertyValue("text", out var textNode) && textNode is not null && !TryString(textNode, out text)) return false;
        var rect = root.TryGetPropertyValue("rect", out var rectNode) ? rectNode : null;
        var submitted = false;
        if (root.TryGetPropertyValue("submitted", out var submittedNode) && submittedNode is not null && !TryBool(submittedNode, out submitted)) return false;
        note = new NoteRecord
        {
            Id = id,
            Chapter = chapter,
            Target = target,
            Text = text,
            Rect = rect?.DeepClone(),
            Submitted = submitted
        };
        return true;
    }

    private HashSet<string> ReadHandledAnswers(string kind, string id, List<string> issues)
    {
        var handled = new HashSet<string>(StringComparer.Ordinal);
        var relative = HandledSubmissionPath(kind, id);
        if (!File.Exists(w.FilePath(relative))) return handled;
        JsonObject root;
        try { root = w.Read(relative); }
        catch (Exception ex) when (IsDataException(ex))
        {
            issues.Add($"无法读取 {relative}：{ex.Message}");
            return handled;
        }
        if (root["answers"] is not JsonArray array)
        {
            issues.Add($"{relative}：answers 应为数组。");
            return handled;
        }
        foreach (var item in array)
        {
            if (!TryString(item, out var answerId) || !IsValidId(answerId))
            {
                issues.Add($"{relative}：已处理答复 id 无效。");
                continue;
            }
            handled.Add(answerId);
        }
        return handled;
    }

    private JsonObject LoadParameters(List<string>? issues)
    {
        if (!File.Exists(w.FilePath(ParametersFile))) return new JsonObject();
        try { return w.Read(ParametersFile); }
        catch (Exception ex) when (IsDataException(ex))
        {
            issues?.Add($"无法读取参数文件：{ex.Message}");
            return new JsonObject();
        }
    }

    private JsonObject LoadParametersForUpdate()
    {
        if (!File.Exists(w.FilePath(ParametersFile))) return new JsonObject();
        try { return w.Read(ParametersFile); }
        catch (Exception ex) when (IsDataException(ex))
        {
            throw new InvalidDataException("参数文件无法读取，已保留原文件。", ex);
        }
    }

    private Dictionary<(string Id, int Revision), HashSet<string>> LoadExistingAppliedAnswers()
    {
        var applied = new Dictionary<(string Id, int Revision), HashSet<string>>();
        foreach (var directory in new[] { SubmissionsDir, InboxResultsDir })
        {
            foreach (var file in ListFiles(directory))
            {
                JsonObject root;
                try { root = w.Read(file.Relative); }
                catch (Exception ex) when (IsDataException(ex)) { continue; }
                if (!TryParseStored(root, file.Id, out var answers, out _)) continue;
                foreach (var answer in answers)
                {
                    if (!answer.Applied || !TryScalarText(answer.Answer, out var text)) continue;
                    var key = (answer.Id, answer.Revision);
                    if (!applied.TryGetValue(key, out var values))
                    {
                        values = new HashSet<string>(StringComparer.Ordinal);
                        applied[key] = values;
                    }
                    values.Add(text);
                }
            }
        }
        return applied;
    }

    private List<(string Id, string Relative, string Full)> ListFiles(string relativeDir, List<string>? issues = null)
    {
        var result = new List<(string Id, string Relative, string Full)>();
        var directory = w.FilePath(relativeDir);
        if (!Directory.Exists(directory)) return result;
        foreach (var full in Directory.EnumerateFiles(directory, "*", SearchOption.TopDirectoryOnly))
        {
            var name = Path.GetFileName(full);
            if (!name.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) continue;
            var id = name[..^5];
            if (!IsValidId(id))
            {
                issues?.Add($"{relativeDir}/{name} 的文件名不是有效标识符，已忽略。");
                continue;
            }
            result.Add((id, relativeDir + "/" + name, full));
        }
        result.Sort((left, right) => string.CompareOrdinal(left.Id, right.Id));
        return result;
    }

    private static bool SameCore(List<AnswerRecord> stored, List<AnswerRecord> incoming)
    {
        if (stored.Count != incoming.Count) return false;
        for (var i = 0; i < stored.Count; i++)
        {
            var left = stored[i];
            var right = incoming[i];
            if (left.Id != right.Id || left.Revision != right.Revision || !JsonNode.DeepEquals(left.Answer, right.Answer) ||
                left.Scope != right.Scope || left.Extra != right.Extra)
                return false;
        }
        return true;
    }

    private static long WriteTime(string full)
    {
        try { return File.GetLastWriteTimeUtc(full).Ticks; }
        catch (IOException) { return 0; }
    }

    private static string RequireId(JsonObject item, string field)
    {
        if (!TryString(item[field], out var id) || !IsValidId(id))
            throw new InvalidDataException($"{field} 应为有效标识符。");
        return id;
    }

    private static string OptionalText(JsonObject item, string field)
    {
        if (!item.TryGetPropertyValue(field, out var node) || node is null) return "";
        if (!TryString(node, out var text)) throw new InvalidDataException($"{field} 应为字符串。");
        return text;
    }

    private static bool IsScalar(JsonNode? node) =>
        node is JsonValue value && value.GetValueKind() is JsonValueKind.String or JsonValueKind.Number or JsonValueKind.True or JsonValueKind.False;

    private static bool TryString(JsonNode? node, out string value)
    {
        value = "";
        if (node is not JsonValue jsonValue || jsonValue.GetValueKind() != JsonValueKind.String) return false;
        if (!jsonValue.TryGetValue<string>(out var text)) return false;
        value = text;
        return true;
    }

    private static bool TryScalarText(JsonNode? node, out string value)
    {
        value = "";
        if (node is not JsonValue jsonValue) return false;
        switch (jsonValue.GetValueKind())
        {
            case JsonValueKind.String:
                return TryString(node, out value);
            case JsonValueKind.Number:
                if (jsonValue.TryGetValue<decimal>(out var number))
                {
                    value = number.ToString(CultureInfo.InvariantCulture);
                    return true;
                }
                return false;
            case JsonValueKind.True:
                value = "true";
                return true;
            case JsonValueKind.False:
                value = "false";
                return true;
            default:
                return false;
        }
    }

    private static bool TryInt(JsonNode? node, out int value)
    {
        value = 0;
        if (node is not JsonValue jsonValue || jsonValue.GetValueKind() != JsonValueKind.Number) return false;
        if (jsonValue.TryGetValue<int>(out value)) return true;
        if (jsonValue.TryGetValue<long>(out var longValue) && longValue >= int.MinValue && longValue <= int.MaxValue)
        {
            value = (int)longValue;
            return true;
        }
        if (jsonValue.TryGetValue<decimal>(out var decimalValue) && decimalValue == decimal.Truncate(decimalValue) &&
            decimalValue >= int.MinValue && decimalValue <= int.MaxValue)
        {
            value = (int)decimalValue;
            return true;
        }
        return false;
    }

    private static bool TryBool(JsonNode? node, out bool value)
    {
        value = false;
        if (node is not JsonValue jsonValue) return false;
        if (jsonValue.GetValueKind() == JsonValueKind.True)
        {
            value = true;
            return true;
        }
        if (jsonValue.GetValueKind() == JsonValueKind.False) return true;
        return jsonValue.TryGetValue<bool>(out value);
    }

    private static bool IsValidId(string? value)
    {
        if (value is null) return false;
        try
        {
            Workspace.CheckId(value);
            return true;
        }
        catch (InvalidDataException)
        {
            return false;
        }
    }

    private static bool IsDataException(Exception ex) =>
        ex is InvalidDataException or JsonException or IOException or UnauthorizedAccessException or InvalidOperationException;

    private void DeleteIfExists(string relative)
    {
        var full = w.FilePath(relative);
        if (File.Exists(full)) File.Delete(full);
    }

    private static string DraftPath(string id) => $"{DraftsDir}/{id}.json";
    private static string SubmissionPath(string id) => $"{SubmissionsDir}/{id}.json";
    private static string InboxResultPath(string id) => $"{InboxResultsDir}/{id}.json";
    private static string NotePath(string id) => $"{NotesDir}/{id}.json";
    private static string ConsumedSubmissionPath(string id) => $"{ConsumedDir}/submissions/{id}.json";
    private static string ConsumedNotePath(string id) => $"{ConsumedDir}/notes/{id}.json";
    private static string HandledNotePath(string id) => $"{HandledDir}/notes/{id}.json";
    private static string HandledSubmissionPath(string kind, string id) => $"{HandledDir}/{kind}/{id}.json";
    private static string PendingDirectory(string kind) => $"{PendingDir}/{kind}";
    private static string PendingPath(string kind, string id) => $"{PendingDir}/{kind}/{id}.json";
    private static string RecordPath(string kind, string id) => kind == "inbox" ? InboxResultPath(id) : SubmissionPath(id);
}
