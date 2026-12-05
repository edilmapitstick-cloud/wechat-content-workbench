using System;
using System.IO;
using System.Text;
using System.Windows.Forms;

namespace Wb
{
    /// <summary>
    /// 崩溃要留得下证据。
    ///
    /// 原来 WinForms 里一个没接住的异常就是整个窗口消失，用户只知道"它闪退了"，
    /// 没有时间、没有版本、没有堆栈，连复现都无从谈起。这里做三件事：
    ///   1. 接住界面线程和后台线程的未处理异常，写 数据\日志\崩溃-时间.txt；
    ///   2. 写之前先弹出提示，告诉用户日志在哪（程序卡死时至少知道去哪找）；
    ///   3. 下次启动时如果发现上一轮是异常结束的，在界面上说明一句，而不是装作没发生。
    /// 日志只写崩溃，不写日常操作——日常操作有"改动记录"，那是另一套。
    /// </summary>
    public static class CrashLog
    {
        public const string FolderName = "日志";

        /// <summary>上次启动遗留的崩溃说明。空串表示没有。</summary>
        public static string PendingText = "";

        static string rootDir = "";
        static bool installed;

        public static string FolderOf(string root) { return Path.Combine(root, FolderName); }

        public static void Install(string root)
        {
            if (installed) return;
            installed = true;
            rootDir = root;
            try
            {
                PendingText = TakePending(root);
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += delegate(object sender, System.Threading.ThreadExceptionEventArgs e)
                {
                    Handle(e.Exception, "界面线程");
                };
                AppDomain.CurrentDomain.UnhandledException += delegate(object sender, UnhandledExceptionEventArgs e)
                {
                    Handle(e.ExceptionObject as Exception, "后台线程");
                };
            }
            catch { }
        }

        /// <summary>
        /// 找出"上一轮异常结束"的证据：最新的一份崩溃日志比"已提示"标记新，就提示一次。
        /// 用标记文件而不是删日志——用户可能要靠它给作者报问题。
        /// </summary>
        static string TakePending(string root)
        {
            try
            {
                var dir = FolderOf(root);
                if (!Directory.Exists(dir)) return "";
                var files = Directory.GetFiles(dir, "崩溃-*.txt");
                if (files.Length == 0) return "";
                Array.Sort(files, StringComparer.Ordinal);
                var newest = files[files.Length - 1];
                var mark = Path.Combine(dir, ".已提示");
                if (File.Exists(mark))
                {
                    var markAt = File.GetLastWriteTime(mark);
                    if (File.GetLastWriteTime(newest) <= markAt) return "";
                }
                File.WriteAllText(mark, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"), new UTF8Encoding(false));
                return "上次是异常退出（" + Path.GetFileName(newest) + "）。日志在 数据\\" + FolderName
                    + "\\，报问题时把它一起发出来。";
            }
            catch { return ""; }
        }

        static void Handle(Exception ex, string where)
        {
            string path = "";
            try { path = Record(rootDir, ex, where); } catch { }
            var text = "程序遇到未处理的错误（" + where + "），这次要退出了。";
            if (path.Length > 0) text += "\r\n\r\n日志：" + path + "\r\n把它发给作者，比描述" + "“闪退了”" + "有用得多。";
            else text += "\r\n\r\n日志没能写出来，先看看磁盘是不是满了。";
            try { MessageBox.Show(text, "公众号内容工作台", MessageBoxButtons.OK, MessageBoxIcon.Error); } catch { }
            Environment.Exit(1);
        }

        /// <summary>落一份日志，返回路径。异常本身的信息不全时也要留下时间与版本，否则等于没写。</summary>
        public static string Record(string root, Exception ex, string where)
        {
            var dir = FolderOf(root);
            Directory.CreateDirectory(dir);
            var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
            var path = Path.Combine(dir, "崩溃-" + stamp + ".txt");
            var sb = new StringBuilder();
            sb.AppendLine("时间: " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            sb.AppendLine("位置: " + where);
            try
            {
                var asm = typeof(CrashLog).Assembly.GetName();
                sb.AppendLine("版本: " + asm.Version);
            }
            catch { }
            sb.AppendLine("系统: " + Environment.OSVersion + " / " + Environment.Version);
            sb.AppendLine("目录: " + root);
            sb.AppendLine();
            sb.AppendLine(ex == null ? "（没有异常对象）" : ex.ToString());
            File.WriteAllText(path, sb.ToString(), new UTF8Encoding(false));
            return path;
        }
    }
}
