---
name: dotnet-development
description: Use for C#/.NET development tasks, including architecture, implementation, refactoring, and code review. Only apply to .NET-related work.
---

# .NET 开发规范

<!-- 职责：个人工程约定、开发红线、参考路由和验收；不写：框架 API 详解或审查记录。 -->

---

## 开发红线

发现以下错误时先停止沿用该实现，读取 `references/framework-practices.md` 对应小节并修正：

- 根容器或长生命周期 Scope 反复解析短期使用的瞬态对象，且对象或依赖链中有容器拥有的 `IDisposable` / `IAsyncDisposable`，或 Singleton 直接或间接捕获 Scoped。明确所有权与释放边界，使用有限 Scope 或调用方拥有的工厂。
- 静默吞掉异常或掩盖故障；在异步路径阻塞等待；非必要的 `async void`（框架签名要求的回调除外）。
- 后台工作无人观察故障，或生命周期结束时仍在使用即将释放的 Scope、订阅或资源。确认谁停止接收、谁等待在途工作、谁负责释放。
- HTTP 客户端生命周期不当：频繁自行创建连接池或长期持有未配置连接更新的客户端。
- 将不可信输入直接作为受保护写入、SQL 结构、文件访问路径或可反序列化类型，或无条件跳过 TLS 证书验证。

## Overview

这是面向 AI Agent 的个人 .NET 工程手册，用于编写、修改或审查 C# / .NET 代码。遵守项目明确要求和本文的工程红线，区分技术限制、个人技术选型与有适用条件的建议。

> **职责清晰、依赖明确、对象内聚、耦合可控、易于测试和演进。**

通过构造函数显式注入依赖。抽象应服务于实际职责、依赖方向、外部边界、替换需求或测试接缝。内部稳定协作者可直接注入具体类型，一个实现也可以支撑有效的边界。

同一依赖和所有权规则适用于 Web、桌面、控制台、类库和 Worker。经现有宿主或组装点接入依赖，按应用所需功能选择 Generic Host 或 `ServiceCollection`。

## 技术栈基线（统一约定，除非项目已明确另选）

- **DI 容器**：一律 **Microsoft.Extensions.DependencyInjection**（经 `Host.CreateApplicationBuilder` / `Host.CreateDefaultBuilder` 或 `ServiceCollection`）；**不引入** Autofac / Unity / Prism 等第三方容器，也不自研容器。
- **基础设施**：优先 **Microsoft.Extensions.\*** 官方包——`Hosting`、`Configuration.*`、`Options.*`、`Logging.*`、`Http`（`IHttpClientFactory`）、`Http.Resilience`、`Caching.*`、`DependencyInjection`。日志、HTTP、缓存、健康检查都走这些抽象；**配置走项目既有的配置封装**——桌面客户端装了 `Common` 一律用 `ConfigBase<T>` + `AllConfig`，没有该库时应用级配置才用 Options（见 `references/framework-practices.md` 第 2 节）。
- **MVVM**：一律 **CommunityToolkit.Mvvm**；`[ObservableProperty]` **必须**用 partial property 新写法 `public partial string? Name { get; set; }`，**禁止**旧字段式 `private string? _name;`。详见 `references/mvvm-communitytoolkit.md`。
- **对象映射**：一律 **Mapster**。实体 / 领域模型与 DTO、API 契约之间禁止手写逐属性搬运。先检查 Mapster 默认约定，只配置默认行为无法满足的映射，详见 `references/object-mapping.md`。
- **时间与测试**：注入 `TimeProvider`，用 `Microsoft.Extensions.TimeProvider.Testing` 的 `FakeTimeProvider` 控制测试时间。现代 .NET 自带 `TimeProvider`，较早目标框架先确认 `Microsoft.Bcl.TimeProvider` 兼容性。
- **服务生命周期**：按共享范围、状态隔离、并发和释放边界选择。采用 Singleton 时说明长期共享或复用的收益，并验证依赖链，见 `references/framework-practices.md` 的 DI 生命周期。
- **多目标源码（个人偏好）**：按项目正常完整构建的有效配置（含导入）判断。实际面向多个不同 TFM，或用户明确要求同时支持多个 TFM 时，从设计起读取 `references/framework-practices.md` 第 11 节。`-f` 选单个目标或内部构建设置 `TargetFramework` 不改变判断。项目自身同时配置单数和复数属性时先按该节排查冲突。普通单目标保持原状。多目标按 TFM 分目录实现差异，保持各目录在 Visual Studio 中可见，不用 C# 条件编译切换实现。

