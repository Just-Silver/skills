# HttpClient / `IHttpClientFactory`

`HttpClient` 在创建连接时解析 DNS。长期复用连接需配置连接更新策略，按请求反复创建和释放独立连接池会增加端口耗尽风险。

按目标版本选一种策略：

1. **`IHttpClientFactory` typed client（首选）**：
   ```csharp
   services.AddHttpClient<IWeatherGateway, WeatherGateway>((sp, http) =>
   {
       var opt = sp.GetRequiredService<IOptions<WeatherOptions>>().Value;
       http.BaseAddress = new Uri(opt.BaseUrl);
       http.Timeout = TimeSpan.FromSeconds(opt.TimeoutSeconds);
   });
   ```
   - typed client 是 **Transient**。工厂默认以 2 分钟为 handler 生命周期，新建客户端时可以取得轮换后的 handler。
   - Singleton 需要此类客户端时，注入 `IHttpClientFactory`，按操作调用 `CreateClient("已配置的名称")`。持有同一个 typed client 无法取得轮换后的 handler。
   - 工厂为 handler 使用独立的 DI Scope；不要在池化 handler 中缓存请求级身份、令牌或 Scoped 状态。按请求将值传给 `HttpRequestMessage`，或使用不参与池化的外层 handler。
2. **长生命周期 client + `PooledConnectionLifetime`**：`static`/Singleton client，设 `SocketsHttpHandler.PooledConnectionLifetime`（如 2 分钟）。

- 需要重试、熔断或超时时，可用 `.AddStandardResilienceHandler()`（`Microsoft.Extensions.Http.Resilience`）。为同一客户端配置一套管线。默认重试覆盖所有 HTTP 方法，重试会产生副作用的操作前验证幂等性，否则按操作关闭重试，例如 `options.Retry.DisableForUnsafeHttpMethods()`。
- 依赖 Cookie 会话时，默认选用第二种策略，为每个需要隔离的会话拥有独立的 handler 和 `CookieContainer`。工厂池化会在复用同一 handler 的客户端间共享容器，轮换时也会丢失其中的 Cookie。

## 参考

- IHttpClientFactory — https://learn.microsoft.com/dotnet/core/extensions/httpclient-factory
- HttpClient guidelines — https://learn.microsoft.com/dotnet/fundamentals/networking/http/httpclient-guidelines
- HTTP resilience — https://learn.microsoft.com/dotnet/core/resilience/http-resilience
