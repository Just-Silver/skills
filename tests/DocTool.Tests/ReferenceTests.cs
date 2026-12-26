using System.Text;
using System.Text.RegularExpressions;
using Xunit;

namespace DocTool.Tests;

public class ReferenceTests
{
    [Fact]
    public async Task Generated_heading_ids_are_emitted_and_plain_id_targets_work_as_anchors()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[]
        {
            ("intro", "概述",
                "<h2>无编号标题</h2><h3>嵌套小节</h3>" +
                "<p><a href=\"#custom\">参见说明</a></p><div id=\"custom\">自定义目标</div>"),
        });

        var before = Delivery.SnapshotReleases(project);
        var build = await Delivery.BuildAsync(project, "manual", "--zip");
        Assert.True(!build.TimedOut && build.ExitCode == 0, "build 失败：" + Tool.Describe(build));
        var release = Delivery.FindNewRelease(project, before, "manual");
        var html = File.ReadAllText(release.IndexHtmlPath, Encoding.UTF8);

        var h2 = Regex.Match(html, "<h2 id=\"([^\"]+)\"><span class=\"sec-num num\">1\\.1</span>");
        var h3 = Regex.Match(html, "<h3 id=\"([^\"]+)\"><span class=\"sec-num num\">1\\.1\\.1</span>");
        Assert.True(h2.Success, "缺少 id 的 h2 应生成并输出 id");
        Assert.True(h3.Success, "缺少 id 的 h3 应生成并输出 id");
        Assert.Contains($"href=\"#{h2.Groups[1].Value}\"", html);
        Assert.Contains($"href=\"#{h3.Groups[1].Value}\"", html);

        Assert.Contains("<div id=\"custom\">自定义目标</div>", html);
        Assert.Contains("href=\"#custom\"", html);
        Assert.DoesNotContain("class=\"xref xref-missing\"", html);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData(",")]
    [InlineData("intro,,force")]
    [InlineData("intro, ")]
    public async Task Chapter_selection_with_empty_or_blank_items_is_rejected(string chapters)
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[]
        {
            ("intro", "概述", "<h2 id=\"overview\">总览</h2><p>概述。</p>"),
            ("force", "推力", "<h2 id=\"theory\">理论推力</h2><p>推力。</p>"),
        });

        var build = await Delivery.BuildAsync(project, "manual", "--chapters", chapters);
        Assert.True(build.ExitCode != 0 && !build.TimedOut, "空或含空白项的章节参数必须拒绝：" + Tool.Describe(build));
        Assert.Contains("章节", build.StdErr);
    }

    [Fact]
    public async Task Build_rejects_document_without_chapters()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "空文档", Array.Empty<(string Id, string Title, string Html)>());

        var build = await Delivery.BuildAsync(project, "manual");
        Assert.True(build.ExitCode != 0 && !build.TimedOut, "零章文档构建必须失败：" + Tool.Describe(build));
        Assert.Contains("章节", build.StdErr);
    }

    [Fact]
    public async Task Excerpt_replacement_consumes_whole_nested_missing_reference_and_plain_ids_remain_anchors()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", new[]
        {
            ("intro", "概述", "<h2 id=\"overview\">总览</h2><div id=\"introNote\">跨章注释</div>"),
            ("force", "推力",
                "<h2 id=\"calc\">计算</h2>" +
                "<p><a href=\"#missing\"><span class=\"badge\">旧</span>引用<span>TAIL-MARK</span></a></p>" +
                "<p><a href=\"#introNote\">跨章普通锚点</a></p>" +
                "<div id=\"note\">说明正文</div><p><a href=\"#note\">看说明</a></p>"),
        });

        var failed = await Delivery.BuildAsync(project, "manual", "--chapters", "force");
        Assert.True(failed.ExitCode != 0 && !failed.TimedOut, "缺失引用必须先阻止构建：" + Tool.Describe(failed));
        Assert.Contains("missing", failed.StdErr);
        Assert.Contains("TAIL-MARK", failed.StdErr);

        project.WriteDocText("manual", "reviews/excerpt.json",
            "{\"chapters\":[\"force\"],\"replacements\":{\"missing\":\"替代<文本>\",\"introNote\":\"见完整版注释\"}}");

        var before = Delivery.SnapshotReleases(project);
        var build = await Delivery.BuildAsync(project, "manual", "--chapters", "force", "--zip");
        Assert.True(!build.TimedOut && build.ExitCode == 0, "节选替代构建失败：" + Tool.Describe(build));
        var release = Delivery.FindNewRelease(project, before, "manual");
        var html = File.ReadAllText(release.IndexHtmlPath, Encoding.UTF8);

        Assert.Contains("<span class=\"xref-replaced\">替代&lt;文本&gt;</span>", html);
        Assert.Contains("<span class=\"xref-replaced\">见完整版注释</span>", html);
        Assert.DoesNotContain("TAIL-MARK", html);
        Assert.DoesNotContain("旧", html);
        Assert.DoesNotContain("class=\"xref xref-missing\"", html);
        Assert.Contains("<div id=\"note\">说明正文</div>", html);
        Assert.Contains("href=\"#note\"", html);
        Assert.Contains(">看说明</a>", html);
    }
}
