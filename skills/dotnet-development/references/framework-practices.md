# .NET 框架级实践（framework-practices）

<!-- 职责：.NET 通用资源、运行期、数据与安全规则、目标框架与平台兼容性及多目标源码组织；不写：具体框架应用组装、UI 行为归属或对象映射配置。 -->

> 原则与取舍见 `design-principles.md`；组装点与项目结构见 `app-composition.md`。
> 内容以 Microsoft 官方文档为准，凭记忆臆造 API 前先查证。

## 1. DI 生命周期

| 生命周期 | 实例复用 | 选择条件 |
|---|---|---|
| Transient | 每次解析新建 | 每次解析需要独立实例 |
| Scoped | 每条注册在一个 Scope 内复用 | 工作单元、窗口或会话内共享 |
| Singleton | 每条注册在一个根容器内复用 | 全局共享或创建昂贵，满足实际并发安全要求 |

按实例共享范围、状态隔离、资源所有权和并发要求选择，不按项目类型或个人偏好机械选择。

### Scope 的创建、解析与释放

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

容器解析遵循 `SKILL.md` 的运行时解析边界。桌面项目启用 `ValidateScopes`、`ValidateOnBuild`，使用 Host 时检查其实际配置。再实际解析关键入口和工厂路径，构建验证跳过开放泛型，也不会执行注册委托检查其内部解析。

### 可释放对象的生命周期与所有权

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

### 订阅、回调与结束顺序

- 注册方确认谁拥有事件订阅、监听器或计时器。发布者可能比订阅者活得更久时，例如全局事件或 `IOptionsMonitor<T>.OnChange`，保留注销所需的委托或返回的句柄。`CancellationToken.Register` 返回的注册和自己创建的计时器也随所有者结束释放。订阅与发布者同寿且无需提前停用时，无须专为订阅给类型加 `IDisposable`。
- 在窗口、组件、宿主退出及部分初始化失败时，先阻止新工作进入并停用或注销回调源，对已接收的工作按契约请求取消或继续处理，再等待收尾，最后释放工作使用的资源。注销能否等待正在执行的回调取决于 API。
- `System.Threading.Timer.DisposeAsync()` 可等待计时器回调完成。普通委托事件解绑和 `IOptionsMonitor<T>.OnChange` 的句柄释放不提供在途回调排空保证。回调另起的异步任务按第 6 节跟踪。等待回调时，避免持有其完成所需的锁或在同一回调里等待自身结束。

### 依赖捕获

- 禁止 Singleton 直接或间接捕获 Scoped（例如 `DbContext`、`IOptionsSnapshot<T>`）；需要时创建有限 Scope 或使用专用工厂。
- Singleton 可以捕获 Transient，但必须接受实例被长期持有，并验证状态、并发安全、资源所有权与释放时机。不得假设每次方法调用会重新注入。
- `IOptions<T>`、`IOptionsMonitor<T>`、`ILogger<T>` 可用于 Singleton；typed HTTP client 不应被 Singleton 长期捕获，见 HTTP 小节。
- 排查解析失败时检查服务注册、依赖链、作用域与构造函数选择。

## 2. Options（强类型配置）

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

需要重载时确认配置提供程序或选项变更令牌支持通知。JSON 可用 `reloadOnChange`，其他来源按各自能力配置。Scoped 的解析约束见第 1 节。

按项目约定，Options 承载应用装配所需的配置。用户可编辑设置用具备界面通知、暂存与落盘语义的模型。`OnChange` 的订阅所有权按第 1 节处理。

### 用户设置的载体（桌面/客户端必读）

用户可编辑设置使用配置模型与项目的配置文件封装。需要界面感知变更的属性使用 `ObservableObject` 与 `[ObservableProperty]` 偏属性，详见 `mvvm-communitytoolkit.md`。封装负责加载、保存和结束时清理：

