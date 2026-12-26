# 应用组装与项目结构

> 适用于应用与宿主的组装。类库可提供注册扩展，由宿主拥有最终容器。

## 核心：Composition Root

应用使用 DI 时，在一个**组装点（Composition Root）**注册服务、构建容器并解析根对象。使用项目已有宿主或 `ServiceCollection`，由拥有该容器的入口负责释放。

- ASP.NET Core 通常用 `Program.cs` 中的 `WebApplicationBuilder.Services`。桌面与控制台可以引入 Generic Host，或只用 `Microsoft.Extensions.DependencyInjection`。
- 按 `../../SKILL.md` 的运行时解析边界组装。组装点解析根对象，作用域入口和专用工厂解析所拥有的入口对象。框架适配器确需按运行时类型解析时（例如导航页面），在 XML 注释写明为何无法构造注入。由适配器把组装结果交给使用方。

需要统一启动和停止托管服务、配置与日志时选用 `Microsoft.Extensions.Hosting`。只需容器时选用 `ServiceCollection`。桌面 UI 的 MVVM 与 HTTP 依赖按实际功能引入。

## 常见错误

1. **桌面或控制台将外部依赖藏进界面或入口**：采用项目宿主或 `ServiceCollection` 在组装点注册，显式注入协作者。
2. **把容器当 Service Locator**：业务代码和生产 VM 通过构造函数接收协作者，运行时解析遵循 `../../SKILL.md` 的组装边界。
3. **重复构建根容器**：各容器会分别创建自身拥有的 Singleton。→ 在现有根容器下创建 Scope。
