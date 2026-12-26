using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace DocTool;

public static partial class Publication
{
    public static string Render(Workspace w, string[]? chapters = null) => Render(w, chapters, preview: true);

    public static string Render(Workspace w, string[]? chapters, bool preview)
    {
        ArgumentNullException.ThrowIfNull(w);
        return DocumentContext.Create(w, chapters, preview).Html;
    }

    public static string Build(Workspace w, string[]? chapters, bool zip)
    {
        ArgumentNullException.ThrowIfNull(w);
        return Publish(w, DocumentContext.Create(w, chapters, preview: false), zip);
    }

    private sealed class ChapterDef
    {
        public string Id = "";
        public string Title = "";
    }

    private sealed class SectionInfo
    {
        public string Id = "";
        public int Level = 2;
        public string Number = "";
        public string Title = "";
    }

    private sealed class ObjectInfo
    {
        public string Id = "";
        public string Kind = "";
        public string ChapterId = "";
        public int ChapterIndex;
        public string Number = "";
        public string Num = "";
        public string Title = "";
    }

    private sealed class ChapterContent
    {
        public ChapterDef Def = new();
        public int Index;
        public bool HasFile;
        public string Html = "";
        public string Rewritten = "";
        public List<SectionInfo> Sections = new();
    }

    private sealed class AttachmentView
    {
        public string SourceRel = "";
        public string OutName = "";
    }

    private sealed class DocumentContext
    {
        public string Id = "";
        public string Title = "";
        public string Theme = "jade";
        public bool Preview;
        public bool Excerpt;
        public string[] RequestedChapters = Array.Empty<string>();
        public JsonObject Parameters = new();
        public List<ChapterDef> AllChapters = new();
        public List<ChapterContent> Selected = new();
        public HashSet<string> SelectedIds = new(StringComparer.Ordinal);
        public HashSet<string> GlobalIds = new(StringComparer.Ordinal);
        public Dictionary<string, string> IdChapters = new(StringComparer.Ordinal);
        public Dictionary<string, ObjectInfo> Objects = new(StringComparer.Ordinal);
        public List<string> AssetFiles = new();
        public List<AttachmentView> Attachments = new();
        public Dictionary<string, string> AttachmentMap = new(StringComparer.OrdinalIgnoreCase);
        public string Html = "";

        public static DocumentContext Create(Workspace w, string[]? chapters, bool preview)
        {
            var doc = w.Document();
            var ctx = new DocumentContext { Id = w.Id, Preview = preview };
            if (chapters != null) ctx.RequestedChapters = chapters;
            ctx.Title = (doc["title"]?.GetValue<string>() ?? "").Trim();
            if (ctx.Title.Length == 0) ctx.Title = ctx.Id;
            var theme = (doc["theme"]?.GetValue<string>() ?? "jade").Trim();
            if (theme is not ("jade" or "blue" or "book")) throw new InvalidDataException("未知主题：" + theme + "。可选 jade、blue、book。");
            ctx.Theme = theme;

            if (doc["chapters"] is JsonArray chapterArray)
                foreach (var item in chapterArray)
                {
                    if (item is not JsonObject chapter) throw new InvalidDataException("chapters 中每项应为对象。");
                    var id = chapter["id"]?.GetValue<string>() ?? throw new InvalidDataException("章节缺少 id。");
                    var title = (chapter["title"]?.GetValue<string>() ?? id).Trim();
                    ctx.AllChapters.Add(new ChapterDef { Id = id, Title = title.Length == 0 ? id : title });
                }
            if (!preview && ctx.AllChapters.Count == 0) throw new InvalidDataException("文档没有任何章节，无法构建。");

            var wanted = new HashSet<string>(StringComparer.Ordinal);
            if (chapters != null)
            {
                if (chapters.Length == 0) throw new ArgumentException("章节参数不能为空。");
                foreach (var raw in chapters)
                {
                    var id = (raw ?? "").Trim();
                    if (id.Length == 0) throw new ArgumentException("章节参数不能包含空白项或多余分隔符。");
                    if (!ctx.AllChapters.Any(c => c.Id == id)) throw new ArgumentException("章节不存在：" + id + "。");
                    wanted.Add(id);
                }
                ctx.Excerpt = wanted.Count > 0 && wanted.Count < ctx.AllChapters.Count;
            }
            else
            {
                foreach (var c in ctx.AllChapters) wanted.Add(c.Id);
            }
            ctx.SelectedIds = wanted;

            try { ctx.Parameters = w.Read("parameters.json"); }
            catch (Exception ex) when (ex is InvalidDataException or System.Text.Json.JsonException) { throw; }

            foreach (var raw in ReadStringArray(doc["assets"]))
            {
                var rel = TryNormalizeRelative(raw);
                if (rel == null || !(rel.StartsWith("assets/", StringComparison.Ordinal) ||
                                     rel.StartsWith("components/", StringComparison.Ordinal) ||
                                     rel.StartsWith("shared/", StringComparison.Ordinal)))
                {
                    if (preview) continue;
                    throw new InvalidDataException("资源路径无效：" + raw + "。只能使用 assets/、components/ 或 shared/ 下的相对路径。");
                }
                if (!ctx.AssetFiles.Contains(rel, StringComparer.OrdinalIgnoreCase)) ctx.AssetFiles.Add(rel);
            }

            var usedAttachments = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var raw in ReadStringArray(doc["attachments"]))
            {
                var rel = TryNormalizeRelative(raw);
                if (rel == null || !rel.StartsWith("sources/", StringComparison.Ordinal))
                {
                    if (preview) continue;
                    throw new InvalidDataException("附件路径无效：" + raw + "。只能使用 sources/ 下的相对路径。");
                }
                if (ctx.AttachmentMap.ContainsKey(rel)) continue;
                var baseName = rel[(rel.LastIndexOf('/') + 1)..];
                var stem = Path.GetFileNameWithoutExtension(baseName);
                var ext = Path.GetExtension(baseName);
                var outName = baseName;
                var n = 2;
                while (!usedAttachments.Add(outName)) outName = stem + "-" + n++ + ext;
                ctx.AttachmentMap[rel] = outName;
                ctx.Attachments.Add(new AttachmentView { SourceRel = rel, OutName = outName });
            }