- **落盘**：序列化到用户可写目录，写失败**不静默**（事件或日志，见异常处理规范）
- **按生效模式保存**：立即生效可合并落盘，应用后生效只保存已提交值
- **释放边界**：若有延迟保存，先停止安排新写入，再完成待保存的已提交变更

重要配置或数据文件要求中断后保留可用版本时，优先用项目已有的安全保存能力。自行实现时在目标同目录完整写入暂存文件，再用文件系统支持的原子替换或重命名发布。若需承受断电，另核对目标平台对数据与目录更新的持久性保证。多写入者按契约串行化读改写，或通过能原子检测版本冲突的提交机制防止旧值覆盖。按实际风险验证写入或发布失败后能重读上一份可用文件，以及并发保存结果。

**界面绑哪个属性，看生效时机，不存在默认值：**

| 语义 | 绑什么 |
|------|--------|
| 改完**立即生效**（选中即变色、勾选即开关） | 直接绑生效值，变更即存 |
| 改完**点应用/保存才生效**，取消要整体丢弃 | 绑暂存副本，保存时一次性提交、取消时丢弃 |

取消时从已提交值整体重建暂存副本。若封装会替换配置实例，优先订阅封装提供的配置级事件，或在实例替换时重新绑定并解绑旧实例。

> **桌面客户端（WPF / Avalonia / WinForms 等）装了 `Common`（`Common.Wpf`）的项目，配置一律走 `ConfigBase<T>` + `AllConfig` 聚合入口，没有例外**——`ConfigBase<T>` 是库提供的配置封装，`AllConfig` 是项目自建的聚合入口（注册成单例）。**用户设置与基础配置（连接串、端点这类）都用它**，不要另外引入 Options 或自建存储层。
>
> **用法以该库的源码、XML 文档注释（`///`，随包分发的 `.xml` 即 IntelliSense 提示）与包页 README 为准**：成员名与语义不要凭印象臆造。绑哪个按上表判据选。

## 3. 日志（结构化 + `ILogger<T>`）

```csharp
public sealed class OrderService
{
    private readonly ILogger<OrderService> _logger;
    public OrderService(ILogger<OrderService> logger) => _logger = logger;

    public void Place(string orderId, decimal amount) =>
        _logger.LogInformation("订单已创建 {OrderId}，金额 {Amount}", orderId, amount);
}
```

- 注入 `ILogger<T>`，**不要** `Console.WriteLine`，也不要在业务代码里依赖 Serilog/NLog 等具体实现（在组装点接入 provider）。
- 用**结构化占位符**（`{OrderId}`），不要把值拼进消息字符串——否则无法按字段检索。
- 级别：`Trace/Debug` 诊断、`Information` 业务里程碑、`Warning` 可恢复异常、`Error` 需关注的失败、`Critical` 致命。
- 记录必要的诊断上下文与异常：`_logger.LogError(ex, "... {Id}", id)`。将日志发送给共享接收方前按第 9 节检查字段和异常信息。
- 高频数据优先用聚合、限频或采样控制诊断量，持续写入时限制接收方的缓冲和保留量。保留关键故障及必要的定位上下文。

## 4. HttpClient / `IHttpClientFactory`

`HttpClient` 在创建连接时解析 DNS。长期复用连接需配置连接更新策略，按请求反复创建和释放独立连接池会增加端口耗尽风险。

按目标版本选一种策略：

1. **`IHttpClientFactory` typed client（首选）**：
   ```csharp
   services.AddHttpClient<IWeatherGateway, WeatherGateway>((sp, http) =>
   {
       var opt = sp.GetRequiredService<IOptions<WeatherOptions>>().Value;
       http.BaseAddress = new Uri(opt.BaseUrl);
       http.Timeout = TimeSpan.FromSeconds(opt.TimeoutSeconds);
   });
   ```
   - typed client 是 **Transient**。工厂默认以 2 分钟为 handler 生命周期，新建客户端时可以取得轮换后的 handler。
   - Singleton 需要此类客户端时，注入 `IHttpClientFactory`，按操作调用 `CreateClient("已配置的名称")`。持有同一个 typed client 无法取得轮换后的 handler。
   - 工厂为 handler 使用独立的 DI Scope；不要在池化 handler 中缓存请求级身份、令牌或 Scoped 状态。按请求将值传给 `HttpRequestMessage`，或使用不参与池化的外层 handler。
