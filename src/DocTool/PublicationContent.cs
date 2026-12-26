using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace DocTool;

public static partial class Publication
{
    private static readonly Regex CommentRx = new(@"<!--[\s\S]*?-->");
    private static readonly Regex ScriptBlockRx = new(@"<script\b[^>]*>[\s\S]*?</script\s*>", RegexOptions.IgnoreCase);
    private static readonly Regex ScriptSelfRx = new(@"<script\b[^>]*/\s*>", RegexOptions.IgnoreCase);
    private static readonly Regex TagRx = new(@"<[a-zA-Z!/][^>]*>");
    private static readonly Regex EventAttrRx = new(@"\s+on[a-z]+\s*=\s*(?:""[^""]*""|'[^']*'|[^\s>]+)", RegexOptions.IgnoreCase);
    private static readonly Regex JsUrlRx = new(@"(?<a>\b(?:href|src|action|formaction|poster)\s*=\s*)(?:""\s*javascript:[^""]*""|'\s*javascript:[^']*'|javascript:[^\s>]*)", RegexOptions.IgnoreCase);
    private static readonly Regex HeadingRx = new(@"<h([23])(\s[^>]*)?>(.*?)</h\1\s*>", RegexOptions.IgnoreCase | RegexOptions.Singleline);
    private static readonly Regex FigureRx = new(@"<figure(\s[^>]*)?>(.*?)</figure\s*>", RegexOptions.IgnoreCase | RegexOptions.Singleline);
    private static readonly Regex FigCaptionRx = new(@"<figcaption(\s[^>]*)?>(.*?)</figcaption\s*>", RegexOptions.IgnoreCase | RegexOptions.Singleline);
    private static readonly Regex TableRx = new(@"<table(\s[^>]*)?>(.*?)</table\s*>", RegexOptions.IgnoreCase | RegexOptions.Singleline);
    private static readonly Regex TableCaptionRx = new(@"<caption(\s[^>]*)?>(.*?)</caption\s*>", RegexOptions.IgnoreCase | RegexOptions.Singleline);
    private static readonly Regex AnchorRx = new(@"<a\b([^>]*)>(.*?)</a\s*>", RegexOptions.IgnoreCase | RegexOptions.Singleline);
    private static readonly Regex TokenRx = new(@"\{\{\s*([^{}]+?)\s*\}\}");
    private static readonly Regex H2OpenRx = new(@"<h2\b[^>]*>", RegexOptions.IgnoreCase);
    private static readonly Regex FormulaClassRx = new(@"^(?:.*\s)?formula(?:\s.*)?$", RegexOptions.IgnoreCase);
    private static readonly Regex NumericRefRx = new(@"^\d+(?:\.\d+)+$");
    private static readonly Regex ChapterRefRx = new(@"^(?:第\s*)?\d+(?:\s*章)?$");
    private static readonly Regex FigureRefRx = new(@"^图\s*\d+\s*-\s*\d+$");
    private static readonly Regex FigureNumRx = new(@"^\d+\s*-\s*\d+$");
    private static readonly Regex TableRefRx = new(@"^表\s*\d+\s*-\s*\d+$");
    private static readonly Regex FormulaRefRx = new(@"^式\s*\(\s*\d+\s*-\s*\d+\s*\)$");
    private static readonly Regex FormulaNumRx = new(@"^\(\s*\d+\s*-\s*\d+\s*\)$");
    private static readonly Regex NumberedHeadingRx = new(@"^(\s*)\d+(?:\.\d+)+[.、]?\s+");
    private static readonly Regex AnchorTagEndRx = new(@">");

    private static string CleanRaw(string html)
    {
        html = CommentRx.Replace(html, "");
        html = ScriptBlockRx.Replace(html, "");
        html = ScriptSelfRx.Replace(html, "");
        return TagRx.Replace(html, m =>
        {
            var tag = EventAttrRx.Replace(m.Value, "");
            tag = JsUrlRx.Replace(tag, mm => mm.Groups["a"].Value + "\"#\"");
            return tag;
        });
    }

