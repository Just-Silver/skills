using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Encodings.Web;
using System.Text.Json.Nodes;

namespace DocTool;

public sealed class Workspace
{
    public string Root { get; }
    public string Id { get; }
    public string BaseDir { get; }
    public string Dir { get; }
    public string Instance { get; }

    public Workspace(string root, string id)
    {
        Root = Path.GetFullPath(root);
        Id = CheckId(id);
        BaseDir = SafeChild(Root, ".doc-workspace");
        Dir = SafeChild(BaseDir, "documents/" + Id);
        Instance = "DocTool-" + Hash(Dir.ToUpperInvariant());
    }

    public static string Hash(string text) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    public static string CheckId(string id)
    {
        if (id.Length is < 1 or > 64 || !char.IsAsciiLetter(id[0]) ||
            id.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not '-' and not '_'))
            throw new InvalidDataException("无效标识符。使用英文字母开头，后接字母、数字、短横线或下划线，最多 64 字符。");
        CheckName(id);
        return id;
    }

    public static string CheckName(string name)
    {
        var stem = name.Split('.')[0].TrimEnd().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(name) || name.EndsWith('.') || name.EndsWith(' ') ||
            name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || stem is "CON" or "PRN" or "AUX" or "NUL" or "CONIN$" or "CONOUT$" ||
            (stem.Length == 4 && (stem.StartsWith("COM") || stem.StartsWith("LPT")) && "0123456789¹²³".Contains(stem[3])))
            throw new InvalidDataException("文件名无效或使用了保留名称。");
        return name;
    }

    public static string SafeChild(string root, string relative)
    {
        var path = root;
        foreach (var part in relative.Replace('\\', '/').Split('/'))
        {
            path = Path.Combine(path, CheckName(part));
            if (new FileInfo(path).Attributes is var attrs && attrs != (FileAttributes)(-1) && attrs.HasFlag(FileAttributes.ReparsePoint))
                throw new InvalidDataException("工作区不支持符号链接或联接目录。");
        }
        return path;
    }

    public string FilePath(string relative) => SafeChild(relative.StartsWith("shared/", StringComparison.Ordinal) ? BaseDir : Dir, relative);

    public void Init(string title)
    {
        if (Directory.Exists(Dir)) throw new InvalidDataException("文档目录已存在，请检查后继续原项目。");
        foreach (var folder in new[] { "shared/sources", "sources", "assets", "components", "chapters", "reviews/questions", "reviews/inbox" })
            Directory.CreateDirectory(FilePath(folder));
        File.WriteAllText(FilePath("brief.md"), $"# {title}\n\n待确认创作目标和范围。\n");
        Write("parameters.json", new());
        Write("document.json", new JsonObject
        {
            ["schemaVersion"] = 1, ["id"] = Id, ["title"] = title, ["theme"] = "jade",
            ["chapters"] = new JsonArray(), ["assets"] = new JsonArray(), ["attachments"] = new JsonArray()
        });
    }

    public JsonObject Document()
    {
        var doc = Read("document.json");
        if (doc["schemaVersion"]?.GetValue<int>() != 1 || doc["id"]?.GetValue<string>() != Id || doc["chapters"] is not JsonArray chapters)
            throw new InvalidDataException("请检查 document.json、文档 ID 和工具格式版本（仅支持版本 1）。");
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var chapter in chapters)
            if (!seen.Add(CheckId(chapter?["id"]?.GetValue<string>() ?? ""))) throw new InvalidDataException("章节 ID 重复。");
        return doc;
    }

    public JsonObject Read(string relative)
    {
        var path = FilePath(relative);
        if (!File.Exists(path)) return new();
        return JsonNode.Parse(File.ReadAllText(path)) as JsonObject ?? throw new InvalidDataException($"{relative} 应是 JSON 对象。");
    }

    public void Write(string relative, JsonObject data)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream, new JsonWriterOptions { Indented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
            data.WriteTo(writer);
        Atomic(FilePath(relative), stream.ToArray());
    }

    public static void Atomic(string path, byte[] contents, bool replace = true)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + $".{Guid.NewGuid():N}.tmp";
        try
        {
            File.WriteAllBytes(temp, contents);
            File.Move(temp, path, replace);
        }
        finally { File.Delete(temp); }
    }

    public static string Resource(string name)
    {
        if (!name.Contains('/')) name = "reader/" + name;
        using var stream = typeof(Workspace).Assembly.GetManifestResourceStream(name) ?? throw new FileNotFoundException("找不到内嵌资源", name);
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    // 多个 CLI 进程和服务可能同时消费同一批答复，互斥锁只覆盖同步文件操作。
    public T Locked<T>(Func<T> action)
    {
        using var mutex = new Mutex(false, Instance);
        try
        {
            if (!mutex.WaitOne(TimeSpan.FromSeconds(10))) throw new IOException("项目正在保存，请稍后重试。");
        }
        catch (AbandonedMutexException) { /* 前一进程中断，当前线程已经取得锁。 */ }
        try { return action(); }
        finally { mutex.ReleaseMutex(); }
    }
}