## When to Use

- 编写 / 修改 / 审查任意 C# / .NET 代码（含 Web、桌面、控制台、类库、后台服务）
- 写 / 改视图、ViewModel、绑定、命令与输入校验，或审查相应代码
- 设计类、服务、模块分层；注册或解析依赖；选择 `Singleton` / `Scoped` / `Transient`
- **实现一个业务流程 / 用例**（要串起多个服务、带顺序、条件或失败口径）——命中即读下方「归谁」
- **决定一个行为放对象里还是抽服务**（实体只剩 get/set、规则浮在外部 Service 里）——命中即读下方「归谁」
- 实体 / 领域模型 ↔ DTO / API 契约的转换（**必读** `references/object-mapping.md`），或正在写逐属性赋值的映射代码
- 纠结“要不要抽接口 / 上工厂 / 建继承体系 / 拆服务 / 用某个设计模式”
- 重构、代码审查，或排查“难测试 / 难维护 / 改动牵连大”的设计

**不适用**：非 .NET 技术栈；纯格式/命名等风格细节（见 `references/design-principles.md` 末节）。

## 归谁：对象 / 能力服务 / 编排（写任何业务逻辑前先过这一关）

先看**谁拥有要约束的状态**，再看**谁负责完成用例和处理失败**。

| 认什么状态 | 归宿 | 例子 |
|------|------|------|
| **只认自己的状态** | 领域对象（方法/属性，非外部过程代码） | `order.Cancel()`、`project.Rename(name)` —— 不写成 `orderService.Cancel(order)` |
| **一项可独立调用的业务或技术能力** | 能力服务 | `IExcelReader.Read(path)`、`IShippingQuote.GetAsync(...)`、`IPdfRenderer` |
| **用例拥有跨协作者的业务顺序、条件、事务或失败处理** | 应用服务（编排） | `ImportOrdersService.ExecuteAsync(path)` |

领域对象可用显式传入的业务值判断自身不变量；涉及其他领域对象但无需 I/O 的业务规则，可由聚合或具名领域策略承载。应用服务负责需要跨边界协调的用例。

| 位置 | 负责 | 禁止 |
|------|------|------|
| **入口**（ViewModel / 命令 / 事件处理器 / Controller / 后台循环） | 适配 UI、协议与宿主。触发已具名的业务用例时取输入、调用该用例、转换结果 | 自行实现跨服务的业务顺序、条件或回滚；把业务流程复制进各入口 |
| **应用服务**（编排） | 执行顺序、用例级条件、事务/补偿、失败口径、结果类型 | 重复实现底层服务已有的能力；自己实现本属领域对象的业务规则 |
| **业务能力服务** | 一项明确、可独立调用的能力 | 一个类塞多个无关能力（`XxxManager` 里 Create/Save/Export/Import/Sync）；把只认对象自身状态的业务规则搬进来 |
| **领域对象** | 自身状态、不变量及聚合内的规则 | 越过聚合边界进行应用编排；依赖容器或 I/O |

**「建了个类」不等于封装完成**：命名用 `XxxService`/`XxxManager` 却只是把一串 `await` 装起来，既不是能力服务（意图不单一）也不是编排（没有用例语义），只是换了个位置的过程式代码。

仅有同职责转发且无新增契约时，直接调用现有能力。职责或抽象的取舍详见 `references/design-principles.md`。

根据入口依赖承担的职责判断归属。子视图模型、配置和宿主协作者可由入口组装或使用。用例级业务顺序、条件与恢复策略归用例。

## 参考文件加载路由

