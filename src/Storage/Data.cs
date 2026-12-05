using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace Wb
{
    /// <summary>公众号内容工作台的数据入口：只读信源侧配置与每日记录，不改动原脚本。</summary>
    public class Data
    {
        public readonly string Root;
        public string LastError = "";

        public Data(string root) { Root = root; }

        public string PathOf(string relative) { return Path.Combine(Root, relative); }

        static J LoadArray(string path)
        {
            if (!File.Exists(path)) return J.Arr();
            var doc = J.Parse(File.ReadAllText(path, new UTF8Encoding(false)));
            return doc.IsArray ? doc : J.Arr();
        }

        public J Sites()
        {
            var list = LoadArray(PathOf("站点.json"));
            var arr = J.Arr();
            foreach (var s in list.Items)
            {
                var o = J.Obj();
                o.Set("name", J.S(s.GetStr("name")));
                o.Set("group", J.S(s.GetStr("group")));
                o.Set("url", J.S(s.GetStr("url")));
                o.Set("profile", J.S(s.GetStr("profile")));
                o.Set("needsLogin", J.Flag(s.GetBool("needsLogin", false)));
                o.Set("loginCheck", J.S(s.GetStr("loginCheck")));
                o.Set("loggedIn", J.S(s.GetStr("loggedIn")));
                o.Set("note", J.S(s.GetStr("note")));
                arr.Add(o);
            }
            return arr;
        }

        /// <summary>每天的记录：官网订阅 / 每日巡查 / 补录，各自一个 json 数组。</summary>
        public J Today(string date)
        {
            var o = J.Obj();
            o.Set("date", J.S(date));
            o.Set("topics", LoadArray(PathOf(Path.Combine("每日记录", "已留选题.json"))));
            o.Set("subscribe", LoadArray(PathOf(Path.Combine("每日记录", "官网订阅", date + ".json"))));
            o.Set("patrol", LoadArray(PathOf(Path.Combine("每日记录", "每日巡查", date + ".json"))));
            o.Set("extra", LoadArray(PathOf(Path.Combine("每日记录", "补录", date + ".json"))));

            var dates = J.Arr();
            var dir = PathOf(Path.Combine("每日记录", "官网订阅"));
            if (Directory.Exists(dir))
            {
                var files = Directory.GetFiles(dir, "*.json");
                Array.Sort(files, delegate(string a, string b) { return string.CompareOrdinal(b, a); });
                foreach (var f in files)
                {
                    var name = Path.GetFileNameWithoutExtension(f);
                    if (name.Length == 10) dates.Add(J.S(name));
                }
            }
            o.Set("dates", dates);
            return o;
        }

        /// <summary>按天数汇总：把最近 N 天的订阅 / 巡查 / 补录并到一起，条目上补一个 date。</summary>
        public J Range(int days)
        {
            if (days < 1) days = 1;
            var end = DateTime.Now.Date;
            var start = end.AddDays(-(days - 1));
            var o = J.Obj();
            o.Set("start", J.S(start.ToString("yyyy-MM-dd")));
            o.Set("end", J.S(end.ToString("yyyy-MM-dd")));
            var today = end.ToString("yyyy-MM-dd");
            o.Set("topics", LoadArray(PathOf(Path.Combine("每日记录", "已留选题.json"))));
            o.Set("subscribe", MergeFolder("官网订阅", start, end));
            o.Set("patrol", MergeFolder("每日巡查", start, end));
            o.Set("extra", MergeFolder("补录", start, end));
            o.Set("inspect", LoadArray(PathOf(Path.Combine("每日记录", "巡检", today + ".json"))));
            o.Set("sources", LoadArray(PathOf("信源.json")));
            o.Set("siteStatus", LoadArray(PathOf("站点状态.json")));
            return o;
        }

        /// <summary>补录一条：写进 每日记录\补录\&lt;date&gt;.json，返回写后条数。</summary>
        public int AddExtra(J entry)
        {
            var date = entry.GetStr("date");
            if (date.Length != 10) date = DateTime.Now.ToString("yyyy-MM-dd");
            entry.Set("date", J.S(date));
            var path = PathOf(Path.Combine("每日记录", "补录", date + ".json"));
            var arr = LoadArray(path);
            arr.Add(entry);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllText(path, J.Write(arr), new UTF8Encoding(false));
            return arr.Count;
        }

        /// <summary>留作选题 / 移出选题：按 key 或 url 去重，写 每日记录\已留选题.json（与原版 Save-Pick 同口径）。</summary>
        public J TogglePick(J entry, bool keep)
        {
            var path = PathOf(Path.Combine("每日记录", "已留选题.json"));
            var key = entry.GetStr("key");
            var url = entry.GetStr("url");
            var title = entry.GetStr("title");
            var existing = LoadArray(path);
            var rest = J.Arr();
            var wasPicked = false;
            foreach (var it in existing.Items)
            {
                if (it == null) continue;
                if (SameRecord(it, key, url, title)) { wasPicked = true; continue; }
                rest.Add(it);
            }
            var next = J.Arr();
            if (keep) next.Add(entry);
            foreach (var it in rest.Items) next.Add(it);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllText(path, J.Write(next), new UTF8Encoding(false));
            return J.Obj().Set("picked", J.Flag(keep)).Set("count", J.Num(next.Count)).Set("wasPicked", J.Flag(wasPicked));
        }

        /// <summary>补充原文：状态置补证待核，写 每日记录\补录\&lt;date&gt;.json（与原版 Save-Evidence 同口径）。</summary>
        public J AddEvidence(J entry)
        {
            var date = entry.GetStr("date");
            if (date.Length != 10) date = DateTime.Now.ToString("yyyy-MM-dd");
            entry.Set("date", J.S(date));
            entry.Set("state", J.S("补证待核"));
            entry.Set("isLead", J.Flag(true));
            var key = entry.GetStr("key");
            var url = entry.GetStr("url");
            var title = entry.GetStr("title");
            var path = PathOf(Path.Combine("每日记录", "补录", date + ".json"));
            var existing = LoadArray(path);
            var next = J.Arr();
            next.Add(entry);
            foreach (var it in existing.Items)
            {
                if (it == null) continue;
                if (SameRecord(it, key, url, title)) continue;
                next.Add(it);
            }
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllText(path, J.Write(next), new UTF8Encoding(false));

            var picks = LoadArray(PathOf(Path.Combine("每日记录", "已留选题.json")));
            var picked = false;
            foreach (var it in picks.Items)
            {
                if (it == null) continue;
                if (SameRecord(it, key, url, title)) { picked = true; break; }
            }
            if (picked) TogglePick(entry, true);
            return J.Obj().Set("count", J.Num(next.Count)).Set("picked", J.Flag(picked));
        }

        static bool SameRecord(J it, string key, string url, string title)
        {
            if (key.Length > 0 && it.GetStr("key") == key) return true;
            if (url.Length > 0 && it.GetStr("url") == url) return true;
            if (key.Length == 0 && url.Length == 0 && title.Length > 0 && it.GetStr("title") == title) return true;
            return false;
        }

        J MergeFolder(string folder, DateTime start, DateTime end)
        {
            var arr = J.Arr();
            var dir = PathOf(Path.Combine("每日记录", folder));
            if (!Directory.Exists(dir)) return arr;
            var files = Directory.GetFiles(dir, "*.json");
            Array.Sort(files);
            foreach (var f in files)
            {
                var name = Path.GetFileNameWithoutExtension(f);
                DateTime day;
                if (!DateTime.TryParseExact(name, "yyyy-MM-dd", null, System.Globalization.DateTimeStyles.None, out day)) continue;
                if (day < start || day > end) continue;
                foreach (var it in LoadArray(f).Items)
                {
                    it.Set("date", J.S(name));
                    arr.Add(it);
                }
            }
            return arr;
        }
        public string LogTail(int maxLines)
        {
            var dir = PathOf("运行日志");
            if (!Directory.Exists(dir)) return "";
            var files = Directory.GetFiles(dir, "*", SearchOption.AllDirectories);
            if (files.Length == 0) return "";
            Array.Sort(files, delegate(string a, string b)
            {
                return File.GetLastWriteTimeUtc(a).CompareTo(File.GetLastWriteTimeUtc(b));
            });
            var path = files[files.Length - 1];
            var lines = File.ReadAllLines(path, new UTF8Encoding(false));
            var start = Math.Max(0, lines.Length - maxLines);
            var sb = new StringBuilder();
            for (int i = start; i < lines.Length; i++) sb.AppendLine(lines[i]);
            return "文件：" + Path.GetFileName(path) + "\n\n" + sb.ToString();
        }
    }
}
