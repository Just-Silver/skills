using System.Text.Json.Nodes;
using Xunit;

namespace DocTool.Tests;

public class ImageDeliveryTests
{
    [Fact]
    public async Task Masked_original_cannot_be_redistributed_under_another_filename()
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", [("intro", "概述", "<p>装配图</p>")], attachments: ["sources/copy.png"]);
        var dir = project.DocDir("manual");
        const string original = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
        const string masked = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNg+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        foreach (var name in new[]{"original.png", "copy.png"})
            File.WriteAllBytes(Path.Combine(dir,"sources",name),Convert.FromBase64String(original));
        await using var serve = await ServeSession.StartAsync(project,"manual");
        using var client = serve.NewClient();
        await client.LoginAsync(serve.Url);
        using var save = await client.PostJsonAsync("/api/image?path=sources/original.png", JsonNode.Parse($$"""
            {"model":{"redactions":[{"x":0,"y":0,"w":1,"h":1}],"refs":[]},"renders":[{"path":"assets/marked-one.png","data":"{{masked}}"}]}
            """)!);
        Assert.True(save.IsSuccessStatusCode, await save.Content.ReadAsStringAsync());
        var build = await Delivery.BuildAsync(project,"manual","--zip");
        Assert.False(build.TimedOut);
        Assert.NotEqual(0, build.ExitCode);
        Assert.Contains("copy.png",build.StdErr);
        Assert.Empty(Delivery.SnapshotReleases(project));
    }
}
