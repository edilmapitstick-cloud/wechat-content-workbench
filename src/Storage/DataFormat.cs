using System;
using System.Collections.Generic;
using System.IO;

namespace Wb
{
    /// <summary>
    /// 数据格式的世代号。写在 数据\格式.json，不改 稿件.json 的结构。
    ///
    /// 为什么是旁挂文件而不是在 稿件.json 顶层塞 "format"：
    /// 那两个文件顶层是日期数组 / 稿件数组，采集脚本、补丁、用户手改都按这个形状来。
    /// 为了记一个版本号去改顶层形状，等于让所有读它的人一起改，收益远小于风险。
    /// 旁挂文件能回答三个问题：这一份数据是哪一代写的、什么时候升的、为什么升。
    ///
    /// 规矩：只增不删、只升不降；读不出来或版本比程序新，都不许覆盖——宁可少记一次，
    /// 也不能把"更新版程序写的数据"标记成旧版。
    /// </summary>
    public static class DataFormat
    {
        public const string FileName = "格式.json";
        /// <summary>当前程序能写的格式世代。</summary>
        public const int Current = 2;

        /// <summary>1 = 老版（无来源归因、凭据明文）；2 = 有 origin 归因、凭据 DPAPI 密文、栏目配置化。</summary>
        public static readonly string[] Notes =
        {
            "",
            "初始格式：扁平数据、栏目写死在代码里、AppSecret 明文。",
            "稿件可带 origin（来源归因）；栏目来自 信源\\栏目.json；AppSecret 只存 DPAPI 密文。"
        };

        public static string PathOf(string root) { return Path.Combine(root, FileName); }

        /// <summary>读、必要时升级并落盘。返回给界面看的摘要（不抛错：版本号记不下来不该拦住工作）。</summary>
        public static J Ensure(string root)
        {
            var o = J.Obj();
            o.Set("current", J.Num(Current));
            o.Set("dataFormat", J.Num(Current));
            var path = PathOf(root);
            J doc = null;
            var corrupt = "";
            try
            {
                if (File.Exists(path))
                {
                    var raw = File.ReadAllText(path, FileStore.Utf8);
                    doc = J.Parse(raw);
                    if (doc == null || !doc.IsObject) corrupt = "格式.json 不是对象，按当前版本显示，不覆盖它。";
                }
            }
            catch (Exception ex) { corrupt = "格式.json 读不出来：" + ex.Message; }

            var from = doc == null ? 1 : doc.GetInt("dataFormat", 1);
            if (from < 1) from = 1;
            o.Set("from", J.Num(from));
            o.Set("path", J.S(path));
            if (corrupt.Length > 0) o.Set("error", J.S(corrupt));
            if (from > Current)
            {
                // 版本比程序新：这是"用新程序打开过、又用旧程序打开"的现场，只提醒，不动文件。
                o.Set("newer", J.Flag(true));
                o.Set("dataFormat", J.Num(from));
                o.Set("error", J.S("这份数据的格式版本是 " + from + "，比当前程序（" + Current + "）新，建议升级程序再用。"));
                return o;
            }
            if (from == Current && corrupt.Length == 0) return o;

            // 需要升级（或首次生成）：记一条历史，写回。写失败只提示，不影响使用。
            var next = doc != null && doc.IsObject ? doc : J.Obj();
            next.Set("dataFormat", J.Num(Current));
            next.Set("updatedAt", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
            if (!next.Has("history")) next.Set("history", J.Arr());
            var hist = next.Prop("history");
            if (hist != null && hist.IsArray && from < Current)
            {
                var item = J.Obj();
                item.Set("at", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
                item.Set("from", J.Num(from));
                item.Set("to", J.Num(Current));
                item.Set("note", J.S(NoteRange(from, Current)));
                hist.Add(item);
            }
            // 首次生成也要有一句说明，否则半年后没人知道 1 和 2 差在哪
            if (!next.Has("说明"))
                next.Set("说明", J.S("这是数据格式世代号，只增不删；字段含义见 发布评估.md。删掉它程序会自动重建，不影响稿件。"));
            try
            {
                FileStore.WriteAtomicUnique(path, J.Write(next));
                o.Set("upgraded", J.Flag(from != Current));
                o.Set("dataFormat", J.Num(Current));
            }
            catch (Exception ex)
            {
                o.Set("error", J.S("格式.json 写不出来：" + ex.Message));
            }
            return o;
        }

        /// <summary>给界面看的版本摘要，不写盘。</summary>
        public static J Info(string root)
        {
            var o = J.Obj();
            o.Set("current", J.Num(Current));
            o.Set("path", J.S(PathOf(root)));
            try
            {
                if (!File.Exists(PathOf(root))) { o.Set("dataFormat", J.Num(Current)).Set("note", J.S("还没写过（首次运行时自动生成）。")); return o; }
                var doc = J.Parse(File.ReadAllText(PathOf(root), FileStore.Utf8));
                var v = doc == null ? 1 : doc.GetInt("dataFormat", 1);
                o.Set("dataFormat", J.Num(v));
                o.Set("note", J.S(Vml(v)));
                if (doc != null && doc.Has("history")) o.Set("history", doc.Prop("history"));
            }
            catch (Exception ex) { o.Set("error", J.S(ex.Message)); }
            return o;
        }

        static string Vml(int v)
        {
            return v >= 1 && v < Notes.Length ? Notes[v] : "未登记的格式版本 " + v + "。";
        }

        /// <summary>把 (from, to] 之间的每一代说明接起来，写进迁移记录。</summary>
        static string NoteRange(int from, int to)
        {
            var parts = new List<string>();
            for (int v = from + 1; v <= to; v++)
                if (v >= 1 && v < Notes.Length) parts.Add("v" + v + "：" + Notes[v]);
            return parts.Count == 0 ? "升级到 v" + to : string.Join(" ", parts.ToArray());
        }
    }
}
