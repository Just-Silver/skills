using System.Diagnostics;
using System.Globalization;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Xunit;
using Xunit.Sdk;

namespace DocTool.Tests;

internal sealed record RunResult(int ExitCode, string StdOut, string StdErr, bool TimedOut);

internal static class Tool
{
    public static string Exe
    {
        get
        {
            var raw = Environment.GetEnvironmentVariable("DOC_TOOL");
            if (string.IsNullOrWhiteSpace(raw))
                throw new InvalidOperationException("环境变量 DOC_TOOL 未设置，应指向待测 doc-tool.exe");
            var full = Path.GetFullPath(raw.Trim().Trim('"'));
            if (!File.Exists(full))
                throw new FileNotFoundException($"DOC_TOOL 指向的 exe 不存在：{full}", full);
            return full;
        }
    }

    public static ProcessStartInfo NewPsi(string exe, IEnumerable<string> args)
    {
        var psi = new ProcessStartInfo
        {
            FileName = exe,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
            StandardOutputEncoding = new UTF8Encoding(false),
            StandardErrorEncoding = new UTF8Encoding(false),
        };
        foreach (var arg in args) psi.ArgumentList.Add(arg);
        return psi;
    }

    public static async Task<RunResult> RunAsync(IEnumerable<string> args, string? workingDirectory = null, int timeoutMs = 60000)
    {
        using var process = new Process { StartInfo = NewPsi(Exe, args) };
        if (!string.IsNullOrEmpty(workingDirectory)) process.StartInfo.WorkingDirectory = workingDirectory;
        if (!process.Start()) throw new InvalidOperationException("无法启动 doc-tool 进程");
        var outTask = process.StandardOutput.ReadToEndAsync();
        var errTask = process.StandardError.ReadToEndAsync();
        var timedOut = false;
        using var cts = new CancellationTokenSource(timeoutMs);
        try
        {
            await process.WaitForExitAsync(cts.Token);
        }
        catch (OperationCanceledException)
        {
            timedOut = true;
            KillTree(process);
        }
        var stdout = await outTask;
        var stderr = await errTask;
        if (timedOut)
        {
            try { await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(5)); } catch { }
        }
        return new RunResult(timedOut ? -1 : process.ExitCode, stdout, stderr, timedOut);
    }

    public static void KillTree(Process process)
    {
        try
        {
            if (!process.HasExited) process.Kill(entireProcessTree: true);
        }
        catch
        {
            // 清理阶段忽略已退出或权限竞争
        }
    }

    public static string Describe(RunResult result) =>
        $"exit={result.ExitCode}, timedOut={result.TimedOut}\n--- stdout ---\n{result.StdOut}\n--- stderr ---\n{result.StdErr}";
}

