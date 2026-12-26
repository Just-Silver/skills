using Xunit;

namespace DocTool.Tests;

public class PreviewTests
{
    [Fact]
    public async Task Preview_serves_only_listed_attachments_and_normalized_assets()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", [("intro", "概述", "<p>预览</p>")], ["sources/public.txt"], ["./assets/style.css"]);
        foreach (var path in new[]{"sources/public.txt", "sources/private.txt", "assets/style.css"}) project.WriteDocText("manual", path, path);
        await using var server = await ServeSession.StartAsync(project,"manual");
        using var client = server.NewClient();
        await client.LoginAsync(server.Url);
        using var entry = await client.GetAsync("/preview");
        var prefix = entry.Headers.Location!.ToString().Split("preview")[0];
        foreach (var path in new[]{"sources/public.txt", "assets/style.css"})
        {
            using var resource = await client.GetAsync(prefix + path);
            Assert.Equal(path, await resource.Content.ReadAsStringAsync());
        }
        using var denied = await client.GetAsync(prefix + "sources/private.txt");
        Assert.False(denied.IsSuccessStatusCode);
    }

    [Fact]
    public async Task Theme_preview_selects_one_theme_without_rewriting_other_theme_rules_or_the_saved_choice()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", [("intro", "概述", "<p>预览</p>")]);
        await using var server = await ServeSession.StartAsync(project,"manual");
        using var client = server.NewClient();
        await client.LoginAsync(server.Url);
        using var entry = await client.GetAsync("/preview?theme=blue");
        using var preview = await client.GetAsync(entry.Headers.Location!.ToString());
        var text = await preview.Content.ReadAsStringAsync();
        Assert.Contains("<html lang=\"zh-CN\" data-theme=\"blue\"", text);
        Assert.Contains(":root[data-theme=\"book\"]",text);
        Assert.Equal("jade",(await client.GetStateAsync())["document"]!["theme"]!.GetValue<string>());
    }
}
