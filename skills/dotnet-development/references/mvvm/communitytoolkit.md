# CommunityToolkit.Mvvm

> MVVM 一律使用 **CommunityToolkit.Mvvm**，禁止手写 `INotifyPropertyChanged` 样板。
> Toolkit API 以 Microsoft 官方文档为准。

## 1. 三个基类怎么选

| 基类 | 提供 | 用于 |
|------|------|------|
| `ObservableObject` | `INotifyPropertyChanged` / `INotifyPropertyChanging` | 普通 VM |
| `ObservableValidator` | 在 `ObservableObject` 上实现 `INotifyDataErrorInfo` | 需要输入校验的 VM |
| `ObservableRecipient` | 在 `ObservableObject` 上集成 `IMessenger`、`IsActive` | 需要收发消息的 VM |

> `ObservableValidator` 与 `ObservableRecipient` 是 `ObservableObject` 下**并列的两条分支**，`ObservableRecipient` **不含校验**。需要「校验 + 消息」时：在 `ObservableValidator` 上自行实现 `IRecipient<T>` 并注册，或继承 `ObservableRecipient` 自行实现校验。

## 2. `[ObservableProperty]`（强制新写法）

### 使用 partial property（本规范强制）

```csharp
public partial class UserEditViewModel : ObservableObject
{
    [ObservableProperty]
    public partial string? Name { get; set; }

    [ObservableProperty]
    public partial int Age { get; set; }
}
```

生成器补全实现并暴露 `OnNameChanged` / `OnNameChanging` 等分部方法：

```csharp
partial void OnNameChanged(string? value) { /* 属性变更后 */ }
partial void OnAgeChanging(int oldValue, int newValue) { /* 变更前，可访问新旧值 */ }
```

要点：
- 初始化直接在偏属性声明上写即可：`public partial string Name { get; set; } = string.Empty;`。
- 校验特性、`[NotifyPropertyChangedFor]` 等**直接写在属性上**。
- **稳定版本组合**：CommunityToolkit.Mvvm 8.4.1 起支持稳定 C# 14，需要兼容 Roslyn 5.0 分析器的编译工具链，使用 .NET 10 SDK 与 `net10.0` 默认语言版本即可。8.4.0 已在当时的 .NET 9 SDK、`LangVersion=preview` 工具链提供偏属性支持。`preview` 随 SDK 变化，不是旧目标框架的通用兼容设置。先核对项目锁定的 SDK、TFM、语言与包版本，若现有工具链不支持，按项目约束解决版本冲突。

### 禁止旧字段写法

```csharp
// 旧写法：仅为兼容旧项目，新代码禁止
[ObservableProperty]
private string? _name;
```

字段式生成的属性在同一编译的其他源生成器分析时不可见，System.Text.Json 的 `JsonSerializerContext` 可能漏掉这些成员。反射序列化和分析已编译程序集时可以看到生成后的公开属性。任何类型一旦使用 `[ObservableProperty]` 都采用偏属性写法，包括配置或持久化模型。无通知需求的 DTO、配置与持久化模型用普通属性即可。

### 依赖属性 / 依赖命令通知

```csharp
[ObservableProperty]
[NotifyPropertyChangedFor(nameof(FullName))]      // Name 变 → 通知 FullName
[NotifyCanExecuteChangedFor(nameof(SaveCommand))] // Name 变 → 重新评估命令可用性
public partial string? Name { get; set; }
```

### 触发校验（配合 `ObservableValidator`）

```csharp
public partial class UserEditViewModel : ObservableValidator
{
    [ObservableProperty]
    [NotifyDataErrorInfo]
    [Required(ErrorMessage = "姓名必填")]
    [MinLength(2)]
    public partial string? Name { get; set; }
}
```

### 通过消息广播属性变化（配合 `ObservableRecipient`）

```csharp
[ObservableProperty]
[NotifyPropertyChangedRecipients]
public partial string? Name { get; set; }
```

## 3. `[RelayCommand]`

在 `partial` ViewModel 上用 `[RelayCommand]` 标注方法。异步方法返回 `Task`，可取消工作接收 `CancellationToken` 并传给用例，生成的 `IAsyncRelayCommand` 可请求取消。参见下节保存示例。

| 特性参数 | 作用 |
|----------|------|
| `CanExecute = nameof(...)` | 指定可执行性判定方法/属性；属性变化时用 `[NotifyCanExecuteChangedFor]` 或手动 `NotifyCanExecuteChanged()` 失效 |
| `AllowConcurrentExecutions` | 默认 `false`：正在执行时 `CanExecute` 返回 `false`。设为 `true` 可在上一次完成前启动新执行，接受令牌的命令请求取消上一次执行 |
| `IncludeCancelCommand = true` | 异步方法接受 `CancellationToken` 时额外生成 `XxxCancelCommand` |
| `FlowExceptionsToTaskScheduler` | 默认 `false`：`ICommand.Execute` 内部异步等待，有同步上下文时将异常重新抛到该上下文，否则沿运行时的未处理异常路径传播。设为 `true` 后由调用边界显式观察每次执行的任务，未观察的故障可能触发 `TaskScheduler.UnobservedTaskException`。直接 `await ExecuteAsync` 仍会收到故障 |