internal sealed class TempProject : IDisposable
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
    };

    /// <summary>仅用于临时测试数据的父目录，包含项目根与“项目外”诱饵文件。</summary>
    public string BaseDir { get; }

    /// <summary>传给 --root 的项目根。</summary>
    public string Root { get; }

    public string Workspace => Path.Combine(Root, ".doc-workspace");

    public TempProject()
    {
        BaseDir = Path.Combine(Path.GetTempPath(), "DocToolTests", Guid.NewGuid().ToString("N"));
        Root = Path.Combine(BaseDir, "project");
        Directory.CreateDirectory(Root);
    }

    public string DocDir(string doc) => Path.Combine(Workspace, "documents", doc);

    public void WriteDocText(string doc, string relativePath, string content)
    {
        var full = Path.Combine(DocDir(doc), relativePath);
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        File.WriteAllText(full, content, new UTF8Encoding(false));
    }

    public void WriteDocJson(string doc, string relativePath, JsonNode node) =>
        WriteDocText(doc, relativePath, node.ToJsonString(JsonOptions));

    public string WriteOutside(string name, string content)
    {
        var full = Path.Combine(BaseDir, name);
        File.WriteAllText(full, content, new UTF8Encoding(false));
        return full;
    }

    public async Task InitAsync(string doc, string title)
    {
        var result = await Tool.RunAsync(new[] { "init", "--root", Root, "--doc", doc, "--title", title }, Root);
        Assert.True(!result.TimedOut && result.ExitCode == 0, "init 失败：" + Tool.Describe(result));
    }

    public void SetupDocument(
        string doc,
        string title,
        (string Id, string Title, string Html)[] chapters,
        string[]? attachments = null,
        string[]? assets = null)
    {
        var chapterNodes = new JsonArray();
        foreach (var (id, chapterTitle, html) in chapters)
        {
            WriteDocText(doc, $"chapters/{id}.html", html);
            chapterNodes.Add(new JsonObject
            {
                ["id"] = id,
                ["title"] = chapterTitle,
                ["status"] = "编写中",
            });
        }

        var attachmentNodes = new JsonArray();
        foreach (var item in attachments ?? Array.Empty<string>()) attachmentNodes.Add(item);
        var assetNodes = new JsonArray();
        foreach (var item in assets ?? Array.Empty<string>()) assetNodes.Add(item);

        WriteDocJson(doc, "document.json", new JsonObject
        {
            ["schemaVersion"] = 1,
            ["id"] = doc,
            ["title"] = title,
            ["theme"] = "jade",
            ["chapters"] = chapterNodes,
            ["assets"] = assetNodes,
            ["attachments"] = attachmentNodes,
        });
    }

    public async Task SetupDocAsync(
        string doc,
        string title,
        (string Id, string Title, string Html)[] chapters,
        string[]? attachments = null,
        string[]? assets = null)
    {
        await InitAsync(doc, title);
        SetupDocument(doc, title, chapters, attachments, assets);
    }

    public void WriteQuestion(string doc, string id, int revision = 1, string chapter = "force", string target = "theory",
        string? parameter = null, string? unit = null, string[]? options = null, string? title = null)
    {
        var node = new JsonObject
        {
            ["id"] = id,
            ["revision"] = revision,
            ["chapter"] = chapter,
            ["target"] = target,
            ["title"] = title ?? $"确认 {id}",
            ["source"] = "合成资料",
        };
        if (parameter != null) node["parameter"] = parameter;
        if (unit != null) node["unit"] = unit;
        if (options != null)
        {
            var arr = new JsonArray();
            foreach (var option in options) arr.Add(option);
            node["options"] = arr;
        }
        WriteDocJson(doc, $"reviews/questions/{id}.json", node);
    }

    public void Dispose()
    {
        for (var attempt = 0; attempt < 5; attempt++)
        {
            try
            {
                if (Directory.Exists(BaseDir)) Directory.Delete(BaseDir, recursive: true);
                return;
            }
            catch (IOException)
            {
                Thread.Sleep(200);
            }
            catch (UnauthorizedAccessException)
            {
                Thread.Sleep(200);
            }
        }
    }
}

internal sealed class ServeSession : IAsyncDisposable
{
    public TempProject Project { get; }
    public string Doc { get; }
    public Process Process { get; }
    public string Url { get; }
    public string Origin { get; }

    private ServeSession(TempProject project, string doc, Process process, string url, string origin)
    {
        Project = project;
        Doc = doc;
        Process = process;
        Url = url;
        Origin = origin;
    }

    public static async Task<ServeSession> StartAsync(TempProject project, string doc)
    {
        var psi = Tool.NewPsi(Tool.Exe, new[] { "serve", "--root", project.Root, "--doc", doc, "--no-open" });
        psi.WorkingDirectory = project.Root;
        var process = new Process { StartInfo = psi };
        if (!process.Start()) throw new InvalidOperationException("无法启动 serve 进程");

        var stderr = new StringBuilder();
        _ = Task.Run(async () =>
        {
            while (true)
            {
                var line = await process.StandardError.ReadLineAsync();
                if (line == null) break;
                lock (stderr) stderr.AppendLine(line);
            }
        });

        string? firstLine;
        try
        {
            firstLine = await process.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(25));
        }
        catch (TimeoutException)
        {
            Tool.KillTree(process);
            throw new XunitException($"serve 启动 25 秒内未输出入口地址。stderr:\n{Snapshot(stderr)}");
        }