2. **长生命周期 client + `PooledConnectionLifetime`**：`static`/Singleton client，设 `SocketsHttpHandler.PooledConnectionLifetime`（如 2 分钟）。

- 需要重试、熔断或超时时，可用 `.AddStandardResilienceHandler()`（`Microsoft.Extensions.Http.Resilience`）。为同一客户端配置一套管线。默认重试覆盖所有 HTTP 方法，重试会产生副作用的操作前验证幂等性，否则按操作关闭重试，例如 `options.Retry.DisableForUnsafeHttpMethods()`。
- 依赖 Cookie 会话时，默认选用第二种策略，为每个需要隔离的会话拥有独立的 handler 和 `CookieContainer`。工厂池化会在复用同一 handler 的客户端间共享容器，轮换时也会丢失其中的 Cookie。

## 5. 异常处理

- 异常表达**真正异常**，不作普通控制流。
- 只捕获**能处理**的异常；否则 `throw;` 继续向上（用 `throw;` 而非 `throw ex;`，保留堆栈）。
- 不要 `catch (Exception) { }` 静默吞掉；不要无意义地捕获后重新包装。
- 修复实际失败路径，并保留能重现和定位问题的反馈。禁止通过关闭相关检查或诊断、吞掉异常、伪造数据或成功结果、绕过失败路径来掩盖缺陷。业务契约允许降级时，保留可辨识的降级状态并验证恢复条件。
- 补上下文时保留内部异常：`throw new WeatherGatewayException("调用失败", ex);`
- 按实际 API 合约区分调用方取消与超时。现代 .NET（5+）`HttpClient.SendAsync` 的超时可表现为封装 `TimeoutException` 的 `OperationCanceledException`；韧性策略自己的超时可能抛 `TimeoutRejectedException`。不要把所有 `TaskCanceledException` 都归类为超时。
  ```csharp
  catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; } // 主动取消
  catch (OperationCanceledException ex) when (ex.InnerException is TimeoutException)
  {
      throw new TimeoutException("天气服务请求超时。", ex);
  }
  ```
- 按条件选择是否捕获时使用 `when`。边界层（Controller、中间件、UI）将故障映射为协议结果或用户提示；履行恢复、补偿或补充上下文的内部层也可处理异常。
- **不要每层都 `catch` + 记日志 + `throw`**：同一异常被反复记录，日志噪音且丢失“谁真正处理了”的信号。异常只在**能处理或需要补充上下文**的层捕获并记录一次。

## 6. async / await

- I/O 使用真正的异步 API。通用库内部无需恢复调用方上下文时，优先 `ConfigureAwait(false)`；UI 更新须在 UI 线程执行。ASP.NET Core 默认不提供自定义 `SynchronizationContext`。
- 异步路径禁止 `.Result`、`.Wait()` 或 `GetAwaiter().GetResult()` 阻塞，沿调用链传递 `Task`。同步入口需要异步退出时，按 `app-composition.md` 选择可完成等待的宿主边界。
- 禁止 `async void`，仅框架要求 `void` 且允许延后完成的事件/回调例外。此类回调等待返回 `Task` 的主体并处理错误；需要在停用或退出时等待的工作还应交由所有者跟踪。同步退出通知不会等待 `async void` 后半段。
- 可取消的异步操作接受 `CancellationToken` 并向下传递：
  ```csharp
  public async Task<IReadOnlyList<Order>> GetAsync(CancellationToken ct = default)
  ```
