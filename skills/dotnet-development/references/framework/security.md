# 输入与安全边界

- **入口与授权**：在 HTTP、文件、消息等信任边界校验外部输入的格式、类型、大小与允许值。资源授权以可信身份、请求操作和实际资源为准，涉及多租户时同时限定租户。读取与写回使用一致的权限边界。对象保护自身业务不变量，内部调用沿用已验证的契约。
- **SQL**：优先使用查询 API 或参数化命令。参数承载数据值。列名、排序和其他动态结构使用已知选项到固定表达式或标识符的映射，禁止拼接原始输入。EF Core `FromSql`（7.0+）或 `FromSqlInterpolated` 保留插值参数化。使用 `FromSqlRaw` 时将值作为参数单独传入，避免先把外部值插入普通 SQL 字符串。
- **文件与归档**：受控目录内读写时，以该根规范化路径并校验目录边界。归档用受控的解压目录，限制实际展开字节、条目数和覆盖策略。考虑目录链接、重解析点与路径检查期间的外部修改，拒绝越界条目。解压失败时清理暂存的部分结果。
- **敏感信息**：凭据通过项目认可的秘密来源提供。日志、异常、配置示例与客户端响应对令牌、连接密钥、完整敏感负载和不必要的个人数据使用最小披露，按需脱敏；共享环境不要开启 ORM 敏感数据日志。
- **反序列化与 TLS**：不可信数据反序列化到明确输入类型，按契约验证字段。多态仅允许预先确定的类型，不按输入任意解析 CLR 类型，禁用 `BinaryFormatter` 等不安全反序列化机制。HTTPS 保留证书和主机名验证；开发或内网使用受信任的证书或 CA。
- 验收适用的拒绝路径，检查被拒请求未写入、未越界，且响应及日志没有泄露敏感值。

## 参考

- 不可信输入 — https://learn.microsoft.com/ef/core/querying/sql-queries · https://learn.microsoft.com/dotnet/api/system.io.compression.zipfile.extracttodirectory · https://learn.microsoft.com/dotnet/standard/serialization/binaryformatter-security-guide
