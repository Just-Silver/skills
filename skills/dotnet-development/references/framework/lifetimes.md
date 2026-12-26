# DI 生命周期

| 生命周期 | 实例复用 | 选择条件 |
|---|---|---|
| Transient | 每次解析新建 | 每次解析需要独立实例 |
| Scoped | 每条注册在一个 Scope 内复用 | 工作单元、窗口或会话内共享 |
| Singleton | 每条注册在一个根容器内复用 | 全局共享或创建昂贵，满足实际并发安全要求 |

按实例共享范围、状态隔离、资源所有权和并发要求选择，不按项目类型或个人偏好机械选择。

## Scope 的创建、解析与释放

- `AddScoped` 只声明生命周期；构造函数注入、方法调用、线程和 C# 大括号均不会自动创建 DI Scope。
- ASP.NET Core 为 HTTP 请求提供 Scope；桌面、控制台和后台任务按需要在入口显式创建。
- 注入容器内置的 `IServiceScopeFactory`，使用 `CreateScope()` 或 `CreateAsyncScope()`；从该 Scope 的 `ServiceProvider` 解析入口对象，内部依赖仍通过构造函数注入。
- 同一 Scope 内复用 Scoped 实例；不同 Scope 独立。Microsoft DI 的 Scope 不具有父子实例继承关系。
- 从根容器解析 Scoped：开启 `ValidateScopes` 时拒绝；关闭时会由根容器长期持有。禁止用关闭验证规避错误。
- Scope 释放其拥有的可释放 Scoped 和 Transient 实例。依赖图存在仅实现 `IAsyncDisposable` 的服务时，使用 `CreateAsyncScope()` 与 `await using`，同步释放会抛异常。容器的释放路径也要满足该条件。

```csharp
public sealed class JobRunner(IServiceScopeFactory scopes)
{
    public async Task RunAsync(CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var job = scope.ServiceProvider.GetRequiredService<Job>();
        await job.ExecuteAsync(ct);
    }
}
```

容器解析遵循 `../../SKILL.md` 的运行时解析边界。桌面项目启用 `ValidateScopes`、`ValidateOnBuild`，使用 Host 时检查其实际配置。再实际解析关键入口和工厂路径，构建验证跳过开放泛型，也不会执行注册委托检查其内部解析。

## 可释放对象的生命周期与所有权

| 需求 | 选择 | 释放者 |
|---|---|---|
| 独立创建，用后立即释放 | 调用方拥有的工厂 | 调用方 `using` / `await using` |
| 工作单元内共享 | Scoped + 有限 Scope | Scope |
| 同一有限 Scope 内需要多个独立实例 | Transient（明确释放边界时允许） | Scope |
| 全局共享 | Singleton | 拥有实例的容器 |

- 禁止从根容器或长生命周期 Scope 反复解析短期使用的瞬态对象，若该对象或依赖链中含容器拥有的 `IDisposable` / `IAsyncDisposable`。容器持有可释放实例直到其所属边界结束。调用方工厂只负责自己创建的对象，其中由容器解析的依赖仍受原 Scope 约束。
- 不手动释放由容器拥有的依赖；`Dispose` 不会解除容器追踪，并可能造成重复释放。外部创建并传入容器的实例由其所有者释放。
- `AddTransient(sp => new X())` 仍由容器追踪，不等于调用方拥有的工厂。
- 工厂可用 `new` 或 `ActivatorUtilities.CreateInstance<T>` 创建调用方拥有的对象。对象的使用和释放必须在其所需依赖仍有效期间完成，必要时为整个依赖图建立短 Scope。
- 循环或定时任务按工作单元创建并释放 Scope，不将短生命周期 Scope 放在长期循环外。

## 订阅、回调与结束顺序

- 注册方确认谁拥有事件订阅、监听器或计时器。发布者可能比订阅者活得更久时，例如全局事件或 `IOptionsMonitor<T>.OnChange`，保留注销所需的委托或返回的句柄。`CancellationToken.Register` 返回的注册和自己创建的计时器也随所有者结束释放。订阅与发布者同寿且无需提前停用时，无须专为订阅给类型加 `IDisposable`。
- 在窗口、组件、宿主退出及部分初始化失败时，先阻止新工作进入并停用或注销回调源，对已接收的工作按契约请求取消或继续处理，再等待收尾，最后释放工作使用的资源。注销能否等待正在执行的回调取决于 API。
- `System.Threading.Timer.DisposeAsync()` 可等待计时器回调完成。普通委托事件解绑和 `IOptionsMonitor<T>.OnChange` 的句柄释放不提供在途回调排空保证。回调另起的异步任务按 `async.md` 跟踪。等待回调时，避免持有其完成所需的锁或在同一回调里等待自身结束。

## 依赖捕获

- 禁止 Singleton 直接或间接捕获 Scoped（例如 `DbContext`、`IOptionsSnapshot<T>`）；需要时创建有限 Scope 或使用专用工厂。
- Singleton 可以捕获 Transient，但必须接受实例被长期持有，并验证状态、并发安全、资源所有权与释放时机。不得假设每次方法调用会重新注入。
- `IOptions<T>`、`IOptionsMonitor<T>`、`ILogger<T>` 可用于 Singleton；typed HTTP client 不应被 Singleton 长期捕获，见 `http.md`。
- 排查解析失败时检查服务注册、依赖链、作用域与构造函数选择。

## 参考

- Dependency injection guidelines — https://learn.microsoft.com/dotnet/core/extensions/dependency-injection/guidelines
  - 其中「IDisposable guidance for transient and shared instances」与「Disposable transient services captured by container」即上文红线依据
- Service lifetimes — https://learn.microsoft.com/dotnet/core/extensions/dependency-injection/service-lifetimes