- CPU 工作默认保持同步；为保持 UI 响应可在 UI 适配层显式卸载 CPU 工作，完成后回到 UI 线程更新状态。服务器不靠 `Task.Run` 提高同步 I/O 的吞吐。

### 异步任务所有权

- 默认由调用方等待 `Task`，并在可处理的边界观察异常。启动的任务若需要越过当前调用，由宿主、窗口或组件中明确的所有者接管。保留可等待的任务或交给已有工作队列，落实异常观察、停止条件和在途工作清理。`_ = SomeAsync()` 本身不具备这些语义。
- 后台工作使用自身有效的依赖和 Scope。请求返回、窗口关闭或组件停用后，后台工作仍可能运行。通过独立工作单元传递必要数据，避免持有请求对象、作用域服务或已失效的视图。
- `WaitAsync` 超时或其等待令牌取消只改变该次等待的结果。若要提前停止，将取消传给实际操作并等待它终止。由宿主或组件所有者确定关闭时限。时限已到且工作未结束时，报告关闭未完成、停止接收新工作。进程继续运行时保留任务及其所用资源，直到既定所有者收尾。

### 并发决策

| 触发条件 | 处理与验收 |
|---|---|
| 多个入口可能读写同一状态 | 先用独立状态、不可变快照或单一所有者隔离。确需共享时列出谁可以访问、哪些读改写组成一个操作；单值原子更新可用 `Interlocked`，多字段不变量选择同一串行化边界。用两个受控执行路径测试结果和不变量 |
| 线程安全集合内存在检查后写入或跨键更新 | 使用与契约匹配的原子操作，复合更新须覆盖整个不变量。`ConcurrentDictionary.GetOrAdd` / `AddOrUpdate` 的工厂委托可能多次执行，不能将需要一次性完成的副作用放在其中 |
| 周期回调、按钮、事件或定时器可能重复启动 | 先决定拒绝、串行排队、合并或允许重叠。`System.Threading.Timer` 回调可能重叠。允许合并错过的节拍时，可由单个 `PeriodicTimer` 消费循环等待本轮工作；需跨进程防重复则由共享持久化边界保证。验证慢于节拍与停止时的行为 |
| 持续接收使积压或保留的数据可能一直增长 | 给队列、缓存和历史集合设容量或保留边界。按契约选择生产者等待、拒绝、合并、丢弃或淘汰，必达数据不得静默丢弃。让消费持续慢于接收，验证上限和超限行为 |
| 确需在 `await` 前后占有同一进程内排他权限 | 可使用 `SemaphoreSlim(1, 1)`，在 `try` 之前等待成功，再在 `finally` 归还许可。超时重载未取得许可时不得归还。避免持有许可向外部回调或重入同一门闩。对象停用时，其所有者先阻止新调用，等待使用者和等待者退出，再 `Dispose` 信号量。验收取消等待和执行异常两条路径 |
| 旧请求可能晚于新请求完成 | 明确最后一次请求生效或其他顺序。通过请求版本或标识在提交结果前确认仍有效，取消旧请求可节省工作。版本检查和更新在同一串行边界执行，UI 使用 Dispatcher。让新请求先完成、旧请求后完成以验证 |

## 7. 数据访问边界

