using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Wb
{
    /// <summary>按站点 profile 管理 WebView2 实例：登录态就存在各自的 profile 目录里。</summary>
    public class Browser
    {
        static readonly Dictionary<string, Browser> cache = new Dictionary<string, Browser>();
        // 同一个 user data folder 只能有一份 CoreWebView2Environment，多个页签的 WebView 都挂在它下面。
        static readonly Dictionary<string, Task<CoreWebView2Environment>> envPool = new Dictionary<string, Task<CoreWebView2Environment>>();

        readonly string profileDir;
        Form host;
        WebView2 view;
        // 一个实例只建一次 WebView2：并发的 EnsureAsync 共用这个 Task，失败后清空以便重试。
        Task<WebView2> initTask;

        /// <summary>标签页模式：页面请求新窗口时交给 OnNewTab 开新标签，而不是就地跳转。</summary>
        public bool TabsMode;
        public Action<string> OnNewTab;
        /// <summary>页面用 window.open('about:blank') 再往里写内容时，地址是空的，
        /// 交给它新建页签只会得到一个永远空白的页签。这种窗口要把 CoreWebView2 接管过来。</summary>
        public Action<CoreWebView2Deferral, CoreWebView2NewWindowRequestedEventArgs> OnPopup;

        /// <summary>已建好的 CoreWebView2，接管弹出窗口时要用它当 e.NewWindow。</summary>
        public CoreWebView2 Core
        {
            get
            {
                try { return view != null ? view.CoreWebView2 : null; }
                catch { return null; }
            }
        }

        public static void Diag(string text)
        {
            try { File.AppendAllText(Path.Combine(Path.GetTempPath(), "wb-newwin-log.txt"), DateTime.Now.ToString("HH:mm:ss") + "  " + text + "\r\n"); }
            catch { }
        }

        Browser(string profileDir)
        {
            this.profileDir = profileDir;
            host = new HostForm();
            host.Text = "浏览";
            host.ShowInTaskbar = false;
            host.FormBorderStyle = FormBorderStyle.None;
            host.StartPosition = FormStartPosition.Manual;
            host.AutoScaleMode = AutoScaleMode.None;
            host.Bounds = new Rectangle(-3000, -3000, 1280, 900);
            // 建好之前这块面板是露着的（页签加载期的占位），底色跟公众号平台内容区一致，不是刺眼的白。
            host.BackColor = Color.FromArgb(0xF3, 0xF5, 0xF9);
            // 不在这里 Show()：窗口在 WebMessageReceived 回调里弹出来会抢焦点、把主窗口挤到后台，
            // 也是偶尔卡住的原因之一。真要句柄时由 InitView 或 Attach 再露出来。
        }

        public static Browser Get(string root, string profile, bool general)
        {
            string dir = general
                ? Path.Combine(root, "后台官网浏览配置")
                : Path.Combine(root, "站点配置", profile);
            lock (cache)
            {
                Browser b = cache.ContainsKey(dir) ? cache[dir] : null;
                if (b == null)
                {
                    Directory.CreateDirectory(dir);
                    b = new Browser(dir);
                    cache[dir] = b;
                }
                return b;
            }
        }

        /// <summary>新建一个独立实例（不进缓存）：一个页签一份，登录态仍与同 profile 的实例共用。</summary>
        public static Browser NewTab(string root, string profile)
        {
            string dir = Path.Combine(root, "站点配置", profile);
            Directory.CreateDirectory(dir);
            var b = new Browser(dir);
            b.TabsMode = true;
            return b;
        }

        static Task<CoreWebView2Environment> EnvFor(string dir)
        {
            lock (envPool)
            {
                if (envPool.ContainsKey(dir)) return envPool[dir];
                var t = CreateEnv(dir);
                envPool[dir] = t;
                return t;
            }
        }

        // 环境创建失败（profile 目录被别的进程占着等）时不能把坏掉的 Task 留在池里，
        // 否则之后每次开页签都直接抛同一个错，界面只会看到一个开不出来的白块。
        static async Task<CoreWebView2Environment> CreateEnv(string dir)
        {
            try
            {
                return await CoreWebView2Environment.CreateAsync(null, dir, null);
            }
            catch
            {
                lock (envPool) { envPool.Remove(dir); }
                throw;
            }
        }

        public static void ShutDown()
        {
            lock (cache)
            {
                foreach (var b in cache.Values) { try { b.host.Close(); } catch { } }
                cache.Clear();
            }
        }

        async Task<WebView2> EnsureAsync()
        {
            if (view != null && view.CoreWebView2 != null) return view;
            if (initTask == null) initTask = InitView();
            try { return await initTask; }
            catch { initTask = null; throw; }
        }

        /// <summary>先把 WebView2 建好（在屏幕外的宿主窗口里），之后才挂进主窗口。
        /// 挂载/隐藏不会打断初始化，这是「切页签把正在加载的页签弄死」的根因所在。</summary>
        public async Task PrepareAsync()
        {
            await EnsureAsync();
        }

        public bool Ready { get { return view != null && view.CoreWebView2 != null; } }

        /// <summary>建 WebView2 并挂到宿主 Form 上。宿主还没挂进主窗口时先在屏幕外露出来，否则没有窗口句柄可用。</summary>
        async Task<WebView2> InitView()
        {
            if (host.Parent == null && !host.Visible)
            {
                host.Bounds = new Rectangle(-3000, -3000, 1280, 900);
                host.Show();
            }
            var env = await EnvFor(profileDir);
            var v = new WebView2();
            v.Dock = DockStyle.Fill;
            host.Controls.Add(v);
            view = v;
            try
            {
                await v.EnsureCoreWebView2Async(env);
            }
            catch
            {
                view = null;
                try { host.Controls.Remove(v); } catch { }
                try { v.Dispose(); } catch { }
                throw;
            }
            var core = v.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            // 页面里 target=_blank 的跳转：默认就地打开；标签页模式下交给上层新开一个标签。
            core.NewWindowRequested += delegate (object s, CoreWebView2NewWindowRequestedEventArgs e)
            {
                var target = e.Uri;
                if (string.IsNullOrEmpty(target) && e.NewWindow != null) { try { target = e.NewWindow.Source ?? ""; } catch { } }
                bool blank = string.IsNullOrEmpty(target) || target.StartsWith("about:", StringComparison.OrdinalIgnoreCase);
                var open = OnNewTab;
                var popup = OnPopup;
                Diag("newwin uri=[" + (target ?? "") + "] tabs=" + TabsMode + " cb=" + (open != null) + " popup=" + (popup != null));
                // 有真实网址：照旧新开一个页签。
                if (!blank && TabsMode && open != null)
                {
                    e.Handled = true;
                    try { open(target); Diag("newwin -> tab ok"); }
                    catch (Exception ex) { Diag("newwin -> tab fail " + ex.Message); try { core.Navigate(target); } catch { } }
                    return;
                }
                // 空地址（about:blank）：页面要先拿到这个窗口的句柄再往里写内容或跳转，
                // 公众号后台草稿箱点标题就是这条路。按网址开会得到一个永远空白的页签，
                // 所以把这个窗口整个交给上层托管，由它建页签并回填 e.NewWindow。
                if (blank && TabsMode && popup != null)
                {
                    e.Handled = true;
                    try { popup(e.GetDeferral(), e); return; }
                    catch (Exception ex) { Diag("newwin -> popup fail " + ex.Message); }
                    // 接管不了就退回浏览器自己开窗口，至少内容还看得见
                    try { e.Handled = false; } catch { }
                    return;
                }
                if (string.IsNullOrEmpty(target)) return;
                e.Handled = true;
                try { core.Navigate(target); } catch { }
            };
            return v;
        }

        /// <summary>嵌到主窗口里：把宿主 Form 变成子控件，按给定矩形覆盖页面预留区域。重复挂载不会重建窗口句柄。
        /// front=false 时压到最底层：页签在后台加载，别把正在看的页面顶掉。</summary>
        public void Attach(Form parent, Rectangle bounds)
        {
            Attach(parent, bounds, true);
        }

        public void Attach(Form parent, Rectangle bounds, bool front)
        {
            if (host.Parent != parent)
            {
                host.Visible = false;
                host.TopLevel = false;
                host.Parent = parent;
            }
            host.SetBounds(bounds.X, bounds.Y, bounds.Width, bounds.Height);
            if (view != null)
            {
                view.Visible = true;
                view.Bounds = new Rectangle(0, 0, host.ClientSize.Width, host.ClientSize.Height);
            }
            host.Visible = true;
            if (front) host.BringToFront(); else host.SendToBack();
            if (view != null)
            {
                // 重新挂载后强制一次尺寸变化，让 WebView2 重新合成，避免切回来只显示一片白。
                var b = view.Bounds;
                view.Bounds = new Rectangle(b.X, b.Y, b.Width, b.Height + 1);
                view.Bounds = b;
                view.Invalidate();
            }
        }

        /// <summary>关闭面板：只藏起来，不摘父、不改 TopLevel。反复摘父会让 WebView2 重建句柄，切回来容易一片白。</summary>
        public void Detach()
        {
            host.Visible = false;
            if (view != null) { view.Visible = false; }
        }

        public void Resize(Rectangle bounds)
        {
            if (host.Parent == null) return;
            host.SetBounds(bounds.X, bounds.Y, bounds.Width, bounds.Height);
            if (view != null)
            {
                view.Bounds = new Rectangle(0, 0, host.ClientSize.Width, host.ClientSize.Height);
                view.Invalidate();
            }
        }

        public Rectangle Bounds { get { return host.Bounds; } }

        /// <summary>当前实际停留的网址，用来在切换标签时记住每个标签真正的位置。</summary>
        public string CurrentUrl
        {
            get
            {
                try
                {
                    if (view != null && view.CoreWebView2 != null) return view.CoreWebView2.Source ?? "";
                }
                catch { }
                return "";
            }
        }

        public void Reload()
        {
            if (view != null && view.CoreWebView2 != null) { view.CoreWebView2.Reload(); }
        }

        public bool Attached { get { return host.Parent != null; } }

        public async Task<string> NavigateAsync(string url, int timeoutMs)
        {
            var v = await EnsureAsync();
            var core = v.CoreWebView2;
            if (!string.IsNullOrEmpty(url) && !string.IsNullOrEmpty(core.Source) && core.Source == url)
            {
                return url;
            }
            var tcs = new TaskCompletionSource<bool>();
            EventHandler<CoreWebView2NavigationCompletedEventArgs> handler = null;
            handler = delegate (object s, CoreWebView2NavigationCompletedEventArgs e)
            {
                core.NavigationCompleted -= handler;
                tcs.TrySetResult(e.IsSuccess);
            };
            core.NavigationCompleted += handler;
            try { core.Navigate(url); }
            catch (Exception ex)
            {
                core.NavigationCompleted -= handler;
                throw ex;
            }
            await Task.WhenAny(tcs.Task, Task.Delay(timeoutMs));
            if (!tcs.Task.IsCompleted)
            {
                core.NavigationCompleted -= handler;
                throw new Exception("打开超时（" + (timeoutMs / 1000) + " 秒）：" + url);
            }
            return string.IsNullOrEmpty(core.Source) ? url : core.Source;
        }

        async Task<string> EvalText(string script)
        {
            var v = await EnsureAsync();
            var core = v.CoreWebView2;
            if (core == null) return "";
            // 页面卡死或渲染进程崩掉时 ExecuteScriptAsync 会一直不返回，挂住整个「打开页签」流程，所以给个上限。
            var run = core.ExecuteScriptAsync(script);
            if (await Task.WhenAny(run, Task.Delay(8000)) != run) return "";
            string raw;
            try { raw = await run; } catch { return ""; }
            if (string.IsNullOrEmpty(raw) || raw == "null") return "";
            try { var j = J.Parse(raw); return j.Kind == JKind.String ? j.Text : raw; }
            catch { return raw; }
        }

        /// <summary>只取当前网址和标题，成本远低于 PageAsync（不抓整页 HTML）。</summary>
        public async Task<J> InfoAsync()
        {
            var v = await EnsureAsync();
            var url = "";
            try { url = v.CoreWebView2.Source ?? ""; } catch { }
            return J.Obj().Set("url", J.S(url)).Set("title", J.S(await EvalText("document.title||''")));
        }

        /// <summary>等某个选择器出现。SPA 的列表/正文多在 NavigationCompleted 之后才渲染进 DOM，
        /// 直接取 innerText 会拿到空壳。超时不抛错：页面本来就没有这个节点时，交给调用方按 text 长度判断。</summary>
        public async Task<bool> WaitForAsync(string selector, int timeoutMs)
        {
            if (string.IsNullOrEmpty(selector)) return false;
            var script = "!!document.querySelector(" + J.Write(J.S(selector)) + ")";
            if (timeoutMs <= 0) timeoutMs = 8000;
            var waited = 0;
            while (true)
            {
                var hit = await EvalText(script);
                if (hit == "true") return true;
                if (waited >= timeoutMs) return false;
                await Task.Delay(300);
                waited += 300;
            }
        }

        /// <summary>向下滚几次，让懒加载逐段进 DOM；正文长度与滚动高度都不再变化就提前收手。
        /// 返回实际滚了几次，调用方可据此判断是「真没有」还是「没滚够」。</summary>
        public async Task<int> ScrollAsync(int times, int stepPx, int settleMs)
        {
            if (times <= 0) return 0;
            if (stepPx <= 0) stepPx = 900;
            if (settleMs <= 0) settleMs = 700;
            var script = "(function(){window.scrollBy(0," + stepPx + ");"
                + "var b=document.body?document.body.innerText.length:0;"
                + "return String(b)+'|'+String(document.documentElement.scrollHeight);})()";
            var done = 0;
            var last = "";
            for (var i = 0; i < times; i++)
            {
                var mark = await EvalText(script);
                await Task.Delay(settleMs);
                done++;
                if (mark.Length > 0 && mark == last) break;
                last = mark;
            }
            return done;
        }

        /// <summary>给取页侧用的只读求值入口：脚本由程序自己拼，不接受外部传入的任意脚本。</summary>
        public Task<string> ProbeAsync(string script)
        {
            return EvalText(script);
        }

        public async Task<J> PageAsync()
        {
            var v = await EnsureAsync();
            var o = J.Obj();
            o.Set("url", J.S(v.CoreWebView2.Source));
            o.Set("title", J.S(await EvalText("document.title||''")));
            o.Set("text", J.S(await EvalText("(document.body&&document.body.innerText)||''")));
            o.Set("html", J.S(await EvalText("document.documentElement.outerHTML||''")));
            return o;
        }

        public async Task<string> ShotAsync(string path)
        {
            var v = await EnsureAsync();
            var dir = Path.GetDirectoryName(path);
            if (dir != null) Directory.CreateDirectory(dir);
            using (var fs = new FileStream(path, FileMode.Create, FileAccess.Write))
            {
                await v.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
            }
            return path;
        }

        /// <summary>关掉这个页签的实例：先摘父再销毁，避免 Form 仍在主窗口里留残影。</summary>
        public void Dispose()
        {
            initTask = null;
            var v = view;
            view = null;
            if (v != null)
            {
                try { v.Visible = false; } catch { }
                try { var core = v.CoreWebView2; if (core != null) core.Stop(); } catch { }
                try { v.Dispose(); } catch { }
            }
            var f = host;
            host = null;
            if (f != null)
            {
                try { f.Visible = false; } catch { }
                try { f.Parent = null; } catch { }
                try { f.Close(); f.Dispose(); } catch { }
            }
        }
    }

    /// <summary>屏幕外创建 WebView2 用的宿主窗口：显示但不抢焦点，免得开页签时主窗口被挤到后台。</summary>
    class HostForm : Form
    {
        protected override bool ShowWithoutActivation { get { return true; } }
    }
}
