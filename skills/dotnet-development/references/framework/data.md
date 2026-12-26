# 数据访问边界

- ORM 放在哪个边界见 `../design-principles.md` 的「数据访问」。以下规则适用于该边界中的查询、跟踪和保存，不依赖固定分层或包装接口。
- EF Core `DbContext` 默认对应短生命周期工作单元，不登记为全局 Singleton。立即等待其异步操作完成；并行工作单元各用独立上下文。窗口或编辑会话确实是一个有明确终点的编辑工作单元时，数据访问边界可在该会话持有上下文。串行访问，限定跟踪对象范围，明确如何处理陈旧数据与保存冲突，在会话结束且相关操作完成后释放。长期打开且持续处理独立操作的窗口按操作创建上下文。
- `AddDbContext` 默认 Scoped，可用于与工作单元对齐的 Web 请求或应用作用域。桌面与后台任务采用此注册时在合适的入口创建有限 Scope。
- 桌面独立数据库操作优先 `AddDbContextFactory<TContext>`，注入 `IDbContextFactory<TContext>`，每个工作单元 `await using var db = await factory.CreateDbContextAsync(ct);`。工厂默认 Singleton，配置和依赖也须适合 Singleton。依赖 Scoped 的租户等配置时，显式选择适当工厂生命周期并在相应 Scope 内解析，或通过工厂传入操作所需数据。调用方释放 `CreateDbContext*` 创建的上下文。另从 DI 解析 `TContext` 时按容器所有权处理，`AddDbContextFactory` 也提供该便利注册，默认 Scoped。
- `SaveChangesAsync` 不结束生命周期。提供程序支持事务时，一次保存默认原子提交。跨多次保存需要统一原子性时显式划定事务；启用执行重试策略时通过该策略执行整个事务单元。只读查询按需 `AsNoTracking`。
- 不依赖 GC 代替确定性释放。不为使用 EF Core 强制整个应用采用 Scoped。

## 数据一致性

- 读取后按旧值修改可能覆盖并发写入。按业务选择原子条件更新、并发令牌或事务隔离；处理受影响行数或并发冲突，按语义返回冲突、重新读取后重算或合并。避免把旧值直接重放到最新记录。
- 「先查无记录、再新增」不能单独保证唯一。让数据库约束落实唯一性及适合在数据库保证的不变量。EF Core `SaveChanges` 的插入唯一冲突通常是 `DbUpdateException`，按内部提供程序异常与错误码识别，避免将它按 `DbUpdateConcurrencyException` 或一般可重试故障处理。
- 将需要一同成功的数据库修改放在同一事务边界。文件、消息和 HTTP 副作用通常不受该事务回滚。明确提交失败、外部调用失败及结果不明时如何恢复。需要可靠投递时可将待投递记录与业务数据同事务保存，再由独立工作重试。重试写入时使用能在持久化边界去重的稳定操作标识或等价幂等约束；确认执行策略重放范围内的副作用也可安全重放。
- `ExecuteUpdate`、`ExecuteDelete` 或直接 SQL 不会同步 EF Core 已跟踪对象，也不会由 `SaveChanges` 自动合并事务与并发检查。若混用，隔离上下文或显式协调事务、并发条件和跟踪状态，再保存。刷新前处理本地待提交的改动，避免用旧跟踪值覆盖直接更新。
- 验收覆盖实际风险：两个工作单元修改同一行、竞争创建相同唯一键、重复调用及中途故障，选用真实目标数据库或项目使用的关系型提供程序。

## 参考

- EF Core 工作单元及工厂 — https://learn.microsoft.com/ef/core/dbcontext-configuration/
- EF Core 事务 — https://learn.microsoft.com/ef/core/saving/transactions
- EF Core 并发、重试与直接更新 — https://learn.microsoft.com/ef/core/saving/concurrency · https://learn.microsoft.com/ef/core/miscellaneous/connection-resiliency · https://learn.microsoft.com/ef/core/saving/execute-insert-update-delete