    private static ChapterContent TransformChapter(string html, int chapterIndex, ChapterDef def, HashSet<string> globalIds, Dictionary<string, ObjectInfo> objects)
    {
        var content = new ChapterContent { Def = def, Index = chapterIndex, Html = html };
        var h2Count = 0;
        var h3Count = 0;

        content.Html = HeadingRx.Replace(content.Html, m =>
        {
            var level = m.Groups[1].Value == "2" ? 2 : 3;
            var attrs = m.Groups[2].Success ? m.Groups[2].Value : "";
            var inner = m.Groups[3].Value;
            var tag = "<h" + level.ToString(CultureInfo.InvariantCulture) + attrs + ">";
            var id = GetAttr(tag, "id");
            if (string.IsNullOrWhiteSpace(id))
                id = GenerateId(globalIds, "sec-" + def.Id + "-" + level.ToString(CultureInfo.InvariantCulture) + "-", 1);
            id = WebUtility.HtmlDecode(id).Trim();
            tag = SetAttr(tag, "id", id);

            var noNumber = (GetAttr(tag, "class") ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries)
                .Contains("no-number", StringComparer.Ordinal);
            if (noNumber)
            {
                var plainTitle = PlainText(inner);
                content.Sections.Add(new SectionInfo { Id = id, Level = level, Number = "", Title = plainTitle });
                objects[id] = new ObjectInfo
                {
                    Id = id, Kind = "section", ChapterId = def.Id, ChapterIndex = chapterIndex,
                    Number = "", Num = "", Title = plainTitle
                };
                return tag + inner + "</h" + level.ToString(CultureInfo.InvariantCulture) + ">";
            }

            string number;
            if (level == 2)
            {
                h2Count++;
                h3Count = 0;
                number = chapterIndex.ToString(CultureInfo.InvariantCulture) + "." + h2Count.ToString(CultureInfo.InvariantCulture);
            }
            else
            {
                h3Count++;
                number = chapterIndex.ToString(CultureInfo.InvariantCulture) + "."
                    + (h2Count == 0 ? "0" : h2Count.ToString(CultureInfo.InvariantCulture)) + "."
                    + h3Count.ToString(CultureInfo.InvariantCulture);
            }

            var title = PlainText(NumberedHeadingRx.Replace(inner, "$1"));
            inner = NumberedHeadingRx.Replace(inner.TrimStart(), "");
            var numberSpan = "<span class=\"sec-num num\">" + number + "</span> ";
            content.Sections.Add(new SectionInfo { Id = id, Level = level, Number = number, Title = title });
            objects[id] = new ObjectInfo
            {
                Id = id, Kind = "section", ChapterId = def.Id, ChapterIndex = chapterIndex,
                Number = number, Num = number, Title = title
            };
            return tag + numberSpan + inner + "</h" + level.ToString(CultureInfo.InvariantCulture) + ">";
        });

        var figureCount = 0;
        content.Html = FigureRx.Replace(content.Html, m =>
        {
            figureCount++;
            var attrs = m.Groups[1].Success ? m.Groups[1].Value : "";
            var inner = m.Groups[2].Value;
            var tag = "<figure" + attrs + ">";
            var id = GetAttr(tag, "id");
            if (string.IsNullOrWhiteSpace(id))
            {
                id = GenerateId(globalIds, "fig-" + def.Id + "-", figureCount);
                tag = SetAttr(tag, "id", id);
            }
            id = WebUtility.HtmlDecode(id).Trim();
            tag = AddClass(tag, "figure-block");
            var label = "图 " + chapterIndex.ToString(CultureInfo.InvariantCulture) + "-" + figureCount.ToString(CultureInfo.InvariantCulture);
            var caption = FigCaptionRx.Match(inner);
            string title;
            if (caption.Success)
            {
                var cAttrs = caption.Groups[1].Success ? caption.Groups[1].Value : "";
                var cInner = caption.Groups[2].Value;
                title = PlainText(cInner);
                var newCaption = "<figcaption" + cAttrs + "><span class=\"fig-num num\">" + label + "</span> "
                    + cInner.TrimStart() + "</figcaption>";
                inner = inner[..caption.Index] + newCaption + inner[(caption.Index + caption.Length)..];
            }
            else
            {
                title = "";
                inner = inner + "<figcaption class=\"fig-cap\"><span class=\"fig-num num\">" + label + "</span></figcaption>";
            }
            objects[id] = new ObjectInfo
            {
                Id = id, Kind = "figure", ChapterId = def.Id, ChapterIndex = chapterIndex,
                Number = label, Num = chapterIndex.ToString(CultureInfo.InvariantCulture) + "-" + figureCount.ToString(CultureInfo.InvariantCulture),
                Title = title
            };
            return tag + inner + "</figure>";
        });

        var tableCount = 0;
        content.Html = TableRx.Replace(content.Html, m =>
        {
            tableCount++;
            var attrs = m.Groups[1].Success ? m.Groups[1].Value : "";
            var inner = m.Groups[2].Value;
            var tag = "<table" + attrs + ">";
            var id = GetAttr(tag, "id");
            if (string.IsNullOrWhiteSpace(id))
            {
                id = GenerateId(globalIds, "tbl-" + def.Id + "-", tableCount);
                tag = SetAttr(tag, "id", id);
            }
            id = WebUtility.HtmlDecode(id).Trim();
            tag = AddClass(tag, "data-table");
            var label = "表 " + chapterIndex.ToString(CultureInfo.InvariantCulture) + "-" + tableCount.ToString(CultureInfo.InvariantCulture);
            var caption = TableCaptionRx.Match(inner);
            string title;
            if (caption.Success)
            {
                var cAttrs = caption.Groups[1].Success ? caption.Groups[1].Value : "";
                var cInner = caption.Groups[2].Value;
                title = PlainText(cInner);
                var newCaption = "<caption" + cAttrs + "><span class=\"tbl-num num\">" + label + "</span> "
                    + cInner.TrimStart() + "</caption>";
                inner = inner[..caption.Index] + newCaption + inner[(caption.Index + caption.Length)..];
            }
            else
            {
                title = "";
                inner = "<caption class=\"tbl-cap\"><span class=\"tbl-num num\">" + label + "</span></caption>" + inner;
            }
            objects[id] = new ObjectInfo
            {
                Id = id, Kind = "table", ChapterId = def.Id, ChapterIndex = chapterIndex,
                Number = label, Num = chapterIndex.ToString(CultureInfo.InvariantCulture) + "-" + tableCount.ToString(CultureInfo.InvariantCulture),
                Title = title
            };
            return tag + inner + "</table>";
        });

        content.Html = TransformFormulas(content.Html, chapterIndex, def, globalIds, objects);
        return content;
    }

