using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json.Nodes;
using Xunit;

namespace DocTool.Tests;

public class CliAndServeTests
{
    private static readonly string[] ChapterHtml = { "<h2 id=\"theory\">理论推力</h2><p>内容</p>" };

    private static void AssertRejected(HttpResponseMessage response, string what)
    {
        var code = (int)response.StatusCode;
        Assert.True(code is >= 400 and < 500, $"{what} 应以 4xx 拒绝，实际 HTTP {code}");
    }

    [Fact]
    public async Task Init_serve_login_exposes_initial_state_shape_and_stop_exits()
    {
        using var project = new TempProject();
        await project.InitAsync("manual", "手册");
        var documentPath = Path.Combine(project.DocDir("manual"), "document.json");
        Assert.True(File.Exists(documentPath), "init 应生成 document.json");
        var initDocument = Assert.IsType<JsonObject>(JsonNode.Parse(File.ReadAllText(documentPath, Encoding.UTF8)));
        Assert.Equal("manual", initDocument["id"]!.GetValue<string>());
        Assert.Equal("手册", initDocument["title"]!.GetValue<string>());

        var second = await Tool.RunAsync(new[] { "init", "--root", project.Root, "--doc", "manual", "--title", "重复" }, project.Root);
        Assert.True(!second.TimedOut && second.ExitCode != 0, "init 只用于新文档，已存在的文档应失败：" + Tool.Describe(second));

        await using var serve = await ServeSession.StartAsync(project, "manual");
        using var client = serve.NewClient();
        var page = await client.LoginAsync(serve.Url);
        Assert.Contains("<html", page, StringComparison.OrdinalIgnoreCase);

        var state = await client.GetStateAsync();
        StateJson.AssertShape(state);
        Assert.IsType<JsonObject>(state["document"]);
        Assert.IsType<JsonObject>(state["parameters"]);
        var stateDocument = Assert.IsType<JsonObject>(state["document"]);
        Assert.Equal("manual", stateDocument["id"]!.GetValue<string>());
        Assert.Equal("手册", stateDocument["title"]!.GetValue<string>());

        await serve.StopAsync();
        Assert.True(serve.Process.HasExited, "stop 后 serve 进程应退出");
    }

