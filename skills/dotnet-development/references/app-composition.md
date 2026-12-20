# 应用组装与项目结构（app-composition）

> 适用于应用与宿主的组装。类库可提供注册扩展，由宿主拥有最终容器。
> 原则见 `design-principles.md`，框架实践见 `framework-practices.md`。

## 核心：Composition Root

应用使用 DI 时，在一个**组装点（Composition Root）**注册服务、构建容器并解析根对象。使用项目已有宿主或 `ServiceCollection`，由拥有该容器的入口负责释放。

- ASP.NET Core 通常用 `Program.cs` 中的 `WebApplicationBuilder.Services`。桌面与控制台可以引入 Generic Host，或只用 `Microsoft.Extensions.DependencyInjection`。
- 按 `SKILL.md` 的运行时解析边界组装。组装点解析根对象，作用域入口和专用工厂解析所拥有的入口对象。框架适配器确需按运行时类型解析时（例如导航页面），在 XML 注释写明为何无法构造注入。由适配器把组装结果交给使用方。

需要统一启动和停止托管服务、配置与日志时选用 `Microsoft.Extensions.Hosting`。只需容器时选用 `ServiceCollection`。桌面 UI 的 MVVM 与 HTTP 依赖按实际功能引入。

## WPF

### App.xaml：去掉 `StartupUri`

```xml
<Application x:Class="MyApp.App"
             xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
    <Application.Resources />
</Application>
```

主窗口由容器解析后手动 `Show()`，因此不要设置 `StartupUri`。

### Generic Host 装配与退出

在 `App` 或显式启动入口注册服务并构建一次。在 `OnStartup` 调用 `base.OnStartup(e)`，在 UI 线程解析并显示主窗口；使用 Host 时先等待 `StartAsync`，启动失败由同一个入口报告并清理。若在 `void` 回调中发起异步初始化，由该回调观察异常，并明确初始化完成后的窗口状态。

`OnExit` 和 `Exit` 是同步通知。需要等待 `StopAsync`、窗口资源释放或保存时，在 Dispatcher 仍运行时开始退出：用 `ShutdownMode.OnExplicitShutdown`，在可取消的 `Closing` 或应用退出命令进入同一条退出流程，拦截重复退出，等待取消在途工作、停止 Host 和释放后调用 `Application.Shutdown()`。关闭回调的同步部分需先设置取消标志。Host 发起停止时也由 UI Dispatcher 发起同一流程。关闭失败按应用的退出策略报告或恢复，避免让用户无法再次退出。启动与退出路径的异步所有权与并发规则见 `framework-practices.md` 第 6 节。

`StopAsync` 受宿主关闭超时约束。调用返回时，未响应取消的后台工作可能仍在执行。退出流程先完成自己拥有的在途工作，并确认托管服务中仍使用容器的工作已停止，再释放 Host。Host 实现 `IAsyncDisposable` 时等待 `DisposeAsync()`，否则调用 `Dispose()`。有未停止的工作时沿用通用的关闭失败和资源所有权规则。

组装示例（类型按项目定义）：

```csharp
var builder = Host.CreateApplicationBuilder();
builder.ConfigureContainer(new DefaultServiceProviderFactory(new ServiceProviderOptions
{
    ValidateScopes = true,
    ValidateOnBuild = true,
}));
builder.Services.AddOptions<ApiOptions>()
    .Bind(builder.Configuration.GetSection("Api"))
    .ValidateDataAnnotations()
    .ValidateOnStart();
builder.Services.AddHttpClient<IApiClient, ApiClient>((sp, http) => { /* BaseAddress/Timeout */ });
builder.Services.AddSingleton<IMessenger, WeakReferenceMessenger>(); // 跨 VM 通信
builder.Services.AddSingleton<MainViewModel>();   // 对应下方全应用共享的 Shell
builder.Services.AddTransient<DetailViewModel>(); // 每次打开新实例
builder.Services.AddSingleton<MainWindow>();
_host = builder.Build();
```

> 桌面客户端装了 `Common` 的项目：**配置一律走 `ConfigBase<T>` + `AllConfig`**（用户设置与连接串/端点这类基础配置都一样），注册成 `Singleton` 由 VM 构造注入；上面 `AddOptions` 那段只留给**没有** `Common` 又需要应用级装配配置的项目。判据与封装要求见 `framework-practices.md` 第 2 节「用户设置的载体」。

使用 Messenger 时，发送方和接收方均使用注入的实例。与框架默认实例的互通条件见 `mvvm-communitytoolkit.md` 第 5 节。

### 注入窗口与 ViewModel

