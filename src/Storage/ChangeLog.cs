using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace Wb
{
    /// <summary>
    /// 改动记录：每次落盘，按稿件留一份「改前 → 改后」的句级对照，给人看、也给写稿 agent 当参照。
    /// 位置：数据\改动记录\&lt;稿件日期&gt;\&lt;稿件标题&gt;\&lt;rev&gt;-&lt;时间&gt;.md（存稿箱的进 存稿箱\）。
    /// 只记文字（标题、正文、摘要、贴图文案）；换图、改排版不在这里。
    /// 每篇最多留 20 份，超了把最旧的删掉，不再做别的清理；想整批清理由人来说一声。
    /// </summary>
    public static class ChangeLog
    {
        public const int Keep = 20;
        public const string DirName = "改动记录";
        const string MetaName = "_稿件.json";

        /// <summary>比对前后两份数组（日期数组或存稿数组），把有文字改动的稿件逐篇记下来。返回写了多少份。</summary>
        public static int Record(string root, J beforeArr, J afterArr, bool isDays, string source, Dictionary<string, string> notes)
        {
            if (root == null || root.Length == 0 || afterArr == null) return 0;
            var written = 0;
            if (isDays)
            {
                foreach (var day in Items(afterArr))
                {
                    var baseDay = FindDay(beforeArr, day.GetStr("date"));
                    foreach (var d in Items(day.Prop("drafts")))
                        if (WriteOne(root, ImageNames.DayName(day.GetStr("date")), FindDraft(baseDay, d), d, source, notes)) written++;
                }
            }
            else
            {
                foreach (var d in Items(afterArr))
                    if (WriteOne(root, ImageNames.StashDay, FindDraft(beforeArr, d), d, source, notes)) written++;
            }
            return written;
        }

        /// <summary>开工时建好根目录并放一份说明，人一眼知道这堆 md 是什么。</summary>
        public static void EnsureReadme(string root)
        {
            var dir = Path.Combine(root, DirName);
            Directory.CreateDirectory(dir);
            var readme = Path.Combine(dir, "说明.md");
            if (File.Exists(readme)) return;
            var sb = new StringBuilder();
            sb.AppendLine("# 改动记录");
            sb.AppendLine();
            sb.AppendLine("每次在工作台里保存，只要有稿件文字变了，就在这里按「日期 / 标题」留一份对照。");
            sb.AppendLine("文件名叫 `版本号-时间.md`，内容是改前改后的句子；图片和排版的变动不记。");
            sb.AppendLine("每篇最多留 20 份，超了自动删最旧的；要整批清理由人来定。");
            File.WriteAllText(readme, sb.ToString(), FileStore.Utf8);
        }

        /// <summary>一句稿件：文字有变就写 md；没变返回 false，不制造空记录。</summary>
        static bool WriteOne(string root, string dayName, J before, J after, string source, Dictionary<string, string> notes)
        {
            if (after == null) return false;
            var titleAfter = after.GetStr("title");
            var titleBefore = before == null ? "" : before.GetStr("title");
            var textAfter = after.GetStr("content");
            var textBefore = before == null ? "" : before.GetStr("content");
            var sumAfter = after.GetStr("summary");
            var sumBefore = before == null ? "" : before.GetStr("summary");

            var sections = new StringBuilder();
            var titleDiff = Whole("标题", titleBefore, titleAfter);
            if (titleDiff.Length > 0) sections.Append(titleDiff);
            var sumDiff = Whole("摘要", sumBefore, sumAfter);
            if (sumDiff.Length > 0) sections.Append(sumDiff);
            var bodyLabel = after.GetStr("kind", "article") == "card" ? "贴图文案" : "正文";
            var bodyDiff = SentencesDiff(bodyLabel, textBefore, textAfter);
            if (bodyDiff.Length > 0) sections.Append(bodyDiff);
            if (sections.Length == 0) return false;

            var dir = EnsureFolder(root, dayName, after);
            var rev = after.GetInt("rev", 0);
            var stamp = DateTime.Now.ToString("HHmmss");
            var path = Path.Combine(dir, rev + "-" + stamp + ".md");
            for (int n = 2; File.Exists(path) && n < 100; n++)
                path = Path.Combine(dir, rev + "-" + stamp + "-" + n + ".md");

            var md = new StringBuilder();
            md.AppendLine("# 改动记录");
            md.AppendLine();
            md.AppendLine("- 稿件：" + (titleAfter.Length > 0 ? titleAfter : "（没标题）"));
            md.AppendLine("- 稿件 id：" + after.GetStr("id"));
            md.AppendLine("- 日期：" + (dayName == ImageNames.StashDay ? "存稿箱" : dayName));
            md.AppendLine("- 版本：rev " + (before == null ? "?" : before.GetInt("rev", 0).ToString()) + " → " + rev);
            md.AppendLine("- 时间：" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            md.AppendLine("- 来源：" + (string.IsNullOrEmpty(source) ? "数据变化" : source));
            var note = notes != null && notes.ContainsKey(after.GetStr("id")) ? notes[after.GetStr("id")] : "";
            if (note.Trim().Length > 0) md.AppendLine("- 改的人写的说明：" + note.Trim());
            md.AppendLine();
            md.Append(sections.ToString());

            File.WriteAllText(path, md.ToString(), FileStore.Utf8);
            Prune(dir);
            return true;
        }

        /// <summary>标题、摘要这类短字段：整段换掉就整段记，不做句级拆。</summary>
        static string Whole(string label, string before, string after)
        {
            if (string.Equals(before ?? "", after ?? "", StringComparison.Ordinal)) return "";
            if ((before ?? "").Trim().Length == 0 && (after ?? "").Trim().Length == 0) return "";
            var sb = new StringBuilder();
            sb.AppendLine("## " + label);
            sb.AppendLine();
            sb.AppendLine("- 旧：" + One(before));
            sb.AppendLine("- 新：" + One(after));
            sb.AppendLine();
            return sb.ToString();
        }

        /// <summary>正文：按段、按句做 LCS 对照，只列变了的句子。</summary>
        static string SentencesDiff(string label, string before, string after)
        {
            if (string.Equals(before ?? "", after ?? "", StringComparison.Ordinal)) return "";
            var a = Flatten(before);
            var b = Flatten(after);
            var hunks = Diff(a, b);
            if (hunks.Count == 0) return "";

            var sb = new StringBuilder();
            sb.AppendLine("## " + label);
            sb.AppendLine();
            sb.AppendLine("共 " + hunks.Count + " 处改动。");
            sb.AppendLine();
            foreach (var h in hunks)
            {
                sb.AppendLine("### 第 " + h.Para + " 段");
                sb.AppendLine();
                foreach (var s in h.Old) sb.AppendLine("- 旧：" + One(s));
                foreach (var s in h.New) sb.AppendLine("- 新：" + One(s));
                sb.AppendLine();
            }
            return sb.ToString();
        }

        static string One(string s)
        {
            var t = (s ?? "").Replace("\r", "").Replace("\n", " ").Trim();
            return t.Length == 0 ? "（空）" : t;
        }

        // ---------- 句级对照 ----------

        class Line
        {
            public int Para;
            public string Text;
        }

        class Hunk
        {
            public int Para;
            public List<string> Old = new List<string>();
            public List<string> New = new List<string>();
        }

        static List<Line> Flatten(string text)
        {
            var list = new List<Line>();
            var paras = (text ?? "").Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
            for (int p = 0; p < paras.Length; p++)
                foreach (var s in SplitSentences(paras[p]))
                    list.Add(new Line { Para = p + 1, Text = s });
            return list;
        }

        static List<string> SplitSentences(string para)
        {
            var list = new List<string>();
            var s = (para ?? "").Trim();
            if (s.Length == 0) return list;
            var sb = new StringBuilder();
            for (int i = 0; i < s.Length; i++)
            {
                sb.Append(s[i]);
                if (!IsStop(s[i])) continue;
                while (i + 1 < s.Length && IsTail(s[i + 1])) { i++; sb.Append(s[i]); }
                var one = sb.ToString().Trim();
                if (one.Length > 0) list.Add(one);
                sb.Length = 0;
            }
            if (sb.Length > 0)
            {
                var rest = sb.ToString().Trim();
                if (rest.Length > 0) list.Add(rest);
            }
            return list;
        }

        static bool IsStop(char c)
        {
            return c == '。' || c == '！' || c == '？' || c == '；' || c == '!' || c == '?' || c == ';';
        }

        static bool IsTail(char c)
        {
            return c == '”' || c == '』' || c == '」' || c == '"' || c == '）' || c == ')' || c == '’';
        }

        /// <summary>LCS 对齐后把相邻的增删合成一处改动，段号用改后的段（只删则用改前的段）。</summary>
        static List<Hunk> Diff(List<Line> a, List<Line> b)
        {
            var n = a.Count;
            var m = b.Count;
            var dp = new int[n + 1, m + 1];
            for (int i = n - 1; i >= 0; i--)
                for (int j = m - 1; j >= 0; j--)
                    dp[i, j] = a[i].Text == b[j].Text
                        ? dp[i + 1, j + 1] + 1
                        : Math.Max(dp[i + 1, j], dp[i, j + 1]);

            var hunks = new List<Hunk>();
            Hunk current = null;
            int x = 0, y = 0;
            while (x < n || y < m)
            {
                if (x < n && y < m && a[x].Text == b[y].Text) { x++; y++; current = null; continue; }
                if (current == null)
                {
                    current = new Hunk();
                    current.Para = y < m ? b[y].Para : (x < n ? a[x].Para : 1);
                    hunks.Add(current);
                }
                if (y >= m || (x < n && dp[x + 1, y] >= dp[x, y + 1]))
                {
                    current.Old.Add(a[x].Text);
                    x++;
                }
                else
                {
                    current.New.Add(b[y].Text);
                    y++;
                }
            }
            return hunks;
        }

        // ---------- 目录 ----------

        /// <summary>目录按「日期 / 标题」归类；标题或日期变了就把旧目录挪过去，一篇稿子的历史不散在两处。</summary>
        static string EnsureFolder(string root, string dayName, J draft)
        {
            var id = draft.GetStr("id");
            var title = Clean(draft.GetStr("title"));
            var want = Path.Combine(root, DirName, dayName, title);
            var baseDir = Path.Combine(root, DirName);
            if (Directory.Exists(baseDir))
            {
                foreach (var meta in Directory.GetFiles(baseDir, MetaName, SearchOption.AllDirectories))
                {
                    J m;
                    try { m = J.Parse(File.ReadAllText(meta, FileStore.Utf8)); } catch { continue; }
                    if (m.GetStr("id") != id || id.Length == 0) continue;
                    var dir = Path.GetDirectoryName(meta);
                    if (string.Equals(Path.GetFullPath(dir), Path.GetFullPath(want), StringComparison.OrdinalIgnoreCase))
                    {
                        WriteMeta(want, draft, dayName);
                        return want;
                    }
                    want = FreeDir(want);
                    Directory.CreateDirectory(Path.GetDirectoryName(want));
                    Directory.Move(dir, want);
                    WriteMeta(want, draft, dayName);
                    return want;
                }
            }
            want = FreeDir(want);
            Directory.CreateDirectory(want);
            WriteMeta(want, draft, dayName);
            return want;
        }

        static void WriteMeta(string dir, J draft, string dayName)
        {
            var o = J.Obj();
            o.Set("id", J.S(draft.GetStr("id")));
            o.Set("title", J.S(draft.GetStr("title")));
            o.Set("date", J.S(dayName));
            o.Set("kind", J.S(draft.GetStr("kind", "article")));
            File.WriteAllText(Path.Combine(dir, MetaName), J.Write(o), FileStore.Utf8);
        }

        static string FreeDir(string dir)
        {
            if (!Directory.Exists(dir)) return dir;
            for (int n = 2; n < 100; n++)
            {
                var alt = dir + "-" + n;
                if (!Directory.Exists(alt)) return alt;
            }
            return dir + "-" + DateTime.Now.ToString("HHmmss");
        }

        /// <summary>最多留 20 份，多出来的从最旧的开始删。</summary>
        static void Prune(string dir)
        {
            var files = new List<string>(Directory.GetFiles(dir, "*.md"));
            if (files.Count <= Keep) return;
            files.Sort(StringComparer.Ordinal);
            for (int i = 0; i < files.Count - Keep; i++)
            {
                try { File.Delete(files[i]); } catch { }
            }
        }

        static string Clean(string title)
        {
            var t = (title ?? "").Trim();
            var sb = new StringBuilder();
            foreach (var ch in t)
            {
                if (ch == '\\' || ch == '/' || ch == ':' || ch == '*' || ch == '?' || ch == '"'
                    || ch == '<' || ch == '>' || ch == '|' || char.IsControl(ch)) sb.Append('-');
                else sb.Append(ch);
            }
            var s = sb.ToString().Trim().TrimEnd('.');
            while (s.IndexOf("--") >= 0) s = s.Replace("--", "-");
            if (s.Length == 0) s = "未命名";
            if (s.Length > 60) s = s.Substring(0, 60).Trim();
            return s;
        }

        // ---------- 小工具 ----------

        static List<J> Items(J arr)
        {
            if (arr == null || !arr.IsArray || arr.Items == null) return new List<J>();
            return arr.Items;
        }

        static J FindDay(J days, string date)
        {
            foreach (var d in Items(days))
                if (string.Equals(d.GetStr("date"), date ?? "", StringComparison.Ordinal)) return d;
            return null;
        }

        static J FindDraft(J dayOrArr, J like)
        {
            if (like == null) return null;
            var id = like.GetStr("id");
            var title = like.GetStr("title");
            var drafts = dayOrArr == null ? new List<J>() : Items(dayOrArr.Prop("drafts"));
            if (drafts.Count == 0) drafts = Items(dayOrArr);   // 存稿箱是平铺数组
            foreach (var d in drafts)
                if (id.Length > 0 && d.GetStr("id") == id) return d;
            if (id.Length == 0)
                foreach (var d in drafts)
                    if (d.GetStr("title") == title) return d;
            return null;
        }
    }
}
