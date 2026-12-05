using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;

namespace Wb
{
    /// <summary>
    /// 备份与导出。
    ///
    /// 备份：把 数据\ 和 信源\ 打成一份 zip，放 安装根\备份\，只留最近 10 份。
    /// 为什么不放 数据\ 里面：备份本身不该被下一次备份再打进去（会指数级膨胀），
    /// 也不该被"清空数据"这类操作带走。
    ///
    /// 导出：把单篇写成 md，给"这篇要给别人看 / 归档到别处"用。
    /// 导出的是**文字**，不含内联样式——要粘进公众号请用「复制排版」，那是另一条路。
    /// </summary>
    public static class Backup
    {
        public const int Keep = 10;
        public const string FolderName = "备份";
        public const string ExportFolderName = "导出";

        public static string DirOf(string dataRoot)
        {
            var parent = Directory.GetParent(dataRoot);
            return Path.Combine(parent == null ? dataRoot : parent.FullName, FolderName);
        }

        public static string ExportDirOf(string dataRoot)
        {
            var parent = Directory.GetParent(dataRoot);
            return Path.Combine(parent == null ? dataRoot : parent.FullName, ExportFolderName);
        }

        /// <summary>打一份备份。两份目录缺一个也照打（新装的可能还没有 信源\）。</summary>
        public static J Create(string dataRoot, string sourceRoot)
        {
            var dir = DirOf(dataRoot);
            Directory.CreateDirectory(dir);
            var name = "工作台备份-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".zip";
            var path = Path.Combine(dir, name);
            var files = 0;
            using (var zip = ZipFile.Open(path, ZipArchiveMode.Create))
            {
                files += AddTree(zip, dataRoot, "数据");
                files += AddTree(zip, sourceRoot, "信源");
            }
            var pruned = Prune(dir);
            var o = J.Obj();
            o.Set("path", J.S(path));
            o.Set("dir", J.S(dir));
            o.Set("name", J.S(name));
            o.Set("files", J.Num(files));
            o.Set("size", J.Num(new FileInfo(path).Length));
            o.Set("pruned", J.Num(pruned));
            o.Set("message", J.S("已备份 " + files + " 个文件到 " + name + (pruned > 0 ? "，清掉 " + pruned + " 份旧备份" : "")));
            return o;
        }

        /// <summary>最近一份备份；没有就返回 null。体检和界面上的"上次备份"共用这一处判断。</summary>
        public sealed class Snapshot
        {
            public string Name;
            public string Path;
            public long Size;
            public int AgeDays;
        }

        public static Snapshot Latest(string dataRoot)
        {
            var dir = DirOf(dataRoot);
            if (!Directory.Exists(dir)) return null;
            var infos = new List<FileInfo>(new DirectoryInfo(dir).GetFiles("工作台备份-*.zip"));
            if (infos.Count == 0) return null;
            infos.Sort(delegate(FileInfo a, FileInfo b) { return b.LastWriteTime.CompareTo(a.LastWriteTime); });
            var f = infos[0];
            var s = new Snapshot();
            s.Name = f.Name;
            s.Path = f.FullName;
            s.Size = f.Length;
            s.AgeDays = (int)Math.Floor((DateTime.Now - f.LastWriteTime).TotalDays);
            return s;
        }

        public static J Listing(string dataRoot)
        {
            var dir = DirOf(dataRoot);
            var o = J.Obj();
            o.Set("dir", J.S(dir));
            var arr = J.Arr();
            try
            {
                if (Directory.Exists(dir))
                {
                    var infos = new List<FileInfo>(new DirectoryInfo(dir).GetFiles("工作台备份-*.zip"));
                    infos.Sort(delegate(FileInfo a, FileInfo b) { return b.LastWriteTime.CompareTo(a.LastWriteTime); });
                    foreach (var f in infos)
                    {
                        var item = J.Obj();
                        item.Set("name", J.S(f.Name));
                        item.Set("size", J.Num(f.Length));
                        item.Set("at", J.S(f.LastWriteTime.ToString("yyyy-MM-dd HH:mm")));
                        arr.Add(item);
                    }
                }
            }
            catch (Exception ex) { o.Set("error", J.S(ex.Message)); }
            o.Set("items", arr);
            o.Set("keep", J.Num(Keep));
            return o;
        }

