using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace Wb
{
    /// <summary>
    /// 命令行：--normalize &lt;数据目录&gt; &lt;报告.txt&gt; [--apply] [--import]
    /// 不带 --apply 只看报告不动文件；带 --apply 先备份再写回。
    ///
    /// 从 Program 里搬出来的：这段是"一次性迁移的体检工具"，跟窗口装配没有任何关系，
    /// 留在宿主里只会让启动流程看起来比实际复杂。
    /// </summary>
    public static class NormalizeReport
    {
        public static void Run(string dataDir, string reportPath, bool apply, bool doImport)
        {
            var store = new Store(dataDir);
            store.Load();
            var count = store.NormalizeDrafts();
            string backupDir = "";
            if (apply && count > 0)
            {
                backupDir = store.BackupForMigrate("正文单轨改造");
                store.WriteMigrateReport(backupDir);
                store.ChangeSource = "字段迁移";
                store.SaveDrafts();
                store.ChangeSource = "工作台保存";
            }
            var sb = new StringBuilder();
            sb.AppendLine("数据目录：" + dataDir);
            sb.AppendLine("改动篇数：" + count + (apply ? "（已写回）" : "（未写回，仅报告）"));
            if (backupDir.Length > 0) sb.AppendLine("备份目录：" + backupDir);
            if (doImport)
            {
                try { var ok = store.ImportPending(); sb.AppendLine("导入：成功=" + ok); }
                catch (Exception ex) { sb.AppendLine("导入被拒：" + ex.Message); }
            }
            sb.AppendLine();
            for (int d = 0; d < store.Days.Count; d++)
            {
                var day = store.Days.Item(d);
                var drafts = store.DraftsOf(day);
                for (int k = 0; k < drafts.Count; k++)
                {
                    var dr = drafts.Item(k);
                    var kind = dr.GetStr("kind", "article");
                    var content = dr.GetStr("content");
                    var rich = dr.GetStr("richHtml");
                    var hasMarkers = Regex.IsMatch(content, "(?m)^(?:微信分享摘要|内部追溯|配图链接)[ \\t]*\\r?$");
                    var verdict = "纯文本与富文本一致";
                    if (kind != "card")
                    {
                        if (!Fmt.CanCompareBody(content, rich)) verdict = "两份正文无法自动比（含标记或组件）";
                        else if (Fmt.Compact(Fmt.PlainFromHtml(rich)) != Fmt.Compact(content)) verdict = "两份正文不一致";
                    }
                    sb.AppendLine(day.GetStr("date") + "｜" + dr.GetStr("title") + "｜" + kind
                        + "｜正文" + Fmt.Compact(content).Length + "字"
                        + "｜摘要" + dr.GetStr("summary").Length + "字"
                        + "｜追溯" + dr.GetStr("notes").Length + "字"
                        + (hasMarkers ? "｜正文里还有旧标记" : "")
                        + "｜" + verdict);
                    var head = content.Length > 60 ? content.Substring(0, 60) : content;
                    sb.AppendLine("    正文开头：" + head.Replace("\r", " ").Replace("\n", " / "));
                }
            }
            var dir = Path.GetDirectoryName(Path.GetFullPath(reportPath));
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(reportPath, sb.ToString(), FileStore.Utf8);
        }
    }
}
