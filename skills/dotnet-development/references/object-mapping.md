# 对象映射（object-mapping）

> 映射库固定为 **Mapster**，不引入第二个映射库，也不自研映射框架。

## 默认：零配置，直接映射

先用 Mapster 约定映射匹配可访问的同名成员，包括常见的嵌套对象、集合和 positional record。构造器、成员形状或查询提供程序超出约定时，再为该映射补配置并验证。

### 拍平的边界

「拍平」指目标成员名 = 源上一条**属性路径**的拼接，于是看似不对等的两个成员能自动对应上：

```csharp
public sealed class Staff   { public string Name { get; set; } public Staff? Supervisor { get; set; } }
public sealed class StaffDto { public string? SupervisorName { get; set; } }   // 目标无同名成员

staff.Adapt<StaffDto>().SupervisorName;   // "Bob" —— 零配置
```

| 情况 | 行为 |
|---|---|
| `Supervisor.Name` → `SupervisorName` | ✅ 自动（多级同理：`A.Supervisor.Name` → `ASupervisorName`） |
| 路径中途为 `null` | 对象映射会处理此路径，目标得到对应默认值；投影单独验证提供程序的空值语义 |
| 源有同名的 `SupervisorName` 成员，也有 `Supervisor.Name` | 精确同名优先 |
| 集合元素内的拍平（`Members[0].SupervisorName`） | ✅ 自动，无需为元素类型单独配 |
| 路径分隔符与大小写 | 默认按成员原有大小写匹配，`Supervisor_Name` 也可命中；`supervisor_name` 需另配命名策略或显式映射 |
| 反推（`SupervisorName` → `Supervisor.Name`） | ❌ 正向才自动；反向要显式 `.Unflattening(true)` 或 `.TwoWays()` |
| `Members.Count` → `MembersCount` | 源集合类型的 `Count` 是可访问属性时可按路径匹配 |
| `Members.Count` → `MemberCount`，或需要 `Count()` / 运算 | 显式 `.Map`，名称对不上或需要表达式 |

所以**绝大多数实体 → DTO 转换不需要写任何配置**：

```csharp
// 成员同名同类型 —— 没有配置，没有配置类，没有 .Map(...)
return mapper.Map<ProductDto>(product);
return mapper.Map<List<ProductDto>>(products);
```

只有约定不能产生预期结果，或需要改变默认行为、纳入显式校验时，才增加配置。

**不需要写的**（写了只是噪音，还会把旧拼写钉死在配置里）：

- 同名同类型成员：`.Map(d => d.Id, s => s.Id)` —— 自动。
- 源的额外成员：`InternalAuditNote` 只要目标 DTO 没声明该属性就不会被搬运，「不外发」由 **DTO 的形状**保证，不需要 `.Ignore(...)`（`Ignore` 的参数是目标成员，目标上不存在则根本写不出来）。
- 嵌套/集合类型：`NewConfig<ProductTag, ProductTagDto>()` 这种纯同构的空配置——除非你明确要把它纳入启动期校验（见「可选加固」）。

## 什么时候才写配置（可判定清单）

命中任一条才写配置，其余一律走约定：