        if (string.IsNullOrWhiteSpace(firstLine))
        {
            try { await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(3)); } catch { }
            var exit = process.HasExited ? process.ExitCode : -1;
            Tool.KillTree(process);
            throw new XunitException($"serve 未输出入口地址（exit={exit}）。stderr:\n{Snapshot(stderr)}");
        }

        _ = Task.Run(async () =>
        {
            while (await process.StandardOutput.ReadLineAsync() != null) { }
        });

        var url = firstLine.Trim();
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            uri.Scheme != Uri.UriSchemeHttp ||
            uri.Host != "127.0.0.1" ||
            uri.AbsolutePath != "/" ||
            string.IsNullOrEmpty(uri.Query) ||
            !uri.Query.Contains("key=", StringComparison.Ordinal))
        {
            Tool.KillTree(process);
            throw new XunitException($"serve 首行不是约定的本机入口地址（http://127.0.0.1:port/?key=...）：{firstLine}");
        }

        await Task.CompletedTask;
        return new ServeSession(project, doc, process, url, $"{uri.Scheme}://{uri.Host}:{uri.Port}");
    }

    private static string Snapshot(StringBuilder builder)
    {
        lock (builder) return builder.ToString();
    }

    public WorkbenchClient NewClient() => new(Origin);

    public async Task StopAsync()
    {
        var result = await Tool.RunAsync(new[] { "stop", "--root", Project.Root, "--doc", Doc }, Project.Root, 20000);
        Assert.True(!result.TimedOut && result.ExitCode == 0, "stop 失败：" + Tool.Describe(result));
        using var cts = new CancellationTokenSource(10000);
        try
        {
            await Process.WaitForExitAsync(cts.Token);
        }
        catch (OperationCanceledException)
        {
            Tool.KillTree(Process);
            Assert.Fail("stop 返回成功后 serve 进程未在 10 秒内退出");
        }
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            if (!Process.HasExited)
            {
                var result = await Tool.RunAsync(new[] { "stop", "--root", Project.Root, "--doc", Doc }, Project.Root, 5000);
                if (result.ExitCode != 0 || result.TimedOut) Tool.KillTree(Process);
                try { await Process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(5)); } catch { Tool.KillTree(Process); }
            }
        }
        catch
        {
            Tool.KillTree(Process);
        }
        finally
        {
            Process.Dispose();
        }
    }
}

internal sealed class WorkbenchClient : IDisposable
{
    private readonly HttpClient _http;

    public CookieContainer Cookies { get; } = new();
    public string Origin { get; }

    public WorkbenchClient(string origin, bool useCookies = true)
    {
        Origin = origin;
        var handler = new HttpClientHandler
        {
            CookieContainer = Cookies,
            UseCookies = useCookies,
            AllowAutoRedirect = false,
        };
        _http = new HttpClient(handler) { BaseAddress = new Uri(origin + "/") };
    }

    public HttpClient Http => _http;