    private static string TransformFormulas(string html, int chapterIndex, ChapterDef def, HashSet<string> globalIds, Dictionary<string, ObjectInfo> objects)
    {
        var openRx = new Regex(@"<div\b[^>]*>", RegexOptions.IgnoreCase);
        var closeRx = new Regex(@"<(/?)div\b[^>]*>", RegexOptions.IgnoreCase);
        var sb = new StringBuilder(html.Length + 64);
        var pos = 0;
        var count = 0;
        while (pos < html.Length)
        {
            var open = openRx.Match(html, pos);
            if (!open.Success)
            {
                sb.Append(html, pos, html.Length - pos);
                break;
            }
            sb.Append(html, pos, open.Index - pos);
            var openTag = open.Value;
            var cls = GetAttr(openTag, "class")?.Trim() ?? "";
            if (cls.Length == 0 || !FormulaClassRx.IsMatch(cls))
            {
                sb.Append(openTag);
                pos = open.Index + open.Length;
                continue;
            }

            var tagEnd = open.Index + open.Length;
            var depth = 1;
            var scan = closeRx.Match(html, tagEnd);
            var closeStart = -1;
            var closeEnd = -1;
            while (scan.Success)
            {
                if (scan.Groups[1].Value == "/")
                {
                    depth--;
                    if (depth == 0) { closeStart = scan.Index; closeEnd = scan.Index + scan.Length; break; }
                }
                else depth++;
                scan = scan.NextMatch();
            }
            if (closeStart < 0)
            {
                sb.Append(openTag);
                pos = tagEnd;
                continue;
            }

            count++;
            var id = GetAttr(openTag, "id");
            if (string.IsNullOrWhiteSpace(id))
            {
                id = GenerateId(globalIds, "formula-" + def.Id + "-", count);
                openTag = SetAttr(openTag, "id", id);
            }
            id = WebUtility.HtmlDecode(id).Trim();
            openTag = AddClass(openTag, "formula-block");
            var inner = html.Substring(tagEnd, closeStart - tagEnd);
            var label = "(" + chapterIndex.ToString(CultureInfo.InvariantCulture) + "-" + count.ToString(CultureInfo.InvariantCulture) + ")";
            var title = PlainText(inner);
            if (title.Length > 80) title = title[..80] + "…";
            objects[id] = new ObjectInfo
            {
                Id = id, Kind = "formula", ChapterId = def.Id, ChapterIndex = chapterIndex,
                Number = "式 " + label, Num = label, Title = title
            };
            sb.Append(openTag).Append(inner).Append("<span class=\"formula-num num\">").Append(label).Append("</span>").Append("</div>");
            pos = closeEnd;
        }
        return sb.ToString();
    }

