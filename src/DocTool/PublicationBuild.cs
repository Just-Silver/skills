using System.Globalization;
using System.IO.Compression;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace DocTool;

public static partial class Publication
{
    private static readonly Regex LocalAttrRx = new(@"\b(?:src|href|poster)\s*=\s*(?:""([^""]*)""|'([^']*)')", RegexOptions.IgnoreCase);
    private static readonly Regex CssUrlRx = new(@"url\(\s*['""]?([^'"")]+)['""]?\s*\)|@import\s+(?:url\(\s*)?['""]([^'""]+)['""]", RegexOptions.IgnoreCase);

    private static string Publish(Workspace w, DocumentContext ctx, bool zip)
    {
        var reports = ValidateSourceFiles(w, ctx);
        if (reports.Count > 0) throw new InvalidDataException(string.Join("\n", reports));
        var unresolved = FindUnresolvedReferences(ctx);
        if (unresolved.Count > 0)
        {
            var hint = ctx.Excerpt
                ? "请补入被引用章节、改写源引用，或在 reviews/excerpt.json 中按匹配的 chapters 为这些目标填写已确认的替代文本后重新构建。"
                : "请修正章节中的引用目标，或检查附件是否列入 document.json 的 attachments。";
            throw new InvalidDataException("构建检查未通过：以下交叉引用没有可交付的目标：\n  " + string.Join("\n  ", unresolved) + "\n" + hint);
        }

        var releases = Workspace.SafeChild(w.BaseDir, "releases/" + ctx.Id);
        Directory.CreateDirectory(releases);
        var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
        var name = stamp;
        var suffix = 2;
        while (Directory.Exists(Path.Combine(releases, name)) || File.Exists(Path.Combine(releases, name + ".zip")))
            name = stamp + "-" + (suffix++).ToString(CultureInfo.InvariantCulture);

        var staging = Path.Combine(releases, ".building-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        string? tempZip = null;
        var moved = false;
        try
        {
            var manifest = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "index.html" };
            foreach (var rel in ctx.AssetFiles)
            {
                var source = ResolveSource(w, rel);
                var dest = SafeDestination(staging, rel);
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                File.Copy(source, dest, overwrite: true);
                manifest.Add(rel);
            }
            foreach (var attachment in ctx.Attachments)
            {
                var source = ResolveSource(w, attachment.SourceRel);
                var rel = "attachments/" + attachment.OutName;
                var dest = SafeDestination(staging, rel);
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                File.Copy(source, dest, overwrite: true);
                manifest.Add(rel);
            }

            var problems = ValidateOutput(ctx, staging, manifest);
            if (problems.Count > 0) throw new InvalidDataException("构建检查未通过：\n" + string.Join("\n", problems));

            File.WriteAllText(Path.Combine(staging, "index.html"), ctx.Html, new UTF8Encoding(false));

            if (zip)
            {
                tempZip = Path.Combine(releases, ".building-" + Guid.NewGuid().ToString("N") + ".zip");
                ZipFile.CreateFromDirectory(staging, tempZip, CompressionLevel.Optimal, includeBaseDirectory: false, Encoding.UTF8);
            }

            var finalDir = Path.Combine(releases, name);
            Directory.Move(staging, finalDir);
            moved = true;
            if (zip)
            {
                var zipPath = Path.Combine(releases, name + ".zip");
                try { File.Move(tempZip!, zipPath); tempZip = null; }
                catch
                {
                    try { Directory.Delete(finalDir, true); } catch { }
                    throw;
                }
            }
            return finalDir;
        }
        finally
        {
            if (!moved && Directory.Exists(staging))
            {
                try { Directory.Delete(staging, true); } catch { }
            }
            if (tempZip != null && File.Exists(tempZip))
            {
                try { File.Delete(tempZip); } catch { }
            }
        }
    }