- ORM 放在哪个边界见 `design-principles.md` 的「数据访问」。以下规则适用于该边界中的查询、跟踪和保存，不依赖固定分层或包装接口。
- EF Core `DbContext` 默认对应短生命周期工作单元，不登记为全局 Singleton。立即等待其异步操作完成；并行工作单元各用独立上下文。窗口或编辑会话确实是一个有明确终点的编辑工作单元时，数据访问边界可在该会话持有上下文。串行访问，限定跟踪对象范围，明确如何处理陈旧数据与保存冲突，在会话结束且相关操作完成后释放。长期打开且持续处理独立操作的窗口按操作创建上下文。
- `AddDbContext` 默认 Scoped，可用于与工作单元对齐的 Web 请求或应用作用域。桌面与后台任务采用此注册时在合适的入口创建有限 Scope。
- 桌面独立数据库操作优先 `AddDbContextFactory<TContext>`，注入 `IDbContextFactory<TContext>`，每个工作单元 `await using var db = await factory.CreateDbContextAsync(ct);`。工厂默认 Singleton，配置和依赖也须适合 Singleton。依赖 Scoped 的租户等配置时，显式选择适当工厂生命周期并在相应 Scope 内解析，或通过工厂传入操作所需数据。调用方释放 `CreateDbContext*` 创建的上下文。另从 DI 解析 `TContext` 时按容器所有权处理，`AddDbContextFactory` 也提供该便利注册，默认 Scoped。
- `SaveChangesAsync` 不结束生命周期。提供程序支持事务时，一次保存默认原子提交。跨多次保存需要统一原子性时显式划定事务；启用执行重试策略时通过该策略执行整个事务单元。只读查询按需 `AsNoTracking`。
- 不依赖 GC 代替确定性释放。不为使用 EF Core 强制整个应用采用 Scoped。

### 数据一致性

- 读取后按旧值修改可能覆盖并发写入。按业务选择原子条件更新、并发令牌或事务隔离；处理受影响行数或并发冲突，按语义返回冲突、重新读取后重算或合并。避免把旧值直接重放到最新记录。
- 「先查无记录、再新增」不能单独保证唯一。让数据库约束落实唯一性及适合在数据库保证的不变量。EF Core `SaveChanges` 的插入唯一冲突通常是 `DbUpdateException`，按内部提供程序异常与错误码识别，避免将它按 `DbUpdateConcurrencyException` 或一般可重试故障处理。
- 将需要一同成功的数据库修改放在同一事务边界。文件、消息和 HTTP 副作用通常不受该事务回滚。明确提交失败、外部调用失败及结果不明时如何恢复。需要可靠投递时可将待投递记录与业务数据同事务保存，再由独立工作重试。重试写入时使用能在持久化边界去重的稳定操作标识或等价幂等约束；确认执行策略重放范围内的副作用也可安全重放。
- `ExecuteUpdate`、`ExecuteDelete` 或直接 SQL 不会同步 EF Core 已跟踪对象，也不会由 `SaveChanges` 自动合并事务与并发检查。若混用，隔离上下文或显式协调事务、并发条件和跟踪状态，再保存。刷新前处理本地待提交的改动，避免用旧跟踪值覆盖直接更新。
- 验收覆盖实际风险：两个工作单元修改同一行、竞争创建相同唯一键、重复调用及中途故障，选用真实目标数据库或项目使用的关系型提供程序。

## 8. 可测试性

- 时间：注入 `TimeProvider`（现代 .NET），测试用 `FakeTimeProvider`，不要到处 `DateTime.Now`。
- 外部 I/O 接缝按 `design-principles.md` 选择。查询翻译、约束及事务等真实提供程序行为不能由替身替代验证。
- 不要为测试给生产代码加特殊入口；设计本身应可测试。

## 9. 输入与安全边界