    private string Absolute(string pathOrUrl)
    {
        if (pathOrUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
            pathOrUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            return pathOrUrl;
        return Origin + (pathOrUrl.StartsWith("/", StringComparison.Ordinal) ? pathOrUrl : "/" + pathOrUrl);
    }

    public async Task<string> LoginAsync(string entryUrl)
    {
        using var response = await _http.GetAsync(entryUrl);
        var code = (int)response.StatusCode;
        Assert.True(code is >= 300 and < 400, $"访问入口地址应重定向，实际 HTTP {code}");
        Assert.True(response.Headers.TryGetValues("Set-Cookie", out var setCookies) && setCookies.Any(),
            "访问入口地址应设置会话 cookie");
        var location = response.Headers.Location;
        Assert.NotNull(location);
        var next = location.IsAbsoluteUri ? location : new Uri(new Uri(entryUrl), location);
        using var page = await _http.GetAsync(next);
        Assert.Equal(HttpStatusCode.OK, page.StatusCode);
        var html = await page.Content.ReadAsStringAsync();
        Assert.Contains("<html", html, StringComparison.OrdinalIgnoreCase);
        return html;
    }

    public Task<HttpResponseMessage> GetAsync(string path)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, Absolute(path));
        return _http.SendAsync(request);
    }

    public Task<HttpResponseMessage> PostJsonAsync(string path, JsonNode body, bool includeXDoc = true, string? originOverride = null)
    {
        var content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        var request = new HttpRequestMessage(HttpMethod.Post, Absolute(path)) { Content = content };
        request.Headers.TryAddWithoutValidation("Origin", originOverride ?? Origin);
        if (includeXDoc) request.Headers.TryAddWithoutValidation("X-Doc", "1");
        return _http.SendAsync(request);
    }

    public Task<HttpResponseMessage> PostRawAsync(string path, byte[] body, string contentType = "application/octet-stream",
        bool includeXDoc = true, string? originOverride = null)
    {
        var content = new ByteArrayContent(body);
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(contentType);
        var request = new HttpRequestMessage(HttpMethod.Post, Absolute(path)) { Content = content };
        request.Headers.TryAddWithoutValidation("Origin", originOverride ?? Origin);
        if (includeXDoc) request.Headers.TryAddWithoutValidation("X-Doc", "1");
        return _http.SendAsync(request);
    }

    public async Task<JsonObject> GetStateAsync()
    {
        using var response = await GetAsync("/api/state");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync();
        var node = JsonNode.Parse(text);
        var state = Assert.IsType<JsonObject>(node);
        StateJson.AssertShape(state);
        return state;
    }

    public async Task<JsonObject> WaitForStateAsync(Func<JsonObject, bool> predicate, int timeoutMs = 10000, string? what = null)
    {
        var deadline = Stopwatch.StartNew();
        string? last = null;
        Exception? lastError = null;
        while (deadline.ElapsedMilliseconds < timeoutMs)
        {
            try
            {
                using var response = await GetAsync("/api/state");
                if (response.StatusCode == HttpStatusCode.OK)
                {
                    last = await response.Content.ReadAsStringAsync();
                    var state = JsonNode.Parse(last) as JsonObject;
                    if (state != null && predicate(state)) return state;
                }
                else
                {
                    last = $"HTTP {(int)response.StatusCode}";
                }
                lastError = null;
            }
            catch (Exception ex)
            {
                lastError = ex;
            }
            await Task.Delay(120);
        }
        Assert.Fail($"等待工作台状态超时（{what ?? "条件未满足"}）。最后状态：{last}" +
                    (lastError != null ? $"\n最后异常：{lastError.Message}" : ""));
        throw new UnreachableException();
    }

    public void Dispose() => _http.Dispose();
}

internal static class StateJson
{
    public static void AssertShape(JsonObject state)
    {
        foreach (var key in new[] { "document", "parameters", "questions", "drafts", "submissions", "files", "notes" })
            Assert.True(state.ContainsKey(key), $"/api/state 缺少字段 {key}；实际顶层字段：{string.Join(",", state.Select(kv => kv.Key))}");
        Assert.IsType<JsonObject>(state["drafts"]);
    }

    public static IEnumerable<(string? Key, JsonNode? Item)> Items(JsonNode? node)
    {
        switch (node)
        {
            case JsonArray array:
                foreach (var item in array) yield return (null, item);
                break;
            case JsonObject obj:
                foreach (var (key, value) in obj) yield return (key, value);
                break;
        }
    }

    public static int Count(JsonNode? node) => Items(node).Count();

    public static List<JsonNode> FindById(JsonNode? node, string id)
    {
        var found = new List<JsonNode>();
        foreach (var (key, item) in Items(node))
        {
            if (item == null) continue;
            if (key == id)
            {
                found.Add(item);
                continue;
            }
            if (item is JsonObject obj && obj["id"] is JsonValue idv && idv.TryGetValue<string>(out var itemId) && itemId == id)
                found.Add(item);
        }
        return found;
    }

    public static JsonObject? FindQuestion(JsonObject state, string id)
    {
        var matches = FindById(state["questions"], id);
        return matches.Count > 0 ? matches[0] as JsonObject : null;
    }

    public static JsonObject? FindDraft(JsonObject state, string id)
    {
        if (state["drafts"] is JsonObject drafts && drafts.TryGetPropertyValue(id, out var node))
            return node as JsonObject;
        return null;
    }

