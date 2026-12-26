using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;
using DocTool;

[assembly: System.Runtime.Versioning.SupportedOSPlatform("windows")]

Console.OutputEncoding = new UTF8Encoding(false);
if (args.Length == 0 || args[0] is "--help" or "help" or "--version")
{
    Console.WriteLine("doc-tool 1.0 | schema 1 | win-x64\ninit|serve|open|wait|build|stop --root PROJECT --doc ID [--title TITLE] [--no-open] [--timeout SECONDS] [--chapters a,b] [--zip]");
    return 0;
}

try
{
    var options = new Dictionary<string, string>();
    for (var i = 1; i < args.Length; i++)
    {
        var key = args[i];
        if (key is "--no-open" or "--zip") options.Add(key, "true");
        else if (key is "--doc" or "--root" or "--title" or "--timeout" or "--chapters" && i+1 < args.Length)
            options.Add(key, args[++i]);
        else throw new ArgumentException("未知或不完整的选项 " + key);
    }
    var w = new Workspace(options.GetValueOrDefault("--root", Environment.CurrentDirectory), options.GetValueOrDefault("--doc", ""));
    if (args[0] == "init")
    {
        w.Locked(() => { w.Init(options.GetValueOrDefault("--title", w.Id)); return true; });
        Console.WriteLine(w.Dir);
        return 0;
    }
    if (args[0] == "stop")
    {
        if (EventWaitHandle.TryOpenExisting(w.Instance + "-stop", out var stop)) using (stop) stop.Set();
        return 0;
    }
    w.Document();
    var reviews = new Reviews(w);
    switch (args[0])
    {
        case "open":
            if (!EventWaitHandle.TryOpenExisting(w.Instance + "-open", out var opener)) throw new IOException("请先启动工作台。");
            using (opener) opener.Set();
            break;
        case "serve":
            await Studio.Run(w, reviews, !options.ContainsKey("--no-open"));
            break;
        case "wait":
            var seconds = int.Parse(options.GetValueOrDefault("--timeout", "300"));
            if (seconds is < 0 or > 86400) throw new ArgumentException("等待秒数应为 0 至 86400。");
            var budget = TimeSpan.FromSeconds(seconds);
            var elapsed = Stopwatch.StartNew();
            using (var submitted = new EventWaitHandle(false, EventResetMode.AutoReset, w.Instance + "-submit"))
            {
                while (true)
                {
                    var next = w.Locked(() => Reviews.Next(w));
                    if (next != null) { Console.WriteLine(Path.GetRelativePath(w.Root, w.FilePath(next)).Replace('\\','/')); break; }
                    var left = budget - elapsed.Elapsed;
                    if (left <= TimeSpan.Zero || !submitted.WaitOne(left)) break;
                }
            }
            break;
        case "build":
            var selected = options.GetValueOrDefault("--chapters")?.Split(',', StringSplitOptions.TrimEntries);
            Console.WriteLine(w.Locked(() =>
            {
                reviews.Reconcile();
                StudioFiles.ValidateImages(w);
                return Publication.Build(w, selected, options.ContainsKey("--zip"));
            }));
            break;
        default: throw new ArgumentException("请使用 --help 查看命令。");
    }
    return 0;
}
catch (Exception ex)
{
    Console.Error.WriteLine(ex.Message);
    return 1;
}
