using System;
using System.Reflection;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Wb
{
    // 界面消息与本地接口：Post / Dispatch / 本地 HTTP
    // ShellForm 的一部分：所有成员都是一个类，只是按做的事分开写，编译后没区别。
    public partial class ShellForm
    {
        // ---------- JS <-> C# ----------
        void Post(J msg)
        {
            try
            {
                if (view == null) return;
                if (view.InvokeRequired)
                {
                    // 后台线程（比如公众号接口上传）回话时，必须回到界面线程再投递
                    view.BeginInvoke((MethodInvoker)delegate { Post(msg); });
                    return;
                }
                if (view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsJson(J.Write(msg));
            }
            catch { }
        }

        void Emit(string name, J data)
        {
            var msg = J.Obj().Set("event", J.S(name));
            if (data != null) msg.Set("data", data);
            Post(msg);
        }

        void Toast(string text, bool error = false)
        {
            var data = J.Obj().Set("text", J.S(text)).Set("error", J.Flag(error));
            Emit("toast", data);
        }

        void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            J msg;
            try { msg = J.Parse(e.WebMessageAsJson); } catch { return; }
            if (msg.GetStr("cmd") == "ready")
            {
                // 界面每次加载都会发一次：这时它的页签列表是空的，主程序手里留着的实例已经没人管了，
                // 先拆干净再开始，免得旧编号一直占着、开页签报「页签编号重复」。
                WxDropAll();
                Mark("ui-ready js=" + msg.GetInt("ms", 0) + "ms " + msg.GetStr("marks"));
                return;
            }
            var id = msg.GetStr("id");
            if (id.Length == 0) return;
            J result = J.Null();
            string error = null;
            string errorCode = "";
            string cmd = "";
            try
            {
                cmd = msg.GetStr("cmd");
                var p = msg.Prop("params");
                if (p == null || !p.IsObject) p = J.Obj();
                if (cmd.StartsWith("source")) { var ignore = ReplySource(id, cmd, p); return; }
                deferId = id;
                deferUsed = false;
                result = Dispatch(cmd, p);
                if (deferUsed) { deferUsed = false; return; }
                FlushDiskPending();
                if (SelectionChanged(cmd)) SaveUiState();
            }
            catch (Exception ex)
            {
                error = ex.Message;
                errorCode = WbError.Classify(ex);
                if (cmd.Length > 0) Log("cmd-failed " + cmd + " code=" + errorCode + " " + ex.Message);
            }
            var reply = J.Obj();
            reply.Set("id", J.S(id));
            if (error == null) { reply.Set("ok", J.Flag(true)); reply.Set("result", result); }
            else
            {
                reply.Set("ok", J.Flag(false));
                reply.Set("error", J.S(error));
                reply.Set("code", J.S(errorCode));
            }
            Post(reply);
        }

        // 命令分发已移出本文件：表在 src\Contract\CommandRegistry.cs，
        // 命令名在 src\Contract\Commands.cs（唯一来源，构建时生成 ui\cmd.js）。
        // 这里只留 JS <-> C# 的投递与本地接口，不再有 switch。
        // ---------- 本地接口：给 agent 用（复用信源侧登录态） ----------
        void StartBridge()
        {
            for (int candidate = 18080; candidate < 18090; candidate++)
            {
                try
                {
                    var l = new HttpListener();
                    l.Prefixes.Add("http://127.0.0.1:" + candidate + "/");
                    l.Start();
                    bridgeListener = l;
                    bridgePort = candidate;
                    break;
                }
                catch { }
            }
            if (bridgeListener == null) return;
            WriteBridgeInfo();
            var ignore = BridgeLoop();
        }

        void WriteBridgeInfo()
        {
            try
            {
                var o = J.Obj();
                var credentials = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "公众号工作台");
                Directory.CreateDirectory(credentials);
                var credentialFile = Path.Combine(credentials, "本地接口令牌.txt");
                File.WriteAllText(credentialFile, bridgeToken, new UTF8Encoding(false));
                o.Set("credentialFile", J.S(credentialFile));
                o.Set("port", J.Num(bridgePort));
                o.Set("pid", J.Num(Process.GetCurrentProcess().Id));
                o.Set("root", J.S(sourceRoot));
                o.Set("home", J.S(root));
                o.Set("startedAt", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
                File.WriteAllText(Path.Combine(exeDir, "服务.json"), J.Write(o), new UTF8Encoding(false));
            }
            catch { }
        }

        async Task BridgeLoop()
        {
            while (!closing && bridgeListener != null)
            {
                HttpListenerContext ctx;
                try { ctx = await bridgeListener.GetContextAsync(); }
                catch { if (closing) return; continue; }
                var ignore = BridgeHandle(ctx);
            }
        }

        /// <summary>
        /// 兼容老写法：外部脚本可能只写 "today" 而不写 "sourceToday"。
        /// 是否算数一律问 SourceCmd.All —— 命令名只有"信源命令清单"一处来源，这里不再抄一份。
        /// </summary>
        static string MapAction(string action)
        {
            if (action.Length == 0) return action;
            if (action.StartsWith("source")) return action;
            var candidate = "source" + char.ToUpperInvariant(action[0]) + action.Substring(1);
            return SourceCmd.Known(candidate) ? candidate : action;
        }

        async Task BridgeHandle(HttpListenerContext ctx)
        {
            if (ctx.Request.Headers["Origin"] != null ||
                !string.Equals(ctx.Request.Headers["Authorization"], "Bearer " + bridgeToken, StringComparison.Ordinal))
            {
                WriteJson(ctx, ErrorReply("本地接口需要授权。", "secret"), 401);
                return;
            }
            var method = ctx.Request.HttpMethod;
            if (method != "GET" && method != "POST")
            {
                WriteJson(ctx, ErrorReply("不支持此请求方法。", "input"), 405);
                return;
            }
            string body = "";
            J req = J.Null();
            try
            {
                if (method == "POST")
                {
                    using (var reader = new StreamReader(ctx.Request.InputStream, new UTF8Encoding(false)))
                        body = reader.ReadToEnd();
                }
                if (body.Trim().Length > 0) req = J.Parse(body);
                else req = QueryToJ(ctx.Request.Url.Query);
            }
            catch (Exception ex)
            {
                WriteJson(ctx, ErrorReply(ex.Message, WbError.Classify(ex)));
                return;
            }

            var action = MapAction(req.GetStr("action"));
            if (action.TrimStart('/').Length == 0 || action == "api") action = MapAction(ctx.Request.Url.AbsolutePath.Trim('/'));
            // 开放面与 POST 限定都来自 SourceCmd 里的两份清单，
            // 不再在分发表之外另写一份 switch 白名单（两份容易各改各的）。
            if (Array.IndexOf(SourceCmd.BridgeOpen, action) < 0)
            {
                WriteJson(ctx, ErrorReply("本地接口没有开放此指令。", "input"), 404);
                return;
            }
            if (Array.IndexOf(SourceCmd.BridgePostOnly, action) >= 0 && method != "POST")
            {
                WriteJson(ctx, ErrorReply("此指令需要 POST。", "input"), 405);
                return;
            }
            if (action == "sourceFetch" || action == "sourceStatus" || action == "sourceShot")
            {
                var site = SourceSiteOf(req);
                var url = req.GetStr("url", site == null ? "" : site.GetStr("url"));
                Uri address;
                if (req.GetStr("site").Length > 0 && site == null ||
                    site != null && site.GetStr("name") == "公众号后台" ||
                    url.Length > 0 && (!Uri.TryCreate(url, UriKind.Absolute, out address) ||
                    (address.Scheme != Uri.UriSchemeHttps && address.Scheme != Uri.UriSchemeHttp) ||
                    string.Equals(address.Host, "mp.weixin.qq.com", StringComparison.OrdinalIgnoreCase) &&
                    !address.AbsolutePath.StartsWith("/s", StringComparison.Ordinal)))
                {
                    WriteJson(ctx, ErrorReply("此站点或地址未向本地接口开放。", "input"), 403);
                    return;
                }
            }
            try
            {
                var result = await InvokeOnUi(delegate { return DispatchSource(action, req); });
                WriteJson(ctx, SuccessReply(result));
            }
            catch (Exception ex)
            {
                WriteJson(ctx, ErrorReply(ex.Message, WbError.Classify(ex)));
            }
        }

        static J QueryToJ(string query)
        {
            var o = J.Obj();
            if (string.IsNullOrEmpty(query)) return o;
            foreach (var pair in query.TrimStart('?').Split('&'))
            {
                if (pair.Length == 0) continue;
                var kv = pair.Split(new[] { '=' }, 2);
                var key = Uri.UnescapeDataString(kv[0]);
                var value = kv.Length > 1 ? Uri.UnescapeDataString(kv[1]) : "";
                o.Set(key, J.S(value));
            }
            return o;
        }

        static J SuccessReply(J result)
        {
            return J.Obj().Set("ok", J.Flag(true)).Set("result", result);
        }

        static J ErrorReply(string message)
        {
            return ErrorReply(message, "");
        }

        /// <summary>本地接口的失败也带稳定错误码：调用方按码决定重试还是停手，不要去匹配中文。</summary>
        static J ErrorReply(string message, string code)
        {
            var o = J.Obj().Set("ok", J.Flag(false)).Set("error", J.S(message));
            if (code.Length > 0) o.Set("code", J.S(code));
            return o;
        }

        static void WriteJson(HttpListenerContext ctx, J payload, int status = 200)
        {
            try
            {
                var bytes = Encoding.UTF8.GetBytes(J.Write(payload));
                ctx.Response.StatusCode = status;
                ctx.Response.ContentType = "application/json; charset=utf-8";
                ctx.Response.ContentLength64 = bytes.Length;
                ctx.Response.OutputStream.Write(bytes, 0, bytes.Length);
            }
            catch { }
            finally
            {
                try { ctx.Response.Close(); } catch { }
            }
        }

        Task<J> InvokeOnUi(Func<Task<J>> work)
        {
            var tcs = new TaskCompletionSource<J>();
            BeginInvoke(new Action(async delegate
            {
                try { tcs.TrySetResult(await work()); }
                catch (Exception ex) { tcs.TrySetException(ex); }
            }));
            return tcs.Task;
        }
    }
}