    private static string GenerateId(HashSet<string> globalIds, string prefix, int start)
    {
        var n = start;
        var id = prefix + n.ToString(CultureInfo.InvariantCulture);
        while (!globalIds.Add(id))
            id = prefix + (++n).ToString(CultureInfo.InvariantCulture);
        return id;
    }

    private static string WrapChapterParts(string html, string chapterId)
    {
        var matches = H2OpenRx.Matches(html);
        var sb = new StringBuilder(html.Length + 160);
        if (matches.Count == 0)
        {
            if (!string.IsNullOrWhiteSpace(html)) sb.Append(WrapPart(chapterId, html));
            return sb.ToString();
        }
        var pos = 0;
        for (var i = 0; i < matches.Count; i++)
        {
            var match = matches[i];
            if (match.Index > pos)
            {
                var intro = html[pos..match.Index];
                if (!string.IsNullOrWhiteSpace(intro)) sb.Append(WrapPart(chapterId, intro));
            }
            var end = i + 1 < matches.Count ? matches[i + 1].Index : html.Length;
            var scope = GetAttr(match.Value, "id");
            if (string.IsNullOrWhiteSpace(scope)) scope = chapterId;
            sb.Append(WrapPart(scope, html[match.Index..end]));
            pos = end;
        }
        return sb.ToString();
    }

    private static string WrapPart(string scope, string content) =>
        "<section class=\"chapter-part\" data-scope=\"" + HtmlEncode(scope) + "\">\n" + content + "\n</section>";

    private static string RewriteLinks(string html, DocumentContext ctx)
    {
        return AnchorRx.Replace(html, m =>
        {
            var attrs = m.Groups[1].Value;
            var inner = m.Groups[2].Value;
            var openTag = "<a" + attrs + ">";
            var hrefRaw = GetAttr(openTag, "href");
            if (hrefRaw == null) return m.Value;
            var href = WebUtility.HtmlDecode(hrefRaw).Trim();
            if (href.Length == 0) return m.Value;

            if (href.StartsWith('#'))
            {
                var id = DecodeFragment(href[1..]);
                if (id.Length == 0) return m.Value;
                var isObject = ctx.Objects.TryGetValue(id, out var obj);
                string? owner = null;
                var exists = (isObject && obj != null) || ctx.IdChapters.TryGetValue(id, out owner);
                var included = isObject && obj != null
                    ? ctx.SelectedIds.Contains(obj.ChapterId)
                    : exists && owner != null && ctx.SelectedIds.Contains(owner);
                inner = AdjustAnchorText(inner, obj, isObject && obj != null, GetAttr(openTag, "data-ref"));
                openTag = RemoveAttr(openTag, "data-ref");
                if (!included)
                {
                    var why = exists ? "本节选版未包含此内容" : "未找到引用目标";
                    return "<span class=\"xref xref-missing\" data-target=\"" + HtmlEncode(id) + "\" title=\"" + why + "\">"
                        + HtmlEncode(PlainText(inner)) + "</span>";
                }
                return AddClass(openTag, "xref") + inner + "</a>";
            }

            if (href.StartsWith("javascript:", StringComparison.OrdinalIgnoreCase))
                return "<span class=\"xref\">" + inner + "</span>";

            if (Regex.IsMatch(href, @"^[a-zA-Z][a-zA-Z0-9+.-]*:") || href.StartsWith("//", StringComparison.Ordinal))
            {
                if (href.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                    href.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                    href.StartsWith("//", StringComparison.Ordinal))
                {
                    openTag = SetAttr(openTag, "target", "_blank");
                    openTag = SetAttr(openTag, "rel", "noopener noreferrer");
                    openTag = AddClass(openTag, "external-link");
                }
                else if (href.StartsWith("file:", StringComparison.OrdinalIgnoreCase))
                {
                    return "<span class=\"xref xref-missing\" data-target=\"" + HtmlEncode(href) + "\" title=\"本地文件路径不会随交付分发\">"
                        + HtmlEncode(PlainText(inner)) + "</span>";
                }
                return openTag + inner + "</a>";
            }

            var path = href;
            var suffix = "";
            var cut = path.IndexOfAny(['?', '#']);
            if (cut >= 0) { suffix = path[cut..]; path = path[..cut]; }
            var rel = TryNormalizeRelative(path);
            if (rel != null && rel.StartsWith("sources/", StringComparison.Ordinal))
            {
                if (!ctx.AttachmentMap.TryGetValue(rel, out var outName))
                    return "<span class=\"xref xref-missing\" data-target=\"" + HtmlEncode(rel) + "\" title=\"附件未随本次交付分发\">"
                        + HtmlEncode(PlainText(inner)) + "</span>";
                var target = ctx.Preview ? "sources/" + rel["sources/".Length..] : "attachments/" + outName;
                openTag = SetAttr(openTag, "href", EscapeUrlPath(target) + suffix);
                return AddClass(openTag, "attachment-link") + inner + "</a>";
            }
            return openTag + inner + "</a>";
        });
    }