```csharp
public partial class MainWindow : Window
{
    public MainWindow(MainViewModel viewModel)
    {
        InitializeComponent();
        DataContext = viewModel;
    }
}
```

### 生命周期选择（桌面易错点）

桌面窗口与文档的 Scope 由应用在相应边界建立。DI 的所有权、释放、捕获与订阅清理规则见 `framework-practices.md` 第 1 节。

| 对象 | 建议 | 说明 |
|------|------|------|
| 主窗口 / Shell VM | 确实全应用一个时用 `Singleton` | 需要关闭重建的窗口按单次打开分配实例 |
| 次级窗口 / 每文档 VM | `Transient` 或每窗口 `Scoped` | 每次解析独立实例用 Transient；每窗口共享依赖并统一释放用 Scoped |
| 每窗口一份、且关闭即释放 | `Scoped` + 每窗口 Scope | 同一窗口内共享，窗口结束时释放 |
| 数据服务、设置、HTTP 网关 | 按共享、状态、并发与依赖选择 | 数据工作单元和 HTTP 客户端策略见 `framework-practices.md` |

单例 VM 适用于确实共享的长期状态，并且其依赖、并发访问与订阅清理均符合应用生命周期。把 VM 改成 Transient 之后如果仍由单例窗口持有，其实际存活期仍是窗口生命周期。

**多实例 VM 不得共享同一个 Singleton 实例**。每次解析独立实例用 Transient；每窗口、文档或编辑会话共享实例且统一释放用 Scoped。可释放 VM 必须有明确的释放边界。

窗口工厂应拥有 Scope：创建、解析失败与展示失败时也释放；模态窗口覆盖完整的对话框调用，非模态窗口保持到确实关闭。关闭时先使 VM 停用、解除事件订阅并结束使用该 Scope 的工作，再释放 Scope。使用 `CreateAsyncScope()` 时安排可等待的释放路径，应用最终退出也须等它完成。

## WinForms

`Program.Main` 使用 `[STAThread]`，调用 `ApplicationConfiguration.Initialize()` 后在该 UI 线程解析主 `Form` 并调用 `Application.Run(form)`。Host 的启动和停止边界都要落实；需要异步关闭时，在消息循环仍可处理 continuation 时完成。`Form` 构造注入依赖，业务由 Presenter 或具名用例处理。

## Avalonia / MAUI / Uno

**Avalonia** 在 `OnFrameworkInitializationCompleted()` 按实际 lifetime 组装 UI。`IClassicDesktopStyleApplicationLifetime` 可设置 `MainWindow`，`ISingleViewApplicationLifetime` 则设置 `MainView`。设计器或单视图入口不能假定存在桌面 lifetime。桌面要异步清理时，在可取消的窗口关闭、`ShutdownRequested` 或显式退出命令中进入统一流程，等待清理再调用最终 `Shutdown`。在可取消通知返回前设置取消标志，最终关闭时放行。`Exit` 是同步通知。窗口创建与 UI 状态更新在 UI Dispatcher 执行。清理流程的异步所有权与并发规则见 `framework-practices.md` 第 6 节。

**MAUI** 在 `MauiProgram.CreateMauiApp()` 向 `MauiAppBuilder.Services` 注册，由 `builder.Build()` 和框架提供的 `MauiApp.Services` 负责解析，不额外构建容器。**Uno** 根据项目实际启动模板使用已有宿主和 UI 生命周期。

## 控制台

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

## Worker / 后台服务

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

改动视图或 ViewModel 时读取 `mvvm-communitytoolkit.md`。

## 常见错误

1. **桌面或控制台将外部依赖藏进界面或入口**：采用项目宿主或 `ServiceCollection` 在组装点注册，显式注入协作者。
2. **把容器当 Service Locator**：业务代码和生产 VM 通过构造函数接收协作者，运行时解析遵循 `SKILL.md` 的组装边界。
3. **每文档 VM 注册为 Singleton**：文档之间会共享编辑状态。按打开边界或会话分配实例。
4. **重复构建根容器**：各容器会分别创建自身拥有的 Singleton。→ 在现有根容器下创建 Scope。
5. **窗口/VM 构造函数只写无参、依赖靠属性赋值**：隐藏依赖。→ 构造注入。

## 参考

- Avalonia 应用生命周期 — https://docs.avaloniaui.net/docs/fundamentals/application-lifetimes
- WPF Dispatcher 与线程 — https://learn.microsoft.com/dotnet/desktop/wpf/advanced/threading-model
- .NET 10 Worker 启动行为 — https://learn.microsoft.com/dotnet/core/compatibility/extensions/10.0/backgroundservice-executeasync-task