写、改或审查前，从实际实现和受影响的技术行为匹配下表所有适用行，只读取命中的参考文件。任务标题、关键词和首个命中项不能替代这一步。例如可取消的异步查询 ViewModel 同时涉及 MVVM 与框架级异步规则。任务范围扩展、转入实现或验证等新阶段时，重新判断命中项。无法确认仍掌握适用规则时重读对应内容。路径相对于本文件。

| 场景 | 读取 |
|------|------|
| 命中上方「多目标源码」条件的设计、开发、维护、重构或审查 | `references/framework-practices.md` 第 11 节 |
| 抽象、继承、SOLID、模式取舍、依赖边界或业务编排 | `references/design-principles.md` |
| DI 生命周期、资源与订阅、任务停止、异步与并发、持续数据、数据访问与一致性、文件持久化、外部输入与安全边界、Options、日志、HTTP、异常 | `references/framework-practices.md` |
| 实体与 DTO / API 契约转换、写回、`ProjectToType` 投影 | `references/object-mapping.md` |
| 宿主启动与退出、Composition Root、窗口 / 文档作用域、Web / 桌面 / 控制台 / Worker 组装 | `references/app-composition.md` |
| MVVM 视图（XAML / AXAML / code-behind）、ViewModel、绑定、`ICommand`、校验、消息 | `references/mvvm-communitytoolkit.md` |

## 反模式与修正

| 反模式 | 为什么错 | 改法 |
|--------|----------|------|
| 类内构建并隐藏外部业务依赖（仓储、邮件、HttpClient…） | 使用方无法决定实现或生命周期 | 在组装点注册，通过构造函数注入；工作单元内需新建资源时由明确的所有者或专用工厂创建 |
| Service Locator（`IServiceProvider.GetService`、`Ioc.Default`、静态容器） | 依赖被隐藏，错误从编译期推迟到运行期 | 构造函数注入；确需运行期选择时用抽象工厂/策略 |
| 引入第三方 / 自研 DI 容器 | 与官方生态脱节、多套生命周期语义 | 统一 `Microsoft.Extensions.DependencyInjection`（Generic Host / `ServiceCollection`） |
| 使用静态可变状态或全局上下文隐藏依赖 | 所有权与并发访问路径难以追踪 | 将依赖显式传入，把需要共享的状态交给明确的所有者。无隐藏依赖且无需实例状态的计算可使用静态方法 |
| 领域对象直接访问 ORM、网络或文件系统，或将持久化查询泄露到视图／协议边界 | 不变量受外部 I/O 牵制，查询、事务与释放边界走样 | 按 `references/design-principles.md` 的数据访问决策划定边界，再用对应 ORM / HTTP 规范实现 |
| 万能类：`XxxManager` / `XxxHelper` / `XxxUtil` / 超长 `Service` | 职责发散，一个类多个变化原因 | 按职责拆分，让行为回到所属对象 |
| **贫血模型 + 外部过程代码**：实体拥有业务不变量，实体状态却可随意赋值，所有规则依赖外部服务执行 | 调用方能绕开状态规则，不同入口的行为可能漂移 | 把约束自身状态的行为交还对象，例如 `order.Cancel()`。读模型和 DTO 可保持数据形状 |
| **入口自行编排业务流程**：ViewModel、事件处理器或 Controller 顺序执行导入、持久化与重建索引，兼管业务判断和回滚 | 入口同时承担协议与业务流程，难以独立测试，也容易在多个入口复制 | 把业务流程交给具名用例，入口发起用例并处理结果。判据见上方「归谁」 |
| 为每个类造同形接口，或包装现有能力却没有新增职责或契约 | 增加维护成本，依赖方向与业务边界仍不明确 | 说明新增层具体隔离什么、保护什么或替换什么；用现有实现直接满足的职责不添加中间层 |
| `Console.WriteLine` / 直接依赖具体日志实现 | 无结构、无法分级过滤、业务耦合基础设施 | 注入 `ILogger<T>`，结构化日志 |
| `Environment.GetEnvironmentVariable` 散读配置 | 魔法字符串、无校验、无法热更新 | 走项目既有的配置封装（桌面端装 `Common` 必须用 `ConfigBase<T>`，否则应用级配置用 Options 强类型绑定 + 校验）；判据见 `references/framework-practices.md` 第 2 节 |
| 凭印象调用项目既有库的 API（配置封装、基础设施库） | 成员名/构造方式猜错，编译不过或语义用反（如把暂存副本当生效值） | 先读该库源码与该类型 XML 注释/README，再写调用 |