- **入口与授权**：在 HTTP、文件、消息等信任边界校验外部输入的格式、类型、大小与允许值。资源授权以可信身份、请求操作和实际资源为准，涉及多租户时同时限定租户。读取与写回使用一致的权限边界。对象保护自身业务不变量，内部调用沿用已验证的契约。
- **SQL**：优先使用查询 API 或参数化命令。参数承载数据值。列名、排序和其他动态结构使用已知选项到固定表达式或标识符的映射，禁止拼接原始输入。EF Core `FromSql`（7.0+）或 `FromSqlInterpolated` 保留插值参数化。使用 `FromSqlRaw` 时将值作为参数单独传入，避免先把外部值插入普通 SQL 字符串。
- **文件与归档**：受控目录内读写时，以该根规范化路径并校验目录边界。归档用受控的解压目录，限制实际展开字节、条目数和覆盖策略。考虑目录链接、重解析点与路径检查期间的外部修改，拒绝越界条目。解压失败时清理暂存的部分结果。
- **敏感信息**：凭据通过项目认可的秘密来源提供。日志、异常、配置示例与客户端响应对令牌、连接密钥、完整敏感负载和不必要的个人数据使用最小披露，按需脱敏；共享环境不要开启 ORM 敏感数据日志。
- **反序列化与 TLS**：不可信数据反序列化到明确输入类型，按契约验证字段。多态仅允许预先确定的类型，不按输入任意解析 CLR 类型，禁用 `BinaryFormatter` 等不安全反序列化机制。HTTPS 保留证书和主机名验证；开发或内网使用受信任的证书或 CA。
- 验收适用的拒绝路径，检查被拒请求未写入、未越界，且响应及日志没有泄露敏感值。

## 10. 现代 .NET 优先（按需）

`record` / `record struct`、`required`、nullable reference types、集合表达式、primary constructor、`System.Text.Json` 源生成、`TimeProvider`。以清晰度和实际需求为准，不为新而新。

## 11. 目标框架（TFM）、平台兼容性与多目标源码分离

### 平台支持与 TFM 变更（含单目标）

按实际支持范围声明平台。整个构建目标限定平台时，使用相应的平台专属 TFM。跨平台目标仅部分功能受限时，保留通用 TFM，在调用处检查运行平台及所需版本，或用 `[SupportedOSPlatform]` 将限制声明在受限 API 上，由调用方满足。通用目标无法编译该 API 时，将实现隔离到支持它的目标或项目。不要用屏蔽 CA1416 代替兼容性处理。

变更 TFM 时，按以下顺序核对：

1. **检查整个解决方案的引用关系**。沿 `ProjectReference` 检查上游依赖及直接、间接下游（含测试和示例）。逐个确认调用方的目标能选到预期兼容的依赖目标，兼顾平台和版本要求。仅调整不兼容的引用或目标，保留仍需支持的调用方，兼容的 TFM 无需同名。
2. **逐目标核对生效配置**。检查项目及导入的 `.props`、`.targets` 中依赖 `$(TargetFramework)` 或 `$(TargetFrameworks)` 的条件和路径，同步调整 NuGet `PackageReference`、条件项目引用、源码目录与 `Compile` / `None` 筛选等。留意旧 TFM 的精确匹配失效，以及按 TFM 拼接的路径找不到实现。
3. **验证实际引用**。重新还原并构建受影响的项目及其下游，多目标项目按下文「验证每个目标」核对各 TFM 的结果。从下游构建日志（如 `dotnet build Consumer.csproj -bl` 的二进制日志）核对调用方各 TFM 的项目引用解析结果及编译器实际引用的程序集路径，排除意外回退。仅有上游 DLL 或构建成功不足以证明选对目标。

出现类型无法解析、缺少元数据文件等连锁错误时，沿依赖链回溯，先定位导致下游失败的还原、引用解析或上游编译错误。修复后重建，再处理仍存在的独立错误。

### 判断是否采用多目标源码布局

按任务涉及的**每个项目**分别判断。保留实际配置和平台条件，去掉单次选目标的参数，用 `dotnet msbuild MyLibrary.csproj -getProperty:TargetFramework,TargetFrameworks,IsCrossTargetingBuild` 核对正常完整构建入口。结合 `Directory.Build.props`、其他导入和条件追踪值的来源。以下目录布局属于个人偏好。