| 触发条件 | 配置 |
|---|---|
| 目标成员要**计算/拼接**（`FullName = First + " " + Last`、`LineCount = Lines.Count`） | `.Map(d => d.FullName, s => s.FirstName + " " + s.LastName)`；注意单纯「嵌套属性同名拼接」属拍平、不用配，但**含表达式/方法调用**的不算拍平 |
| 成员改名（`Sku` → `Code`）或默认类型转换不符合契约 | `.Map(d => d.Code, s => s.Sku)`，按需指定转换 |
| 要**忽略**目标上的可写成员（不接收该值） | `.Ignore(d => d.X)` |
| 要锁成**白名单**（只映射显式声明的成员） | `.Map(...)` 逐条 + `.IgnoreNonMapped(true)` |
| 按源**条件**取值 | `.Map(dest, src, cond)` 多段，默认段放最后；条件命中时想跳过用 `IgnoreIf` |
| 默认构造器匹配不满足需求 | `.MapToConstructor(true)` 或 `.ConstructUsing(s => new D(...))`；普通只读属性须由构造器等实际写入路径赋值 |
| 需要**双向**映射 / 反向 unflatten | `.TwoWays()`（**必须在后续 `.Map(...)` 之前调用**）/ `.Unflattening(true)` |
| 映射**之后**还要补一步 | `.AfterMapping((src, dest) => ...)`；**注意投影路径会静默跳过它**，线上路径要另行显式处理 |
| DTO → 实体时约定 `null` 表示不修改 | `.IgnoreNullValues(true)`；缺省和显式 `null` 含义不同时须保留字段存在性 |
| 写回时有意按主键复用 EF 实体 | 基础设施内可用 `.EntityFromContext(db)`，见下方限制 |
| 映射里要用**注入的服务** | `MapContext.Current.GetService<T>()` + `ServiceMapper` |

转换里出现**业务决策**（按状态折算金额、按等级改折扣、合并多来源算指标）时，那不是映射配置的事——放进具名对象，配置只做同构搬运。

## 硬规则：不手写逐属性赋值

```csharp
// 避免逐属性搬运 DTO。
return new OrderSummaryDto
{
    Id = order.Id,
    CustomerName = order.CustomerName,
    Total = order.Total,
    LineCount = order.Lines.Count,
};

// ✅ 交由 Mapster：默认约定即可，只有 LineCount 这类派生字段需要一条配置
return mapper.Map<OrderSummaryDto>(order);
```

同样禁止：`query.Select(o => new OrderDto { Id = o.Id, ... })` 逐字段拷贝、为每一对类型手写 `OrderMapper` / `ToDto()` 静态类。

计数、匿名聚合等查询表达式可以直接写 LINQ。返回 DTO 契约时用 Mapster 管理成员映射，并通过目标成员校验或契约测试检查漏字段。调用领域行为与维护不变量属于业务操作。

## 选哪个 API：先分清三种场景

普通对象映射、只读投影、写回的风险边界不同，先选场景再选 API：

| 场景 | 源的状态 | 用法 | 边界 |
|---|---|---|---|
| **普通对象映射**（进程内对象 → DTO） | 已物化（实体实例、`List<T>`） | 注入 `IMapper`：`mapper.Map<TDest>(src)` / `mapper.Map<List<TDest>>(list)` | 走默认约定与配置，禁止手写逐字段搬运 |
| **只读投影**（查询下推到数据库） | 仍是 `IQueryable` | 过滤和排序后 `query.ProjectToType<TDest>(config)` 再物化，由查询提供程序执行，检查实际生成的查询 | 只读，不参与写回；验证要求见「陷阱」 |
| **写回**（DTO → 已有实体，源常为不可信输入） | 已有目标对象 | `mapper.Map(src, dest)`，按配置修改/返回目标；EF 跟踪场景要验证实体身份与可写成员 | 字段所有权允许列表 + 授权，业务规则走业务方法与领域不变量，局部更新保留字段存在性（见「陷阱」） |
| 映射内确需纯计算依赖 | 已物化 | `MapContext.Current.GetService<T>()`，需配合 `ServiceMapper` | 查询投影在物化后再调用依赖 |

无参 `src.Adapt<TDest>()` 使用 `TypeAdapterConfig.GlobalSettings`。默认约定可用这个入口，应用开始处理请求或任务后保持映射配置稳定。采用独立配置时，向 `Adapt`、`BuildAdapter`、`ProjectToType` 传入同一实例，或使用绑定该配置的 `IMapper`。

> 值类型上有个细节：无参 `Adapt<TDest>()` 的签名是 `Adapt<TDestination>(this object? source)`（源码 `TypeAdapter.cs`），源会被装箱；`Adapt<TSource, TDestination>()` 是泛型直传、不装箱。高频映射值类型时用后者。

## 需要自定义规则时：`IRegister` + 实例

