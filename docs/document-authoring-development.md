<!-- 职责：说明文档创作工具的开发、验证和发布方式；不写：创作规则、作者操作手册或单次测试日志。 -->
# 文档创作工具维护

产品边界见[设计方案](document-authoring-design.md)，项目格式与命令见[工作区契约](../skills/document-authoring/references/workspace.md)。`src/DocTool/Web/` 是工作台，`skills/document-authoring/assets/` 是阅读器。两者在编译时嵌入 EXE，使用扁平资源名。任一处更新都要重新发布，单独覆盖安装目录内的 JS 不会改变已嵌入的版本。

## 本地验证

使用 Windows x64、.NET 10 SDK、Visual Studio 的 MSVC x64 工具和 Windows SDK。`RuntimeFrameworkVersion` 同步控制运行包和 Native AOT 编译器、链接器版本。升级时核对还原结果中的 `Microsoft.DotNet.ILCompiler`、`runtime.win-x64.Microsoft.DotNet.ILCompiler` 和 `Microsoft.NET.ILLink.Tasks`，仅升级运行时可能保留 SDK 自带的旧编译器。

```powershell
$out = Join-Path $env:TEMP ('doc-tool-' + [guid]::NewGuid())
dotnet publish src/DocTool -c Release -r win-x64 -o $out
if ($LASTEXITCODE) { throw '发布失败' }
$env:DOC_TOOL = Join-Path $out 'doc-tool.exe'
dotnet test tests/DocTool.Tests -c Release
if ($LASTEXITCODE) { throw '测试失败' }
Get-FileHash $env:DOC_TOOL
```

测试通过 `DOC_TOOL` 调用候选 EXE。验证完整的工作台交互、断网解压阅读及敏感附件处理后，将这一份 EXE 放入 `skills/document-authoring/tools/`，核对哈希。仅技能树随安装脚本分发。升级前退出旧进程，避免 Windows 锁定旧目录。隔离试装需同时指定 `JSS_ARCHIVE_URL` 和临时 `JSS_SKILLS_DEST`，覆盖首次安装、更新、重复安装和卸载。干净 Windows 环境另做启动、上传、批注、确认、重启恢复与离线构建验证。