> **运行时解析边界**：业务代码和生产 ViewModel 禁用 Service Locator。容器解析集中在组装点、显式 Scope 入口和专用工厂，限于各自负责组装的对象。框架适配器无法构造注入时也可在适配边界解析，并用 XML 注释说明原因。调用方通过构造函数接收显式依赖或具名工厂。

## 开发顺序（正向配方）

```
理解职责 → 明确用例与它的具名归属 → 明确对象与边界 → 明确依赖 → 通过 DI 组装 → 实现业务行为 → 保持对象内聚 → 再考虑扩展性
```

**不要**先建一堆目录、接口和抽象，再去找它们存在的理由。

## 提交前自检（REQUIRED）

- [ ] 有可以被组合替代的继承吗？（默认组合 + 注入 + 策略/委托/接口）
- [ ] 有类在内部 `new` 外部业务依赖吗？
- [ ] 有隐藏依赖：Service Locator、全局静态状态、静态可变字段？
- [ ] 有职责过多的类 / 过大的接口 / 超长方法？
- [ ] 有本该属于对象、却被塞进外部 Service 的业务逻辑？（只认对象自身状态的规则留在对象里，别做成贫血模型）
- [ ] 新接口或中间层是否承担明确职责、依赖反转、切断实际边界或提供必要替换/测试接缝？
- [ ] 用例级业务顺序、条件、事务与恢复策略是否有明确归属？入口是否只承担适配与用例调用？
- [ ] 生命周期选择是否与依赖生命周期匹配？有无 captive dependency？
- [ ] 相关任务、订阅和资源是否有明确所有者？停止入口、处理在途工作、观察异常和释放的先后顺序能否在失败及取消时成立？
- [ ] 涉及并发或持续回调时，是否明确共享状态、原子修改、重入策略与过期结果处理？持续接收时是否验证积压和保留上限？
- [ ] 实体与 DTO 转换是否使用 Mapster？写回是否限制字段、资源授权和业务不变量？
- [ ] 涉及持久化修改时，是否按实际风险验证冲突、写入中断、重复请求、部分提交及外部副作用？
- [ ] 涉及外部输入时，是否在边界验证并保护 SQL、路径、敏感信息、反序列化与传输设置？
- [ ] 异常是否被处理或交给明确的异常边界？相关失败路径是否保留诊断并通过正常入口验证？
- [ ] 配置是否按应用级配置与用户可编辑设置的语义选择项目载体？桌面端使用 `Common` 时，两类配置都应经 `ConfigBase<T>` + `AllConfig`。
- [ ] 调用该库 API 前是否读过源码/README，而不是凭印象猜成员名？
- [ ] 用户设置的绑定属性是按“立即生效 / 应用后生效”的语义选的，而不是随手默认一个？

**涉及 UI / MVVM 时追加（视图、ViewModel、命令、绑定、校验有改动就跑一遍）：**

- [ ] 视图里的操作是否归于纯视图行为或宿主适配？业务状态、规则及跨业务协作者的流程是否留在相应层？
- [ ] 同对象属性联动是否使用生成钩子和通知特性？错误状态等框架事件是否在专用事件上刷新？
- [ ] 交互命令是否使用 `[RelayCommand]`？需要可用性条件时，是否正确配置 `CanExecute` 及其失效通知？
- [ ] 需校验的输入是否覆盖未编辑字段和错误状态变化，且提交时能拦截无效输入？
- [ ] 平台控件与宿主操作是否由 UI 适配层负责？业务或 ViewModel 需要平台能力时是否通过合适的边界调用？

按正常入口验证本次改动。涉及 DI 时构建并解析入口，涉及任务或资源时验证停止和释放，涉及生成器时编译实际消费者，涉及持久化时用目标提供程序验证受影响的契约。
