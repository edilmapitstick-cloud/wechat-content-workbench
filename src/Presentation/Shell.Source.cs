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
    // 信源侧：线索与带登录态取页
    // ShellForm 的一部分：所有成员都是一个类，只是按做的事分开写，编译后没区别。
    public partial class ShellForm
    {
        // ---------- 信源侧：产出线索 + 带登录态的取页 ----------
        Browser embeddedBrowser;
        int siteEpoch;
        // 公众号平台：一个页签一份 WebView2，切换只换显示，不重新导航。
        readonly Dictionary<string, Browser> wxBrowsers = new Dictionary<string, Browser>();
        string wxActiveTab = "";
        const int WxTabLimit = 6;
        int bridgePort;
        HttpListener bridgeListener;
        readonly string bridgeToken = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");

        J SourceSiteOf(J p)
        {
            var name = p.GetStr("site");
            if (name.Length == 0) return null;
            foreach (var s in srcData.Sites().Items)
                if (s.GetStr("name") == name) return s;
            return null;
        }

        Browser SourceBrowserOf(J p)
        {
            var s = SourceSiteOf(p);
            if (s == null) return Browser.Get(sourceRoot, "", true);
            var profile = s.GetStr("profile");
            return Browser.Get(sourceRoot, profile, profile.Length == 0);
        }

        J SourceToday(string date)
        {
            var o = srcData.Today(date);
            o.Set("port", J.Num(bridgePort));
            return o;
        }

        // ---------- 取页节奏：串行 + 抖动 ----------
        // 登录态站点的风控看的是「同一身份、短时间、规律请求」。这里把三件事做进程序，
        // 而不是指望调用方自觉：同一时刻只跑一个取页任务；同 profile 两次之间留随机间隔；
        // 10 分钟内连开超过 8 次就自动放慢到 25–40 秒。公开政务页不受影响。
        class Pace
        {
            public DateTime LastDone = DateTime.MinValue;
            public DateTime WindowStart = DateTime.MinValue;
            public int Count;
            public DateTime BlockedUntil = DateTime.MinValue;
        }
        static readonly SemaphoreSlim fetchGate = new SemaphoreSlim(1, 1);
        static readonly Dictionary<string, Pace> paces = new Dictionary<string, Pace>();
        static readonly Random paceRand = new Random();
        // 验证页特征：命中就停手，别继续把同一个身份往风控上撞
        static readonly string[] VerifyMarks = new string[]
        {
            "请完成下列验证", "按住左边按钮拖动完成上方拼图", "拖动滑块完成拼图", "请完成安全验证"
        };

        static Pace PaceOf(string key)
        {
            if (!paces.ContainsKey(key)) paces[key] = new Pace();
            return paces[key];
        }

        static int Jitter(int min, int span)
        {
            lock (paceRand) return min + paceRand.Next(span + 1);
        }

        /// <summary>按上一次取页结束时间算该等多久；顺带维护 10 分钟窗口的计数。</summary>
        async Task<int> PaceWaitAsync(Pace pace)
        {
            var now = DateTime.Now;
            if (pace.WindowStart == DateTime.MinValue || (now - pace.WindowStart).TotalMinutes > 10)
            {
                pace.WindowStart = now;
                pace.Count = 0;
            }
            var heavy = pace.Count >= 8;
            var gap = heavy ? Jitter(25000, 15000) : Jitter(8000, 7000);
            var due = pace.LastDone == DateTime.MinValue ? now : pace.LastDone.AddMilliseconds(gap);
            var wait = (int)Math.Max(0, (due - now).TotalMilliseconds);
            if (wait > 0) await Task.Delay(wait);
            return wait;
        }

        /// <summary>把页面切成结构化行：按「卡片根 + 文本行」取，字段映射交给上层。
        /// pick 的四个字段都是声明式的，不执行外部脚本：
        /// root（卡片根选择器，不传则整页当一张卡）、href（卡内取链接，默认 a[href]）、
        /// texts（默认 true，返回该卡片的文本行数组）、fields（"名字=选择器;名字=选择器"，按稳定类名取具体字段）。</summary>
        async Task<J> SourcePickCards(Browser browser, J pick)
        {
            var root = pick.GetStr("root");
            var href = pick.GetStr("href");
            if (href.Length == 0) href = "a[href]";
            var limit = pick.GetInt("limit", 40);
            if (limit <= 0 || limit > 200) limit = 40;
            var wantTexts = pick.GetBool("texts", true);
            var names = new List<string>();
            var sels = new List<string>();
            foreach (var pair in pick.GetStr("fields").Split(';'))
            {
                var t = pair.Trim();
                if (t.Length == 0) continue;
                var k = t.IndexOf('=');
                if (k <= 0) continue;
                names.Add(t.Substring(0, k).Trim());
                sels.Add(t.Substring(k + 1).Trim());
            }
            var sb = new StringBuilder();
            sb.Append("(function(){var out=[];var roots=");
            sb.Append(root.Length > 0 ? "document.querySelectorAll(" + J.Write(J.S(root)) + ")" : "[document.body]");
            sb.Append(";for(var i=0;i<roots.length&&out.length<" + limit + ";i++){var r=roots[i];var o={};");
            if (wantTexts)
                sb.Append("o.texts=((r.innerText||'').split('\\n')).map(function(s){return s.trim()}).filter(function(s){return s.length>0});");
            sb.Append("var a=r.querySelector(" + J.Write(J.S(href)) + ");if(a)o.href=a.getAttribute('href')||'';");
            if (names.Count > 0)
            {
                sb.Append("o.f={};");
                for (var j = 0; j < names.Count; j++)
                {
                    sb.Append("var e" + j + "=r.querySelector(" + J.Write(J.S(sels[j])) + ");");
                    sb.Append("o.f[" + J.Write(J.S(names[j])) + "]=(e" + j + "?((e" + j + ".innerText||e" + j + ".textContent||'').trim()):'');");
                }
            }
            sb.Append("out.push(o);}return out;})()");
            var raw = await browser.ProbeAsync(sb.ToString());
            var arr = J.Arr();
            if (!string.IsNullOrEmpty(raw))
            {
                try { var parsed = J.Parse(raw); if (parsed.IsArray) arr = parsed; }
                catch { }
            }
            return arr;
        }

        async Task<J> SourceFetch(J p)
        {
            var s = SourceSiteOf(p);
            var url = p.GetStr("url");
            if (url.Length == 0 && s != null) url = s.GetStr("url");
            if (url.Length == 0) throw new Exception("没有可抓取的网址。");
            var browser = SourceBrowserOf(p);
            var key = s == null ? "general" : s.GetStr("profile");
            var paced = s != null && s.GetBool("needsLogin", false);
            var pace = PaceOf(key);
            await fetchGate.WaitAsync();
            try
            {
                if (paced && pace.BlockedUntil > DateTime.Now)
                {
                    var left = (int)Math.Ceiling((pace.BlockedUntil - DateTime.Now).TotalSeconds);
                    return J.Obj().Set("site", J.S(s.GetStr("name"))).Set("url", J.S(url))
                        .Set("text", J.S("")).Set("blocked", J.S("冷却中"))
                        .Set("hint", J.S("上次撞到验证，还要等 " + left + " 秒。确需继续，先在信源里人工过一次验证。"));
                }
                var paused = paced ? await PaceWaitAsync(pace) : 0;
                await browser.NavigateAsync(url, p.GetInt("timeout", 25000));
                // 渲染时序与懒加载：js 站点的列表往往要等接口回来、再滚几屏才会进 DOM。
                // 参数都可省略，省略时行为与以前完全一致。
                var waitFor = p.GetStr("waitFor");
                var waited = false;
                if (waitFor.Length > 0) waited = await browser.WaitForAsync(waitFor, p.GetInt("waitTimeout", 8000));
                var scrolled = await browser.ScrollAsync(p.GetInt("scrolls", 0), p.GetInt("step", 900), p.GetInt("settle", 700));
                var page = await browser.PageAsync();
                var text = page.GetStr("text");
                var o = J.Obj();
                o.Set("site", J.S(s == null ? "" : s.GetStr("name")));
                o.Set("url", J.S(page.GetStr("url")));
                o.Set("title", J.S(page.GetStr("title")));
                o.Set("text", J.S(text));
                o.Set("html", J.S(page.GetStr("html")));
                o.Set("waited", J.Flag(waited));
                o.Set("scrolled", J.Num(scrolled));
                o.Set("pausedMs", J.Num(paused));
                var mark = "";
                foreach (var m in VerifyMarks)
                    if (text.Contains(m)) { mark = m; break; }
                if (mark.Length > 0)
                {
                    pace.BlockedUntil = DateTime.Now.AddMinutes(5);
                    o.Set("blocked", J.S("验证"));
                    o.Set("hint", J.S("页面弹了验证（" + mark + "）。先在信源里人工滑一次，再重试；5 分钟内不再重抓。"));
                }
                else
                {
                    pace.BlockedUntil = DateTime.MinValue;
                    o.Set("blocked", J.S(""));
                }
                var pickSpec = p.Prop("pick");
                if (pickSpec != null && pickSpec.IsObject)
                {
                    var picked = await SourcePickCards(browser, pickSpec);
                    o.Set("pick", picked);
                    o.Set("pickCount", J.Num(picked.Count));
                }
                if (s != null && s.GetBool("needsLogin", false))
                {
                    var bad = FirstHit(text, s.GetStr("loginCheck"));
                    var good = FirstHit(text, s.GetStr("loggedIn"));
                    o.Set("status", J.S(bad.Length > 0 ? "未登录" : (good.Length > 0 ? "已登录" : "未知")));
                }
                pace.LastDone = DateTime.Now;
                if (paced) pace.Count++;
                return o;
            }
            finally { fetchGate.Release(); }
        }

        async Task<J> SourceStatus(J p)
        {
            var s = SourceSiteOf(p);
            if (s == null) return J.Obj().Set("status", J.S("未知")).Set("detail", J.S("未在站点清单里"));
            var page = await SourceBrowserOf(p).PageAsync();
            var text = page.GetStr("text");
            var state = "未知";
            var detail = "";
            if (s.GetBool("needsLogin", false))
            {
                var bad = FirstHit(text, s.GetStr("loginCheck"));
                var good = FirstHit(text, s.GetStr("loggedIn"));
                if (bad.Length > 0) { state = "未登录"; detail = "页面出现：" + bad; }
                else if (good.Length > 0) { state = "已登录"; detail = "页面出现：" + good; }
                else detail = "没命中登录特征，人工看一眼";
            }
            else
            {
                state = "无需登录";
                detail = "公开页面";
            }
            return J.Obj().Set("status", J.S(state)).Set("detail", J.S(detail)).Set("url", J.S(page.GetStr("url")));
        }

        /// <summary>站点嵌到主窗口里浏览：把该 profile 的浏览器宿主搬到第 4 列的位置。</summary>
        async Task<J> SourceSiteOpen(J p)
        {
            var s = SourceSiteOf(p);
            var url = p.GetStr("url");
            if (url.Length == 0 && s != null) url = s.GetStr("url");
            if (url.Length == 0) throw new Exception(s == null ? "没有可打开的网址" : "这个站点没有网址");
            if (!url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) && !url.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                throw new Exception("只支持 http/https 链接");
            var epoch = ++siteEpoch;
            var b = SourceBrowserOf(p);
            if (epoch != siteEpoch) throw new Exception("已关闭");
            embeddedBrowser = b;
            b.TabsMode = p.GetBool("tabs", false);
            b.OnNewTab = b.TabsMode
                ? new Action<string>(u => Emit("newTab", J.Obj().Set("url", J.S(u))))
                : null;
            Browser.Diag("open url=[" + url + "] tabs=" + b.TabsMode);
            b.Attach(this, SiteRect(p));
            Log("site-attach want=" + SiteRect(p) + " actual=" + b.Bounds);
            await b.NavigateAsync(url, p.GetInt("timeout", 30000));
            var page = await b.PageAsync();
            if (epoch != siteEpoch) throw new Exception("已关闭");
            var detail = "";
            var state = "公开页面";
            if (s != null) state = LoginStateOf(s, page.GetStr("text"), out detail);
            return J.Obj().Set("url", J.S(page.GetStr("url"))).Set("title", J.S(page.GetStr("title")))
                .Set("status", J.S(state)).Set("detail", J.S(detail));
        }

        J SourceSiteRect(J p)
        {
            if (embeddedBrowser != null) { embeddedBrowser.Resize(SiteRect(p)); Log("site-resize want=" + SiteRect(p) + " actual=" + embeddedBrowser.Bounds); }
            return J.Obj().Set("ok", J.Flag(true));
        }

        J SourceSiteUrl()
        {
            var url = embeddedBrowser != null ? embeddedBrowser.CurrentUrl : "";
            return J.Obj().Set("url", J.S(url));
        }

        J SourceSiteReload()
        {
            if (embeddedBrowser == null || !embeddedBrowser.Attached) throw new Exception("还没有打开站点");
            embeddedBrowser.Reload();
            return J.Obj().Set("ok", J.Flag(true));
        }

        J SourceSiteClose()
        {
            siteEpoch++;
            if (embeddedBrowser != null)
            {
                embeddedBrowser.TabsMode = false;
                embeddedBrowser.OnNewTab = null;
                embeddedBrowser.Detach();
                embeddedBrowser = null;
            }
            return J.Obj().Set("ok", J.Flag(true));
        }
    }
}