```csharp
public sealed class OrderMappingConfig : IRegister
{
    public void Register(TypeAdapterConfig config)
    {
        // 只写偏离约定的部分：同名成员自动对齐，此处只有派生字段
        config.NewConfig<Order, OrderSummaryDto>()
            .Map(d => d.LineCount, s => s.Lines.Count);
    }
}
```

- 在同时可见源与目标的边界配置映射。可以与目标 DTO 一同放置，只要符合现有依赖方向。需要 ORM 的写回配置归数据访问边界。
- 组合根一次性组装。下例的普通 Mapper 只持有定稿配置，且映射规则可并发执行，适合在此注册为 Singleton：

```csharp
using Mapster;
using MapsterMapper;

var mapConfig = new TypeAdapterConfig();
mapConfig.Scan(typeof(OrderMappingConfig).Assembly);   // 或 Apply(register...)

builder.Services.AddSingleton(mapConfig);
builder.Services.AddSingleton<IMapper>(sp => new Mapper(sp.GetRequiredService<TypeAdapterConfig>()));
```

- 普通 `Mapper` 按使用边界选择注册生命周期。核对目标版本 `AddMapster()` 的注册行为。若只注册 Transient `IMapper` → `Mapper`，有显式配置时 Microsoft DI 可选择 `Mapper(TypeAdapterConfig)`，否则使用无参构造和 `GlobalSettings`。需要明确配置来源时用显式工厂注册。
- 优先在调用方显式注入计算依赖。确需在 Mapster 表达式内取纯计算依赖时，用 `Mapster.DependencyInjection` 的 `ServiceMapper(IServiceProvider, TypeAdapterConfig)`，显式注册配置、按所注入服务选择生命周期并保证有效 Scope。`MapContext.Current.GetService<T>()` 限这类映射适配配置，依赖解析原因写入 XML 注释。业务代码通过显式依赖协作，查询投影不调用这一路径。
- 在组装点完成配置，再编译或发布给调用方。`NewConfig` 替换已有类型对，`ForType` 取现有规则，不能假定会清理已编译缓存。需要隔离规则时构建独立配置；使用 `Fork` 前核对缓存键与配置复用边界。
- 区分派生类型映射与嵌套成员映射。Mapster 默认允许源类型隐式继承映射规则，目标隐式继承默认关闭。父对象的类型对规则也不会自动覆盖所有嵌套类型对；有需要时显式配置并测试。

## 常用配方

| 需求 | 写法 |
|---|---|
| 拼接/派生字段 | `.Map(d => d.FullName, s => s.FirstName + " " + s.LastName)` |
| 嵌套属性拼到目标同名（拍平） | **不用写**：`Supervisor.Name` → `SupervisorName` 自动；反向才需 `.Unflattening(true)` |
| 不暴露内部字段 | 目标 DTO 不声明该属性即不映射；要锁成白名单则 `.IgnoreNonMapped(true)` + 显式 `.Map` |
| 更新实体时 `null` 表示保留 | 对允许写入的成员配置 `.IgnoreNullValues(true)`，再 `mapper.Map(dto, entity)` |
| 有意启用按主键复用 EF 实体 | 基础设施层用 `dto.BuildAdapter(config).EntityFromContext(db).AdaptTo(entity)`（`Mapster.EFCore`）。源映射须能提供所有主键值，否则表达式构建失败。`Find` 可查库，按目标写回时找不到匹配实体会回退到传入的目标。先校验授权和工作单元中的实体标识，导航仍按业务键同步 |
| record / 只读构造器 | `.MapToConstructor(true)`，或 `.ConstructUsing(s => new D(s.Id, s.Name))` |
| 双向映射（含 unflatten） | `.TwoWays()`，**必须在后续 `.Map(...)` 之前调用** |
| 每次映射的运行时参数 | `poco.BuildAdapter().AddParameters("user", name).AdaptToType<Dto>()` + `MapContext.Current.Parameters["user"]` |
| 同对象图里的引用复用 / 防环 | `.PreserveReference(true)`；不支持的场景改用 `.MaxDepth(n)` |

## 可选加固：让「漏字段 / 改名」在启动期暴露