        static int AddTree(ZipArchive zip, string root, string prefix)
        {
            if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) return 0;
            var count = 0;
            var stack = new Stack<string>();
            stack.Push(root);
            while (stack.Count > 0)
            {
                var dir = stack.Pop();
                try
                {
                    foreach (var sub in Directory.GetDirectories(dir)) stack.Push(sub);
                }
                catch { continue; }
                string[] files;
                try { files = Directory.GetFiles(dir); }
                catch { continue; }
                foreach (var f in files)
                {
                    var name = Path.GetFileName(f);
                    // 临时文件、Word 锁文件不进备份：它们要么是半个文件，要么正在被写
                    if (name.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase)
                        || name.StartsWith("~$", StringComparison.Ordinal)) continue;
                    var rel = f.Substring(root.TrimEnd('\\', '/').Length).TrimStart('\\', '/').Replace('\\', '/');
                    try
                    {
                        var entry = zip.CreateEntry(prefix + "/" + rel, CompressionLevel.Optimal);
                        using (var src = File.OpenRead(f))
                        using (var dst = entry.Open())
                            src.CopyTo(dst);
                        count++;
                    }
                    catch { /* 单个文件被占用就跳过：备份宁可少一个，也不要整份失败 */ }
                }
            }
            return count;
        }

        static int Prune(string dir)
        {
            try
            {
                var infos = new List<FileInfo>(new DirectoryInfo(dir).GetFiles("工作台备份-*.zip"));
                infos.Sort(delegate(FileInfo a, FileInfo b) { return b.LastWriteTime.CompareTo(a.LastWriteTime); });
                var removed = 0;
                for (int i = Keep; i < infos.Count; i++)
                {
                    try { infos[i].Delete(); removed++; } catch { }
                }
                return removed;
            }
            catch { return 0; }
        }

        /// <summary>单篇导出成 md。文件名去掉 Windows 不允许的字符，长标题截断但保留末尾。</summary>
        public static J ExportDraft(string dataRoot, J draft, string dateLabel, string columnName)
        {
            if (draft == null) throw new Exception("没有打开任何稿件。");
            var dir = ExportDirOf(dataRoot);
            Directory.CreateDirectory(dir);
            var title = draft.GetStr("title").Trim();
            if (title.Length == 0) title = "未命名";
            var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
            var file = CleanName(title) + "-" + stamp + ".md";
            var path = Path.Combine(dir, file);

            var sb = new StringBuilder();
            sb.AppendLine("# " + title);
            sb.AppendLine();
            if (dateLabel.Length > 0) sb.AppendLine("- 发布日：" + dateLabel);
            if (columnName.Length > 0) sb.AppendLine("- 栏目：" + columnName);
            var grade = draft.GetStr("grade");
            if (grade.Length > 0) sb.AppendLine("- 转化分级：" + grade);
            var origin = draft.Prop("origin");
            if (origin != null && origin.IsObject)
            {
                var where = origin.GetStr("site");
                var url = origin.GetStr("url");
                var line = "- 来源：" + (where.Length > 0 ? where : origin.GetStr("columnName"));
                if (url.Length > 0) line += "｜" + url;
                sb.AppendLine(line);
            }
            var summary = draft.GetStr("summary");
            if (summary.Length > 0) { sb.AppendLine(); sb.AppendLine("> " + summary.Replace("\r", "").Replace("\n", " ")); }
            sb.AppendLine();
            var body = draft.GetStr("kind", "article") == "card"
                ? draft.GetStr("content")
                : Fmt.PublishText(draft.GetStr("content"));
            sb.AppendLine(body.Length > 0 ? body : "（正文为空）");
            sb.AppendLine();
            sb.AppendLine("---");
            sb.AppendLine("导出自 公众号内容工作台 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm"));
            File.WriteAllText(path, sb.ToString(), new UTF8Encoding(false));

            var o = J.Obj();
            o.Set("path", J.S(path));
            o.Set("dir", J.S(dir));
            o.Set("name", J.S(file));
            o.Set("message", J.S("已导出到 导出\\" + file));
            return o;
        }

        static string CleanName(string name)
        {
            var sb = new StringBuilder();
            foreach (var ch in name)
            {
                if ("\\/:*?\"<>|".IndexOf(ch) >= 0 || ch < ' ') continue;
                sb.Append(ch);
                if (sb.Length >= 40) break;
            }
            var s = sb.ToString().Trim();
            return s.Length == 0 ? "未命名" : s;
        }
    }
}
