using System.Collections.Concurrent;
using System.Threading.Channels;

namespace DocTool;

public sealed class Changes(Workspace workspace, Reviews reviews, ILogger<Changes> log) : BackgroundService
{
    private readonly Channel<bool> updates = Channel.CreateBounded<bool>(1);
    private sealed class Subscriber
    {
        public readonly Channel<bool> Signal = Channel.CreateBounded<bool>(1);
        public int Content;
    }
    private readonly ConcurrentDictionary<Guid, Subscriber> clients = new();
    private int content;
    private int reconcile;

    private void Invalidate(string path)
    {
        var relative = Path.GetRelativePath(workspace.Dir, path).Replace('\\', '/');
        if (relative.StartsWith($"../../releases/{workspace.Id}/", StringComparison.OrdinalIgnoreCase))
        {
            updates.Writer.TryWrite(true);
            return;
        }
        if (relative.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase) || relative is "reviews/position.json") return;
        if (relative.StartsWith("../", StringComparison.Ordinal) && !path.StartsWith(workspace.BaseDir + "\\shared\\", StringComparison.OrdinalIgnoreCase)) return;
        if (relative.StartsWith("reviews/inbox/") || relative == "document.json") Interlocked.Exchange(ref reconcile, 1);
        if (!relative.StartsWith("reviews/") && !relative.StartsWith("sources/")) Interlocked.Exchange(ref content, 1);
        updates.Writer.TryWrite(true);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var watcher = new FileSystemWatcher(workspace.BaseDir) { IncludeSubdirectories = true };
        watcher.Changed += (_, e) => Invalidate(e.FullPath);
        watcher.Created += (_, e) => Invalidate(e.FullPath);
        watcher.Deleted += (_, e) => Invalidate(e.FullPath);
        watcher.Renamed += (_, e) => { Invalidate(e.OldFullPath); Invalidate(e.FullPath); };
        watcher.Error += (_, e) => { log.LogWarning(e.GetException(), "重新核对工作区"); Invalidate(workspace.FilePath("document.json")); };
        watcher.EnableRaisingEvents = true;
        Invalidate(workspace.FilePath("document.json"));
        while (await updates.Reader.WaitToReadAsync(stoppingToken))
        {
            await Task.Delay(150, stoppingToken);
            updates.Reader.TryRead(out _);
            if (Interlocked.Exchange(ref reconcile, 0) == 1)
            {
                try { workspace.Locked(() => { workspace.Document(); reviews.Reconcile(); return true; }); }
                catch (Exception ex) { log.LogError(ex, "确认记录未完整应用，检查工作区后重试"); }
            }
            var refresh = Interlocked.Exchange(ref content, 0) != 0;
            foreach (var client in clients.Values)
            {
                if (refresh) Interlocked.Exchange(ref client.Content, 1);
                client.Signal.Writer.TryWrite(true);
            }
        }
    }

    public async Task Stream(HttpContext ctx, CancellationToken stopping)
    {
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted, stopping);
        var client = new Subscriber();
        var id = Guid.NewGuid();
        clients.TryAdd(id, client);
        try
        {
            ctx.Response.ContentType = "text/event-stream";
            await ctx.Response.WriteAsync(": connected\n\n", cancel.Token);
            await ctx.Response.Body.FlushAsync(cancel.Token);
            await foreach (var _ in client.Signal.Reader.ReadAllAsync(cancel.Token))
            {
                var refresh = Interlocked.Exchange(ref client.Content, 0) != 0;
                await ctx.Response.WriteAsync(refresh ? "data: content\n\n" : "data: state\n\n", cancel.Token);
                await ctx.Response.Body.FlushAsync(cancel.Token);
            }
        }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested) { }
        finally { clients.TryRemove(id, out _); }
    }
}