    private static List<string> ValidateSourceFiles(Workspace w, DocumentContext ctx)
    {
        var errors = new List<string>();
        foreach (var rel in ctx.AssetFiles)
        {
            try { ResolveSource(w, rel); }
            catch (Exception ex) when (ex is FileNotFoundException or InvalidDataException) { errors.Add(ex.Message); }
        }
        foreach (var attachment in ctx.Attachments)
        {
            try { ResolveSource(w, attachment.SourceRel); }
            catch (Exception ex) when (ex is FileNotFoundException or InvalidDataException) { errors.Add(ex.Message); }
        }
        return errors;
    }

    private static string ResolveSource(Workspace w, string relative)
    {
        var path = w.FilePath(relative);
        var full = Path.GetFullPath(path);
        var root = relative.StartsWith("shared/", StringComparison.Ordinal)
            ? Path.GetFullPath(Path.Combine(w.BaseDir, "shared"))
            : Path.GetFullPath(w.Dir);
        var prefix = root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        if (!full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("路径越界：" + relative);
        if (!File.Exists(full)) throw new FileNotFoundException("缺少文件：" + relative);
        return full;
    }

    private static string SafeDestination(string root, string relative)
    {
        var rootFull = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var path = rootFull;
        foreach (var part in relative.Split('/'))
        {
            if (part.Length == 0 || part is "." or "..") throw new InvalidDataException("输出路径无效：" + relative);
            path = Path.Combine(path, part);
        }
        var full = Path.GetFullPath(path);
        if (!full.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("输出路径越界：" + relative);
        return full;
    }

    private static List<string> ValidateOutput(DocumentContext ctx, string staging, HashSet<string> manifest)
    {
        var missing = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var chapter in ctx.Selected)
        {
            foreach (Match m in LocalAttrRx.Matches(chapter.Rewritten))
            {
                var raw = WebUtility.HtmlDecode(m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value).Trim();
                if (raw.Length == 0 || raw.StartsWith('#') || raw.StartsWith("//", StringComparison.Ordinal)) continue;
                if (Regex.IsMatch(raw, @"^(?:https?|mailto|tel|data|blob):", RegexOptions.IgnoreCase)) continue;
                var probe = raw;
                var cut = probe.IndexOfAny(['?', '#']);
                if (cut >= 0) probe = probe[..cut];
                var rel = TryNormalizeRelative(probe);
                if (rel == null || !manifest.Contains(rel)) missing.Add(raw);
            }
        }
        foreach (var rel in ctx.AssetFiles)
        {
            if (!rel.EndsWith(".css", StringComparison.OrdinalIgnoreCase)) continue;
            var path = SafeDestination(staging, rel);
            if (!File.Exists(path)) continue;
            var css = File.ReadAllText(path);
            var cssDir = rel.Contains('/') ? rel[..rel.LastIndexOf('/')] : "";
            foreach (Match m in CssUrlRx.Matches(css))
            {
                var raw = (m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value).Trim();
                if (raw.Length == 0 || raw.StartsWith('#') || raw.StartsWith("//", StringComparison.Ordinal) ||
                    Regex.IsMatch(raw, @"^(?:https?|data|blob|about):", RegexOptions.IgnoreCase)) continue;
                var probe = raw;
                var cut = probe.IndexOfAny(['?', '#']);
                if (cut >= 0) probe = probe[..cut];
                probe = probe.Replace('\\', '/');
                if (probe.StartsWith('/')) { missing.Add(rel + " → " + raw); continue; }
                var segments = new List<string>();
                if (cssDir.Length > 0) segments.AddRange(cssDir.Split('/'));
                var ok = true;
                foreach (var part in probe.Split('/'))
                {
                    if (part.Length == 0 || part == ".") continue;
                    if (part == "..") { if (segments.Count == 0) { ok = false; break; } segments.RemoveAt(segments.Count - 1); }
                    else segments.Add(part);
                }
                var target = ok && segments.Count > 0 ? string.Join("/", segments) : null;
                if (target == null || !manifest.Contains(target)) missing.Add(rel + " → " + raw);
            }
        }
        return missing.Count == 0
            ? new List<string>()
            : new List<string> { "缺失或未列入交付清单的本地资源：\n  " + string.Join("\n  ", missing) };
    }
}
