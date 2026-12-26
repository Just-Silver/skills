using System.Text;
using System.Text.Json.Nodes;
using Xunit;

namespace DocTool.Tests;

public class RecoveryTests
{
    private const string ForceHtml = "<h2 id=\"theory\">理论推力</h2><p>正文</p>";

    [Theory]
    [InlineData(10, 12, "applied")]
    [InlineData(12, 12, "applied")]
    [InlineData(15, 15, "conflict")]
    public async Task Recovery_completes_confirmed_change_without_overwriting_a_newer_value(int current, int expected, string status)
    {
        using var project = new TempProject();
        await project.SetupDocAsync("manual", "手册", [("force", "推力", ForceHtml + "<p>{{pressure}}</p>")]);
        project.WriteDocJson("manual", "parameters.json", new JsonObject
        {
            ["pressure"] = new JsonObject { ["value"] = current, ["unit"] = "MPa" }
        });
        project.WriteDocText("manual", "reviews/pending/submissions/restore.json", """
            {"id":"restore","record":{"id":"restore","answers":[
              {"id":"choice","revision":1,"answer":"12","scope":"","extra":"","applied":true,"status":"applied"}]},
             "changes":[{"answer":"choice","parameter":"pressure","before":{"value":10,"unit":"MPa"},"after":{"value":12,"unit":"MPa"}}]}
            """);
        var build = await Delivery.BuildAsync(project, "manual");
        Assert.Equal(0, build.ExitCode);
        Assert.Equal(expected, StateJson.DiskParameterValue(project,"manual","pressure"), 3);
        var record = Path.Combine(project.DocDir("manual"),"reviews/submissions/restore.json");
        var answer = JsonNode.Parse(File.ReadAllText(record))!["answers"]![0]!;
        Assert.Equal(status,answer["status"]!.GetValue<string>());
        Assert.Equal(status == "applied",answer["applied"]!.GetValue<bool>());
        Assert.Contains($"{expected} MPa", File.ReadAllText(Path.Combine(build.StdOut.Trim(),"index.html")));
    }

    [Fact]
    public async Task Build_rejects_corrupt_pending_recovery_and_keeps_pending_received_record_and_effective_value()
    {
        var corruptCases = new (string Name, JsonNode? Changes)[]
        {
            ("缺少 changes", null),
            ("变更条目无效", JsonNode.Parse(
                "[{\"answer\":\"pressureChoice\",\"parameter\":\"pressure\",\"before\":{\"value\":10,\"unit\":\"MPa\"},\"after\":\"12\"}]")),
        };

        foreach (var (name, changes) in corruptCases)
        {
            using var project = new TempProject();
            await project.SetupDocAsync("manual", "手册", new[] { ("force", "推力", ForceHtml) });
            project.WriteQuestion("manual", "pressureChoice", revision: 1, parameter: "pressure", unit: "MPa", options: new[] { "10", "12" });
            project.WriteDocJson("manual", "parameters.json", JsonNode.Parse(
                "{\"pressure\":{\"value\":10,\"unit\":\"MPa\"}}")!);

            var received = new JsonObject
            {
                ["id"] = "recoverBad",
                ["answers"] = new JsonArray(new JsonObject
                {
                    ["id"] = "pressureChoice",
                    ["revision"] = 1,
                    ["answer"] = "12",
                    ["scope"] = "",
                    ["extra"] = "",
                    ["applied"] = false,
                    ["status"] = "received",
                }),
            };
            project.WriteDocJson("manual", "reviews/submissions/recoverBad.json", received);

            var finalRecord = new JsonObject
            {
                ["id"] = "recoverBad",
                ["answers"] = new JsonArray(new JsonObject
                {
                    ["id"] = "pressureChoice",
                    ["revision"] = 1,
                    ["answer"] = "12",
                    ["scope"] = "",
                    ["extra"] = "",
                    ["applied"] = true,
                    ["status"] = "applied",
                }),
            };
            var intent = new JsonObject
            {
                ["id"] = "recoverBad",
                ["record"] = finalRecord,
            };
            if (changes != null) intent["changes"] = changes.DeepClone();
            var pendingPath = Path.Combine(project.DocDir("manual"), "reviews/pending/submissions/recoverBad.json");
            project.WriteDocJson("manual", "reviews/pending/submissions/recoverBad.json", intent);

            var pendingBefore = File.ReadAllText(pendingPath, Encoding.UTF8);
            var recordPath = Path.Combine(project.DocDir("manual"), "reviews/submissions/recoverBad.json");
            var recordBefore = File.ReadAllText(recordPath, Encoding.UTF8);

            var build = await Delivery.BuildAsync(project, "manual");

            Assert.False(build.TimedOut, $"{name}：build 不应超时");
            Assert.NotEqual(0, build.ExitCode);
            Assert.Contains("recoverBad", build.StdErr);
            Assert.True(File.Exists(pendingPath), $"{name}：损坏的 pending 必须保留");
            Assert.Equal(pendingBefore, File.ReadAllText(pendingPath, Encoding.UTF8));
            Assert.Equal(recordBefore, File.ReadAllText(recordPath, Encoding.UTF8));
            var recordAfter = JsonNode.Parse(File.ReadAllText(recordPath, Encoding.UTF8))!["answers"]![0]!;
            Assert.Equal("received", recordAfter["status"]!.GetValue<string>());
            Assert.False(recordAfter["applied"]!.GetValue<bool>());
            Assert.Equal(10, StateJson.DiskParameterValue(project, "manual", "pressure"), 3);
        }
    }
}
