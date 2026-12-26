using System.Text.Json.Nodes;
using System.Security.Cryptography;

namespace DocTool;

internal sealed class StudioFiles(Workspace w, Reviews reviews)
{
    public string ResourceKey { get; } = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(24));

    public string Source(string path)
    {
        if (!path.StartsWith("sources/", StringComparison.Ordinal) && !path.StartsWith("shared/sources/", StringComparison.Ordinal) && !path.StartsWith("assets/", StringComparison.Ordinal))
            throw new InvalidDataException("请指定工作区内的资料。");
        var file = w.FilePath(path);
        if (!File.Exists(file)) throw new FileNotFoundException("资料不存在。");
        return file;
    }

    public string PreviewResource(string path)
    {
        var doc = w.Document();
        var list = path.StartsWith("sources/", StringComparison.Ordinal) ? "attachments" : "assets";
        if ((list == "assets" && !(path.StartsWith("assets/") || path.StartsWith("components/") || path.StartsWith("shared/"))) ||
            doc[list]?.AsArray().Any(a => Publication.TryNormalizeRelative(a?.GetValue<string>()) == path) != true)
            throw new InvalidDataException("该资源未列入文档清单。");
        return w.FilePath(path);
    }

    public string Preview(string theme)
    {
        if (w.Document()["chapters"]!.AsArray().Count == 0)
            return "<!doctype html><html lang=zh><head><meta charset=utf-8></head><body style='padding:12%;color:#245751;font:16px/1.8 system-ui'><h1>从一节开始</h1>先在资料栏添加素材，或在对话中确认要写的内容。首节保存后会自动显示在这里。</body></html>";
        var html = Publication.Render(w);
        if (theme is "jade" or "blue" or "book")
        {
            var end = html.IndexOf("<head>", StringComparison.OrdinalIgnoreCase);
            if (end > 0)
            {
                var root = html[..end];
                foreach (var option in new[]{"jade","blue","book"}) root = root.Replace($"data-theme=\"{option}\"", $"data-theme=\"{theme}\"");
                html = root + html[end..];
            }
        }
        var endBody = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
        return html.Insert(endBody < 0 ? html.Length : endBody, "<script>" + Workspace.Resource("web/review-overlay.js") + "</script>");
    }

    public JsonObject State()
    {
        var doc = w.Document();
        var state = reviews.State();
        state["document"] = doc;
        var brief = w.FilePath("brief.md");
        state["brief"] = File.Exists(brief) ? File.ReadAllText(brief) : "";
        state["position"] = w.Read("reviews/position.json");
        var files = new JsonArray();
        foreach (var folder in new[]{"sources", "shared/sources", "assets"})
        {
            var dir = w.FilePath(folder);
            if (!Directory.Exists(dir)) continue;
            foreach (var file in Directory.EnumerateFiles(dir, "*", new EnumerationOptions { RecurseSubdirectories=true, AttributesToSkip=FileAttributes.ReparsePoint }))
            {
                if (file.EndsWith(".tmp")) continue;
                files.Add((JsonNode)new JsonObject { ["name"] = Path.GetFileName(file), ["path"] = folder + "/" + Path.GetRelativePath(dir,file).Replace('\\','/'), ["shared"] = folder.StartsWith("shared/") });
            }
        }
        state["files"] = files;
        var releases = new DirectoryInfo(Workspace.SafeChild(w.BaseDir, "releases/" + w.Id));
        var versions = new JsonArray();
        if (releases.Exists)
            foreach (var release in releases.EnumerateDirectories().Where(d => !d.Attributes.HasFlag(FileAttributes.ReparsePoint) && !d.Name.StartsWith('.') && File.Exists(Path.Combine(d.FullName,"index.html"))).OrderByDescending(d => d.LastWriteTimeUtc))
                versions.Add((JsonNode)release.Name);
        state["releases"] = versions;
        var recent = new JsonArray();
        var entries = new DirectoryInfo(w.Dir).EnumerateFiles("*", new EnumerationOptions { RecurseSubdirectories=true, AttributesToSkip=FileAttributes.ReparsePoint });
        foreach (var file in entries.Where(f => !f.Name.EndsWith(".tmp") && f.Name != "position.json").OrderByDescending(f => f.LastWriteTimeUtc).Take(6))
            recent.Add((JsonNode)Path.GetRelativePath(w.Dir, file.FullName).Replace('\\','/'));
        state["recent"] = recent;
        return state;
    }

    public async Task<string> Upload(string name, bool shared, Stream body, CancellationToken ct)
    {
        w.Document();
        var prefix = shared ? "shared/sources/" : "sources/";
        var path = prefix + Workspace.CheckName(name);
        var destination = w.FilePath(path);
        Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
        var temp = w.FilePath(prefix + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            await using (var output = File.Open(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                await body.CopyToAsync(output, ct);
            if (File.Exists(destination)) path = prefix + Guid.NewGuid().ToString("N")[..10] + "-" + name;
            File.Move(temp, w.FilePath(path));
            return path;
        }
        finally { File.Delete(temp); }
    }

    public void Request(string action, JsonObject item)
    {
        if (action == "insert") Source(item["path"]!.GetValue<string>());
        else if (item["theme"]?.GetValue<string>() is not ("jade" or "blue" or "book")) throw new InvalidDataException("主题不存在。");
        item["id"] = "req" + Guid.NewGuid().ToString("N");
        item["submitted"] = true;
        item["text"] = action == "insert" ? $"请插入图片 {item["path"]}" : $"请切换主题为 {item["theme"]}";
        item["chapter"] ??= w.Document()["chapters"]!.AsArray().FirstOrDefault()?["id"]?.DeepClone() ?? "document";
        item["target"] ??= "";
        item["rect"] = new JsonArray(0,0,100,100);
        reviews.Note(item);
    }

    public JsonObject Image(string path)
    {
        Source(path);
        var name = Workspace.Hash(path) + ".json";
        var data = w.Read("reviews/images/" + name);
        var request = w.Read("reviews/image-requests/" + name);
        if (request.Count > 0) data["request"] = request;
        return data;
    }

    public void SaveImage(string path, JsonObject payload)
    {
        var source = Source(path);
        var model = payload["model"]!.AsObject();
        var outputs = new Dictionary<string,byte[]>(StringComparer.OrdinalIgnoreCase);
        foreach (var render in payload["renders"]!.AsArray())
        {
            var target = render!["path"]!.GetValue<string>();
            if (!target.StartsWith("assets/marked-", StringComparison.Ordinal) || !target.EndsWith(".png", StringComparison.Ordinal) || target[7..] != Path.GetFileName(target))
                throw new InvalidDataException("标注输出路径无效。");
            var bytes = Convert.FromBase64String(render["data"]!.GetValue<string>());
            if (bytes.Length < 8 || bytes[0] != 137 || !bytes.AsSpan(1,7).SequenceEqual("PNG\r\n\x1a\n"u8)) throw new InvalidDataException("标注图应为 PNG。");
            outputs.Add(w.FilePath(target), bytes);
        }
        if (outputs.Count == 0) throw new InvalidDataException("缺少标注图。");
        var key = Workspace.Hash(path) + ".json";
        var previous = w.Read("reviews/image-manifests/" + key)["outputs"] as JsonObject;
        var interrupted = w.Read("reviews/image-pending/" + key)["outputs"] as JsonObject;
        var occupied = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var folder in new[] { "reviews/image-manifests", "reviews/image-pending" })
        {
            if (!Directory.Exists(w.FilePath(folder))) continue;
            foreach (var other in Directory.EnumerateFiles(w.FilePath(folder), "*.json"))
            {
                if (Path.GetFileName(other) == key) continue;
                foreach (var pair in w.Read(folder + "/" + Path.GetFileName(other))["outputs"]!.AsObject()) occupied.Add(pair.Key);
            }
        }
        var manifest = new JsonObject();
        foreach (var (file, bytes) in outputs)
        {
            var relative = Path.GetRelativePath(w.Dir, file).Replace('\\','/');
            if (occupied.Contains(relative) || (File.Exists(file) && previous?.ContainsKey(relative) != true && interrupted?.ContainsKey(relative) != true))
                throw new InvalidDataException($"输出文件 {relative} 已被其他图片使用，请更换引用标识。");
            manifest[relative] = Convert.ToHexString(SHA256.HashData(bytes));
        }
        var audit = new JsonObject { ["source"] = path, ["digest"] = Digest(source), ["outputs"] = manifest,
            ["masked"] = model["redactions"] is JsonArray { Count: > 0 } };
        // 先标记待完成，避免多张引用只更新一部分时交付旧图。
        w.Write("reviews/image-pending/" + key, audit);
        foreach (var (file, bytes) in outputs) Workspace.Atomic(file, bytes);
        w.Write("reviews/images/" + key, model);
        w.Write("reviews/image-manifests/" + key, audit);
        File.Delete(w.FilePath("reviews/image-pending/" + key));
    }

    private static string Digest(string file)
    {
        using var stream = File.OpenRead(file);
        return Convert.ToHexString(SHA256.HashData(stream));
    }

    public static void ValidateImages(Workspace w)
    {
        var pending = w.FilePath("reviews/image-pending");
        if (Directory.Exists(pending) && Directory.EnumerateFiles(pending,"*.json").Any())
            throw new InvalidDataException("图片保存未完成，请重新确认标注后再交付。");
        var manifests = w.FilePath("reviews/image-manifests");
        var protectedHashes = new HashSet<string>();
        var outputs = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        if (Directory.Exists(manifests))
        {
            foreach (var file in Directory.EnumerateFiles(manifests,"*.json"))
            {
                var record = w.Read("reviews/image-manifests/" + Path.GetFileName(file));
                if (record["masked"]!.GetValue<bool>())
                {
                    protectedHashes.Add(record["digest"]!.GetValue<string>());
                    var original = w.FilePath(record["source"]!.GetValue<string>());
                    if (File.Exists(original)) protectedHashes.Add(Digest(original));
                }
                foreach (var (target,hash) in record["outputs"]!.AsObject())
                    if (!outputs.TryAdd(target,hash!.GetValue<string>())) throw new InvalidDataException($"多个原图占用 {target}，请更换引用标识并重新保存。");
            }
        }
        var doc = w.Document();
        foreach (var field in new[] { "assets", "attachments" })
        foreach (var entry in doc[field]?.AsArray() ?? new JsonArray())
        {
            var relative = Publication.TryNormalizeRelative(entry!.GetValue<string>()) ?? throw new InvalidDataException("交付资源路径无效。");
            var path = w.FilePath(relative);
            if (relative.StartsWith("assets/marked-", StringComparison.OrdinalIgnoreCase) && (!outputs.TryGetValue(relative,out var hash) || hash != Digest(path)))
                throw new InvalidDataException($"标注图与保存记录不一致，请重新保存 {relative}。");
            if (protectedHashes.Count != 0 && protectedHashes.Contains(Digest(path)))
                throw new InvalidDataException($"请从交付清单移除未脱敏原件 {relative}。");
        }
    }
}