    private static string DecodeFragment(string value)
    {
        try { return Uri.UnescapeDataString(value).Trim(); }
        catch (UriFormatException) { return value.Trim(); }
    }

    private static readonly Regex MissingRefSpanRx = new(
        @"<span\b[^>]*\bclass=""[^""]*\bxref-missing\b[^""]*""[^>]*\bdata-target=""([^""]*)""[^>]*>(.*?)</span\s*>",
        RegexOptions.IgnoreCase | RegexOptions.Singleline);

    // 节选的替代文本只作用于本次构建；源章节与旧成品保持不变。
    private static void ApplyExcerptReplacements(Workspace w, DocumentContext ctx)
    {
        var excerpt = w.Read("reviews/excerpt.json");
        if (excerpt.Count == 0) return;
        if (excerpt["chapters"] is not JsonArray chapterArray) return;
        var listed = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in chapterArray)
            if (item is JsonValue && item.GetValueKind() == System.Text.Json.JsonValueKind.String)
                listed.Add(item.GetValue<string>().Trim());
        if (!listed.SetEquals(ctx.SelectedIds)) return;
        if (excerpt["replacements"] is not JsonObject replacements) return;
        var map = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var pair in replacements)
            if (pair.Value is JsonValue value && value.GetValueKind() == System.Text.Json.JsonValueKind.String)
                map[pair.Key] = value.GetValue<string>();
        if (map.Count == 0) return;

        foreach (var chapter in ctx.Selected)
        {
            chapter.Rewritten = MissingRefSpanRx.Replace(chapter.Rewritten, m =>
            {
                var target = WebUtility.HtmlDecode(m.Groups[1].Value);
                if (!map.TryGetValue(target, out var replacement)) return m.Value;
                return "<span class=\"xref-replaced\">" + HtmlEncode(replacement) + "</span>";
            });
        }
    }

    private static List<string> FindUnresolvedReferences(DocumentContext ctx)
    {
        var lines = new List<string>();
        foreach (var chapter in ctx.Selected)
        {
            foreach (Match m in MissingRefSpanRx.Matches(chapter.Rewritten))
            {
                var target = WebUtility.HtmlDecode(m.Groups[1].Value);
                var original = PlainText(m.Groups[2].Value);
                lines.Add("章节 " + chapter.Def.Id + "：目标 " + target + "（原文：" + (original.Length > 0 ? original : "（无文字）") + "）");
            }
        }
        return lines;
    }

    private static string AdjustAnchorText(string inner, ObjectInfo? obj, bool exists, string? dataRef)
    {
        if (!exists || obj == null) return inner;
        var key = (dataRef ?? "").Trim().ToLowerInvariant();
        if (key.Length > 0)
        {
            var text = key switch
            {
                "num" or "number" => obj.Num,
                "label" or "full" => obj.Number,
                "title" => obj.Title,
                "num-title" => (obj.Num + " " + obj.Title).Trim(),
                "label-title" => (obj.Number + " " + obj.Title).Trim(),
                _ => null
            };
            return text == null ? inner : HtmlEncode(text);
        }
        var plain = PlainText(inner);
        if (plain.Length == 0)
        {
            if (Regex.IsMatch(inner, "<[^>]+>")) return inner;
            return HtmlEncode(obj.Number);
        }
        var updated = AutoRefText(plain, obj);
        return updated == null ? inner : HtmlEncode(updated);
    }

    private static string? AutoRefText(string plain, ObjectInfo obj)
    {
        switch (obj.Kind)
        {
            case "section":
                return NumericRefRx.IsMatch(plain) ? obj.Number : null;
            case "chapter":
                if (!ChapterRefRx.IsMatch(plain)) return null;
                return plain.Contains('章') || plain.Contains('第') ? obj.Number : obj.Num;
            case "figure":
                if (FigureRefRx.IsMatch(plain)) return obj.Number;
                if (FigureNumRx.IsMatch(plain)) return obj.Num;
                return null;
            case "table":
                if (TableRefRx.IsMatch(plain)) return obj.Number;
                if (FigureNumRx.IsMatch(plain)) return obj.Num;
                return null;
            case "formula":
                if (FormulaRefRx.IsMatch(plain)) return obj.Number;
                if (FormulaNumRx.IsMatch(plain)) return obj.Num;
                if (FigureNumRx.IsMatch(plain)) return obj.Num;
                return null;
            default:
                return null;
        }
    }

    private static string ReplaceTokens(string html, DocumentContext ctx) => TokenRx.Replace(html, m => ExpandToken(m.Groups[1].Value.Trim(), m.Value, ctx));

    private static string ExpandToken(string token, string original, DocumentContext ctx)
    {
        var colon = token.IndexOf(':');
        if (colon > 0)
        {
            var kind = token[..colon].Trim().ToLowerInvariant();
            if (kind is "ref" or "refnum" or "reflabel" or "reftitle")
            {
                var id = token[(colon + 1)..].Trim();
                var isObject = ctx.Objects.TryGetValue(id, out var obj);
                string? owner = null;
                var exists = (isObject && obj != null) || ctx.IdChapters.TryGetValue(id, out owner);
                var included = isObject && obj != null
                    ? ctx.SelectedIds.Contains(obj.ChapterId)
                    : exists && owner != null && ctx.SelectedIds.Contains(owner);
                string text;
                if (isObject && obj != null)
                {
                    text = kind switch
                    {
                        "refnum" => obj.Num,
                        "reftitle" => obj.Title,
                        _ => obj.Number
                    };
                    if (text.Length == 0) text = obj.Title;
                }
                else
                {
                    text = exists ? id : "（未收录引用）";
                }
                if (text.Length == 0) text = "（未收录引用）";
                if (!included)
                    return "<span class=\"xref xref-missing\" data-target=\"" + HtmlEncode(id) + "\" title=\""
                        + (exists ? "本节选版未包含此内容" : "未找到引用目标") + "\">" + HtmlEncode(text) + "</span>";
                return "<a class=\"xref\" href=\"#" + HtmlEncode(id) + "\">" + HtmlEncode(text) + "</a>";
            }
        }

        var name = token;
        var field = "";
        var dot = token.LastIndexOf('.');
        if (dot > 0)
        {
            var candidate = token[(dot + 1)..].Trim().ToLowerInvariant();
            if (candidate is "value" or "unit")
            {
                name = token[..dot].Trim();
                field = candidate;
            }
        }
        if (!TryParameter(ctx.Parameters, name, out var value, out var unit)) return original;
        var textValue = field switch
        {
            "value" => value,
            "unit" => unit,
            _ => (value + (unit.Length > 0 ? " " + unit : "")).Trim()
        };
        return HtmlEncode(textValue);
    }

    private static bool TryParameter(JsonObject parameters, string name, out string value, out string unit)
    {
        value = "";
        unit = "";
        if (parameters[name] is not JsonNode node) return false;
        if (node is JsonObject obj)
        {
            unit = obj["unit"] is JsonValue uv && uv.GetValueKind() == JsonValueKind.String ? uv.GetValue<string>().Trim() : "";
            if (obj["value"] is not JsonNode v) return false;
            value = FormatScalar(v);
            return true;
        }
        value = FormatScalar(node);
        return true;
    }

    private static string FormatScalar(JsonNode? node)
    {
        if (node is not JsonValue value) return "";
        switch (value.GetValueKind())
        {
            case JsonValueKind.String:
                return value.GetValue<string>();
            case JsonValueKind.Number:
                if (value.TryGetValue<decimal>(out var dec))
                    return dec.ToString("0.############################", CultureInfo.InvariantCulture);
                if (value.TryGetValue<double>(out var dbl))
                    return dbl.ToString("R", CultureInfo.InvariantCulture);
                return value.ToJsonString();
            case JsonValueKind.True: return "true";
            case JsonValueKind.False: return "false";
            case JsonValueKind.Null: return "";
            default: return value.ToJsonString();
        }
    }
}
