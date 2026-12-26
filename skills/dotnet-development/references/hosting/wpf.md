# WPF 启动与退出

## App.xaml：去掉 `StartupUri`

```xml
<Application x:Class="MyApp.App"
             xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
    <Application.Resources />
</Application>
```

主窗口由容器解析后手动 `Show()`，因此不要设置 `StartupUri`。

## Generic Host 装配与退出

在 `App` 或显式启动入口注册服务并构建一次。在 `OnStartup` 调用 `base.OnStartup(e)`，在 UI 线程解析并显示主窗口；使用 Host 时先等待 `StartAsync`，启动失败由同一个入口报告并清理。若在 `void` 回调中发起异步初始化，由该回调观察异常，并明确初始化完成后的窗口状态。

`OnExit` 和 `Exit` 是同步通知。需要等待 `StopAsync`、窗口资源释放或保存时，在 Dispatcher 仍运行时开始退出：用 `ShutdownMode.OnExplicitShutdown`，在可取消的 `Closing` 或应用退出命令进入同一条退出流程，拦截重复退出，等待取消在途工作、停止 Host 和释放后调用 `Application.Shutdown()`。关闭回调的同步部分需先设置取消标志。Host 发起停止时也由 UI Dispatcher 发起同一流程。关闭失败按应用的退出策略报告或恢复，避免让用户无法再次退出。启动与退出路径的异步所有权与并发规则见 `../framework/async.md`。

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

> 已使用 `Common` 时，按 `../framework/settings.md` 替换示例中的 `AddOptions` 注册。Messenger 实例的选择与注入见 `../mvvm/communitytoolkit.md` 第 5 节。

## 注入窗口与 ViewModel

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

## 参考

- WPF Dispatcher 与线程 — https://learn.microsoft.com/dotnet/desktop/wpf/advanced/threading-model
