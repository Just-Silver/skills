using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json.Nodes;
using Xunit;

namespace DocTool.Tests;

public class WorkflowTests
{
    private const string ForceHtml = "<h2 id=\"theory\">理论推力</h2><p>正文</p>";

    private static JsonObject Draft(string id, string answer, int revision = 1, string scope = "", string extra = "") =>
        new()
        {
            ["id"] = id,
            ["revision"] = revision,
            ["answer"] = answer,
            ["scope"] = scope,
            ["extra"] = extra,
        };

    private static JsonObject SubmitBody(string submissionId, params JsonObject[] answers)
    {
        var arr = new JsonArray();
        foreach (var answer in answers) arr.Add(answer);
        return new JsonObject { ["id"] = submissionId, ["answers"] = arr };
    }

    private static JsonObject NoteBody(string id, string text, bool submitted, string chapter = "force", string target = "theory") =>
        new()
        {
            ["id"] = id,
            ["chapter"] = chapter,
            ["target"] = target,
            ["text"] = text,
            ["rect"] = JsonNode.Parse("[0,0,10,10]")!,
            ["submitted"] = submitted,
        };

    private static async Task PostOkAsync(WorkbenchClient client, string path, JsonNode body, string what)
    {
        using var response = await client.PostJsonAsync(path, body);
        Assert.True(response.IsSuccessStatusCode, $"{what} 失败：HTTP {(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");
    }

    private static string AssertWaitReturnedPath(TempProject project, RunResult result)
    {
        Assert.True(!result.TimedOut && result.ExitCode == 0, "wait 应成功返回提交路径：" + Tool.Describe(result));
        var lines = result.StdOut.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
            .Select(l => l.Trim()).Where(l => l.Length > 0).ToList();
        Assert.True(lines.Count == 1, $"wait 成功时应只输出一条相对路径，实际：{result.StdOut}");
        var relative = lines[0];
        Assert.False(Path.IsPathRooted(relative), $"wait 应输出相对路径，实际：{relative}");
        var full = Path.GetFullPath(Path.Combine(project.Root, relative.Replace('/', Path.DirectorySeparatorChar)));
        Assert.True(File.Exists(full) || Directory.Exists(full), $"wait 输出的相对路径不存在：{relative}（{full}）");
        return relative;
    }

    private static bool FolderContainsText(string folder, string needle)
    {
        foreach (var file in Directory.EnumerateFiles(folder, "*", SearchOption.AllDirectories))
        {
            var text = Encoding.UTF8.GetString(File.ReadAllBytes(file));
            if (text.Contains(needle, StringComparison.Ordinal)) return true;
        }
        return false;
    }

