using System.Diagnostics;
using System.Net.Http;
using System.Text.Json.Nodes;
using Xunit;

namespace DocTool.Tests;

public class WaitTests
{
    private const string ForceHtml = "<h2 id=\"theory\">理论推力</h2><p>正文</p>";

    private static JsonObject Answer(string id, int revision = 1, string answer = "12", string scope = "", string extra = "") =>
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

    [Fact]
    public async Task Wait_times_out_with_exit_zero_and_no_output()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[] { ("force", "推力", ForceHtml) });
        await using var serve = await ServeSession.StartAsync(project, "manual");

        var sw = Stopwatch.StartNew();
        var result = await Tool.RunAsync(new[] { "wait", "--root", project.Root, "--doc", "manual", "--timeout", "1" }, project.Root, 30000);
        sw.Stop();

        Assert.True(!result.TimedOut, "wait 应在 --timeout 内自行超时退出，而不是被测试强杀：" + Tool.Describe(result));
        Assert.Equal(0, result.ExitCode);
        Assert.True(string.IsNullOrWhiteSpace(result.StdOut), $"wait 超时应无输出，实际 stdout：{result.StdOut}");
        Assert.True(sw.ElapsedMilliseconds >= 700, $"wait 应等待约 1 秒后再超时，实际 {sw.ElapsedMilliseconds}ms");
        Assert.True(sw.ElapsedMilliseconds < 20000, $"wait 超时耗时异常：{sw.ElapsedMilliseconds}ms");
    }

    [Fact]
    public async Task Wait_returns_existing_submission_once_then_waits_for_new_submission()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[] { ("force", "推力", ForceHtml) });
        project.WriteQuestion("manual", "q1");
        await using var serve = await ServeSession.StartAsync(project, "manual");
        using var client = serve.NewClient();
        await client.LoginAsync(serve.Url);
        await client.WaitForStateAsync(s => StateJson.FindQuestion(s, "q1") != null, what: "问题 q1 出现");

        using (var submit = await client.PostJsonAsync("/api/submit", SubmitBody("s1", Answer("q1"))))
            Assert.True(submit.IsSuccessStatusCode, $"提交 s1 失败：HTTP {(int)submit.StatusCode}");
        await client.WaitForStateAsync(s => StateJson.FindById(s["submissions"], "s1").Count == 1, what: "提交 s1 落盘");

        var first = await Tool.RunAsync(new[] { "wait", "--root", project.Root, "--doc", "manual", "--timeout", "20" }, project.Root, 35000);
        Assert.True(!first.TimedOut && first.ExitCode == 0, "wait 应返回已存在的未消费提交：" + Tool.Describe(first));
        var firstPath = AssertRelativeExistingPath(project, first.StdOut);

        var consumed = await Tool.RunAsync(new[] { "wait", "--root", project.Root, "--doc", "manual", "--timeout", "1" }, project.Root, 30000);
        Assert.True(!consumed.TimedOut && consumed.ExitCode == 0, "已消费后再次 wait 应静默超时：" + Tool.Describe(consumed));
        Assert.True(string.IsNullOrWhiteSpace(consumed.StdOut), $"已消费的提交不应再次返回，实际 stdout：{consumed.StdOut}");

        var pendingWait = Tool.RunAsync(new[] { "wait", "--root", project.Root, "--doc", "manual", "--timeout", "30" }, project.Root, 45000);
        await Task.Delay(600);
        Assert.False(pendingWait.IsCompleted, $"尚未提交时 wait 不应提前结束（stdout/exit 可能是错误返回）：{(pendingWait.IsCompleted ? Tool.Describe(await pendingWait) : "")}");

        using (var submit2 = await client.PostJsonAsync("/api/submit", SubmitBody("s2", Answer("q1"))))
            Assert.True(submit2.IsSuccessStatusCode, $"提交 s2 失败：HTTP {(int)submit2.StatusCode}");

        var second = await pendingWait;
        Assert.True(!second.TimedOut && second.ExitCode == 0, "wait 应在提交 s2 后返回：" + Tool.Describe(second));
        var secondPath = AssertRelativeExistingPath(project, second.StdOut);
        Assert.NotEqual(firstPath, secondPath);
    }

    private static string AssertRelativeExistingPath(TempProject project, string stdout)
    {
        var lines = stdout.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
            .Select(l => l.Trim()).Where(l => l.Length > 0).ToList();
        Assert.True(lines.Count == 1, $"wait 成功时应只输出一条相对路径，实际：{stdout}");
        var relative = lines[0];
        Assert.False(Path.IsPathRooted(relative), $"wait 应输出相对路径，实际：{relative}");
        var full = Path.GetFullPath(Path.Combine(project.Root, relative.Replace('/', Path.DirectorySeparatorChar)));
        Assert.StartsWith(Path.GetFullPath(project.Root), full, StringComparison.OrdinalIgnoreCase);
        Assert.True(File.Exists(full) || Directory.Exists(full), $"wait 输出的相对路径应指向已落盘位置：{relative}（解析为 {full}）");
        return relative;
    }
}
