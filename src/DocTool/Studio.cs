using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace DocTool;

internal static class Studio
{
    public static async Task Run(Workspace w, Reviews reviews, bool open)
    {
        using var stop = new EventWaitHandle(false, EventResetMode.ManualReset, w.Instance + "-stop", out var created);
        if (!created)
        {
            Console.WriteLine("该文档工作台已在运行。");
            return;
        }
        var token = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
        var cookie = "doc-" + token[..16];
        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { ContentRootPath = AppContext.BaseDirectory });
        builder.Logging.ClearProviders();
        builder.Logging.AddSimpleConsole(o => o.SingleLine = true);
        builder.Logging.SetMinimumLevel(LogLevel.Warning);
        builder.WebHost.ConfigureKestrel(o =>
        {
            o.Listen(IPAddress.Loopback, 0);
            o.Limits.MaxRequestBodySize = 96 * 1024 * 1024;
        });
        builder.Services.AddSingleton(w);
        builder.Services.AddSingleton(reviews);
        builder.Services.AddSingleton<Changes>();
        builder.Services.AddHostedService(sp => sp.GetRequiredService<Changes>());
        builder.Services.AddSingleton<StudioFiles>();
        await using var app = builder.Build();
        var files = app.Services.GetRequiredService<StudioFiles>();
        var changes = app.Services.GetRequiredService<Changes>();
        var log = app.Logger;
        app.Use(async (ctx, next) =>
        {
            var req = ctx.Request;
            var res = ctx.Response;
            res.Headers.CacheControl = "no-store";
            res.Headers.XContentTypeOptions = "nosniff";
            res.Headers["Referrer-Policy"] = "no-referrer";
            res.Headers.ContentSecurityPolicy = "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'";
            var host = "127.0.0.1:" + ctx.Connection.LocalPort;
            if (req.Host.Value != host) { res.StatusCode = 403; return; }
            if (req.Path == "/" && HttpMethods.IsGet(req.Method) && req.Query["key"] == token)
            {
                res.Cookies.Append(cookie, token, new CookieOptions { HttpOnly = true, SameSite = SameSiteMode.Strict, Path = "/" });
                res.Redirect("/");
                return;
            }
            var previewFile = req.Path.StartsWithSegments("/resources", out var rest) && rest.StartsWithSegments("/" + files.ResourceKey);
            if ((!previewFile && req.Cookies[cookie] != token) ||
                (HttpMethods.IsPost(req.Method) && (req.Headers.Origin != "http://" + host || req.Headers["X-Doc"] != "1")))
            {
                res.StatusCode = 403;
                return;
            }
            try { await next(ctx); }
            catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested) { }
            catch (Exception ex) when (!res.HasStarted)
            {
                log.LogWarning("工作台请求失败 {Path}: {Reason}", req.Path, ex.Message);
                res.StatusCode = ex is FileNotFoundException ? 404 : 400;
                var msg = new JsonObject { ["error"] = ex.Message };
                await Json(ctx, msg);
            }
        });
        app.MapGet("/", ctx => Text(ctx, Workspace.Resource("web/index.html"), "text/html"));
        app.MapGet("/favicon.ico", (HttpContext ctx) => { ctx.Response.StatusCode = 204; return Task.CompletedTask; });
        app.MapGet("/ui/{name}", (HttpContext ctx) =>
        {
            var name = Workspace.CheckName((string)ctx.Request.RouteValues["name"]!);
            return Text(ctx, Workspace.Resource("web/" + name), Mime(name));
        });
        app.MapGet("/preview", (HttpContext ctx) =>
        {
            ctx.Response.Redirect($"/resources/{files.ResourceKey}/preview{ctx.Request.QueryString}");
            return Task.CompletedTask;
        });
        app.MapGet("/resources/{key}/preview", (HttpContext ctx) =>
        {
            if ((string?)ctx.Request.RouteValues["key"] != files.ResourceKey || ctx.Request.Cookies[cookie] != token)
            {
                ctx.Response.StatusCode = 403;
                return Task.CompletedTask;
            }
            var origin = "http://" + ctx.Request.Host.Value;
            var resourceRoot = origin + "/resources/" + files.ResourceKey + "/";
            ctx.Response.Headers.ContentSecurityPolicy = $"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' {resourceRoot}; style-src 'unsafe-inline' {resourceRoot}; img-src data: blob: {resourceRoot}; media-src {resourceRoot}; font-src data: {resourceRoot}; base-uri {origin}; frame-ancestors {origin}; form-action 'none'";
            var html = w.Locked(() => files.Preview(ctx.Request.Query["theme"].ToString()));
            return Text(ctx, html, "text/html");
        });
        app.MapGet("/resources/{key}/{**path}", (HttpContext ctx) =>
        {
            if ((string?)ctx.Request.RouteValues["key"] != files.ResourceKey) return Task.FromException(new InvalidDataException("资源已过期"));
            var relative = (string?)ctx.Request.RouteValues["path"] ?? "";
            var file = files.PreviewResource(relative);
            ctx.Response.Headers.AccessControlAllowOrigin = "null";
            ctx.Response.Headers.ContentSecurityPolicy = "sandbox; default-src 'none'";
            ctx.Response.ContentType = Mime(file);
            return ctx.Response.SendFileAsync(file, ctx.RequestAborted);
        });
        app.MapGet("/api/events", ctx => changes.Stream(ctx, app.Lifetime.ApplicationStopping));
        app.MapGet("/api/state", ctx => Json(ctx, w.Locked(files.State)));
        app.MapGet("/api/image", ctx => Json(ctx, w.Locked(() => files.Image(ctx.Request.Query["path"].ToString()))));
        app.MapGet("/api/file", (HttpContext ctx) =>
        {
            var path = files.Source(ctx.Request.Query["path"].ToString());
            ctx.Response.Headers.ContentSecurityPolicy = "sandbox; default-src 'none'";
            var type = Mime(path);
            if (!type.StartsWith("image/") || type == "image/svg+xml") ctx.Response.Headers.ContentDisposition = "attachment";
            ctx.Response.ContentType = type;
            return ctx.Response.SendFileAsync(path, ctx.RequestAborted);
        });
        app.MapPost("/api/upload", async (HttpContext ctx) =>
        {
            var q = ctx.Request.Query;
            var path = await files.Upload(q["name"].ToString(), q["shared"] == "1", ctx.Request.Body, ctx.RequestAborted);
            await Json(ctx, new JsonObject { ["path"] = path });
        });
        app.MapPost("/api/{action}", async (HttpContext ctx) =>
        {
            var action = (string)ctx.Request.RouteValues["action"]!;
            var data = await JsonNode.ParseAsync(ctx.Request.Body, cancellationToken:ctx.RequestAborted) as JsonObject ?? throw new InvalidDataException("请提供 JSON 对象");
            var notify = w.Locked(() =>
            {
                w.Document();
                switch (action)
                {
                    case "draft": reviews.Draft(data); break;
                    case "submit": reviews.Submit(data); return true;
                    case "note": reviews.Note(data); return data["submitted"]?.GetValue<bool>() == true;
                    case "position": w.Write("reviews/position.json", data); break;
                    case "insert": case "theme": files.Request(action, data); return true;
                    case "image": files.SaveImage(ctx.Request.Query["path"].ToString(), data); break;
                    default: throw new InvalidDataException("未知操作");
                }
                return false;
            });
            if (notify && EventWaitHandle.TryOpenExisting(w.Instance + "-submit", out var waiter)) using (waiter) waiter.Set();
            await Json(ctx, new JsonObject { ["ok"] = true });
        });
        using var registration = new StopRegistration(stop, app.Lifetime);
        await app.StartAsync();
        var url = app.Urls.Single() + "/?key=" + token;
        Console.WriteLine(url);
        void Launch()
        {
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch (System.ComponentModel.Win32Exception ex) { log.LogWarning("请手动打开工作台：{Reason}", ex.Message); }
        }
        using var opener = new EventWaitHandle(false, EventResetMode.AutoReset, w.Instance + "-open");
        var launch = ThreadPool.RegisterWaitForSingleObject(opener, (_, _) => Launch(), null, Timeout.Infinite, false);
        try
        {
            if (open) Launch();
            await app.WaitForShutdownAsync();
        }
        finally { launch.Unregister(null); }
    }

    private sealed class StopRegistration(WaitHandle stop, IHostApplicationLifetime lifetime) : IDisposable
    {
        private readonly RegisteredWaitHandle registration = ThreadPool.RegisterWaitForSingleObject(stop, (_, _) => lifetime.StopApplication(), null, Timeout.Infinite, true);
        public void Dispose() => registration.Unregister(null);
    }

    private static Task Json(HttpContext ctx, JsonObject value) => Text(ctx, value.ToJsonString(), "application/json");
    private static Task Text(HttpContext ctx, string value, string mime)
    {
        ctx.Response.ContentType = mime + "; charset=utf-8";
        return ctx.Response.WriteAsync(value, ctx.RequestAborted);
    }

    private static string Mime(string file) => Path.GetExtension(file).ToLowerInvariant() switch
    {
        ".js" => "text/javascript", ".css" => "text/css", ".svg" => "image/svg+xml", ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg", ".webp" => "image/webp", ".gif" => "image/gif", ".woff2" => "font/woff2",
        ".mp4" => "video/mp4", ".pdf" => "application/pdf", _ => "application/octet-stream"
    };
}