生成器移除约定的 `On` 前缀，异步方法还会移除 `Async` 后缀，最后追加 `Command`。

命令禁用由遵守 `CanExecute` 的调用方体现。直接调用 `Execute` 或 `ExecuteAsync` 不执行这道检查。写入、提交等操作的并发保护放到实际用例边界，取消令牌只能请求协作式取消。预期的业务失败由用例返回，命令转成用户提示。

意外故障由实际执行入口的异常边界观察并按项目策略记录、提示或终止。沿用统一异常处理前，确认它能接住正常绑定走的 `ICommand.Execute` 路径。由代码直接调用时，等待 `ExecuteAsync` 的调用方负责处理。需要在故障后继续运行且宿主未覆盖该路径时，由命令或调用适配器承担报告故障与恢复状态的职责。异常流选项不能替代异常处理。

> **命令体只做「取输入 → 调一个具名用例 → 按结果翻成提示与状态」。** 保存→上传→关联这类跨多个协作者的顺序编排不属于命令：写在这里的流程会被复制进每个命令，VM 随之膨胀（归属见 `../design-principles.md` 的「跨对象的协作编排」）。

## 4. 验证（`ObservableValidator`）

下例的用例返回 `UpdateUserResult.Saved` 或 `Conflict`，仅在确认调用方触发取消时，用携带传入 `ct` 的 `OperationCanceledException` 报告。用例内部使用链接令牌时，在用例边界确认来源后可抛 `new OperationCanceledException(ex.Message, ex, ct)`。保留超时及无法归因的异常，由第 3 节所述的执行边界处理。

```csharp
public partial class UserEditViewModel : ObservableValidator
{
    private readonly IUpdateUser updateUser;

    public UserEditViewModel(IUpdateUser updateUser)
    {
        this.updateUser = updateUser;
        ErrorsChanged += (_, _) => SaveCommand.NotifyCanExecuteChanged();
    }

    [ObservableProperty]
    [NotifyDataErrorInfo]
    [Required]
    [EmailAddress]
    public partial string? Email { get; set; }

    [ObservableProperty]
    public partial string? SaveMessage { get; private set; }

    [RelayCommand(CanExecute = nameof(CanSave), IncludeCancelCommand = true)]
    private async Task SaveAsync(CancellationToken ct)
    {
        SaveMessage = null;
        ValidateAllProperties();
        if (HasErrors || Email is not { } email)
            return;

        try
        {
            SaveMessage = (await updateUser.ExecuteAsync(email, ct)) switch
            {
                UpdateUserResult.Saved => "已保存。",
                UpdateUserResult.Conflict => "资料已被修改，请刷新后重试。",
                _ => throw new InvalidOperationException("未知的保存结果。"),
            };
        }
        catch (OperationCanceledException ex) when (ct.IsCancellationRequested && ex.CancellationToken == ct)
        {
            SaveMessage = "已取消保存。";
        }
    }

    private bool CanSave() => !HasErrors;
}
```

- 特性：`[Required]`、`[EmailAddress]`、`[Range]`、`[MinLength]` 等 DataAnnotations，或自定义 `ValidationAttribute` / `[CustomValidation]`。
- 校验特性配合 `[NotifyDataErrorInfo]` 处理编辑变化。未编辑字段和相同值赋值可能未经校验，提交仍应全量验证。若表单要求初始就禁用保存，在初始数据加载完后做一次全量验证，并在后续错误状态变化时刷新命令。
- `CanExecute` 依赖 `HasErrors` 时，使用 `ErrorsChanged` 等实际错误状态事件刷新。普通同对象属性联动使用分部钩子与通知特性，不订阅自己的 `PropertyChanged`。跨对象订阅随使用边界清理，订阅与资源所有权的一般规则见 `../framework/lifetimes.md`。
- 需要单独复验、读取或清理错误时，用 `ValidateProperty`、`GetErrors` 或 `ClearErrors`。派生 VM 调用 `ClearErrors()` 可清除全部校验错误。

## 5. Messenger（`IMessenger`）

用于解耦模块间通知。用例必须执行的动作仍通过显式依赖调用。

```csharp
public sealed class LoggedInUserChangedMessage : ValueChangedMessage<User>
{
    public LoggedInUserChangedMessage(User user) : base(user) { }
}

public sealed partial class ShellViewModel : ObservableRecipient, IRecipient<LoggedInUserChangedMessage>
{
    public ShellViewModel(IMessenger messenger) : base(messenger) { }

    public void Receive(LoggedInUserChangedMessage message) { /* ... */ }
}
```

由 Shell 的拥有者在进入活跃期时设置 `shell.IsActive = true`，离开时设回 `false`。发送方使用注入的同一个 `IMessenger`，调用 `messenger.Send(new LoggedInUserChangedMessage(user))`。

