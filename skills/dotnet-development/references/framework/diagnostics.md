# 日志与异常处理

## 日志（结构化 + `ILogger<T>`）

```csharp
public sealed class OrderService
{
    private readonly ILogger<OrderService> _logger;
    public OrderService(ILogger<OrderService> logger) => _logger = logger;

    public void Place(string orderId, decimal amount) =>
        _logger.LogInformation("订单已创建 {OrderId}，金额 {Amount}", orderId, amount);
}
```

- 注入 `ILogger<T>`，**不要** `Console.WriteLine`，也不要在业务代码里依赖 Serilog/NLog 等具体实现（在组装点接入 provider）。
- 用**结构化占位符**（`{OrderId}`），不要把值拼进消息字符串——否则无法按字段检索。
- 级别：`Trace/Debug` 诊断、`Information` 业务里程碑、`Warning` 可恢复异常、`Error` 需关注的失败、`Critical` 致命。
- 记录必要的诊断上下文与异常：`_logger.LogError(ex, "... {Id}", id)`。将日志发送给共享接收方前按 `security.md` 检查字段和异常信息。
- 高频数据优先用聚合、限频或采样控制诊断量，持续写入时限制接收方的缓冲和保留量。保留关键故障及必要的定位上下文。

## 异常处理

- 异常表达**真正异常**，不作普通控制流。
- 只捕获**能处理**的异常；否则 `throw;` 继续向上（用 `throw;` 而非 `throw ex;`，保留堆栈）。
- 不要 `catch (Exception) { }` 静默吞掉；不要无意义地捕获后重新包装。
- 修复实际失败路径，并保留能重现和定位问题的反馈。禁止通过关闭相关检查或诊断、吞掉异常、伪造数据或成功结果、绕过失败路径来掩盖缺陷。业务契约允许降级时，保留可辨识的降级状态并验证恢复条件。
- 补上下文时保留内部异常：`throw new WeatherGatewayException("调用失败", ex);`
- 按实际 API 合约区分调用方取消与超时。现代 .NET（5+）`HttpClient.SendAsync` 的超时可表现为封装 `TimeoutException` 的 `OperationCanceledException`；韧性策略自己的超时可能抛 `TimeoutRejectedException`。不要把所有 `TaskCanceledException` 都归类为超时。
  ```csharp
  catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; } // 主动取消
  catch (OperationCanceledException ex) when (ex.InnerException is TimeoutException)
  {
      throw new TimeoutException("天气服务请求超时。", ex);
  }
  ```
- 按条件选择是否捕获时使用 `when`。边界层（Controller、中间件、UI）将故障映射为协议结果或用户提示；履行恢复、补偿或补充上下文的内部层也可处理异常。
- **不要每层都 `catch` + 记日志 + `throw`**：同一异常被反复记录，日志噪音且丢失“谁真正处理了”的信号。异常只在**能处理或需要补充上下文**的层捕获并记录一次。