- **先排除配置冲突**。若项目及其导入在同一配置下同时设定非空 `TargetFramework` 和 `TargetFrameworks`，先按目标需求修正为单目标用前者、多目标用后者，再重新求值。不要依赖属性优先级。内部构建或 `-f` 传入的 `TargetFramework` 与项目的 `TargetFrameworks` 共存是正常情况，不能据此判冲突或降为单目标。
- **按有效目标计数**。将 `TargetFrameworks` 按分号拆分、去空白和空项、去重。只有一个有效目标时，即使经过外层调度，也按单目标处理。目标缺失或无效时先核实配置。

- **普通单目标**保留现有源码布局，不因同一解决方案中有多目标项目或使用 `#if DEBUG` 等符号而添加筛选配置或创建 TFM 目录。
- **已有多个目标**时，开发、维护、重构或审查该项目都应用下述多目标规范。
- **明确要求同时支持多个 TFM** 时，即使原项目只有一个目标，也从设计阶段就用 `TargetFrameworks` 声明所需目标，划分共享代码与框架差异，不先写条件编译分支再拆分。

### 共享代码与独立实现

**引入或更换 API 前**，先按各 TFM 生效的 `Compile` 项确定哪些目标编译该文件，再逐一核对其框架引用和 NuGet 实际选用的编译资产是否提供所需类型、成员及具体重载。当前活动 TFM 的 IntelliSense 或单次 `-f` 构建只能说明该目标的情况。

各目标都有清晰、等价的通用实现时，只在 `Shared/` 或已有公共源码位置写一次。优先发挥各目标的原生能力，不为兼容旧目标而让现代目标也走低效或复杂的兼容路径。

所需 API 仅部分目标可用，或平台能力、生命周期、资源管理等有明显差异时，保留共享业务逻辑，只拆出有差异的部分。例如在 `partial` 类中将一个方法按目标分别实现，支持该 API 的目标直接调用，其他目标提供等价实现。目标专属源码放入 `Frameworks/{TFM}/`：

```text
MyLibrary/
├── MyLibrary.csproj
├── Shared/CommonService.cs
└── Frameworks/
    ├── net8.0/PlatformService.cs
    └── net10.0/PlatformService.cs
```

两个 `PlatformService.cs` 分别实现同一契约。不要用 C# `#if NET8_0`、`#elif NET10_0` 等指令切换 TFM 实现。与此无关的 `DEBUG`、`TRACE` 等正常配置照常使用。不要为了目录对称复制公共代码，或机械增加接口、工厂和抽象层。

尽量保持命名空间、公开类型名、方法签名、业务语义、异常及资源管理契约一致。目标确实缺少能力时，明确评估并说明公开 API 的兼容性及调用方影响，禁止用空实现、无意义的默认值或吞掉异常掩盖差异。

### 由 MSBuild 选择源码

在启用 SDK 默认 C# 编译项的项目中，可在 `Project` 内使用以下配置。已有目标声明时复用原声明，转换单目标时替换原 `TargetFramework`。

```xml
<PropertyGroup>
  <TargetFrameworks>net8.0;net10.0</TargetFrameworks>
</PropertyGroup>
<ItemGroup>
  <Compile Remove="Frameworks/**/*.cs" />
  <Compile Include="Frameworks/$(TargetFramework)/**/*.cs" Condition="'$(TargetFramework)' != ''" />

  <None Remove="Frameworks/**/*.cs" />
  <None Include="Frameworks/**/*.cs" Exclude="@(Compile)" />
</ItemGroup>
```

SDK 已默认包含项目源码。先移除所有框架实现，再由每次内部构建的 `TargetFramework` 选回对应目录，条件避免外层构建在属性为空时匹配整个目录。`Shared` 和其他公共源码继续使用默认包含机制，不要重复 `Include`。这是 MSBuild 文件选择，无需逐个 TFM 重复写条件，也不涉及 C# 条件编译。

若仅部分目标共用一份实现（如两个旧目标使用相同的兼容方法），可放在 `Frameworks/` 下的独立子目录。在上述 `Compile Remove` 之后、`None` 筛选之前，用条件 `Compile Include` 仅为这些目标引入该文件。逐目标确认同一方法恰有一份实现参与编译。