- `WeakReferenceMessenger` 不因注册延长接收者的生命周期，接收者仍存活但已停用时仍须注销。`StrongReferenceMessenger` 持有接收者，必须在边界结束时注销。
- 默认 `services.AddSingleton<IMessenger, WeakReferenceMessenger>()`，每个根容器拥有独立实例。应用和测试容器各自隔离消息。发送方用注入的实例，继承 `ObservableRecipient` 的接收方用 `base(messenger)`，直接注册消息时也用同一实例。
- `ObservableRecipient` 的无参构造使用 `WeakReferenceMessenger.Default`。确需与使用该默认实例的现有组件互通时，可显式注册 `services.AddSingleton<IMessenger>(WeakReferenceMessenger.Default)`。这会共享 Toolkit 持有的实例，多个容器及测试之间的消息隔离由应用负责。
- 支持通道 token、`RequestMessage<T>` / `AsyncRequestMessage<T>` 等请求-应答模式。
- `ObservableRecipient` 配合 `IsActive` 可在激活时自动 `RegisterAll`、停用时自动注销。
- Messenger 不做 UI 调度。发送来自后台线程且接收方修改 UI 绑定状态时，经 UI 适配器切回 Dispatcher；同样处理计时器和后台通知。

## 6. 与 DI 集成（Microsoft.Extensions.DependencyInjection）

```csharp
// App 组合根 / Program
var builder = Host.CreateApplicationBuilder();
builder.Services.AddSingleton<IMessenger, WeakReferenceMessenger>();
builder.Services.AddSingleton<ShellViewModel>();
builder.Services.AddTransient<UserEditViewModel>();   // 每次打开新实例
builder.Services.AddSingleton<MainWindow>();
```

- VM 通过**构造函数**接收服务、子 VM 与 `IMessenger`；不要在 VM 里 `new` 服务。
- 运行时的 VM 由 `../../SKILL.md` 所列组装边界注入并接好 `DataContext`。生产 VM 禁止通过 `Ioc.Default`、全局容器或无参构造回退解析依赖。窗口和文档 Scope 见 `../hosting/desktop.md`。
- 设计器通过框架的设计时 `DataContext` 等机制使用独立示例对象。设计器需要自行构造视图时，可预览能独立创建的视图部分，由运行时组装边界继续提供生产视图和 VM 的依赖。
- **视图与 UI 适配器**负责装配 `DataContext`、控件与焦点、动画等纯视图行为和窗口宿主适配。VM 管理界面状态并通过命令调用用例。业务状态与不变量归相应领域对象，跨业务协作者的顺序和失败策略归用例。视图通过绑定或命令参与业务交互。
- VM 或用例确实需要文件选择、平台对话框、剪贴板等能力时，注入调用方需要的契约，由 UI 适配器按窗口实现。只影响显示和交互的控件操作留在视图，按实际复用需求选择行为或现有框架能力。

## 7. 常见错误

1. **用旧字段式 `[ObservableProperty]`**：新代码一律用 `public partial` 属性写法（字段式会静默丢序列化字段，见上）。
2. **在 VM 里 `new` 服务或 `Ioc.Default.GetService`**：隐藏依赖、破坏可测性。
3. **每文档/每次打开的 VM 注册成 `Singleton`**：状态串味、关闭后再打开报错。
4. **`CanExecute` 忘了失效**：属性变化后用 `[NotifyCanExecuteChangedFor]` 或 `NotifyCanExecuteChanged()`。
5. **在命令里串接多个业务步骤并决定失败后的补偿**：将相应业务流程集中到具名用例，命令负责输入、调用和反馈。

## UI / MVVM 自检

- [ ] 视图里的操作是否归于纯视图行为或宿主适配？业务状态、规则及跨业务协作者的流程是否留在相应层？
- [ ] 同对象属性联动是否使用生成钩子和通知特性？错误状态等框架事件是否在专用事件上刷新？
- [ ] 交互命令是否使用 `[RelayCommand]`？需要可用性条件时，是否正确配置 `CanExecute` 及其失效通知？
- [ ] 需校验的输入是否覆盖未编辑字段和错误状态变化，且提交时能拦截无效输入？
- [ ] 平台控件与宿主操作是否由 UI 适配层负责？业务或 ViewModel 需要平台能力时是否通过合适的边界调用？

## 8. 参考

- MVVM Toolkit 概览 — https://learn.microsoft.com/dotnet/communitytoolkit/mvvm/
- ObservableProperty — https://learn.microsoft.com/dotnet/communitytoolkit/mvvm/generators/observableproperty
- RelayCommand — https://learn.microsoft.com/dotnet/communitytoolkit/mvvm/generators/relaycommand
- ObservableValidator — https://learn.microsoft.com/dotnet/communitytoolkit/mvvm/observablevalidator
- Messenger — https://learn.microsoft.com/dotnet/communitytoolkit/mvvm/messenger
- 8.4 发布说明（partial properties）— https://devblogs.microsoft.com/dotnet/announcing-the-dotnet-community-toolkit-840/
