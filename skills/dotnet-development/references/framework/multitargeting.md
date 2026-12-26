# 多目标源码布局与构建

## 判断是否采用多目标源码布局

按任务涉及的**每个项目**分别判断。保留实际配置和平台条件，去掉单次选目标的参数，用 `dotnet msbuild MyLibrary.csproj -getProperty:TargetFramework,TargetFrameworks,IsCrossTargetingBuild` 核对正常完整构建入口。结合 `Directory.Build.props`、其他导入和条件追踪值的来源。以下目录布局属于个人偏好。

- **先排除配置冲突**。若项目及其导入在同一配置下同时设定非空 `TargetFramework` 和 `TargetFrameworks`，先按目标需求修正为单目标用前者、多目标用后者，再重新求值。不要依赖属性优先级。内部构建或 `-f` 传入的 `TargetFramework` 与项目的 `TargetFrameworks` 共存是正常情况，不能据此判冲突或降为单目标。
- **按有效目标计数**。将 `TargetFrameworks` 按分号拆分、去空白和空项、去重。只有一个有效目标时，即使经过外层调度，也按单目标处理。目标缺失或无效时先核实配置。

- **普通单目标**保留现有源码布局，不因同一解决方案中有多目标项目或使用 `#if DEBUG` 等符号而添加筛选配置或创建 TFM 目录。
- **已有多个目标**时，开发、维护、重构或审查该项目都应用下述多目标规范。
- **明确要求同时支持多个 TFM** 时，即使原项目只有一个目标，也从设计阶段就用 `TargetFrameworks` 声明所需目标，划分共享代码与框架差异，不先写条件编译分支再拆分。

## 共享代码与独立实现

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

## 由 MSBuild 选择源码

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

## 验证每个目标

1. 运行 `dotnet build MyLibrary.csproj` 或项目的完整构建入口，逐个 TFM 确认构建成功并产出预期程序集。一次构建已覆盖全部目标时，无需重复构建。定位失败或补验遗漏目标时，可用 `dotnet build MyLibrary.csproj -f net8.0` 指定实际 TFM。有受影响的下游时，按 `targets.md` 的「验证实际引用」核对。
2. 运行 `dotnet msbuild MyLibrary.csproj -getItem:Compile,None` 检查外层，再逐个追加 `-p:TargetFramework=net8.0`（替换为实际 TFM）检查内部。按上述归属逐文件核对，确保无遗漏、重复或交集，各内部构建均编译公共源码。检查构建和发布目录无意外复制的源码。若目标执行期间会修改编译项，核对详细构建日志中 `Csc` 的 `Sources`，必要时用 `-pp` 追踪导入和规则来源。
3. 对照各产物的公开 API，按同一契约验证正常与失败路径、资源释放及已声明的能力差异，检查是否有掩盖差异的实现。仅检查项目配置不能证明构建或行为通过。缺少 SDK、工作负载或依赖时，逐目标记录阻碍、已验证范围及未验证项。
