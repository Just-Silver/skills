# 控制台应用组装

以下批处理由入口直接等待，示例没有额外的托管后台服务：

```csharp
var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddOptions<BatchOptions>().Bind(builder.Configuration.GetSection("Batch"));
builder.Services.AddSingleton<IBatchRunner, BatchRunner>();
var host = builder.Build();
try
{
    await host.StartAsync();
    var runner = host.Services.GetRequiredService<IBatchRunner>();
    var lifetime = host.Services.GetRequiredService<IHostApplicationLifetime>();
    await runner.RunAsync(lifetime.ApplicationStopping);
}
finally
{
    try
    {
        await host.StopAsync();
    }
    finally
    {
        if (host is IAsyncDisposable asyncHost)
            await asyncHost.DisposeAsync();
        else
            host.Dispose();
    }
}
```

简单场景可只用 `ServiceCollection`：

```csharp
var services = new ServiceCollection();
services.AddSingleton<IThing, Thing>();
await using var provider = services.BuildServiceProvider(new ServiceProviderOptions
{
    ValidateScopes = true,
    ValidateOnBuild = true,
});
```