    [Fact]
    public async Task Missing_session_or_wrong_key_cannot_read_state()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[] { ("force", "推力", ChapterHtml[0]) });
        await using var serve = await ServeSession.StartAsync(project, "manual");

        using (var anonymous = serve.NewClient())
        {
            using var noCookie = await anonymous.GetAsync("/api/state");
            AssertRejected(noCookie, "未登录访问 /api/state");
        }

        using (var anonymousNoKey = serve.NewClient())
        {
            using var rootNoKey = await anonymousNoKey.GetAsync("/");
            var code = (int)rootNoKey.StatusCode;
            Assert.True(code is >= 400 and < 500 || code is >= 300 and < 400, $"无 key 访问根不应直接返回工作台，实际 HTTP {code}");
            using var state = await anonymousNoKey.GetAsync("/api/state");
            AssertRejected(state, "无 key 访问后读取 /api/state");
        }

        using var intruder = serve.NewClient();
        var builder = new UriBuilder(serve.Url) { Query = "key=wrong-key" };
        using var badEntry = await intruder.Http.GetAsync(builder.Uri);
        using var badState = await intruder.GetAsync("/api/state");
        AssertRejected(badState, "错误 key 访问 /api/state");

        using var legitimate = serve.NewClient();
        await legitimate.LoginAsync(serve.Url);
        var state2 = await legitimate.GetStateAsync();
        StateJson.AssertShape(state2);
    }

    [Fact]
    public async Task Post_requires_xdoc_header_and_matching_origin_without_trailing_slash()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[] { ("force", "推力", ChapterHtml[0]) });
        project.WriteQuestion("manual", "q1");
        await using var serve = await ServeSession.StartAsync(project, "manual");
        using var client = serve.NewClient();
        await client.LoginAsync(serve.Url);
        await client.WaitForStateAsync(s => StateJson.FindQuestion(s, "q1") != null, what: "问题 q1 出现");

        var draft = new JsonObject
        {
            ["id"] = "q1",
            ["revision"] = 1,
            ["answer"] = "12",
            ["scope"] = "",
            ["extra"] = "",
        };

        using (var noXDoc = await client.PostJsonAsync("/api/draft", draft, includeXDoc: false))
            AssertRejected(noXDoc, "缺少 X-Doc 的 POST /api/draft");
        using (var wrongOrigin = await client.PostJsonAsync("/api/draft", draft, originOverride: "http://evil.example"))
            AssertRejected(wrongOrigin, "Origin 不匹配的 POST /api/draft");
        using (var otherPortOrigin = await client.PostJsonAsync("/api/draft", draft, originOverride: "http://127.0.0.1:1"))
            AssertRejected(otherPortOrigin, "Origin 端口不匹配的 POST /api/draft");

        var stateBefore = await client.GetStateAsync();
        Assert.Null(StateJson.FindDraft(stateBefore, "q1"));

        using (var missingXDocWithOrigin = await client.Http.SendAsync(new HttpRequestMessage(HttpMethod.Post, client.Origin + "/api/draft")
               {
                   Content = new StringContent(draft.ToJsonString(), Encoding.UTF8, "application/json"),
                   Headers = { { "Origin", client.Origin } },
               }))
            AssertRejected(missingXDocWithOrigin, "带 Origin 但缺少 X-Doc 的 POST /api/draft");

        using (var missingOriginWithXDoc = await client.Http.SendAsync(new HttpRequestMessage(HttpMethod.Post, client.Origin + "/api/draft")
               {
                   Content = new StringContent(draft.ToJsonString(), Encoding.UTF8, "application/json"),
                   Headers = { { "X-Doc", "1" } },
               }))
            AssertRejected(missingOriginWithXDoc, "带 X-Doc 但缺少 Origin 的 POST /api/draft");

        using var ok = await client.PostJsonAsync("/api/draft", draft);
        Assert.True(ok.IsSuccessStatusCode, $"带 X-Doc 与 Origin 的 POST /api/draft 应成功，实际 HTTP {(int)ok.StatusCode}");
        var stateAfter = await client.WaitForStateAsync(s => StateJson.FindDraft(s, "q1") != null, what: "草稿 q1 保存");
        var saved = StateJson.FindDraft(stateAfter, "q1");
        Assert.NotNull(saved);
        Assert.Equal("12", saved!["answer"]!.GetValue<string>());
    }

    [Fact]
    public async Task File_api_rejects_traversal_unsafe_upload_and_cross_document_private_access()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[] { ("force", "推力", ChapterHtml[0]) });
        await project.SetupDocAsync("other", "另一份", new[] { ("force", "推力", ChapterHtml[0]) });
        var outsideSecret = project.WriteOutside("outside-secret.txt", "OUTSIDE-SECRET-XYZ");

        await using var serveA = await ServeSession.StartAsync(project, "manual");
        using var clientA = serveA.NewClient();
        await clientA.LoginAsync(serveA.Url);

        foreach (var bad in new[] { "../outside-secret.txt", "../../outside-secret.txt", outsideSecret, ".doc-workspace/../outside-secret.txt" })
        {
            using var response = await clientA.GetAsync("/api/file?path=" + Uri.EscapeDataString(bad));
            AssertRejected(response, $"越界读取 {bad}");
            var body = await response.Content.ReadAsStringAsync();
            Assert.DoesNotContain("OUTSIDE-SECRET-XYZ", body);
        }

        var evilBytes = Encoding.UTF8.GetBytes("EVIL-UPLOAD");
        using (var evil = await clientA.PostRawAsync("/api/upload?name=" + Uri.EscapeDataString("../evil.txt") + "&shared=0", evilBytes))
            AssertRejected(evil, "文件名越界的上传");
        Assert.False(Directory.EnumerateFiles(project.BaseDir, "evil.txt", SearchOption.AllDirectories).Any(),
            "越界上传不应把文件写到工作区之外");

        var privateBytes = Encoding.UTF8.GetBytes("PRIVATE-FILE-CONTENT-111");
        using var uploadPrivate = await clientA.PostRawAsync("/api/upload?name=private-note.txt&shared=0", privateBytes);
        Assert.True(uploadPrivate.IsSuccessStatusCode, $"上传私有文件失败，实际 HTTP {(int)uploadPrivate.StatusCode}");
        var privatePath = await ResolveUploadPathAsync(clientA, uploadPrivate, "private-note.txt");

        using (var roundtrip = await clientA.GetAsync("/api/file?path=" + Uri.EscapeDataString(privatePath)))
        {
            Assert.Equal(HttpStatusCode.OK, roundtrip.StatusCode);
            Assert.Equal("PRIVATE-FILE-CONTENT-111", await roundtrip.Content.ReadAsStringAsync());
        }

        var sharedBytes = Encoding.UTF8.GetBytes("SHARED-FILE-CONTENT-222");
        using var uploadShared = await clientA.PostRawAsync("/api/upload?name=shared-note.txt&shared=1", sharedBytes);
        Assert.True(uploadShared.IsSuccessStatusCode, $"上传共享文件失败，实际 HTTP {(int)uploadShared.StatusCode}");
        var sharedPath = await ResolveUploadPathAsync(clientA, uploadShared, "shared-note.txt");

        await using var serveB = await ServeSession.StartAsync(project, "other");
        using var clientB = serveB.NewClient();
        await clientB.LoginAsync(serveB.Url);
        var stateB = await clientB.GetStateAsync();
        Assert.False(StateJson.HasFileNamed(stateB, "private-note.txt"),
            "另一文档的 state.files 不应列出本文档私有上传：" + string.Join(", ", StateJson.FilePaths(stateB["files"])));

        using (var privateFromB = await clientB.GetAsync("/api/file?path=" + Uri.EscapeDataString(privatePath)))
        {
            AssertRejected(privateFromB, "跨文档读取私有文件");
            Assert.DoesNotContain("PRIVATE-FILE-CONTENT-111", await privateFromB.Content.ReadAsStringAsync());
        }

        using (var sharedFromB = await clientB.GetAsync("/api/file?path=" + Uri.EscapeDataString(sharedPath)))
        {
            Assert.Equal(HttpStatusCode.OK, sharedFromB.StatusCode);
            Assert.Equal("SHARED-FILE-CONTENT-222", await sharedFromB.Content.ReadAsStringAsync());
        }
    }

    private static async Task<string> ResolveUploadPathAsync(WorkbenchClient client, HttpResponseMessage response, string name)
    {
        var body = await response.Content.ReadAsStringAsync();
        var parsed = StateJson.TryParse(body);
        var candidates = new List<string>();
        var fromResponse = StateJson.FindStringProperty(parsed, "path", "file", "relativePath");
        if (!string.IsNullOrWhiteSpace(fromResponse)) candidates.Add(fromResponse!);
        var state = await client.WaitForStateAsync(s => StateJson.HasFileNamed(s, name), what: $"上传文件 {name} 出现在 state.files");
        foreach (var entry in StateJson.FilePaths(state["files"]))
        {
            var normalized = entry.Replace('\\', '/');
            if (normalized == name || normalized.EndsWith("/" + name, StringComparison.Ordinal)) candidates.Add(entry);
        }

        foreach (var candidate in candidates.Distinct())
        {
            using var check = await client.GetAsync("/api/file?path=" + Uri.EscapeDataString(candidate));
            if (check.StatusCode == HttpStatusCode.OK) return candidate;
        }
        Assert.Fail($"无法通过 /api/file 读取上传文件 {name}。候选路径：{string.Join(", ", candidates)}；state.files：{string.Join(", ", StateJson.FilePaths(state["files"]))}");
        throw new UnreachableException();
    }
}