Mapster 不靠人看代码，而是提供配置校验：

```csharp
mapConfig.RequireDestinationMemberSource = true;   // 目标成员必须有来源或显式 Ignore
mapConfig.Compile();                               // 校验并预编译
```

`Compile()` 遍历已登记的类型对，验证对象创建和写回。启用 `RequireDestinationMemberSource` 后，未登记类型对在首次映射编译时也会检查成员来源。要将纯约定类型对纳入启动期预编译，显式登记：

```csharp
mapConfig.ForType<Product, ProductDto>();
```

- 放在组装点（启动即失败）或一条配置校验测试里；`IMapper.Config` 暴露的就是同一个实例。
- 只校验指定类型对可用 `Compile(typeof(Product), typeof(ProductDto))`。投影用 `CompileProjection()` 或目标类型对重载检查表达式构建，再由实际数据库验证翻译与结果。

## 陷阱

- **映射要纯**：不在普通映射配置里查库、发 HTTP、写日志。`AfterMapping` 只用于对象映射，`ProjectToType` 不执行该回调。需要后处理时在物化后显式处理。
- **投影路径**（`ProjectToType`）使用目标数据库测试生成的 SQL 与结果，覆盖空导航等契约边界。若表达式不能翻译，先以 LINQ 过滤并选取需要的标量或中间查询形状，物化后再由 Mapster 生成 DTO。
- **对象图**：对象映射遇到共享引用或环时，按类型对选择 `PreserveReference`、`MaxDepth` 或裁剪边界 DTO。查询投影不会应用 `PreserveReference`，循环映射选有限深度或调整 DTO 形状，并验证目标提供程序。
- **外部输入写回先授权，再按字段所有权设允许列表**。由用例确认调用方能修改实际资源及请求字段。使用明确的写入 DTO 或 `.IgnoreNonMapped(true)` 与显式成员配置，保护主键、审计列、状态与并发标记。状态迁移通过领域方法执行。验收拒绝越权和受保护字段被提交的路径。
- **局部更新保留字段存在性**。没有匹配的源成员时默认跳过；源声明的匹配成员为 `0` 或 `null` 时可能覆盖目标，即使值来自反序列化默认值。契约规定「缺省保留、明确 null 清空」时，保留字段存在性并用 `IgnoreIf` 等规则按存在性跳过。带条件的 `.Map` 无匹配分支时可能写默认值，不能替代跳过规则。分别验证缺省与明确清空。
- **已跟踪的导航集合按业务键同步**。默认写回可能替换集合，造成关系变化或孤儿删除。`UseDestinationValue` 可以复用集合实例，清空填充也不能保留每个元素的跟踪身份。需要维护身份与领域不变量时，将导航排除在映射之外并由用例协调更新。

## 自检（看到这些就先改，再解释）

- 出现了 `new XxxDto {` 后面跟一串同名赋值。
- 出现了 `ToDto()` / `ToXxx()` / `XxxMapper` 这类只为搬运字段的静态方法。
- 出现了 `.Select(x => new XxxDto { ... })` 的逐字段拷贝。
- 同一个 DTO 在两处以上用不同的手写代码转换。
- 反过来：为**纯同构**类型对写了 `.Map(d => d.X, s => s.X)` 这类逐成员抄写，或给每对类型都建空配置类（除非有意纳入启动校验）。
- 有了自定义配置，调用点却用无参 `Adapt<T>()` 或没传 config 的 `ProjectToType<T>()`。

## 参考

- [Mapster 官方文档](https://github.com/MapsterMapper/Mapster/tree/master/docs/articles)
- [DI 与 ServiceMapper](https://github.com/MapsterMapper/Mapster/blob/master/docs/articles/packages/Dependency-Injection.md)
- [EF Core 写回与投影](https://github.com/MapsterMapper/Mapster/blob/master/docs/articles/packages/EF-6-and-EF-Core.md)
- [配置校验与编译](https://github.com/MapsterMapper/Mapster/blob/master/docs/articles/configuration/Config-validation-and-compilation.md)
