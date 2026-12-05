using System;
using System.Reflection;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Wb
{
    public static class Program
    {
        [System.Runtime.InteropServices.DllImport("shell32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
        static extern int SetCurrentProcessExplicitAppUserModelID(string id);

        static void TraceStatic(string text)
        {
            try { File.AppendAllText(Path.Combine(Path.GetTempPath(), "wb-next-log.txt"), text + "\r\n"); } catch { }
        }

        [STAThread]
        static void Main(string[] args)
        {
            var exeDir = Path.GetDirectoryName(Application.ExecutablePath);
            AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e)
            {
                try
                {
                    var simple = new AssemblyName(e.Name).Name;
                    foreach (var dir in new[] { Path.Combine(exeDir, "WebView2"), exeDir })
                    {
                        var candidate = Path.Combine(dir, simple + ".dll");
                        if (File.Exists(candidate)) return Assembly.LoadFrom(candidate);
                    }
                }
                catch { }
                return null;
            };
            var debug = false;
            var timing = false;
            var selfTestPath = "";
            var uiTestPath = "";
            var rootOverride = "";
            var useFileUrl = true;
            var normalizeDir = "";
            var normalizeReport = "";
            var apply = false;
            var doImport = false;
            var mergeDir = "";
            var mergeReport = "";
            var reorgDir = "";
            var reorgReport = "";
            var manifestPath = "";
            var diagnosePath = "";
            var diagnoseRequested = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--selftest" && i + 1 < args.Length) selfTestPath = args[i + 1];
                if (args[i] == "--uitest" && i + 1 < args.Length) uiTestPath = args[i + 1];
                if (args[i] == "--root" && i + 1 < args.Length) rootOverride = args[i + 1];
                if (args[i] == "--normalize" && i + 2 < args.Length) { normalizeDir = args[i + 1]; normalizeReport = args[i + 2]; }
                if (args[i] == "--mergecheck" && i + 2 < args.Length) { mergeDir = args[i + 1]; mergeReport = args[i + 2]; }
                if (args[i] == "--reorgimg" && i + 2 < args.Length) { reorgDir = args[i + 1]; reorgReport = args[i + 2]; }
                if (args[i] == "--manifest" && i + 1 < args.Length) manifestPath = args[i + 1];
                if (args[i] == "--diagnose") { diagnoseRequested = true; if (i + 1 < args.Length && !args[i + 1].StartsWith("--")) diagnosePath = args[i + 1]; }
                if (args[i] == "--apply") apply = true;
                if (args[i] == "--import") doImport = true;
                if (args[i] == "--debug") debug = true;
                if (args[i] == "--timing") timing = true;
                if (args[i] == "--virtual") useFileUrl = false;
            }
            if (normalizeDir.Length > 0) { NormalizeReport.Run(normalizeDir, normalizeReport, apply, doImport); return; }
            if (mergeDir.Length > 0) { MergeCheck.Run(mergeDir, mergeReport); return; }
            if (reorgDir.Length > 0) { ImageReorg.Run(reorgDir, reorgReport); return; }
            if (selfTestPath.Length > 0) { SelfTest.Run(rootOverride.Length > 0 ? rootOverride : exeDir, selfTestPath); return; }
            if (manifestPath.Length > 0)
            {
                // 命令清单由程序自己生成：构建时覆盖仓库里的那一份，手写的永远追不上命令表。
                File.WriteAllText(manifestPath, J.Pretty(CommandCatalog.ToManifest()) + "\r\n", FileStore.Utf8);
                return;
            }
            if (diagnoseRequested)
            {
                // 不开窗口也能体检：缺 WebView2 运行时这种"根本打不开"的情况，只能在这一步查出来。
                var diagRoot = rootOverride.Length > 0 ? rootOverride : Path.GetFullPath(Path.Combine(exeDir, "..", "数据"));
                var diagSource = Path.GetFullPath(Path.Combine(exeDir, "..", "信源"));
                for (int i = 0; i < args.Length; i++)
                    if (args[i] == "--source" && i + 1 < args.Length) diagSource = args[i + 1];
                var report = Diagnostics.Run(diagRoot, diagSource, exeDir, null);
                if (diagnosePath.Length == 0) diagnosePath = Path.Combine(exeDir, Diagnostics.FileName);
                File.WriteAllText(diagnosePath, J.Pretty(report) + "\r\n", FileStore.Utf8);
                Environment.ExitCode = report.GetBool("ok", false) ? 0 : 1;
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try { SetCurrentProcessExplicitAppUserModelID("Workbench.Content.Next"); } catch { }

            bool createdNew;
            var mutex = new Mutex(true, "Local\\Workbench.Content", out createdNew);
            if (!createdNew) return;

            var sourceRoot = Path.GetFullPath(Path.Combine(exeDir, "..", "信源"));
            var sourceOverridden = false;
            for (int i = 0; i < args.Length; i++)
                if (args[i] == "--source" && i + 1 < args.Length) { sourceRoot = args[i + 1]; sourceOverridden = true; }
            var homeRoot = rootOverride;
            if (homeRoot.Length == 0)
            {
                // 数据根在 公众号工作台\数据\（与程序目录同级）。
                var ownData = Path.GetFullPath(Path.Combine(exeDir, "..", "数据"));
                homeRoot = ownData;
            }
            if (homeRoot == null) homeRoot = "";
            if (uiTestPath.Length > 0 && rootOverride.Length == 0 && Directory.Exists(homeRoot))
            {
                // 回归测试会改写数据，绝不碰正式版目录：拷一份 json 到临时 home 再跑。
                var testHome = Path.Combine(Path.GetTempPath(), "wb-uitest-home");
                if (!Directory.Exists(testHome)) Directory.CreateDirectory(testHome);
                foreach (var f in Directory.GetFiles(homeRoot, "*.json"))
                {
                    var name = Path.GetFileName(f);
                    // 文末模板是用户自己改的配置，测试按默认文末断言，先清掉上一轮留下的
                    if (string.Equals(name, FooterTemplate.FileName, StringComparison.Ordinal)) continue;
                    File.Copy(f, Path.Combine(testHome, name), true);
                }
                var staleFooter = Path.Combine(testHome, FooterTemplate.FileName);
                if (File.Exists(staleFooter)) File.Delete(staleFooter);
                // 二维码素材也带上：文末企微要用真实在用的那两张码
                var qrSrc = Path.Combine(homeRoot, "图片", ImageNames.QrFolder);
                if (Directory.Exists(qrSrc))
                {
                    var qrDst = Path.Combine(testHome, "图片", ImageNames.QrFolder);
                    Directory.CreateDirectory(qrDst);
                    foreach (var f in Directory.GetFiles(qrSrc)) File.Copy(f, Path.Combine(qrDst, Path.GetFileName(f)), true);
                }
                homeRoot = testHome;
            }
            // 单实例由上面的 Mutex 保证；旧正式版程序已归档，不再做跨进程名提示。
            if (uiTestPath.Length > 0 && !sourceOverridden)
            {
                // 信源侧也要隔离：验收会写台账、写栏目、补录线索。以前这些断言是只读的，
                // 现在不是了——不隔离就等于每次跑验收都往正式数据里塞测试条目。
                // 用全新空目录：每次从种子栏目开始，结果不受上一轮残留影响。
                var testSource = Path.Combine(Path.GetTempPath(), "wb-uitest-source");
                if (Directory.Exists(testSource)) Directory.Delete(testSource, true);
                Directory.CreateDirectory(testSource);
                sourceRoot = testSource;
            }
            CrashLog.Install(homeRoot);
            Application.Run(new ShellForm(homeRoot, exeDir, sourceRoot, debug, timing, uiTestPath, useFileUrl));
            GC.KeepAlive(mutex);
        }
    }

    public partial class ShellForm : Form
    {
        readonly string root;
        readonly string exeDir;
        readonly string sourceRoot;
        readonly Data srcData;
        // 栏目配置（信源分类）：台账、导航、线索归类都从这里取，不再各自写一份
        readonly ColumnBook columnBook;
        readonly string uiDir;
        readonly string cacheDir;
        readonly bool debug;
        readonly bool timing;
        readonly string uiTestPath;
        bool useFileUrl;
        bool usedFallback;
        readonly Stopwatch clock = Stopwatch.StartNew();

        Store store;
        WebView2 view;
        CoreWebView2Environment env;
        Panel splash;
        Label splashTitle;
        Label splashSub;

        bool webReady;
        // 后台线程异步回话（公众号存草稿）用：记住当前请求 id，避免外层提前回一个空结果
        string deferId = "";
        bool deferUsed = false;
        bool closing;
        bool closingRequested;
        int closeRequest;
        string loadError = "";
        // 选中位置收在一个对象里（src\Application\WorkspaceState.cs）。
        // 下面四个是过渡别名：调用点先不动，P3 服务化时随用例一起搬走。
        readonly WorkspaceState state = new WorkspaceState();
        int dayIndex { get { return state.DayIndex; } set { state.DayIndex = value; } }
        int draftIndex { get { return state.DraftIndex; } set { state.DraftIndex = value; } }
        // 存稿箱：不占发布日期的稿件，切换后 dayIndex 只是“上次的日期”，回来时还原
        bool stashMode { get { return state.StashMode; } set { state.StashMode = value; } }
        int stashIndex { get { return state.StashIndex; } set { state.StashIndex = value; } }
        // 状态序号：界面只认比手上更新的快照，晚到的旧回包直接丢掉（防串内容、防白屏）
        int stateSeq = 0;

        // 磁盘被外部改过（agent 直接动文件、写了补丁）：留给界面提示，攒着一起发
        List<string> pendingNotes = new List<string>();
        // 上一轮异常退出的记录：第一次组装状态包时随 merged 一起发上去，只说一次。
        readonly string crashNote = CrashLog.PendingText;
        bool crashNoteSent;
        J pendingPatch = null;
        FileSystemWatcher dataWatch;
        System.Windows.Forms.Timer diskTimer;
        DateTime lastDiskNote = DateTime.MinValue;
        bool diskPending = false;

        string captureId = "";
        string captureHtml = "";
        List<string> captureCandidates = new List<string>();

        public ShellForm(string root, string exeDir, string sourceRoot, bool debug, bool timing, string uiTestPath, bool useFileUrl)
        {
            this.root = root;
            this.exeDir = exeDir;
            this.sourceRoot = sourceRoot;
            this.srcData = new Data(sourceRoot);
            this.columnBook = new ColumnBook(sourceRoot);
            // 本机配置：数据\设置.json（首次运行生成模板）。读坏了按留空处理，不影响启动。
            Settings.Current = Settings.Load(root);
            // 旧版明文密钥换成 DPAPI 密文；换机器解不开时由界面提示重填（见 Shell.WxDraft）。
            MigrateWxSecretOnce();
            // 数据格式世代号：没有就生成、旧的就升一级并记一条迁移历史（不改任何热文件的结构）。
            DataFormat.Ensure(root);
            this.debug = debug;
            this.timing = timing;
            this.uiTestPath = uiTestPath ?? "";
            this.useFileUrl = useFileUrl;
            // 配图目录：先按用途分三个（封面 / 贴图 / 企微二维码），封面和贴图再按日期分一层。
            // 今天和存稿箱的目录开工前就建好，用户可以直接往里放图。
            try
            {
                var imgRoot = Path.Combine(root, "图片");
                var today = ImageNames.DayName(DateTime.Now.ToString("yyyy-MM-dd"));
                Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.CoverFolder, today));
                Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.GalleryFolder, today));
                Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.BodyFolder, today));
                Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.CoverFolder, ImageNames.StashDay));
                Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.GalleryFolder, ImageNames.StashDay));
                Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.BodyFolder, ImageNames.StashDay));
                Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.QrFolder));
                ChangeLog.EnsureReadme(root);
            }
            catch { }
            uiDir = Path.Combine(exeDir, "ui");
            cacheDir = Path.Combine(exeDir, "界面缓存");

            Text = "公众号内容工作台";
            AutoScaleMode = AutoScaleMode.None;
            BackColor = ColorTranslator.FromHtml("#F2F4F7");
            Font = new Font("Microsoft YaHei UI", 9f);
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(1240, 800);
            MinimumSize = new Size(1060, 680);
            try
            {
                var iconPath = Path.Combine(exeDir, "工作台图标.ico");
                if (File.Exists(iconPath)) Icon = new Icon(iconPath, 256, 256);
            }
            catch { }

            BuildCommands();
            BuildSourceCommands();
            BuildSplash();
            Mark("window");
        }

        static void TraceStatic(string text)
        {
            try { File.AppendAllText(Path.Combine(Path.GetTempPath(), "wb-next-log.txt"), text + "\r\n"); } catch { }
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            BeginInvoke(new Action(delegate
            {
                try { var ignore = InitAsync(); }
                catch (Exception ex) { MessageBox.Show(this, ex.Message, "启动失败"); }
            }));
        }

        int S(int v) { return (int)Math.Round(v * DeviceDpi / 96f); }

        void Mark(string label)
        {
            if (!timing) return;
            try
            {
                var path = Path.Combine(Path.GetTempPath(), "wb-next-timing.txt");
                File.AppendAllText(path, (clock.ElapsedMilliseconds / 1000.0).ToString("0.000") + "s  " + label + "\r\n");
            }
            catch { }
        }

        void Log(string text)
        {
            if (!(timing || debug || uiTestPath.Length > 0)) return;
            try
            {
                var path = Path.Combine(Path.GetTempPath(), "wb-next-log.txt");
                File.AppendAllText(path, (clock.ElapsedMilliseconds / 1000.0).ToString("0.000") + "s  " + text + "\r\n");
            }
            catch { }
        }

        void BuildSplash()
        {
            splash = new Panel { Dock = DockStyle.Fill, BackColor = ColorTranslator.FromHtml("#F2F4F7") };
            splashTitle = new Label
            {
                Text = "公众号内容工作台",
                Font = new Font("Microsoft YaHei UI", 15f, FontStyle.Bold),
                ForeColor = ColorTranslator.FromHtml("#1D2431"),
                AutoSize = true
            };
            splashSub = new Label
            {
                Text = "正在启动…",
                Font = new Font("Microsoft YaHei UI", 9.5f),
                ForeColor = ColorTranslator.FromHtml("#98A2B3"),
                AutoSize = true
            };
            splash.Controls.Add(splashTitle);
            splash.Controls.Add(splashSub);
            splash.Resize += delegate { CenterSplash(); };
            Controls.Add(splash);
        }

        void CenterSplash()
        {            if (splashTitle == null) return;
            var cy = splash.ClientSize.Height / 2;
            splashTitle.Location = new Point(Math.Max(0, (splash.ClientSize.Width - splashTitle.Width) / 2), Math.Max(0, cy - splashTitle.Height - 4));
            splashSub.Location = new Point(Math.Max(0, (splash.ClientSize.Width - splashSub.Width) / 2), cy + 6);
        }

        /// <summary>
        /// 盯着数据目录：agent 或者别的程序直接改了 稿件.json / 存稿.json，
        /// 界面收工状态下自动载入，正在编辑就只提示（保存时会按字段合并，不会覆盖）。
        /// </summary>
        void StartDataWatch()
        {
            try
            {
                dataWatch = new FileSystemWatcher(root, "*.json");
                dataWatch.NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.Size;
                FileSystemEventHandler touched = delegate(object s, FileSystemEventArgs e) { NoteDiskChange(e.FullPath); };
                dataWatch.Changed += touched;
                dataWatch.Created += touched;
                dataWatch.Renamed += delegate(object s, RenamedEventArgs e) { NoteDiskChange(e.FullPath); };
                dataWatch.EnableRaisingEvents = true;
                // 界面闲着的时候也得有人去看一眼：事件只负责记「有动静」，判断交给界面线程
                diskTimer = new System.Windows.Forms.Timer();
                diskTimer.Interval = 1500;
                diskTimer.Tick += delegate { FlushDiskPending(); };
                diskTimer.Start();
            }
            catch (Exception ex) { Log("watch-failed: " + ex.Message); }
        }

        void NoteDiskChange(string path)
        {
            // 事件是在别的线程上来的，而且可能是自己写盘那一刻的旧内容；
            // 这里只记「有动静」，判断留到界面线程上做完手上这条命令再看，免得和正在进行的写盘抢跑。
            try
            {
                var name = Path.GetFileName(path);
                if (name != "稿件.json" && name != "存稿.json" && name != "待应用补丁.json") return;
                diskPending = true;
            }
            catch { }
        }

        /// <summary>被事件记下的那次动静：内容真的和手上这份不一样，才通知界面重新读。</summary>
        void FlushDiskPending()
        {
            if (!diskPending || store == null || closing) return;
            diskPending = false;
            try
            {
                foreach (var name in new string[] { "稿件.json", "存稿.json" })
                {
                    var path = Path.Combine(root, name);
                    if (!File.Exists(path)) continue;
                    var text = File.ReadAllText(path, Encoding.UTF8);
                    if (store.OwnsFile(name, text)) continue;
                    if ((DateTime.Now - lastDiskNote).TotalMilliseconds < 800) continue;
                    lastDiskNote = DateTime.Now;
                    Log("disk-change " + name);
                    Post(J.Obj().Set("event", J.S("diskChanged")).Set("file", J.S(name)));
                }
                // agent 放下的补丁：文件在就通知界面走一次 reload，补丁在 reload 里被消费掉
                if (File.Exists(store.PatchesPath) && (DateTime.Now - lastDiskNote).TotalMilliseconds >= 800)
                {
                    lastDiskNote = DateTime.Now;
                    Log("disk-change 待应用补丁.json");
                    Post(J.Obj().Set("event", J.S("diskChanged")).Set("file", J.S("待应用补丁.json")));
                }
            }
            catch { }
        }

        async Task InitAsync()
        {            Log("init-start root=" + root + " ui=" + uiDir + " cache=" + cacheDir);
            splashSub.Text = "正在启动运行环境…";
            CenterSplash();
            Task<CoreWebView2Environment> envTask = null;
            try { envTask = CoreWebView2Environment.CreateAsync(null, cacheDir, new CoreWebView2EnvironmentOptions()); }
            catch (Exception ex) { Log("createasync-throw: " + ex); }
            if (envTask == null) return;
            try
            {
                store = new Store(root);
                store.Load();
                Mark("store-loaded");
                Log("store-loaded days=" + (store.Days != null && store.Days.IsArray ? store.Days.Count.ToString() : "?"));
                // 正文单轨：老结构（正文里塞摘要和追溯）开机一次性拆开，先留档再写回
                var migrated = store.NormalizeDrafts();
                var stashMigrated = store.NormalizeStash();
                if (migrated > 0 || stashMigrated > 0)
                {
                    var dir = store.BackupForMigrate("正文单轨改造");
                    store.WriteMigrateReport(dir);
                    store.ChangeSource = "字段迁移";
                    if (migrated > 0) store.SaveDrafts();
                    if (stashMigrated > 0) store.SaveStash();
                    store.ChangeSource = "工作台保存";
                    Log("normalized drafts=" + migrated + " stash=" + stashMigrated + " backup=" + dir);
                }
            }
            catch (Exception ex)
            {
                loadError = ex.Message;
                Log("store-failed: " + ex);
            }
            if (store != null) StartDataWatch();

            try
            {
                env = await envTask;
                Mark("env-created");
                Log("env-created");
                view = new WebView2();
                view.Dock = DockStyle.Fill;
                view.Visible = false;
                Controls.Add(view);
                view.SendToBack();
                await view.EnsureCoreWebView2Async(env);
                Mark("webview-ready");
                Log("webview-ready");
                var core = view.CoreWebView2;
                core.Settings.AreDevToolsEnabled = debug;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsSwipeNavigationEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.WebMessageReceived += OnWebMessage;
                core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
                core.PermissionRequested += delegate(object s, CoreWebView2PermissionRequestedEventArgs e) { e.State = CoreWebView2PermissionState.Deny; };
                core.SetVirtualHostNameToFolderMapping("workbench.local", uiDir, CoreWebView2HostResourceAccessKind.Allow);
                // 稿件配图走另一个虚拟主机，界面里直接 <img src="https://wbimg.local/<稿件id>/cover.jpg">
                try
                {
                    Directory.CreateDirectory(Path.Combine(root, "图片"));
                    core.SetVirtualHostNameToFolderMapping("wbimg.local", Path.Combine(root, "图片"), CoreWebView2HostResourceAccessKind.Allow);
                }
                catch (Exception ex) { Log("图片虚拟主机映射失败：" + ex.Message); }
                core.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs e)
                {
                    Mark("page-loaded");
                    if (!e.IsSuccess)
                    {
                        if (useFileUrl && !usedFallback)
                        {
                            usedFallback = true;
                            Log("file-url failed: " + e.WebErrorStatus + "，改用虚拟主机");
                            useFileUrl = false;
                            core.Navigate("https://workbench.local/index.html");
                            return;
                        }
                        splashSub.Text = "界面加载失败：" + e.WebErrorStatus;
                        return;
                    }
                    if (webReady) return;
                    webReady = true;
                    StartBridge();
                    if (splash != null) { splash.Visible = false; splash.Dispose(); splash = null; }
                    view.Visible = true;
                    view.BringToFront();
                    view.Focus();
                    if (uiTestPath.Length > 0) { var ignore = RunUiTestAsync(); }
                };
                core.Navigate(useFileUrl
                    ? new Uri(Path.Combine(uiDir, "index.html")).AbsoluteUri
                    : "https://workbench.local/index.html");
            }
            catch (Exception ex)
            {
                Log("init-failed: " + ex);
                if (splashSub != null) splashSub.Text = "启动失败：" + ex.Message;
                MessageBox.Show(this, "WebView2 初始化失败：" + ex.Message, "启动失败");
            }
        }

        async Task RunUiTestAsync()
        {
            try
            {
                await Task.Delay(400);
                var core = view.CoreWebView2;
                await core.ExecuteScriptAsync("window.__uitest && window.__uitest()");
                var report = "";
                for (int i = 0; i < 900 && report.Length == 0; i++)
                {
                    await Task.Delay(150);
                    var raw = await core.ExecuteScriptAsync("window.__uitestReport || null");
                    if (string.IsNullOrEmpty(raw) || raw == "null") continue;
                    try { report = J.Parse(raw).Text; }
                    catch { report = raw; }
                }
                if (report.Length == 0)
                {
                    var prog = "";
                    try { prog = await core.ExecuteScriptAsync("JSON.stringify(window.__uitestProgress||null)"); }
                    catch { }
                    report = "{\"steps\":[],\"error\":\"界面测试超时 " + prog.Replace("\\", "").Replace("\"", "'") + "\"}";
                }
                File.WriteAllText(uiTestPath, report, FileStore.Utf8);
            }
            catch (Exception ex)
            {
                try
                {
                    File.WriteAllText(uiTestPath, "{\"steps\":[],\"error\":\"" + ex.Message.Replace("\"", "'") + "\"}", FileStore.Utf8);
                }
                catch { }
            }
            closing = true;
            BeginInvoke(new Action(Close));
        }

        // ---------- 关闭 ----------
        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!closing && webReady)
            {
                e.Cancel = true;
                if (!closingRequested)
                {
                    closingRequested = true;
                    var request = ++closeRequest;
                    Emit("beforeClose", J.Obj().Set("request", J.Num(request)));
                    var timer = new System.Windows.Forms.Timer { Interval = 8000 };
                    timer.Tick += delegate
                    {
                        timer.Dispose();
                        if (closingRequested && closeRequest == request && !closing)
                        {
                            closingRequested = false;
                            Toast("等待保存超时，窗口保持打开。请保存后重试。", true);
                        }
                    };
                    timer.Start();
                }
                return;
            }
            try { if (bridgeListener != null) bridgeListener.Stop(); } catch { }
            try { if (dataWatch != null) dataWatch.EnableRaisingEvents = false; } catch { }
            try { if (diskTimer != null) diskTimer.Stop(); } catch { }
            foreach (var b in new List<Browser>(wxBrowsers.Values)) { try { b.Dispose(); } catch { } }
            wxBrowsers.Clear();
            try { Browser.ShutDown(); } catch { }
            base.OnFormClosing(e);
        }
    }
}
