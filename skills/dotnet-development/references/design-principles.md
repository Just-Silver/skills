# .NET 设计原则（design-principles）

> 按 `../SKILL.md` 的路由读取。

## 核心原则

开发 .NET 项目时始终优先遵循：

- **面向对象设计**：让对象承担明确职责，通过对象协作完成业务，而不是堆积过程式代码。
- **组合优于继承**：优先用组合、依赖注入、接口协作复用行为；除非确实存在稳定且合理的 `is-a` 关系，否则不要为复用代码建立继承体系。
- **依赖倒置**：需要隔离实现时，由使用方定义所需契约，使基础设施依赖该契约。稳定的内部协作者可直接依赖。
- **依赖注入优先**：对象需要的依赖通过构造函数注入，避免在类内部主动 `new` 业务依赖。
- **单一职责**：一个类应有清晰、单一的变化原因，避免承担多个领域职责的“万能类”。
- **高内聚、低耦合**：相关行为和数据尽量集中在合适的对象中，对外暴露最少必要的依赖。
- **可测试性优先**：设计时应天然便于替换依赖和单测，而不是开发完再强行加可测试性。

## 面向对象设计

不要把业务逻辑简单堆积在：

- `Service` 中的超长方法
- `Manager`、`Helper`、`Util` 等万能类
- 依赖隐式全局状态的静态入口
- 大量 `if/else` 或 `switch`
- 数据对象 + 外部过程式代码

当某对象拥有某项业务行为时，优先让行为属于该对象，而不是全部放到外部服务里。

不要：

```csharp
orderService.CalculateTotal(order);
orderService.Cancel(order);
orderService.Pay(order);
```

合适的领域模型中应优先考虑：

```csharp
order.CalculateTotal();
order.Cancel();
order.Pay();
```

但**不要为了“面向对象”而强行制造复杂的领域对象**。对象职责应来源于实际业务，而不是设计形式。

### 跨对象的协作编排

将用例级的业务顺序、条件、事务与失败处理放在具名的应用对象（`PlaceOrder`、`SubmitOrder`），入口转换请求、调用用例并转译结果。协议认证与入口访问门槛、界面状态、计时及宿主取消可由相应适配层处理，具体资源的授权由掌握主体、操作和资源的边界作出。能力服务可以协调实现同一能力所需的技术协作者，例如文件存储协调序列化与原子替换。

```csharp
// ❌ 入口按顺序拼协作者：编排复制到每个入口，入口随之膨胀
await validator.ValidateAsync(id, ct);
await orderApi.SaveAsync(draft, ct);
await fileStorage.UploadAsync(path, ct);

// ✅ 入口只调一个具名用例，顺序、条件与失败口径都在它里面
await submitOrder.SubmitAsync(draft, ct);
```

领域行为应由拥有状态的对象控制。能表达同一聚合不变量的行为由聚合处理，独立的纯业务判断可提取具名领域策略。只有一次同职责转发且没有新增契约时，沿用现有能力。

## DI 与依赖管理

### 构造函数注入（默认）

```csharp
public sealed class OrderService
{
    private readonly IOrderStore _orders;
    private readonly TimeProvider _clock;

    public OrderService(IOrderStore orders, TimeProvider clock)
    {
        _orders = orders;
        _clock = clock;
    }
}
```

避免：

```csharp
public class OrderService
{
    public void Execute()
    {
        var orders = new SqlOrderStore(); // 选择实现与释放时机被藏在用例里
    }
}
```

由组装点提供外部依赖。若对象的职责包含按操作创建并管理资源，可显式接受工厂或为资源提供明确的本地所有权。

### 避免隐藏依赖

不要通过以下方式隐藏依赖：

```csharp
ServiceLocator.Get<IOrderStore>();
Global.Current.Orders;
```

纯计算、无隐藏依赖的静态方法与扩展方法可以直接使用。需要时钟、外部 I/O 或共享状态时，通过参数或构造函数表达依赖与所有权。业务代码禁止使用服务定位器。

## 抽象与边界

先列出新增层提供的具体价值，再选择接口、具名具体类型、委托或现有 API：

- 当使用方需要独立契约、倒置依赖、替换实现或隔离外部边界测试时，定义最小能力。一个实现足以成立，例如应用用例依赖 `IEmailSender`，即使目前只有 SMTP 提供程序。
- 内部稳定协作者直接注入具体类型。同形转发只有在承担明确契约或隔离责任时才保留，例如持久化端口避免查询类型泄露到核心模块。
- 检查抽象暴露的参数、结果、失败和生命周期。若仍要求调用方理解底层技术或配合内部调用顺序，边界尚未建立。不要为单纯替换内部实现细节而复制其整个 API。

最小能力示例：

```csharp
public interface IEmailSender
{
    Task SendAsync(string recipient, string subject, string body, CancellationToken ct);
}
```

而不是暴露包含大量无关能力的接口：

```csharp
public interface IEmailService
{
    Task SendAsync(...);
    Task DeleteAsync(...);
    Task ConfigureAsync(...);
    Task GetStatisticsAsync(...);
    Task ExportAsync(...);
}
```

## 继承