    [Fact]
    public async Task Main_flow_submit_updates_parameter_and_offline_build_hides_internal_data()
    {
        using var project = new TempProject();
        const string forceHtml = "<h2 id=\"theory\">理论推力</h2><p>额定压力 {{pressure}}，数值 {{pressure.value}} MPa。</p><p><a href=\"#theory\">引用理论</a></p>";
        const string introHtml = "<h2 id=\"overview\">总览</h2><p>这是概述章节。</p>";
        await project.SetupDocAsync(
            "manual",
            "手册",
            new[] { ("intro", "概述", introHtml), ("force", "推力", forceHtml) },
            attachments: new[] { "sources/guide.txt" });
        project.WriteDocText("manual", "sources/guide.txt", "GUIDE-ATTACHMENT-CONTENT-001");
        project.WriteDocText("manual", "sources/secret.txt", "UNAUTHORIZED-SOURCE-SECRET-999");
        project.WriteDocText("manual", "brief.md", "INTERNAL-BRIEF-SECRET-777");
        project.WriteQuestion("manual", "qPressure", 1, "force", "theory", "pressure", "MPa", new[] { "10", "12" }, "采用哪个额定压力？");

        await using var serve = await ServeSession.StartAsync(project, "manual");
        using var client = serve.NewClient();
        await client.LoginAsync(serve.Url);
        var initial = await client.WaitForStateAsync(s => StateJson.FindQuestion(s, "qPressure") != null, what: "问题 qPressure 出现");
        var stateDocument = Assert.IsType<JsonObject>(initial["document"]);
        Assert.Equal("手册", stateDocument["title"]!.GetValue<string>());
        var chapterIds = Assert.IsType<JsonArray>(stateDocument["chapters"])
            .Select(c => c!["id"]!.GetValue<string>()).ToArray();
        Assert.Equal(new[] { "intro", "force" }, chapterIds);

        var draft = Draft("qPressure", "12");
        await PostOkAsync(client, "/api/draft", draft, "保存草稿 qPressure");
        await client.WaitForStateAsync(s => StateJson.FindDraft(s, "qPressure")?["answer"]?.GetValue<string>() == "12", what: "草稿落盘");

        var waitTask = Tool.RunAsync(new[] { "wait", "--root", project.Root, "--doc", "manual", "--timeout", "30" }, project.Root, 45000);
        await Task.Delay(500);
        Assert.False(waitTask.IsCompleted, "提交前 wait 不应提前返回");

        await PostOkAsync(client, "/api/submit", SubmitBody("s1", Draft("qPressure", "12")), "提交 s1");
        var afterSubmit = await client.WaitForStateAsync(
            s => StateJson.FindById(s["submissions"], "s1").Count == 1 && StateJson.ParameterValue(s["parameters"], "pressure") == 12,
            what: "提交生效并更新参数");
        Assert.Equal("MPa", StateJson.ParameterUnit(afterSubmit["parameters"], "pressure"));
        var submittedAnswer = StateJson.FindSubmittedAnswer(afterSubmit, "s1", "qPressure");
        Assert.NotNull(submittedAnswer);
        Assert.Equal("12", submittedAnswer!["answer"]!.GetValue<string>());
        Assert.Equal(12, StateJson.DiskParameterValue(project, "manual", "pressure"), 3);

        var waitResult = await waitTask;
        AssertWaitReturnedPath(project, waitResult);

        await PostOkAsync(client, "/api/note", NoteBody("n1", "INTERNAL-NOTE-SECRET-1", submitted: false), "保存批注 n1");
        await PostOkAsync(client, "/api/note", NoteBody("n2", "INTERNAL-NOTE-SECRET-2", submitted: true), "保存批注 n2");
        var withNotes = await client.WaitForStateAsync(
            s => StateJson.FindById(s["notes"], "n1").Count == 1 && StateJson.FindById(s["notes"], "n2").Count == 1,
            what: "批注落盘");
        var note1 = StateJson.FindById(withNotes["notes"], "n1")[0] as JsonObject;
        Assert.NotNull(note1);
        Assert.Equal("INTERNAL-NOTE-SECRET-1", note1!["text"]!.GetValue<string>());
        Assert.False(note1["submitted"]!.GetValue<bool>());
        var rect = Assert.IsType<JsonArray>(note1["rect"]);
        Assert.Equal(new[] { 0d, 0d, 10d, 10d }, rect.Select(StateJson.GetNumber).ToArray());
        var note2 = StateJson.FindById(withNotes["notes"], "n2")[0] as JsonObject;
        Assert.NotNull(note2);
        Assert.True(note2!["submitted"]!.GetValue<bool>());

        var before = Delivery.SnapshotReleases(project);
        var build = await Delivery.BuildAsync(project, "manual", "--zip");
        Assert.True(!build.TimedOut && build.ExitCode == 0, "build --zip 失败：" + Tool.Describe(build));
        var release = Delivery.FindNewRelease(project, before, "manual");

        var html = File.ReadAllText(release.IndexHtmlPath, Encoding.UTF8);
        var text = Delivery.HtmlToText(html);
        Assert.Contains("概述", text);
        Assert.Contains("推力", text);
        Assert.Contains("理论推力", text);
        Assert.Contains("12 MPa", text);
        Assert.DoesNotContain("{{pressure", html);
        Delivery.AssertOfflinePackage(release.FolderPath, html);
        Delivery.AssertNoInternalReviewFiles(release.FolderPath);
        Delivery.AssertTextFilesDoNotContain(
            release.FolderPath,
            "INTERNAL-BRIEF-SECRET-777",
            "INTERNAL-NOTE-SECRET-1",
            "INTERNAL-NOTE-SECRET-2",
            "UNAUTHORIZED-SOURCE-SECRET-999",
            "采用哪个额定压力？");
        Assert.Contains("guide.txt", html);
        Assert.True(FolderContainsText(release.FolderPath, "GUIDE-ATTACHMENT-CONTENT-001"), "交付文件夹应包含已批准附件");

        var zipIndex = Delivery.ReadZipEntryBytesAsText(release.ZipPath, "index.html");
        Assert.Contains("理论推力", zipIndex);
        Assert.Contains("12 MPa", Delivery.HtmlToText(zipIndex));
        var zipEntries = Delivery.ZipEntryNames(release.ZipPath);
        Assert.Contains(zipEntries, e => e.EndsWith("guide.txt", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(zipEntries, e => e.Contains("secret.txt", StringComparison.OrdinalIgnoreCase));

        await serve.StopAsync();
        Assert.True(serve.Process.HasExited);
    }

    [Fact]
    public async Task Eight_questions_submit_five_then_restart_keeps_submissions_drafts_notes_files_and_parameters()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[] { ("force", "推力", ForceHtml) });
        for (var i = 1; i <= 8; i++)
        {
            project.WriteQuestion(
                "manual",
                $"q{i}",
                1,
                "force",
                "theory",
                parameter: i == 1 ? "pressure" : null,
                unit: i == 1 ? "MPa" : null,
                options: i == 1 ? new[] { "10", "12" } : null);
        }

        await using (var first = await ServeSession.StartAsync(project, "manual"))
        {
            using var client = first.NewClient();
            await client.LoginAsync(first.Url);
            await client.WaitForStateAsync(s => StateJson.Count(s["questions"]) >= 8, what: "8 个问题出现");

            for (var i = 1; i <= 8; i++)
            {
                var answer = i == 1 ? "12" : $"{i}0";
                await PostOkAsync(client, "/api/draft", Draft($"q{i}", answer), $"保存草稿 q{i}");
            }
            await client.WaitForStateAsync(s =>
            {
                var drafts = s["drafts"] as JsonObject;
                if (drafts == null) return false;
                for (var i = 1; i <= 8; i++)
                    if (drafts[$"q{i}"] == null) return false;
                return true;
            }, what: "8 份草稿落盘");

            var answers = Enumerable.Range(1, 5).Select(i => Draft($"q{i}", i == 1 ? "12" : $"{i}0")).ToArray();
            await PostOkAsync(client, "/api/submit", SubmitBody("s1", answers), "提交 5 题");
            await client.WaitForStateAsync(s =>
                StateJson.FindById(s["submissions"], "s1").Count == 1 &&
                StateJson.ParameterValue(s["parameters"], "pressure") == 12,
                what: "s1 落盘且参数生效");
            var submittedIds = StateJson.SubmittedAnswerIds(await client.GetStateAsync());
            Assert.Equal(new[] { "q1", "q2", "q3", "q4", "q5" }, submittedIds.OrderBy(x => x).ToArray());

            var draftState = await client.GetStateAsync();
            foreach (var i in new[] { 6, 7, 8 })
            {
                var saved = StateJson.FindDraft(draftState, $"q{i}");
                Assert.NotNull(saved);
                Assert.Equal($"{i}0", saved!["answer"]!.GetValue<string>());
            }

            await PostOkAsync(client, "/api/note", NoteBody("nRestart", "重启后保留的批注", submitted: true), "保存批注");
            var upload = await client.PostRawAsync("/api/upload?name=recovery.txt&shared=0", Encoding.UTF8.GetBytes("RECOVERY-FILE-CONTENT"));
            Assert.True(upload.IsSuccessStatusCode, $"上传 recovery.txt 失败：HTTP {(int)upload.StatusCode}");
            upload.Dispose();
            await client.WaitForStateAsync(s => StateJson.HasFileNamed(s, "recovery.txt") && StateJson.FindById(s["notes"], "nRestart").Count == 1,
                what: "上传文件与批注落盘");

            await first.StopAsync();
            Assert.True(first.Process.HasExited);
        }

        await using (var second = await ServeSession.StartAsync(project, "manual"))
        {
            using var client = second.NewClient();
            await client.LoginAsync(second.Url);
            var state = await client.GetStateAsync();
            StateJson.AssertShape(state);

            var submittedIds = StateJson.SubmittedAnswerIds(state);
            Assert.Equal(new[] { "q1", "q2", "q3", "q4", "q5" }, submittedIds.OrderBy(x => x).ToArray());
            Assert.True(StateJson.FindById(state["submissions"], "s1").Count == 1, "重启后提交 s1 应保留");
            Assert.Equal(12, StateJson.ParameterValue(state["parameters"], "pressure"), 3);
            Assert.Equal(12, StateJson.DiskParameterValue(project, "manual", "pressure"), 3);

            foreach (var i in new[] { 6, 7, 8 })
            {
                var saved = StateJson.FindDraft(state, $"q{i}");
                Assert.NotNull(saved);
                Assert.Equal($"{i}0", saved!["answer"]!.GetValue<string>());
            }
            Assert.True(StateJson.FindById(state["notes"], "nRestart").Count == 1, "重启后批注应保留");
            Assert.True(StateJson.HasFileNamed(state, "recovery.txt"), "重启后上传文件应保留");

            await PostOkAsync(client, "/api/draft", Draft("q6", "changed-6"), "修改未提交草稿 q6");
            await client.WaitForStateAsync(s => StateJson.FindDraft(s, "q6")?["answer"]?.GetValue<string>() == "changed-6", what: "草稿 q6 更新");

            var remaining = new[]
            {
                Draft("q6", "changed-6"),
                Draft("q7", "70"),
                Draft("q8", "80"),
            };
            await PostOkAsync(client, "/api/submit", SubmitBody("s2", remaining), "提交剩余 3 题");
            var done = await client.WaitForStateAsync(s =>
                StateJson.FindById(s["submissions"], "s2").Count == 1 && StateJson.SubmittedAnswerIds(s).Count == 8,
                what: "剩余 3 题提交并保留前 5 题提交");
            Assert.Equal(Enumerable.Range(1, 8).Select(i => $"q{i}").ToArray(), StateJson.SubmittedAnswerIds(done).OrderBy(x => x).ToArray());

            await second.StopAsync();
        }
    }

