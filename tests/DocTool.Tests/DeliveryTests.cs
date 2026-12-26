using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Xunit;

namespace DocTool.Tests;

public class DeliveryTests
{
    private const string ForceHtml = "<h2 id=\"theory\">理论推力</h2><p>正文</p>";

    private static string Sha256(string path) => Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path)));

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
    public async Task Build_zip_creates_folder_and_zip_under_releases_manual_without_overwriting_old_release()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[]
        {
            ("intro", "概述", "<h2 id=\"overview\">总览</h2><p>概述内容。</p>"),
            ("force", "推力", "<h2 id=\"theory\">理论推力</h2><p>第一版内容 FIRST-VERSION</p>"),
        });
        var chaptersDir = Path.Combine(project.DocDir("manual"), "chapters");

        var beforeFirst = Delivery.SnapshotReleases(project);
        var firstBuild = await Delivery.BuildAsync(project, "manual", "--zip");
        Assert.True(!firstBuild.TimedOut && firstBuild.ExitCode == 0, "首次 build --zip 失败：" + Tool.Describe(firstBuild));
        var first = Delivery.FindNewRelease(project, beforeFirst, "manual");

        var firstHtml = File.ReadAllText(first.IndexHtmlPath, Encoding.UTF8);
        var firstText = Delivery.HtmlToText(firstHtml);
        Assert.Contains("手册", firstText);
        Assert.Contains("概述", firstText);
        Assert.Contains("推力", firstText);
        Assert.Contains("FIRST-VERSION", firstHtml);
        Assert.DoesNotContain("{{", firstHtml);
        Delivery.AssertOfflinePackage(first.FolderPath, firstHtml);
        Delivery.AssertNoInternalReviewFiles(first.FolderPath);
        var zipIndex = Delivery.ReadZipEntryBytesAsText(first.ZipPath, "index.html");
        Assert.Contains("FIRST-VERSION", zipIndex);

        project.WriteDocText("manual", "chapters/force.html", "<h2 id=\"theory\">理论推力</h2><p>第二版内容 SECOND-VERSION</p>");
        var sourceHashAfterEdit = Sha256(Path.Combine(chaptersDir, "force.html"));
        var documentHashAfterEdit = Sha256(Path.Combine(project.DocDir("manual"), "document.json"));

        var beforeSecond = Delivery.SnapshotReleases(project);
        var secondBuild = await Delivery.BuildAsync(project, "manual", "--zip");
        Assert.True(!secondBuild.TimedOut && secondBuild.ExitCode == 0, "第二次 build --zip 失败：" + Tool.Describe(secondBuild));
        var second = Delivery.FindNewRelease(project, beforeSecond, "manual");

        Assert.NotEqual(first.FolderPath, second.FolderPath);
        Assert.NotEqual(first.ZipPath, second.ZipPath);
        var afterSecond = Delivery.SnapshotReleases(project);
        foreach (var (rel, hash) in beforeSecond)
        {
            Assert.True(afterSecond.ContainsKey(rel), $"第二次构建删除了旧成品文件：{rel}");
            Assert.Equal(hash, afterSecond[rel]);
        }

        Assert.Contains("FIRST-VERSION", File.ReadAllText(first.IndexHtmlPath, Encoding.UTF8));
        Assert.DoesNotContain("SECOND-VERSION", File.ReadAllText(first.IndexHtmlPath, Encoding.UTF8));
        Assert.Contains("FIRST-VERSION", Delivery.ReadZipEntryBytesAsText(first.ZipPath, "index.html"));
        Assert.Contains("SECOND-VERSION", File.ReadAllText(second.IndexHtmlPath, Encoding.UTF8));
        Assert.Contains("SECOND-VERSION", Delivery.ReadZipEntryBytesAsText(second.ZipPath, "index.html"));

        Assert.Equal(sourceHashAfterEdit, Sha256(Path.Combine(chaptersDir, "force.html")));
        Assert.Equal(documentHashAfterEdit, Sha256(Path.Combine(project.DocDir("manual"), "document.json")));
    }

    [Fact]
    public async Task Excerpt_build_keeps_original_chapter_numbers_marks_excerpt_and_stays_offline()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[]
        {
            ("intro", "概述", "<h2 id=\"overview\">总览</h2><p>概述内容。</p>"),
            ("force", "推力", "<h2 id=\"theory\">理论推力</h2><p>推力内容。</p>"),
            ("install", "安装", "<h2 id=\"steps\">安装步骤</h2><p>安装内容。</p>"),
        });
        var documentPath = Path.Combine(project.DocDir("manual"), "document.json");
        var documentHash = Sha256(documentPath);
        var forceHash = Sha256(Path.Combine(project.DocDir("manual"), "chapters", "force.html"));

        var before = Delivery.SnapshotReleases(project);
        var build = await Delivery.BuildAsync(project, "manual", "--zip", "--chapters", "force,install");
        Assert.True(!build.TimedOut && build.ExitCode == 0, "节选 build --zip 失败：" + Tool.Describe(build));
        var release = Delivery.FindNewRelease(project, before, "manual");

        var html = File.ReadAllText(release.IndexHtmlPath, Encoding.UTF8);
        var text = Delivery.HtmlToText(html);
        Assert.Contains("节选", text);
        Assert.Contains("推力", text);
        Assert.Contains("安装", text);
        Assert.DoesNotContain("概述", text);

        Assert.Matches(new Regex(@"(?:第\s*)?2\s*(?:章|[\.、])?\s*推力"), text);
        Assert.Matches(new Regex(@"(?:第\s*)?3\s*(?:章|[\.、])?\s*安装"), text);
        Assert.DoesNotMatch(new Regex(@"(?:第\s*)?1\s*(?:章|[\.、])?\s*推力"), text);
        Assert.DoesNotMatch(new Regex(@"(?:第\s*)?2\s*(?:章|[\.、])?\s*安装"), text);

        Delivery.AssertOfflinePackage(release.FolderPath, html);
        Delivery.AssertNoInternalReviewFiles(release.FolderPath);
        Assert.Contains("节选", Delivery.ReadZipEntryBytesAsText(release.ZipPath, "index.html"));

        Assert.Equal(documentHash, Sha256(documentPath));
        Assert.Equal(forceHash, Sha256(Path.Combine(project.DocDir("manual"), "chapters", "force.html")));
    }

    [Fact]
    public async Task Delivery_includes_listed_assets_and_only_authorized_attachments()
    {
        using var project = new TempProject();
        await project.SetupDocAsync(
            "manual",
            "手册",
            new[]
            {
                ("force", "推力", "<h2 id=\"theory\">理论推力</h2><p>附件：<a href=\"sources/guide.txt\">下载说明书</a></p>"),
            },
            attachments: new[] { "sources/guide.txt" },
            assets: new[] { "assets/theme.css" });
        project.WriteDocText("manual", "sources/guide.txt", "GUIDE-ATTACHMENT-CONTENT-001");
        project.WriteDocText("manual", "sources/secret.txt", "UNAUTHORIZED-SOURCE-SECRET-999");
        project.WriteDocText("manual", "assets/theme.css", "body { color: #123456; } /* THEME-ASSET-MARKER */");
        project.WriteDocText("manual", "assets/unused.css", "body { color: #654321; } /* UNUSED-ASSET-SECRET */");

        var before = Delivery.SnapshotReleases(project);
        var build = await Delivery.BuildAsync(project, "manual", "--zip");
        Assert.True(!build.TimedOut && build.ExitCode == 0, "build --zip 失败：" + Tool.Describe(build));
        var release = Delivery.FindNewRelease(project, before, "manual");

        var html = File.ReadAllText(release.IndexHtmlPath, Encoding.UTF8);
        Delivery.AssertOfflinePackage(release.FolderPath, html);
        Delivery.AssertNoInternalReviewFiles(release.FolderPath);

        Assert.Contains("guide.txt", html);
        Assert.True(FolderContainsText(release.FolderPath, "GUIDE-ATTACHMENT-CONTENT-001"), "交付文件夹应包含已授权附件");
        Assert.True(FolderContainsText(release.FolderPath, "THEME-ASSET-MARKER"), "交付文件夹应包含 assets 中列出的资源");
        Assert.False(FolderContainsText(release.FolderPath, "UNAUTHORIZED-SOURCE-SECRET-999"), "未授权 sources 文件不应进入交付");
        Assert.False(FolderContainsText(release.FolderPath, "UNUSED-ASSET-SECRET"), "未列入 assets 的资源不应进入交付");
        Assert.DoesNotContain(Directory.EnumerateFiles(release.FolderPath, "*", SearchOption.AllDirectories),
            f => Path.GetFileName(f).Equals("secret.txt", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(Directory.EnumerateFiles(release.FolderPath, "*", SearchOption.AllDirectories),
            f => Path.GetFileName(f).Equals("unused.css", StringComparison.OrdinalIgnoreCase));

        var zipEntries = Delivery.ZipEntryNames(release.ZipPath);
        Assert.Contains(zipEntries, e => e.EndsWith("guide.txt", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(zipEntries, e => e.EndsWith("theme.css", StringComparison.OrdinalIgnoreCase) || e.EndsWith("index.html", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(zipEntries, e => e.Contains("secret.txt", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(zipEntries, e => e.Contains("unused.css", StringComparison.OrdinalIgnoreCase));
        Assert.Contains("GUIDE-ATTACHMENT-CONTENT-001", Delivery.ReadZipEntryBytesAsText(release.ZipPath, "guide.txt"));
        Assert.Contains("THEME-ASSET-MARKER", Delivery.ReadZipEntryBytesAsText(release.ZipPath, "index.html") +
                                            string.Join("\n", zipEntries.Where(e => e.EndsWith(".css", StringComparison.OrdinalIgnoreCase))
                                                .Select(e => Delivery.ReadZipEntryBytesAsText(release.ZipPath, e))));
    }
}