在选定编译项之后，先清除框架源码已有的 `None` 项，再排除 `@(Compile)` 加回其余源码。内部构建中当前实现只属 `Compile`，其他实现只属 `None`。外层负责调度，所有框架源码只属 `None`，公共源码沿用 SDK 默认求值，外层的 `Compile` 可以为空。

`None` 保留文件的项目成员身份，不参与当前编译。不要为此启用输出或发布复制。

仅当用户需要 Visual Studio 人工验收说明时，可转述给用户：关闭「显示所有文件」，切换活动 TFM，检查其他目标的源码是否仍可见、可打开和编辑。此项由用户自行观察，不纳入 Agent 的构建验收。

已有自定义 `Compile` / `None` 项、关闭默认包含或使用特殊 SDK 时，先检查导入顺序、包含与排除规则和复制元数据，再适配项目并核实最终项目项，避免直接覆盖配置。

### 验证每个目标

1. 运行 `dotnet build MyLibrary.csproj` 或项目的完整构建入口，逐个 TFM 确认构建成功并产出预期程序集。一次构建已覆盖全部目标时，无需重复构建。定位失败或补验遗漏目标时，可用 `dotnet build MyLibrary.csproj -f net8.0` 指定实际 TFM。有受影响的下游时，按上文「验证实际引用」核对。
2. 运行 `dotnet msbuild MyLibrary.csproj -getItem:Compile,None` 检查外层，再逐个追加 `-p:TargetFramework=net8.0`（替换为实际 TFM）检查内部。按上述归属逐文件核对，确保无遗漏、重复或交集，各内部构建均编译公共源码。检查构建和发布目录无意外复制的源码。若目标执行期间会修改编译项，核对详细构建日志中 `Csc` 的 `Sources`，必要时用 `-pp` 追踪导入和规则来源。
3. 对照各产物的公开 API，按同一契约验证正常与失败路径、资源释放及已声明的能力差异，检查是否有掩盖差异的实现。仅检查项目配置不能证明构建或行为通过。缺少 SDK、工作负载或依赖时，逐目标记录阻碍、已验证范围及未验证项。

## 参考

- Dependency injection guidelines — https://learn.microsoft.com/dotnet/core/extensions/dependency-injection/guidelines
  - 其中「IDisposable guidance for transient and shared instances」与「Disposable transient services captured by container」即上文红线依据
- Service lifetimes — https://learn.microsoft.com/dotnet/core/extensions/dependency-injection/service-lifetimes
- Options pattern — https://learn.microsoft.com/dotnet/core/extensions/options
- IHttpClientFactory — https://learn.microsoft.com/dotnet/core/extensions/httpclient-factory
- HttpClient guidelines — https://learn.microsoft.com/dotnet/fundamentals/networking/http/httpclient-guidelines
- HTTP resilience — https://learn.microsoft.com/dotnet/core/resilience/http-resilience
- EF Core 工作单元及工厂 — https://learn.microsoft.com/ef/core/dbcontext-configuration/
- EF Core 事务 — https://learn.microsoft.com/ef/core/saving/transactions
- EF Core 并发、重试与直接更新 — https://learn.microsoft.com/ef/core/saving/concurrency · https://learn.microsoft.com/ef/core/miscellaneous/connection-resiliency · https://learn.microsoft.com/ef/core/saving/execute-insert-update-delete
- 任务等待与协作取消 — https://learn.microsoft.com/dotnet/api/system.threading.tasks.task.waitasync · https://learn.microsoft.com/dotnet/standard/threading/cancellation-in-managed-threads
- 不可信输入 — https://learn.microsoft.com/ef/core/querying/sql-queries · https://learn.microsoft.com/dotnet/api/system.io.compression.zipfile.extracttodirectory · https://learn.microsoft.com/dotnet/standard/serialization/binaryformatter-security-guide
