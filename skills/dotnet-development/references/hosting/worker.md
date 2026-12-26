# Worker / 后台服务

`AddHostedService<T>()` 注册 Singleton，不能构造注入 Scoped。用 `IServiceScopeFactory` 为每批工作建立 Scope：

```csharp
public sealed class SyncWorker(IServiceScopeFactory scopes) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            await using (var scope = scopes.CreateAsyncScope())
            {
                var batch = scope.ServiceProvider.GetRequiredService<SyncBatch>();
                await batch.ExecuteAsync(stoppingToken);
            }
            await Task.Delay(TimeSpan.FromSeconds(10), stoppingToken);
        }
    }
}
```

注册 `builder.Services.AddHostedService<SyncWorker>()` 和 `builder.Services.AddScoped<SyncBatch>()`。按业务选择可恢复的错误和有界重试策略，停止时遵守取消。不可恢复的异常交由 Host 的故障策略处理。从 .NET 10 起，`ExecuteAsync` 整体在后台运行；必须在 Host 启动阶段完成的工作放在可等待的启动阶段，例如 `StartAsync`。

## 参考

- .NET 10 Worker 启动行为 — https://learn.microsoft.com/dotnet/core/compatibility/extensions/10.0/backgroundservice-executeasync-task
