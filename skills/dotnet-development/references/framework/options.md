# Options（强类型配置）

避免散读 `Environment.GetEnvironmentVariable` / `IConfiguration["X:Y"]`（魔法字符串、无类型、无校验）。

```csharp
public sealed class OrderApiOptions
{
    public const string SectionName = "OrderApi";
    [Required, Url]
    public string BaseUrl { get; set; } = string.Empty;

    [Range(1, 300)]
    public int TimeoutSeconds { get; set; } = 15;
}
```

```csharp
builder.Services.AddOptions<OrderApiOptions>()
    .Bind(builder.Configuration.GetSection(OrderApiOptions.SectionName))
    .ValidateDataAnnotations()
    .ValidateOnStart();   // 配置错误在启动即失败，而非首次使用
```

此例使用 `System.ComponentModel.DataAnnotations` 与 `Microsoft.Extensions.Options.DataAnnotations`。默认 Options 工厂要求公开无参构造，绑定通常使用公开可写属性。`ValidateOnStart()` 由实际启动的 Host 触发，使用裸 `ServiceCollection` 时应显式验证或在验收中解析 `Value`。

选择哪个接口：

| 接口 | 生命周期 | 是否热更新 | 用于 |
|------|----------|-----------|------|
| `IOptions<T>` | Singleton | 首次读取后缓存 | 默认名称的固定配置 |
| `IOptionsSnapshot<T>` | Scoped | 每个 Scope 按名称首次读取并缓存 | 在工作单元内保持一致，可读取命名选项 |
| `IOptionsMonitor<T>` | Singleton | 变更令牌触发重载及 `OnChange` | 单例读取当前值或命名选项 |

需要重载时确认配置提供程序或选项变更令牌支持通知。JSON 可用 `reloadOnChange`，其他来源按各自能力配置。Scoped 的解析约束见 `lifetimes.md`。

桌面客户端已使用 `Common` 时按 `settings.md` 选择配置入口。其他项目中，Options 承载应用装配所需的配置。用户可编辑设置用具备界面通知、暂存与落盘语义的模型。`OnChange` 的订阅所有权按 `lifetimes.md` 处理。

## 参考

- Options pattern — https://learn.microsoft.com/dotnet/core/extensions/options
