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
    // 公众号平台页签
    // ShellForm 的一部分：所有成员都是一个类，只是按做的事分开写，编译后没区别。
    public partial class ShellForm
    {
        // ---------- 公众号平台：按页签管理 WebView2 ----------
        string WxProfileName()
        {
            foreach (var s in srcData.Sites().Items)
                if (s.GetStr("name") == "公众号后台")
                {
                    var pr = s.GetStr("profile");
                    if (pr.Length > 0) return pr;
                }
            return "wxmp";
        }

        Browser WxTabOf(J p)
        {
            var id = p.GetStr("id");
            if (id.Length == 0) throw new Exception("页签缺少编号");
            Browser b;
            if (!wxBrowsers.TryGetValue(id, out b)) throw new Exception("这个页签已经关闭，重新打开即可");
            return b;
        }

        void WxDetachOthers(Browser keep)
        {
            foreach (var b in wxBrowsers.Values)
                if (b != keep) b.Detach();
            if (embeddedBrowser != null && embeddedBrowser != keep) embeddedBrowser.Detach();
        }

        async Task<J> WxTabOpen(J p)
        {
            var id = p.GetStr("id");
            if (id.Length == 0) throw new Exception("页签缺少编号");
            // 编号还被占着，多半是上一个界面（刷新前）留下的实例：新的界面根本没有它的页签行，
            // 留着只会让编号一直冲突、页签永远开不出来。直接拆旧建新，不再报错。
            if (wxBrowsers.ContainsKey(id))
            {
                var stale = wxBrowsers[id];
                wxBrowsers.Remove(id);
                Browser.Diag("wx open reuse id=" + id);
                try { stale.TabsMode = false; stale.OnNewTab = null; stale.OnPopup = null; stale.Dispose(); } catch { }
            }
            if (wxBrowsers.Count >= WxTabLimit) throw new Exception("最多同时开 " + WxTabLimit + " 个页签，先关掉一个");
            var tabId = id;
            var url = p.GetStr("url");
            var b = Browser.NewTab(sourceRoot, WxProfileName());
            b.OnNewTab = delegate(string u) { Emit("newTab", J.Obj().Set("tabId", J.S(tabId)).Set("url", J.S(u))); };
            b.OnPopup = OnPopupRequest;
            wxBrowsers[id] = b;
            wxActiveTab = id;
            var watch = System.Diagnostics.Stopwatch.StartNew();
            try
            {
                // 顺序很重要：先在屏幕外把 WebView2 建好，再挂进主窗口，最后导航。
                // 之前是先挂再建，初始化期间一旦被别的页签顶掉（隐藏/重排），新页签就再也不出内容。
                await b.PrepareAsync();
                // 只有这个页签当前就在前台时才摆到前面；后台打开的页签压到最底层，别抢正在看的页面。
                b.Attach(this, SiteRect(p), wxActiveTab == id);
                if (url.Length > 0) await b.NavigateAsync(url, p.GetInt("timeout", 30000));
                var info = await b.InfoAsync();
                Browser.Diag("wx open ok id=" + id + " " + watch.ElapsedMilliseconds + "ms url=[" + info.GetStr("url") + "]");
                info.Set("ok", J.Flag(true));
                return info;
            }
            catch (Exception ex)
            {
                // 打开失败必须把实例彻底拆掉：白块留在页面上，页签编号还被占着，
                // 再点一次只会报「页签编号重复」，于是永远卡在一片白。
                Browser.Diag("wx open fail id=" + id + " " + watch.ElapsedMilliseconds + "ms url=[" + url + "] " + ex.Message);
                if (wxBrowsers.ContainsKey(id)) wxBrowsers.Remove(id);
                if (wxActiveTab == id) wxActiveTab = "";
                try { b.TabsMode = false; b.OnNewTab = null; b.OnPopup = null; b.Dispose(); } catch { }
                throw;
            }
        }

        // ---------- 页面自己开的空白窗口（window.open('about:blank')） ----------
        // 公众号后台草稿箱里点某篇的标题走的就是这条路：新窗口地址是空的，内容由原页面写进去。
        // 按网址另开页签只会得到 about:blank（就是之前那个「损坏的页签」），
        // 所以这里先建一个 WebView2，把它的 CoreWebView2 交回去（e.NewWindow），再给界面补一个页签。
        int popupSeq;

        void OnPopupRequest(CoreWebView2Deferral deferral, CoreWebView2NewWindowRequestedEventArgs e)
        {
            HostPopup(deferral, e);
        }

        async void HostPopup(CoreWebView2Deferral deferral, CoreWebView2NewWindowRequestedEventArgs e)
        {
            string id = "";
            Browser b = null;
            try
            {
                if (wxBrowsers.Count >= WxTabLimit) throw new Exception("页签已经开满 " + WxTabLimit + " 个");
                id = "p" + (++popupSeq);
                b = Browser.NewTab(sourceRoot, WxProfileName());
                b.OnNewTab = delegate(string u) { Emit("newTab", J.Obj().Set("tabId", J.S(id)).Set("url", J.S(u))); };
                b.OnPopup = OnPopupRequest;
                wxBrowsers[id] = b;
                await b.PrepareAsync();
                var core = b.Core;
                if (core == null) throw new Exception("新页签没建起来");
                // 关键一步：把这个弹出窗口交给刚建好的 WebView2，原页面写进来的内容就落在这上面。
                // 必须先赋值再 Complete，deferral 一完成浏览器就按这个结果往下走。
                e.NewWindow = core;
                try { deferral.Complete(); } catch { }
                Browser.Diag("wx popup ok id=" + id);
                // 具体位置交给前端：它拿到内容区矩形后再调 sourceWxTabShow，这里不去猜坐标。
                Emit("wxPopupTab", J.Obj().Set("id", J.S(id)));
            }
            catch (Exception ex)
            {
                Browser.Diag("wx popup fail id=" + id + " " + ex.Message);
                if (id.Length > 0 && wxBrowsers.ContainsKey(id)) wxBrowsers.Remove(id);
                if (b != null) { try { b.OnPopup = null; b.OnNewTab = null; b.TabsMode = false; b.Dispose(); } catch { } }
                // 接不过来就退回浏览器自己开窗口：至少草稿页还能看到
                try { e.Handled = false; } catch { }
                try { deferral.Complete(); } catch { }
                Toast("草稿页没能接进工作台（" + ex.Message + "），改用独立窗口打开", true);
            }
        }

        async Task<J> WxTabShow(J p)
        {
            var id = p.GetStr("id");
            var b = WxTabOf(p);
            wxActiveTab = id;
            WxDetachOthers(b);
            b.Attach(this, SiteRect(p));
            // 还没建好就先把这块占位面板顶上来：让用户看到「这个页签在处理」，
            // 而不是继续显示上一个页签（连交互都还是上一个页签的）。
            if (!b.Ready)
                return J.Obj().Set("ok", J.Flag(true)).Set("pending", J.Flag(true))
                    .Set("url", J.S("")).Set("title", J.S(""));
            try
            {
                return await b.InfoAsync();
            }
            catch (Exception ex)
            {
                // 这个页签的实例已经废了（渲染进程挂了、句柄没了）：拆掉，让前端当成没打开过、重新开。
                Browser.Diag("wx show fail id=" + id + " " + ex.Message);
                if (wxBrowsers.ContainsKey(id)) wxBrowsers.Remove(id);
                if (wxActiveTab == id) wxActiveTab = "";
                try { b.TabsMode = false; b.OnNewTab = null; b.OnPopup = null; b.Dispose(); } catch { }
                throw new Exception("这个页签已经失效，重新点一下会自动重开：" + ex.Message);
            }
        }

        /// <summary>界面重新加载后前端页签全没了，主程序这边的实例也要一起拆掉：
        /// 不然旧实例一直占着编号，新界面再开同名页签就报「页签编号重复」，旧页面还白占着内存和登录态。</summary>
        void WxDropAll()
        {
            if (wxBrowsers.Count == 0) return;
            Browser.Diag("wx drop all count=" + wxBrowsers.Count);
            foreach (var b in wxBrowsers.Values)
            {
                try { b.TabsMode = false; b.OnNewTab = null; b.OnPopup = null; b.Dispose(); } catch { }
            }
            wxBrowsers.Clear();
            wxActiveTab = "";
        }

        J WxTabHideAll()        {
            foreach (var b in wxBrowsers.Values) b.Detach();
            if (embeddedBrowser != null) embeddedBrowser.Detach();
            wxActiveTab = "";
            return J.Obj().Set("ok", J.Flag(true));
        }

        J WxTabClose(J p)
        {
            var id = p.GetStr("id");
            Browser b;
            if (!wxBrowsers.TryGetValue(id, out b)) return J.Obj().Set("ok", J.Flag(true));
            wxBrowsers.Remove(id);
            if (wxActiveTab == id) wxActiveTab = "";
            b.TabsMode = false;
            b.OnNewTab = null;
            b.Dispose();
            return J.Obj().Set("ok", J.Flag(true));
        }

        async Task<J> WxTabGo(J p)
        {
            var b = WxTabOf(p);
            var url = p.GetStr("url");
            if (!url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) && !url.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                throw new Exception("只支持 http/https 链接");
            wxActiveTab = p.GetStr("id");
            await b.NavigateAsync(url, p.GetInt("timeout", 30000));
            return await b.InfoAsync();
        }

        J WxTabReload(J p)
        {
            WxTabOf(p).Reload();
            return J.Obj().Set("ok", J.Flag(true));
        }

        J WxTabRect(J p)
        {
            var b = WxTabOf(p);
            b.Resize(SiteRect(p));
            return J.Obj().Set("ok", J.Flag(true));
        }

        async Task<J> WxTabInfo(J p)
        {
            return await WxTabOf(p).InfoAsync();
        }

        Rectangle SiteRect(J p)
        {
            float scale = DeviceDpi / 96f;
            int vx = view != null ? view.Bounds.X : 0;
            int vy = view != null ? view.Bounds.Y : 0;
            var x = vx + (int)Math.Round(p.GetInt("x", 0) * scale);
            var y = vy + (int)Math.Round(p.GetInt("y", 0) * scale);
            var w = Math.Max(200, (int)Math.Round(p.GetInt("w", 520) * scale));
            var h = Math.Max(120, (int)Math.Round(p.GetInt("h", 400) * scale));
            return new Rectangle(x, y, w, h);
        }

        string LoginStateOf(J s, string text, out string detail)
        {
            detail = "";
            if (!s.GetBool("needsLogin", false)) { detail = "公开页面"; return "无需登录"; }
            var bad = FirstHit(text, s.GetStr("loginCheck"));
            var good = FirstHit(text, s.GetStr("loggedIn"));
            if (bad.Length > 0) { detail = "页面出现：" + bad; return "未登录"; }
            if (good.Length > 0) { detail = "页面出现：" + good; return "已登录"; }
            detail = "没命中登录特征，人工看一眼";
            return "未知";
        }

        static string FirstHit(string text, string patterns)
        {
            if (string.IsNullOrEmpty(text) || string.IsNullOrEmpty(patterns)) return "";
            foreach (var part in patterns.Split('|'))
            {
                var word = part.Trim();
                if (word.Length > 0 && text.Contains(word)) return word;
            }
            return "";
        }

        async Task<J> SourceShot(J p)
        {
            var s = SourceSiteOf(p);
            var name = s == null ? "default" : s.GetStr("profile");
            if (name.Length == 0) name = "general";
            var dir = Path.Combine(sourceRoot, "截图");
            Directory.CreateDirectory(dir);
            var file = Path.Combine(dir, name + "-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".png");
            await SourceBrowserOf(p).ShotAsync(file);
            return J.Obj().Set("path", J.S(file));
        }

        J CheckLogin()
        {
            var script = Path.Combine(sourceRoot, "体检登录.ps1");
            if (!File.Exists(script)) throw new Exception("没有找到 体检登录.ps1");
            var psi = new ProcessStartInfo();
            psi.FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell\\v1.0\\powershell.exe");
            psi.Arguments = "-NoProfile -Sta -ExecutionPolicy Bypass -File \"" + script + "\"";
            psi.WorkingDirectory = sourceRoot;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            Process.Start(psi);
            return J.Obj().Set("started", J.Flag(true)).Set("tip", J.S("体检已启动，约 1-2 分钟后刷新"));
        }

        async Task ReplySource(string id, string cmd, J p)
        {
            J result = J.Null();
            string error = null;
            try { result = await DispatchSource(cmd, p); }
            catch (Exception ex) { error = ex.Message; }
            var reply = J.Obj();
            reply.Set("id", J.S(id));
            if (error == null) { reply.Set("ok", J.Flag(true)); reply.Set("result", result); }
            else { reply.Set("ok", J.Flag(false)); reply.Set("error", J.S(error)); }
            Post(reply);
        }
    }
}
