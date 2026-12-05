using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;

namespace Wb
{
    /// <summary>
    /// 体检：一次调用回答"现在能不能动手"。
    ///
    /// 为什么要有它：加密、格式号、备份、崩溃日志这些东西各自都有入口，但接手的人（或 AI）
    /// 要挨个点一遍才能拼出"这台机器现在的状态"。体检把它们收成一份 JSON，
    /// 每条问题都带错误码和"该怎么办"，不需要读代码也能判断下一步。
    ///
    /// 只读：除了在数据目录建一个临时文件试写权限，不改任何东西。
    /// 不开窗口也能跑（--diagnose），所以缺 WebView2 运行时这种"根本打不开"的情况也能查出来。
    /// </summary>
    public static class Diagnostics
    {
        public const string FileName = "诊断.json";

        public static J Run(string root, string sourceRoot, string exeDir, string webViewVersion)
        {
            var o = J.Obj();
            o.Set("at", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
            o.Set("app", J.S("公众号内容工作台"));
            o.Set("version", J.S(CommandCatalog.Ver()));
            o.Set("root", J.S(root));
            o.Set("sourceRoot", J.S(sourceRoot));
            o.Set("exeDir", J.S(exeDir));

            var checks = J.Arr();
            var problems = J.Arr();

            // ---------- 目录可写 ----------
            var writable = false;
            var writeDetail = "";
            try
            {
                Directory.CreateDirectory(root);
                var probe = Path.Combine(root, ".诊断.tmp");
                File.WriteAllText(probe, "ok", new System.Text.UTF8Encoding(false));
                File.Delete(probe);
                writable = true;
                writeDetail = root;
            }
            catch (Exception ex) { writeDetail = ex.Message; }
            Check(checks, problems, "fs.writable", writable, writable ? "info" : "error",
                writable ? "数据目录可写：" + writeDetail : "数据目录写不进去：" + writeDetail,
                writable ? "" : "fs");

            // ---------- 数据文件 ----------
            var days = 0;
            var drafts = 0;
            var parseError = "";
            try
            {
                var path = Path.Combine(root, "稿件.json");
                if (File.Exists(path))
                {
                    var doc = J.Parse(File.ReadAllText(path, FileStore.Utf8));
                    if (doc == null || !doc.IsArray) parseError = "稿件.json 顶层不是数组。";
                    else
                    {
                        days = doc.Count;
                        for (int i = 0; i < doc.Count; i++)
                        {
                            var day = doc.Item(i);
                            if (day == null) continue;
                            var list = day.Prop("drafts");
                            if (list != null && list.IsArray) drafts += list.Count;
                        }
                    }
                }
            }
            catch (Exception ex) { parseError = "稿件.json 读不出来：" + ex.Message; }
            Check(checks, problems, "data.drafts", parseError.Length == 0, parseError.Length == 0 ? "info" : "error",
                parseError.Length == 0 ? ("日期 " + days + " 个，稿件 " + drafts + " 篇") : parseError,
                parseError.Length == 0 ? "" : "data");

            var stash = 0;
            var stashError = "";
            try
            {
                var path = Path.Combine(root, "存稿.json");
                if (File.Exists(path))
                {
                    var doc = J.Parse(File.ReadAllText(path, FileStore.Utf8));
                    if (doc == null || !doc.IsArray) stashError = "存稿.json 顶层不是数组。";
                    else stash = doc.Count;
                }
            }
            catch (Exception ex) { stashError = "存稿.json 读不出来：" + ex.Message; }
            Check(checks, problems, "data.stash", stashError.Length == 0, stashError.Length == 0 ? "info" : "error",
                stashError.Length == 0 ? ("存稿箱 " + stash + " 条") : stashError,
                stashError.Length == 0 ? "" : "data");

            // ---------- 格式世代号 ----------
            var fmt = DataFormat.Info(root);
            var fmtVersion = fmt.GetInt("dataFormat", DataFormat.Current);
            var fmtOk = fmtVersion <= DataFormat.Current;
            Check(checks, problems, "data.format", fmtOk, fmtOk ? "info" : "error",
                "数据格式 v" + fmtVersion + "（程序 " + DataFormat.Current + "）" + fmt.GetStr("note"),
                fmtOk ? "" : "data");

            // ---------- 公众号凭据 ----------
            var cfgPath = Path.Combine(root, "公众号配置.json");
            var cfg = (J)null;
            var cfgError = "";
            try { if (File.Exists(cfgPath)) cfg = J.Parse(File.ReadAllText(cfgPath, FileStore.Utf8)); }
            catch (Exception ex) { cfgError = "公众号配置.json 读不出来：" + ex.Message; }
            var hasEnc = cfg != null && cfg.GetStr("secretEnc").Length > 0;
            var hasPlain = cfg != null && cfg.GetStr("secret").Length > 0;
            var secretOk = cfgError.Length == 0 && (!hasEnc || Decryptable(cfg, out cfgError));
            var secretDetail = cfgError.Length > 0 ? cfgError
                : !File.Exists(cfgPath) || cfg == null ? "还没配置（只能用复制排版）"
                : hasEnc ? "已加密保存" + (hasPlain ? "，但还留着旧明文字段" : "")
                : hasPlain ? "是旧版明文，下次启动会自动迁移"
                : "配置里没有密钥";
            Check(checks, problems, "wx.secret", secretOk, secretOk ? (hasPlain && !hasEnc ? "warn" : "info") : "error",
                secretDetail, secretOk ? (hasPlain && !hasEnc ? "secret" : "") : "secret");

            // ---------- 备份 ----------
            Backup.Snapshot backup = null;
            var backupOk = true;
            var backupDetail = "";
            try
            {
                backup = Backup.Latest(root);
                if (backup == null) { backupOk = false; backupDetail = "还没有备份（换机器、重装系统前必须备一份）"; }
                else backupDetail = "最近一份：" + backup.Name + "（" + backup.AgeDays + " 天前，" + (backup.Size / 1024) + " KB）";
            }
            catch (Exception ex) { backupOk = false; backupDetail = "备份目录读不出来：" + ex.Message; }
            var backupStale = backup != null && backup.AgeDays > 7;
            Check(checks, problems, "backup.latest", backupOk, !backupOk ? "warn" : (backupStale ? "warn" : "info"),
                backupDetail, backupOk ? (backupStale ? "fs" : "") : "fs",
                backup == null ? "在「维护」里点一次「立即备份」，或让程序调 backupCreate。"
                    : (backupStale ? "备份已经超过一周，换机器或重装前先备一份。" : ""));

            // ---------- 崩溃日志 ----------
            var recentCrashes = 0;
            var latestCrash = "";
            try
            {
                var dir = CrashLog.FolderOf(root);
                if (Directory.Exists(dir))
                {
                    var files = Directory.GetFiles(dir, "崩溃-*.txt");
                    Array.Sort(files);
                    for (int i = 0; i < files.Length; i++)
                    {
                        var age = (DateTime.Now - File.GetLastWriteTime(files[i])).TotalDays;
                        if (age <= 7) recentCrashes++;
                    }
                    if (files.Length > 0) latestCrash = Path.GetFileName(files[files.Length - 1]);
                }
            }
            catch { }
            Check(checks, problems, "crash.recent", recentCrashes == 0, recentCrashes == 0 ? "info" : "warn",
                recentCrashes == 0 ? "最近 7 天没有崩溃记录" + (latestCrash.Length > 0 ? "（历史：" + latestCrash + "）" : "")
                : "最近 7 天有 " + recentCrashes + " 次崩溃，最新 " + latestCrash,
                recentCrashes == 0 ? "" : "internal");

            // ---------- WebView2 运行时 ----------
            var runtime = webViewVersion;
            if (runtime == null) runtime = DetectRuntime();
            var runtimeOk = runtime.Length > 0;
            Check(checks, problems, "webview.runtime", runtimeOk, runtimeOk ? "info" : "error",
                runtimeOk ? "WebView2 运行时 " + runtime : "没有检测到 WebView2 运行时，界面打不开",
                runtimeOk ? "" : "fs");

            // ---------- 图片与信源 ----------
            var images = 0;
            try
            {
                var dir = Path.Combine(root, "图片");
                if (Directory.Exists(dir))
                {
                    var files = Directory.GetFiles(dir, "*", SearchOption.AllDirectories);
                    images = files.Length;
                }
            }
            catch { }
            Check(checks, problems, "data.images", true, "info", "图片 " + images + " 个", "");

            var columns = 0;
            var columnNote = "";
            try
            {
                var book = new ColumnBook(sourceRoot);
                var payload = book.Load();
                var cols = payload == null ? null : payload.Prop("columns");
                if (cols != null && cols.IsArray) columns = cols.Count;
                if (book.LastError.Length > 0) columnNote = "；" + book.LastError;
                if (book.Corrupt) columnNote = "；栏目配置读坏了，程序按默认栏目工作";
            }
            catch (Exception ex) { columnNote = "；" + ex.Message; }
            Check(checks, problems, "source.columns", true, columns > 0 ? "info" : "warn",
                (columns > 0 ? ("栏目 " + columns + " 个") : "还没有栏目配置（首次运行会写一份默认的）") + columnNote, "");

            o.Set("checks", checks);
            o.Set("problems", problems);
            var errors = 0;
            for (int i = 0; i < problems.Count; i++)
                if (problems.Item(i).GetStr("level") == "error") errors++;
            o.Set("errors", J.Num(errors));
            o.Set("ok", J.Flag(errors == 0));
            return o;
        }

        static bool Decryptable(J cfg, out string error)
        {
            string plain;
            return SecretBox.TryUnprotect(cfg.GetStr("secretEnc"), out plain, out error);
        }

        static void Check(J checks, J problems, string name, bool ok, string level, string detail, string errorCode, string hint = null)
        {
            var c = J.Obj();
            c.Set("name", J.S(name));
            c.Set("ok", J.Flag(ok));
            c.Set("level", J.S(level));
            c.Set("detail", J.S(detail));
            checks.Add(c);

            if (level != "warn" && level != "error") return;
            var p = J.Obj();
            p.Set("code", J.S(errorCode.Length > 0 ? errorCode : "internal"));
            p.Set("level", J.S(level));
            p.Set("check", J.S(name));
            p.Set("text", J.S(detail));
            var known = WbError.Find(p.GetStr("code"));
            var advice = hint != null && hint.Length > 0 ? hint : (known == null ? "" : known.Handling);
            p.Set("hint", J.S(advice));
            problems.Add(p);
        }

        /// <summary>静态探测运行时版本：不需要开窗口，缺运行时会抛，统一翻成空串。</summary>
        public static string DetectRuntime()
        {
            try { return Microsoft.Web.WebView2.Core.CoreWebView2Environment.GetAvailableBrowserVersionString(); }
            catch { return ""; }
        }
    }
}