            var allContents = new Dictionary<string, ChapterContent>(StringComparer.Ordinal);
            for (var i = 0; i < ctx.AllChapters.Count; i++)
            {
                var def = ctx.AllChapters[i];
                if (!ctx.GlobalIds.Add(def.Id)) throw new InvalidDataException("对象 ID 重复：" + def.Id + "。");
                ctx.IdChapters[def.Id] = def.Id;
                ctx.Objects[def.Id] = new ObjectInfo
                {
                    Id = def.Id, Kind = "chapter", ChapterId = def.Id, ChapterIndex = i + 1,
                    Number = "第 " + (i + 1).ToString(CultureInfo.InvariantCulture) + " 章",
                    Num = (i + 1).ToString(CultureInfo.InvariantCulture), Title = def.Title
                };
                var path = w.FilePath("chapters/" + def.Id + ".html");
                var exists = File.Exists(path);
                var raw = exists ? CleanRaw(File.ReadAllText(path)) : "";
                var rawIds = new HashSet<string>(StringComparer.Ordinal);
                foreach (Match m in IdAttrRx.Matches(raw))
                {
                    var id = WebUtility.HtmlDecode(m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Success ? m.Groups[2].Value : m.Groups[3].Value).Trim();
                    if (id.Length == 0) continue;
                    if (!rawIds.Add(id)) throw new InvalidDataException("对象 ID 重复：" + id + "（章节 " + def.Id + "）。");
                    if (!ctx.GlobalIds.Add(id)) throw new InvalidDataException("对象 ID 重复：" + id + "（章节 " + def.Id + "）。");
                    ctx.IdChapters[id] = def.Id;
                }
                var content = TransformChapter(raw, i + 1, def, ctx.GlobalIds, ctx.Objects);
                content.HasFile = exists;
                content.Index = i + 1;
                allContents[def.Id] = content;
            }

            for (var i = 0; i < ctx.AllChapters.Count; i++)
            {
                var def = ctx.AllChapters[i];
                if (!wanted.Contains(def.Id)) continue;
                var content = allContents[def.Id];
                content.Rewritten = RewriteLinks(ReplaceTokens(content.Html, ctx), ctx);
                ctx.Selected.Add(content);
            }

            if (!ctx.Preview && ctx.Excerpt) ApplyExcerptReplacements(w, ctx);
            ctx.Html = Compose(ctx);
            return ctx;
        }