    public static int GetInt(JsonNode node)
    {
        if (node is JsonValue value && value.TryGetValue<int>(out var i)) return i;
        if (node is JsonValue value2 && value2.TryGetValue<double>(out var d)) return (int)d;
        return int.Parse(node.ToJsonString(), CultureInfo.InvariantCulture);
    }

    public static double GetNumber(JsonNode? node)
    {
        if (node is null) throw new ArgumentNullException(nameof(node));
        if (node is JsonValue value && value.TryGetValue<double>(out var d)) return d;
        if (node is JsonValue value2 && value2.TryGetValue<int>(out var i)) return i;
        if (node is JsonValue value3 && value3.TryGetValue<string>(out var s) &&
            double.TryParse(s, NumberStyles.Any, CultureInfo.InvariantCulture, out var parsed)) return parsed;
        return double.Parse(node.ToJsonString(), CultureInfo.InvariantCulture);
    }

    public static double ParameterValue(JsonNode? parameters, string name)
    {
        var obj = Assert.IsType<JsonObject>(parameters);
        Assert.True(obj.TryGetPropertyValue(name, out var entry), $"parameters 中缺少 {name}；实际：{obj.ToJsonString()}");
        var entryObj = Assert.IsType<JsonObject>(entry);
        Assert.True(entryObj.TryGetPropertyValue("value", out var valueNode), $"参数 {name} 缺少 value");
        return GetNumber(valueNode!);
    }

    public static string ParameterUnit(JsonNode? parameters, string name)
    {
        var entry = Assert.IsType<JsonObject>(parameters)[name] as JsonObject;
        Assert.NotNull(entry);
        Assert.True(entry!.TryGetPropertyValue("unit", out var unit));
        return unit!.GetValue<string>();
    }

    public static double DiskParameterValue(TempProject project, string doc, string name)
    {
        var path = Path.Combine(project.DocDir(doc), "parameters.json");
        Assert.True(File.Exists(path), $"parameters.json 不存在：{path}");
        var root = JsonNode.Parse(File.ReadAllText(path, Encoding.UTF8));
        return ParameterValue(root, name);
    }

    public static List<string> SubmittedAnswerIds(JsonObject state)
    {
        var ids = new List<string>();
        foreach (var (_, item) in Items(state["submissions"]))
        {
            if (item is JsonObject submission && submission["answers"] is JsonArray answers)
            {
                foreach (var answer in answers)
                {
                    if (answer is JsonObject a && a["id"] is JsonValue v && v.TryGetValue<string>(out var id) && id != null)
                    {
                        if (!ids.Contains(id)) ids.Add(id);
                    }
                }
            }
        }
        return ids;
    }

    public static JsonObject? FindSubmittedAnswer(JsonObject state, string submissionId, string questionId)
    {
        foreach (var submission in FindById(state["submissions"], submissionId))
        {
            if (submission is JsonObject obj && obj["answers"] is JsonArray answers)
            {
                foreach (var answer in answers)
                {
                    if (answer is JsonObject a && a["id"]?.GetValue<string>() == questionId) return a;
                }
            }
        }
        return null;
    }

    public static List<string> FilePaths(JsonNode? files)
    {
        var paths = new List<string>();
        foreach (var (key, item) in Items(files))
        {
            switch (item)
            {
                case JsonValue value when value.TryGetValue<string>(out var s) && !string.IsNullOrWhiteSpace(s):
                    paths.Add(s);
                    break;
                case JsonObject obj:
                    string? chosen = null;
                    foreach (var prop in new[] { "path", "file", "relativePath", "name" })
                    {
                        if (obj[prop] is JsonValue pv && pv.TryGetValue<string>(out var ps) && !string.IsNullOrWhiteSpace(ps))
                        {
                            chosen = ps;
                            break;
                        }
                    }
                    if (chosen == null && key != null && (key.Contains('/') || key.Contains('\\') || key.Contains('.')))
                        chosen = key;
                    if (chosen != null) paths.Add(chosen);
                    break;
            }
        }
        return paths;
    }

    public static bool HasFileNamed(JsonObject state, string name) =>
        FilePaths(state["files"]).Any(p =>
        {
            var normalized = p.Replace('\\', '/');
            return normalized == name || normalized.EndsWith("/" + name, StringComparison.Ordinal);
        });