    [Fact]
    public async Task Scoped_answer_keeps_current_parameter_and_extra_does_not_block_applying_other_answer()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[] { ("force", "推力", ForceHtml) });
        project.WriteQuestion("manual", "qPressure", 1, "force", "theory", "pressure", "MPa", new[] { "10", "12" });
        project.WriteQuestion("manual", "qBore", 1, "force", "theory", "bore", "mm", new[] { "40", "50" });

        await using var serve = await ServeSession.StartAsync(project, "manual");
        using var client = serve.NewClient();
        await client.LoginAsync(serve.Url);
        await client.WaitForStateAsync(s => StateJson.FindQuestion(s, "qPressure") != null && StateJson.FindQuestion(s, "qBore") != null, what: "问题出现");

        await PostOkAsync(client, "/api/submit", SubmitBody("s0", Draft("qPressure", "10"), Draft("qBore", "40")), "初始确认");
        await client.WaitForStateAsync(s =>
            StateJson.FindById(s["submissions"], "s0").Count == 1 &&
            StateJson.ParameterValue(s["parameters"], "pressure") == 10 &&
            StateJson.ParameterValue(s["parameters"], "bore") == 40,
            what: "初始参数生效");

        await PostOkAsync(client, "/api/submit", SubmitBody("sConflict", Draft("qPressure", "12")), "同版本不同值提交");
        var conflictState = await client.WaitForStateAsync(s =>
            StateJson.FindById(s["submissions"], "sConflict").Count == 1,
            what: "冲突提交 sConflict 落盘");
        var conflictAnswer = StateJson.FindSubmittedAnswer(conflictState, "sConflict", "qPressure");
        Assert.NotNull(conflictAnswer);
        Assert.False(conflictAnswer!["applied"]!.GetValue<bool>(), "同 revision 不同值应判冲突且不应用");
        Assert.Equal("conflict", conflictAnswer["status"]!.GetValue<string>());
        Assert.Equal(10, StateJson.ParameterValue(conflictState["parameters"], "pressure"), 3);
        Assert.Equal(10, StateJson.DiskParameterValue(project, "manual", "pressure"), 3);

        project.WriteQuestion("manual", "qPressure", 2, "force", "theory", "pressure", "MPa", new[] { "10", "12" });
        project.WriteQuestion("manual", "qBore", 2, "force", "theory", "bore", "mm", new[] { "40", "50" });
        await client.WaitForStateAsync(s =>
            StateJson.FindQuestion(s, "qPressure")?["revision"] is { } revP && StateJson.GetInt(revP) == 2 &&
            StateJson.FindQuestion(s, "qBore")?["revision"] is { } revB && StateJson.GetInt(revB) == 2,
            what: "问题修订号更新为 2");

        await PostOkAsync(client, "/api/submit", SubmitBody(
            "s1",
            Draft("qPressure", "12", revision: 2, scope: "仅适用于新版设备", extra: ""),
            Draft("qBore", "50", revision: 2, scope: "", extra: "请说明变更原因")), "带条件提交");

        var state = await client.WaitForStateAsync(s => StateJson.FindById(s["submissions"], "s1").Count == 1, what: "s1 保存");
        Assert.Equal(10, StateJson.ParameterValue(state["parameters"], "pressure"), 3);
        Assert.Equal(10, StateJson.DiskParameterValue(project, "manual", "pressure"), 3);
        Assert.Equal(50, StateJson.ParameterValue(state["parameters"], "bore"), 3);
        Assert.Equal(50, StateJson.DiskParameterValue(project, "manual", "bore"), 3);

        var pressureAnswer = StateJson.FindSubmittedAnswer(state, "s1", "qPressure");
        Assert.NotNull(pressureAnswer);
        Assert.Equal("12", pressureAnswer!["answer"]!.GetValue<string>());
        Assert.Equal("仅适用于新版设备", pressureAnswer["scope"]!.GetValue<string>());
        Assert.False(pressureAnswer["applied"]!.GetValue<bool>(), "带适用条件的答复应保留原生效值待核对");
        Assert.Equal("pending", pressureAnswer["status"]!.GetValue<string>());

        var boreAnswer = StateJson.FindSubmittedAnswer(state, "s1", "qBore");
        Assert.NotNull(boreAnswer);
        Assert.Equal("50", boreAnswer!["answer"]!.GetValue<string>());
        Assert.Equal("请说明变更原因", boreAnswer["extra"]!.GetValue<string>());
        Assert.True(boreAnswer["applied"]!.GetValue<bool>(), "额外请求不应阻塞明确参数生效");
        Assert.Equal("pending", boreAnswer["status"]!.GetValue<string>());
    }

    [Fact]
    public async Task Concurrent_draft_saves_duplicate_submit_and_distinct_submits_do_not_lose_updates()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[] { ("force", "推力", ForceHtml) });
        project.WriteQuestion("manual", "q1", 1, "force", "theory", "pressure", "MPa", new[] { "10", "12" });
        project.WriteQuestion("manual", "q2", 1, "force", "theory", "bore", "mm", new[] { "40", "50" });
        project.WriteQuestion("manual", "q3", 1, "force", "theory", "stroke", "mm", new[] { "80", "100" });
        for (var i = 4; i <= 8; i++) project.WriteQuestion("manual", $"q{i}", 1);

        await using var serve = await ServeSession.StartAsync(project, "manual");
        using var client = serve.NewClient();
        await client.LoginAsync(serve.Url);
        await client.WaitForStateAsync(s => StateJson.Count(s["questions"]) >= 8, what: "8 个问题出现");

        var draftTasks = Enumerable.Range(1, 8)
            .Select(i => client.PostJsonAsync("/api/draft", Draft($"q{i}", $"{i}0")))
            .ToArray();
        var draftResponses = await Task.WhenAll(draftTasks);
        foreach (var response in draftResponses)
        {
            Assert.True(response.IsSuccessStatusCode, $"并发保存草稿失败：HTTP {(int)response.StatusCode}");
            response.Dispose();
        }
        var draftsState = await client.WaitForStateAsync(s =>
        {
            var drafts = s["drafts"] as JsonObject;
            if (drafts == null) return false;
            for (var i = 1; i <= 8; i++)
            {
                if (drafts[$"q{i}"]?["answer"]?.GetValue<string>() != $"{i}0") return false;
            }
            return true;
        }, what: "8 份并发草稿全部保存");

        var dupTasks = Enumerable.Range(0, 2)
            .Select(_ => client.PostJsonAsync("/api/submit", SubmitBody("dup", Draft("q1", "12"))))
            .ToArray();
        var dupResponses = await Task.WhenAll(dupTasks);
        var anySuccess = false;
        foreach (var response in dupResponses)
        {
            var code = (int)response.StatusCode;
            Assert.True(code < 500, $"重复提交同一提交 ID 不应返回 5xx，实际 HTTP {code}");
            if (response.IsSuccessStatusCode) anySuccess = true;
            response.Dispose();
        }
        Assert.True(anySuccess, "并发重复提交至少应有一次成功");
        await client.WaitForStateAsync(s => StateJson.ParameterValue(s["parameters"], "pressure") == 12, what: "重复提交后参数生效");
        await Task.Delay(400);
        var dupState = await client.GetStateAsync();
        Assert.Single(StateJson.FindById(dupState["submissions"], "dup"));
        Assert.NotNull(StateJson.FindSubmittedAnswer(dupState, "dup", "q1"));
        Assert.Equal(12, StateJson.DiskParameterValue(project, "manual", "pressure"), 3);

        var distinctTasks = new[]
        {
            client.PostJsonAsync("/api/submit", SubmitBody("sA", Draft("q2", "50"))),
            client.PostJsonAsync("/api/submit", SubmitBody("sB", Draft("q3", "100"))),
            client.PostJsonAsync("/api/submit", SubmitBody("sC", Draft("q4", "40"))),
        };
        var distinctResponses = await Task.WhenAll(distinctTasks);
        foreach (var response in distinctResponses)
        {
            Assert.True(response.IsSuccessStatusCode, $"并发提交不同提交 ID 失败：HTTP {(int)response.StatusCode}");
            response.Dispose();
        }
        var finalState = await client.WaitForStateAsync(s =>
            StateJson.FindById(s["submissions"], "sA").Count == 1 &&
            StateJson.FindById(s["submissions"], "sB").Count == 1 &&
            StateJson.FindById(s["submissions"], "sC").Count == 1 &&
            StateJson.ParameterValue(s["parameters"], "bore") == 50 &&
            StateJson.ParameterValue(s["parameters"], "stroke") == 100,
            what: "并发提交全部落盘且参数合并");
        Assert.Equal(12, StateJson.ParameterValue(finalState["parameters"], "pressure"), 3);
        Assert.Equal(50, StateJson.DiskParameterValue(project, "manual", "bore"), 3);
        Assert.Equal(100, StateJson.DiskParameterValue(project, "manual", "stroke"), 3);
        Assert.Equal(12, StateJson.DiskParameterValue(project, "manual", "pressure"), 3);
    }
}
