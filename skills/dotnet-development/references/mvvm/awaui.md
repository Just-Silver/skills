# AwAUI 选包与视图集成

AwAUI 项目采用 MVVM 时，`CommunityToolkit.Mvvm` 是首选基础库，负责 ViewModel、属性通知、命令、校验和消息。沿用 `communitytoolkit.md` 的 partial property 与 `[RelayCommand]` 写法。视图需要 AwAUI 集成能力时再额外引用 `AwAUI.Mvvm`，常见场景见下表。桥接与生命周期按项目所用版本的 AwAUI 源码或文档核实。仅用组件本地状态时无需引入 MVVM 包。

- ViewModel `.cs` 在两个包中只导入 `CommunityToolkit.Mvvm` 的子命名空间，保持 VM 独立于 AwAUI。
- `.awaui` 和 `_Imports.awaui` 的 MVVM 命名空间只用 `AwAUI.Mvvm`，控件和项目自身的命名空间照常导入。检查 `global using` 和项目级导入，避免同一文件混用两个包。即使模板如此示范，也不用 `AwAUI.Mvvm` 的 `ObservableObject`、`RelayCommand` 或 `AsyncRelayCommand`。

| 视图需求 | 按需选用的 `AwAUI.Mvvm` 能力 |
|---|---|
| 将 `INotifyPropertyChanged` 属性同步到 `State<T>` | 默认用委托版 `ObservableStateAdapter.For`，见下例。`ToState` / `ToComputed` 不返回底层订阅句柄，需要在卸载时退订的视图不用它们。 |
| 绑定已有目标、转换显示值或控制绑定方向 | 使用强类型委托版 `Binding.Bind`。需要转换器时先在 `Binding` 实例上配置 `IValueConverter`，再调用委托版 `Attach` / `AttachTo`，让初值也经过转换。避免依赖反射的属性路径重载。 |
| 显示字段校验错误 | `ValidationBinding` 监听 Toolkit `ObservableValidator` 的 `INotifyDataErrorInfo.ErrorsChanged`，向目标 `ElementNode` 写入 `data-invalid`、`aria-invalid` 和 `data-error-text`。目标节点替换时重新绑定，验证实际显示与清除。 |
| 对源集合做展示层筛选、排序、分组或当前项导航 | 视图层使用 `CollectionView<T>`，优先用 `SortDescription.Create<T>` / `GroupDescription.Create<T>` 传入键选择委托。更改排序或分组描述后调用 `Refresh()`。源集合变动与单项属性变动分开验证。 |
| 子树共享 VM，或按 VM 类型切换视图 | 用 `DataContext` / `DataContextScope` 传播上下文，用 `ViewLocator` 注册映射、`ViewHost` 承载视图。依赖仍由 `communitytoolkit.md` 第 6 节的组装边界提供。 |

视图持有的适配器、`BindingExpression`、`ValidationBinding` 和集合视图在 `OnMount` 创建，在 `OnUnmount` 释放。中途更换源或目标时先释放旧订阅。不要在每次 `Build` 时重复订阅。

## 示例：计数器

`CounterViewModel.cs`（示例项目根命名空间为 `Demo`）

```csharp
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Demo;

public partial class CounterViewModel : ObservableObject
{
    [ObservableProperty]
    public partial int Count { get; set; }

    [RelayCommand]
    private void Increment() => Count++;
}
```

项目根目录的 `CounterPage.awaui`。示例由页面创建无依赖的局部 VM，生产项目按 `communitytoolkit.md` 第 6 节注入 VM。共享导入已在 `_Imports.awaui` 中声明时省略对应行。

```awaui
@using AwAUI.Controls
@using AwAUI.Mvvm

<div>
    <text>@(_count?.State.Value ?? _vm.Count)</text>
    <Button @onclick="() => _vm.IncrementCommand.Execute(null)">+1</Button>
</div>

@code {
    readonly CounterViewModel _vm = new();
    ObservableStateAdapter<int>? _count;

    protected override void OnMount()
    {
        _count = ObservableStateAdapter.For(_vm, nameof(CounterViewModel.Count), vm => vm.Count);
        Invalidate();
    }

    protected override void OnUnmount()
    {
        _count?.Dispose();
        _count = null;
    }
}
```

首次 `Build` 早于 `OnMount`，先显示 VM 当前值。挂载后调用 `Invalidate()` 让下一次构建读取 `State.Value` 并建立响应式依赖。每次卸载释放所有适配器。验证初值、命令执行后的显示更新和卸载后停止同步。

需要双向写回时给 `For` 增加第四个参数 `(vm, value) => vm.Count = value`，通过适配器的 `Value` 写入。直接改 `State.Value` 不会回写 VM。
