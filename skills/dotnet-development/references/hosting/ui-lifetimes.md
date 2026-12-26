# UI 宿主入口与退出

## WinForms

`Program.Main` 使用 `[STAThread]`，调用 `ApplicationConfiguration.Initialize()` 后在该 UI 线程解析主 `Form` 并调用 `Application.Run(form)`。Host 的启动和停止边界都要落实；需要异步关闭时，在消息循环仍可处理 continuation 时完成。`Form` 构造注入依赖，业务由 Presenter 或具名用例处理。

## Avalonia

**Avalonia** 在 `OnFrameworkInitializationCompleted()` 按实际 lifetime 组装 UI。`IClassicDesktopStyleApplicationLifetime` 可设置 `MainWindow`，`ISingleViewApplicationLifetime` 则设置 `MainView`。设计器或单视图入口不能假定存在桌面 lifetime。桌面要异步清理时，在可取消的窗口关闭、`ShutdownRequested` 或显式退出命令中进入统一流程，等待清理再调用最终 `Shutdown`。在可取消通知返回前设置取消标志，最终关闭时放行。`Exit` 是同步通知。窗口创建与 UI 状态更新在 UI Dispatcher 执行。清理流程的异步所有权与并发规则见 `../framework/async.md`。

## MAUI 与 Uno

**MAUI** 在 `MauiProgram.CreateMauiApp()` 向 `MauiAppBuilder.Services` 注册，由 `builder.Build()` 和框架提供的 `MauiApp.Services` 负责解析，不额外构建容器。**Uno** 根据项目实际启动模板使用已有宿主和 UI 生命周期。

## 参考

- Avalonia 应用生命周期 — https://docs.avaloniaui.net/docs/fundamentals/application-lifetimes