        private static IEnumerable<string> ReadStringArray(JsonNode? node)
        {
            if (node is not JsonArray arr) yield break;
            foreach (var item in arr)
                if (item is JsonValue && item.GetValueKind() == JsonValueKind.String)
                    yield return item.GetValue<string>();
        }
    }

    private static string Compose(DocumentContext ctx)
    {
        var readerCss = Workspace.Resource("reader.css");
        var readerJs = Workspace.Resource("reader.js");
        string themeCss;
        if (ctx.Preview)
            themeCss = Workspace.Resource("theme-jade.css") + "\n" + Workspace.Resource("theme-blue.css") + "\n" + Workspace.Resource("theme-book.css");
        else
            themeCss = Workspace.Resource("theme-" + ctx.Theme + ".css");

        var cssLinks = new StringBuilder();
        var jsLinks = new StringBuilder();
        foreach (var rel in ctx.AssetFiles)
        {
            var ext = Path.GetExtension(rel).ToLowerInvariant();
            var url = EscapeUrlPath(rel);
            if (ext == ".css") cssLinks.Append("<link rel=\"stylesheet\" href=\"").Append(HtmlEncode(url)).Append("\">\n");
            else if (ext is ".js" or ".mjs") jsLinks.Append("<script src=\"").Append(HtmlEncode(url)).Append("\" defer></script>\n");
        }

        var title = ctx.Title + (ctx.Excerpt ? "（节选版）" : "");
        var sb = new StringBuilder();
        sb.Append("<!DOCTYPE html>\n<html lang=\"zh-CN\" data-theme=\"").Append(ctx.Theme).Append("\">\n<head>\n");
        sb.Append("<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n");
        sb.Append("<title>").Append(HtmlEncode(title)).Append("</title>\n");
        sb.Append("<script>window.DocPublication=").Append(BuildConfigJson(ctx)).Append(";</script>\n");
        sb.Append("<style>\n").Append(readerCss).Append("\n</style>\n");
        sb.Append("<style>\n").Append(themeCss).Append("\n</style>\n");
        sb.Append(cssLinks);
        sb.Append(jsLinks);
        sb.Append("</head>\n<body class=\"doc-reader").Append(ctx.Preview ? " preview-mode" : "").Append("\">\n");
        sb.Append("<a class=\"skip-link\" href=\"#content\">跳到正文</a>\n");
        sb.Append("<div class=\"app-shell\">\n");
        sb.Append("<header class=\"mobile-bar\">\n");
        sb.Append("  <button type=\"button\" class=\"icon-btn menu-btn\" id=\"menu-toggle\" aria-label=\"打开目录\" aria-controls=\"sidebar\" aria-expanded=\"false\">☰</button>\n");
        sb.Append("  <div class=\"mobile-title\">").Append(HtmlEncode(ctx.Title)).Append("</div>\n");
        sb.Append("  <button type=\"button\" class=\"icon-btn mobile-search-btn\" id=\"mobile-search\" aria-label=\"搜索全文\">⌕</button>\n");
        sb.Append("</header>\n");
        sb.Append("<div class=\"sidebar-scrim\" id=\"sidebar-scrim\" hidden></div>\n");
        sb.Append("<aside class=\"sidebar\" id=\"sidebar\" aria-label=\"文档导航\">\n");
        sb.Append("  <div class=\"brand\">\n");
        sb.Append("    <div class=\"brand-title\">").Append(HtmlEncode(ctx.Title)).Append("</div>\n");
        if (ctx.Excerpt) sb.Append("    <div class=\"excerpt-badge\">节选版 · 保留完整文档编号</div>\n");
        sb.Append("    <div class=\"brand-meta\">").Append(ctx.AllChapters.Count.ToString(CultureInfo.InvariantCulture)).Append(" 章")
            .Append(ctx.Excerpt ? " · 已选 " + ctx.Selected.Count.ToString(CultureInfo.InvariantCulture) + " 章" : "").Append("</div>\n");
        sb.Append("    <button type=\"button\" class=\"icon-btn sidebar-close\" id=\"sidebar-close\" aria-label=\"关闭目录\">×</button>\n");
        sb.Append("  </div>\n");
        sb.Append("  <div class=\"search-box\" role=\"search\">\n");
        sb.Append("    <label class=\"visually-hidden\" for=\"doc-search\">搜索全文（正文与表格）</label>\n");
        sb.Append("    <input id=\"doc-search\" type=\"search\" placeholder=\"搜索正文与表格…\" autocomplete=\"off\" spellcheck=\"false\">\n");
        sb.Append("    <button type=\"button\" class=\"icon-btn search-clear-btn\" id=\"search-clear\" aria-label=\"清除搜索\" hidden>×</button>\n");
        sb.Append("  </div>\n");
        sb.Append("  <div class=\"sidebar-body\">\n");
        sb.Append("    <div id=\"search-results\" class=\"search-results\" hidden></div>\n");
        sb.Append("    <nav id=\"toc\" class=\"toc\" aria-label=\"目录\">\n");
        sb.Append("      <div class=\"toc-tools\">\n");
        sb.Append("        <button type=\"button\" id=\"toc-expand\">全部展开</button>\n");
        sb.Append("        <button type=\"button\" id=\"toc-collapse\">全部收起</button>\n");
        sb.Append("      </div>\n");
        sb.Append("      <ul class=\"toc-chapters\">\n");
        for (var i = 0; i < ctx.Selected.Count; i++)
        {
            var ch = ctx.Selected[i];
            var expanded = i == 0;
            var sectionsId = "toc-sections-" + ch.Def.Id;
            var chLabel = "第 " + ch.Index.ToString(CultureInfo.InvariantCulture) + " 章";
            sb.Append("        <li class=\"toc-chapter").Append(expanded ? " expanded" : "").Append("\" data-toc-chapter=\"")
                .Append(HtmlEncode(ch.Def.Id)).Append("\">\n");
            sb.Append("          <div class=\"toc-chapter-row\">\n");
            sb.Append("            <button type=\"button\" class=\"toc-chapter-title\" data-toc-toggle=\"").Append(HtmlEncode(ch.Def.Id))
                .Append("\" aria-expanded=\"").Append(expanded ? "true" : "false").Append("\" aria-controls=\"").Append(HtmlEncode(sectionsId)).Append("\">");
            sb.Append("<span class=\"toc-chapter-num\">").Append(chLabel).Append("</span><span class=\"toc-chapter-name\">")
                .Append(HtmlEncode(ch.Def.Title)).Append("</span></button>\n");
            sb.Append("            <a class=\"toc-jump\" href=\"#").Append(HtmlEncode(ch.Def.Id)).Append("\" aria-label=\"跳转到")
                .Append(HtmlEncode(chLabel + " " + ch.Def.Title)).Append("\" title=\"跳转到本章\">↵</a>\n");
            sb.Append("          </div>\n");
            sb.Append("          <ul class=\"toc-sections\" id=\"").Append(HtmlEncode(sectionsId)).Append("\"")
                .Append(expanded ? "" : " hidden").Append(">\n");
            foreach (var sec in ch.Sections)
            {
                sb.Append("            <li class=\"toc-sec toc-sec-").Append(sec.Level).Append("\"><a href=\"#").Append(HtmlEncode(sec.Id))
                    .Append("\" data-toc-link=\"").Append(HtmlEncode(sec.Id)).Append("\">");
                if (sec.Number.Length > 0) sb.Append("<span class=\"toc-num\">").Append(HtmlEncode(sec.Number)).Append("</span>");
                sb.Append("<span>").Append(HtmlEncode(sec.Title)).Append("</span></a></li>\n");
            }
            sb.Append("          </ul>\n        </li>\n");
        }
        sb.Append("      </ul>\n");

        string appendixId = "";
        if (ctx.Attachments.Count > 0)
        {
            appendixId = UniqueId(ctx, "doc-attachments-heading");
            sb.Append("      <div class=\"toc-extra\"><a href=\"#").Append(HtmlEncode(appendixId)).Append("\">附件目录</a></div>\n");
        }
        sb.Append("    </nav>\n  </div>\n</aside>\n");

        sb.Append("<main class=\"main\" id=\"main\">\n<div class=\"content\" id=\"content\" tabindex=\"-1\">\n");
        foreach (var ch in ctx.Selected)
        {
            sb.Append("<article class=\"chapter\" data-chapter=\"").Append(HtmlEncode(ch.Def.Id)).Append("\" data-chapter-number=\"")
                .Append(ch.Index.ToString(CultureInfo.InvariantCulture)).Append("\" aria-labelledby=\"").Append(HtmlEncode(ch.Def.Id)).Append("\">\n");
            sb.Append("  <header class=\"chapter-head\">\n");
            sb.Append("    <div class=\"chapter-kicker\"><span class=\"chapter-num num\">第 ")
                .Append(ch.Index.ToString(CultureInfo.InvariantCulture)).Append(" 章</span></div>\n");
            sb.Append("    <h1 id=\"").Append(HtmlEncode(ch.Def.Id)).Append("\">").Append(HtmlEncode(ch.Def.Title)).Append("</h1>\n");
            sb.Append("  </header>\n");
            if (!ch.HasFile || string.IsNullOrWhiteSpace(ch.Rewritten))
                sb.Append("  <p class=\"chapter-empty\">本章内容尚未编写。</p>\n");
            else
                sb.Append(WrapChapterParts(ch.Rewritten, ch.Def.Id)).Append("\n");
            sb.Append("</article>\n");
        }

        if (ctx.Attachments.Count > 0)
        {
            sb.Append("<section class=\"doc-attachments\" aria-labelledby=\"").Append(HtmlEncode(appendixId)).Append("\">\n");
            sb.Append("  <h2 id=\"").Append(HtmlEncode(appendixId)).Append("\">附件目录</h2>\n");
            sb.Append("  <ul class=\"attachments-list\">\n");
            foreach (var a in ctx.Attachments)
            {
                var href = ctx.Preview ? EscapeUrlPath(a.SourceRel) : EscapeUrlPath("attachments/" + a.OutName);
                sb.Append("    <li><a href=\"").Append(HtmlEncode(href)).Append("\">").Append(HtmlEncode(a.SourceRel)).Append("</a></li>\n");
            }
            sb.Append("  </ul>\n</section>\n");
        }

        sb.Append("</div>\n</main>\n</div>\n");
        sb.Append("<div class=\"search-nav\" id=\"search-nav\" role=\"status\" aria-live=\"polite\" hidden>\n");
        sb.Append("  <span class=\"search-nav-pos\" id=\"search-nav-pos\"></span>\n");
        sb.Append("  <button type=\"button\" id=\"hit-prev\">上一处</button>\n");
        sb.Append("  <button type=\"button\" id=\"hit-next\">下一处</button>\n");
        sb.Append("  <button type=\"button\" id=\"hit-clear\">清除搜索</button>\n");
        sb.Append("</div>\n");
        sb.Append("<button type=\"button\" class=\"back-bar\" id=\"back-bar\" hidden></button>\n");
        sb.Append("<div class=\"search-overlay\" id=\"search-overlay\" aria-hidden=\"true\"></div>\n");
        sb.Append("<noscript><div class=\"noscript-note\">启用 JavaScript 后可使用目录高亮、全文搜索、交叉引用返回与计算器重置。</div></noscript>\n");
        sb.Append("<script>\n").Append(readerJs).Append("\n</script>\n");
        sb.Append("</body>\n</html>\n");
        return sb.ToString();
    }

    private static string UniqueId(DocumentContext ctx, string seed)
    {
        var id = seed;
        var n = 2;
        while (ctx.GlobalIds.Contains(id)) id = seed + "-" + n++;
        return id;
    }

    private static string BuildConfigJson(DocumentContext ctx)
    {
        var sb = new StringBuilder();
        sb.Append("{\"id\":").Append(JsonString(ctx.Id));
        sb.Append(",\"title\":").Append(JsonString(ctx.Title));
        sb.Append(",\"theme\":").Append(JsonString(ctx.Theme));
        sb.Append(",\"excerpt\":").Append(ctx.Excerpt ? "true" : "false");
        sb.Append(",\"preview\":").Append(ctx.Preview ? "true" : "false");
        sb.Append(",\"params\":").Append(SerializeNode(ctx.Parameters));
        sb.Append(",\"chapters\":[");
        for (var i = 0; i < ctx.Selected.Count; i++)
        {
            if (i > 0) sb.Append(',');
            var ch = ctx.Selected[i];
            sb.Append("{\"id\":").Append(JsonString(ch.Def.Id))
                .Append(",\"number\":").Append(ch.Index.ToString(CultureInfo.InvariantCulture))
                .Append(",\"title\":").Append(JsonString(ch.Def.Title)).Append('}');
        }
        sb.Append("]}");
        return sb.ToString()
            .Replace("<", "\\u003c", StringComparison.Ordinal)
            .Replace(">", "\\u003e", StringComparison.Ordinal)
            .Replace("&", "\\u0026", StringComparison.Ordinal)
            .Replace("\u2028", "\\u2028", StringComparison.Ordinal)
            .Replace("\u2029", "\\u2029", StringComparison.Ordinal);
    }

    private static string JsonString(string value)
    {
        var sb = new StringBuilder(value.Length + 8);
        sb.Append('"');
        foreach (var c in value)
        {
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20 || c == '\u2028' || c == '\u2029') sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    else sb.Append(c);
                    break;
            }
        }
        sb.Append('"');
        return sb.ToString();
    }

    private static string SerializeNode(JsonNode? node)
    {
        switch (node)
        {
            case null: return "null";
            case JsonObject obj:
                var parts = new List<string>();
                foreach (var kv in obj) parts.Add(JsonString(kv.Key) + ":" + SerializeNode(kv.Value));
                return "{" + string.Join(",", parts) + "}";
            case JsonArray arr:
                var items = new List<string>();
                foreach (var item in arr) items.Add(SerializeNode(item));
                return "[" + string.Join(",", items) + "]";
            case JsonValue value:
                if (value.TryGetValue<JsonElement>(out var el)) return el.GetRawText();
                if (value.TryGetValue<string>(out var s)) return JsonString(s);
                if (value.TryGetValue<bool>(out var b)) return b ? "true" : "false";
                if (value.TryGetValue<decimal>(out var d)) return d.ToString(CultureInfo.InvariantCulture);
                if (value.TryGetValue<double>(out var dbl)) return dbl.ToString("R", CultureInfo.InvariantCulture);
                return value.ToJsonString();
            default: return "null";
        }
    }

    private static string HtmlEncode(string value) => WebUtility.HtmlEncode(value);

    private static string EscapeUrlPath(string path) =>
        string.Join("/", path.Split('/').Select(Uri.EscapeDataString));

    internal static string? TryNormalizeRelative(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var text = raw.Trim().Replace('\\', '/');
        if (text.StartsWith('/') || text.Contains(':') || text.Contains('\0')) return null;
        var parts = new List<string>();
        foreach (var part in text.Split('/'))
        {
            if (part.Length == 0 || part == ".") continue;
            if (part == ".." || part.Any(c => c < 0x20)) return null;
            parts.Add(part);
        }
        return parts.Count == 0 ? null : string.Join("/", parts);
    }

    private static string? GetAttr(string tag, string name)
    {
        var m = Regex.Match(tag, @"\s" + Regex.Escape(name) + @"\s*=\s*(?:""([^""]*)""|'([^']*)'|([^\s>]+))", RegexOptions.IgnoreCase);
        if (!m.Success) return null;
        if (m.Groups[1].Success) return m.Groups[1].Value;
        if (m.Groups[2].Success) return m.Groups[2].Value;
        return m.Groups[3].Value;
    }

    private static string SetAttr(string tag, string name, string value)
    {
        var encoded = HtmlEncode(value);
        var rx = new Regex(@"\s" + Regex.Escape(name) + @"\s*=\s*(?:""[^""]*""|'[^']*'|[^\s>]+)", RegexOptions.IgnoreCase);
        if (rx.IsMatch(tag)) return rx.Replace(tag, _ => " " + name + "=\"" + encoded + "\"", 1);
        var end = tag.EndsWith("/>", StringComparison.Ordinal) ? tag.Length - 2 : tag.Length - 1;
        if (end < 1) end = tag.Length;
        return tag.Insert(end, " " + name + "=\"" + encoded + "\"");
    }

    private static string RemoveAttr(string tag, string name) =>
        Regex.Replace(tag, @"\s+" + Regex.Escape(name) + @"(?:\s*=\s*(?:""[^""]*""|'[^']*'|[^\s>]+))?", "", RegexOptions.IgnoreCase);

    private static string AddClass(string tag, string cls)
    {
        var existing = GetAttr(tag, "class") ?? "";
        var tokens = existing.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (tokens.Contains(cls, StringComparer.Ordinal)) return tag;
        return SetAttr(tag, "class", tokens.Length == 0 ? cls : existing + " " + cls);
    }

    private static string PlainText(string html)
    {
        var withoutTags = Regex.Replace(html, "<[^>]*>", " ");
        var decoded = WebUtility.HtmlDecode(withoutTags);
        return Regex.Replace(decoded, @"\s+", " ").Trim();
    }

    private static readonly Regex IdAttrRx = new(@"\sid\s*=\s*(?:""([^""]*)""|'([^']*)'|([^\s>]+))", RegexOptions.IgnoreCase);
}