默认优先：**组合、依赖注入、策略、委托、接口**，而不是 **基类、子类、多层继承**。

继承适用于稳定且可替换的父类型契约，或框架要求继承的扩展点。仅需复用一段行为时优先提取可组合的实现。

## SOLID

- **S 单一职责**：职责清晰，避免万能类。
- **O 开闭**：扩展新行为优先通过组合、策略、实现替换完成，而不是不断修改巨大条件分支。
- **L 里氏替换**：子类型必须真正满足父类型契约。
- **I 接口隔离**：接口保持小而明确，只暴露使用者真正需要的能力。
- **D 依赖倒置**：需要独立演进的策略与基础设施，通过使用方拥有的契约协作。

**不要为了形式上的 SOLID 引入不必要的抽象、工厂、泛型或层次结构。**

## 条件分支与多态

当业务存在多个**稳定且可扩展**的行为变体时，优先策略 / 多态 / 组合：

```csharp
public interface IPricingStrategy
{
    decimal Calculate(Order order);
}
```

比不断扩展 `switch (order.Type) { ... }` 更适合长期演进。但简单、固定、不会扩展的判断**不需要**为了“多态”而复杂化。

## 类与方法设计

优先：`sealed`（无继承需求时）、`readonly`（依赖/状态不被意外重新赋值）、小而明确的方法、明确的参数与返回值、适合场景的不可变数据结构、`CancellationToken`、`async/await`。

避免：超大类、超长方法、深层嵌套、参数过多、布尔参数驱动大量不同逻辑、魔法字符串/数字、隐式全局状态。

当一个类开始承担明显不同的职责时，应**拆分**，而不是继续加功能。

## 状态管理

尽量减少共享可变状态。优先：局部状态、对象自身状态、明确生命周期、通过依赖传递状态。

需要共享可变状态时，先标明持有者、读写路径和一致性边界。并发选择与回归方式见 `framework/async.md`。

## 数据访问

先判断职责与现有依赖方向，再选择用 ORM 的位置：

| 职责 | 决策 |
|---|---|
| 领域对象或纯业务策略 | 维护自身不变量，接收已经取得的业务值或对象。数据库查询、连接、跟踪状态和 I/O 由其调用者或基础设施处理 |
| 用例需要隔离持久化 | 当核心模块需独立于 ORM、现有依赖方向要求倒置、需替换持久化或隔离外部 I/O 测试时，使用表达业务查询或写入意图的边界。持久化实现负责数据库查询、跟踪与提交机制。只需复用查询时可在既有边界提取具名查询 |
| 项目允许用例直接依赖 ORM | 以数据为中心的查询、CRUD 或垂直切片可以在负责该操作的边界注入 `DbContext`。由该边界管理查询、事务与跟踪，并在离开边界前物化结果。领域对象和 UI 不承担 ORM 操作 |

用例决定哪些修改必须共同提交及如何处理失败。由能覆盖整个修改集的数据访问边界持有工作单元，并负责开启与提交事务。在 ORM 直连的设计中，用例可同时承担这一边界。多个组件参与修改时，复用同一工作单元，或在明确支持的情况下共享事务。ORM 与项目已有实现已提供所需能力时，不添加同形 `Repository`、`UnitOfWork`、`DatabaseService`，也不为套用固定分层体系移动已有职责。

持久化与工作单元的实现见 `framework/data.md`，实体与边界契约间的转换见 `object-mapping.md`。

## 可测试性

设计时默认考虑：依赖是否可替换？时间是否可控？外部 IO 是否可隔离？业务规则是否可独立测试？

测试跟随实际边界。确定性测试使用可控时间（注入 `TimeProvider`，测试使用 `FakeTimeProvider`，避免散读 `DateTime.Now`）和明确的外部 I/O 接缝。SQL 翻译、唯一约束和事务等数据库行为通过目标提供程序验证。

不要为了测试而给生产代码加大量特殊入口；正确的设计本身应具备可测试性。

## 设计取舍

不要机械套用设计模式。实现功能前优先自问：

```
职责是谁的？
这个对象为什么需要这个依赖？
这个依赖应该由谁提供？
新增层承担哪项契约或隔离职责？
这个行为是否应该属于对象本身？
是否真的需要抽象？
是否真的需要继承？
是否可以通过组合解决？
```

**禁止为了展示架构而制造架构。** 简单实现已能满足需求时，不要为“企业级架构”额外增加 `Factory`、`Manager`、`Handler`、`Wrapper`、`Adapter`、`Repository`、`BaseService`、`BaseManager` 等没有实际价值的中间层。

## 现代 .NET 优先（按需）

`record` / `record struct`、`required`、nullable reference types、集合表达式、primary constructor、`System.Text.Json` 源生成、`TimeProvider`。以清晰度和实际需求为准，不为新而新。

## 代码风格（补充，非重点）

- 命名、格式、`var` 使用、`using` 位置等遵循项目现有 `.editorconfig` 与团队约定；无约定时参照 [.NET Coding Conventions](https://learn.microsoft.com/dotnet/csharp/fundamentals/coding-style/coding-conventions)。
- 能用分析器（Roslyn analyzers / `.editorconfig`）强制的风格，交给工具，不要写进规范靠人记。