    public static string? FindStringProperty(JsonNode? node, params string[] names)
    {
        switch (node)
        {
            case JsonValue value when value.TryGetValue<string>(out var s) && !string.IsNullOrWhiteSpace(s):
                return s;
            case JsonObject obj:
                foreach (var name in names)
                {
                    if (obj[name] is JsonValue v && v.TryGetValue<string>(out var str) && !string.IsNullOrWhiteSpace(str))
                        return str;
                }
                foreach (var (_, child) in obj)
                {
                    var nested = FindStringProperty(child, names);
                    if (nested != null) return nested;
                }
                break;
            case JsonArray array:
                foreach (var child in array)
                {
                    var nested = FindStringProperty(child, names);
                    if (nested != null) return nested;
                }
                break;
        }
        return null;
    }

    public static JsonNode? TryParse(string text)
    {
        try { return JsonNode.Parse(text); }
        catch (JsonException) { return null; }
    }
}

internal static class Delivery
{
    public static Dictionary<string, string> SnapshotReleases(TempProject project)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var releases in new[] { Path.Combine(project.Workspace, "releases"), Path.Combine(project.Root, "releases") })
        {
            if (!Directory.Exists(releases)) continue;
            foreach (var file in Directory.EnumerateFiles(releases, "*", SearchOption.AllDirectories))
            {
                var rel = Path.GetRelativePath(project.Root, file).Replace('\\', '/');
                result[rel] = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file)));
            }
        }
        return result;
    }

    public static async Task<RunResult> BuildAsync(TempProject project, string doc, params string[] extraArgs)
    {
        var args = new List<string> { "build", "--root", project.Root, "--doc", doc };
        args.AddRange(extraArgs);
        return await Tool.RunAsync(args, project.Root, 90000);
    }

    public static ReleaseArtifact FindNewRelease(TempProject project, Dictionary<string, string> before, string doc)
    {
        var after = SnapshotReleases(project);
        var newFiles = after.Keys.Where(k => !before.ContainsKey(k)).OrderBy(k => k, StringComparer.Ordinal).ToList();
        var newIndexes = newFiles.Where(k => k.EndsWith("/index.html", StringComparison.OrdinalIgnoreCase) || k.Equals("index.html", StringComparison.OrdinalIgnoreCase)).ToList();
        var newZips = newFiles.Where(k => k.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)).ToList();
        Assert.True(newIndexes.Count == 1, $"build --zip 应生成一个新交付文件夹（含 index.html），实际新增 index.html：{string.Join(", ", newIndexes)}；全部新增：{string.Join(", ", newFiles)}");
        Assert.True(newZips.Count == 1, $"build --zip 应生成一个新 zip，实际新增 zip：{string.Join(", ", newZips)}；全部新增：{string.Join(", ", newFiles)}");

        var indexRel = newIndexes[0];
        var slash = indexRel.LastIndexOf('/');
        Assert.True(slash > 0, $"index.html 应位于交付子目录内：{indexRel}");
        var folderRel = indexRel[..slash];
        var expectedFragment = $"releases/{doc}";
        Assert.Contains(expectedFragment, folderRel, StringComparison.OrdinalIgnoreCase);
        Assert.Contains(expectedFragment, newZips[0], StringComparison.OrdinalIgnoreCase);

        string Full(string rel) => Path.Combine(project.Root, rel.Replace('/', Path.DirectorySeparatorChar));
        return new ReleaseArtifact(Full(folderRel), Full(indexRel), Full(newZips[0]));
    }

    public static string HtmlToText(string html)
    {
        var withoutScripts = Regex.Replace(html, @"<(script|style)\b[^>]*>.*?</\1>", " ", RegexOptions.IgnoreCase | RegexOptions.Singleline);
        var stripped = Regex.Replace(withoutScripts, @"<[^>]+>", " ");
        var decoded = WebUtility.HtmlDecode(stripped);
        return Regex.Replace(decoded, @"\s+", " ").Trim();
    }

    public static void AssertOfflinePackage(string folder, string html)
    {
        Assert.DoesNotContain("file://", html, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("http://127.0.0.1", html, StringComparison.OrdinalIgnoreCase);

        var folderFull = Path.GetFullPath(folder);
        foreach (Match match in Regex.Matches(html, @"(?:href|src)\s*=\s*([""'])([^""']+)\1", RegexOptions.IgnoreCase))
        {
            var raw = WebUtility.HtmlDecode(match.Groups[2].Value).Trim();
            if (raw.Length == 0 || raw.StartsWith('#')) continue;
            if (Regex.IsMatch(raw, @"^(https?:|mailto:|data:|javascript:|tel:)", RegexOptions.IgnoreCase)) continue;
            Assert.False(raw.StartsWith('/') || Regex.IsMatch(raw, @"^[a-zA-Z]:[\\/]"), $"离线包引用了绝对路径：{raw}");
            var withoutFragment = raw.Split('#')[0].Split('?')[0];
            var relative = Uri.UnescapeDataString(withoutFragment);
            if (relative.Length == 0) continue;
            var target = Path.GetFullPath(Path.Combine(folderFull, relative.Replace('/', Path.DirectorySeparatorChar)));
            Assert.True(target.StartsWith(folderFull, StringComparison.OrdinalIgnoreCase), $"离线包引用越出交付目录：{raw}");
            Assert.True(File.Exists(target), $"离线包缺少被引用文件：{raw}（解析为 {target}）");
        }
    }

    public static string ReadZipEntry(TempProject project, string zipPath, string suffix)
    {
        using var archive = ZipFile.OpenRead(zipPath);
        var entry = archive.Entries.FirstOrDefault(e =>
            e.FullName.Replace('\\', '/').EndsWith(suffix, StringComparison.OrdinalIgnoreCase));
        Assert.True(entry != null, $"zip 中缺少以 {suffix} 结尾的条目；实际：{string.Join(", ", archive.Entries.Select(e => e.FullName))}");
        using var reader = new StreamReader(entry!.Open(), Encoding.UTF8);
        return reader.ReadToEnd();
    }

    public static List<string> ZipEntryNames(string zipPath)
    {
        using var archive = ZipFile.OpenRead(zipPath);
        return archive.Entries.Select(e => e.FullName.Replace('\\', '/')).ToList();
    }

    public static string ReadZipEntryBytesAsText(string zipPath, string suffix)
    {
        using var archive = ZipFile.OpenRead(zipPath);
        var entry = archive.Entries.FirstOrDefault(e =>
            e.FullName.Replace('\\', '/').EndsWith(suffix, StringComparison.OrdinalIgnoreCase));
        Assert.NotNull(entry);
        using var ms = new MemoryStream();
        using (var stream = entry!.Open()) stream.CopyTo(ms);
        return Encoding.UTF8.GetString(ms.ToArray());
    }

    public static void AssertNoInternalReviewFiles(string releaseFolder)
    {
        foreach (var file in Directory.EnumerateFiles(releaseFolder, "*", SearchOption.AllDirectories))
        {
            var rel = Path.GetRelativePath(releaseFolder, file).Replace('\\', '/');
            var segments = rel.Split('/');
            Assert.DoesNotContain("reviews", segments, StringComparer.OrdinalIgnoreCase);
            Assert.DoesNotContain("questions", segments, StringComparer.OrdinalIgnoreCase);
            Assert.False(rel.Equals("brief.md", StringComparison.OrdinalIgnoreCase), "交付包不应包含 brief.md");
        }
    }

    public static void AssertTextFilesDoNotContain(string folder, params string[] secrets)
    {
        foreach (var file in Directory.EnumerateFiles(folder, "*", SearchOption.AllDirectories))
        {
            var ext = Path.GetExtension(file).ToLowerInvariant();
            if (ext is not (".html" or ".htm" or ".css" or ".js" or ".json" or ".txt" or ".md" or ".svg")) continue;
            var text = File.ReadAllText(file, Encoding.UTF8);
            foreach (var secret in secrets)
                Assert.False(text.Contains(secret, StringComparison.Ordinal), $"交付包文件 {Path.GetFileName(file)} 泄露内部内容：{secret}");
        }
    }
}

internal sealed record ReleaseArtifact(string FolderPath, string IndexHtmlPath, string ZipPath);
