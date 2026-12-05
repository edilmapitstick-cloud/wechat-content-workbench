using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace Wb
{
    /// <summary>稿件里 [[秀米排版:N]] / [[排版素材:N]] 占位行 → 已存排版块 html。</summary>
    public static class Blocks
    {
        public static string Html(J draft, string line)
        {
            if (draft == null) return "";
            var m = Regex.Match(line ?? "", "^\\[\\[(?:秀米排版|排版素材):(\\d+)\\]\\]$");
            if (!m.Success) return "";
            var id = m.Groups[1].Value;
            var blocks = draft.Prop("xiumiBlocks");
            if (blocks == null || !blocks.IsArray) return "";
            foreach (var b in blocks.Items)
                if (b != null && b.GetStr("id") == id) return b.GetStr("html");
            return "";
        }

        public static string Text(J draft, string line)
        {
            if (draft == null) return "";
            var m = Regex.Match(line ?? "", "^\\[\\[(?:秀米排版|排版素材):(\\d+)\\]\\]$");
            if (!m.Success) return "";
            var id = m.Groups[1].Value;
            var blocks = draft.Prop("xiumiBlocks");
            if (blocks == null || !blocks.IsArray) return "";
            foreach (var b in blocks.Items)
                if (b != null && b.GetStr("id") == id) return b.GetStr("text");
            return "";
        }
    }

    /// <summary>差分自检：把排版/清洗结果输出成 JSON，与旧的 PowerShell 实现逐字对比。</summary>
    public static class SelfTest
    {
        static string BlockHtml(J draft, string line)
        {
            if (draft == null) return "";
            var m = Regex.Match(line ?? "", "^\\[\\[(?:秀米排版|排版素材):(\\d+)\\]\\]$");
            if (!m.Success) return "";
            var id = m.Groups[1].Value;
            var blocks = draft.Prop("xiumiBlocks");
            if (blocks == null || !blocks.IsArray) return "";
            foreach (var b in blocks.Items)
                if (b != null && b.GetStr("id") == id) return b.GetStr("html");
            return "";
        }

        public static void Run(string root, string outPath)
        {
            var store = new Store(root);
            store.Load();

            var output = J.Obj();
            var draftsOut = J.Arr();
            foreach (var day in store.Days.Items)
            {
                var drafts = store.DraftsOf(day);
                int article = 0, card = 0;
                for (int i = 0; i < drafts.Count; i++)
                {
                    var d = drafts.Item(i);
                    var kind = d.GetStr("kind", "article");
                    if (kind == "card") card++; else article++;
                    var content = d.GetStr("content");
                    var o = J.Obj();
                    o.Set("key", J.S(day.GetStr("date") + "|" + i + "|" + d.GetStr("title")));
                    o.Set("kind", J.S(kind));
                    if (kind != "card")
                    {
                        o.Set("publish", J.S(Fmt.PublishHtml(content, delegate(string line) { return BlockHtml(d, line); })));
                        o.Set("plain", J.S(Fmt.PlainPublishText(content, delegate(string line) { return Blocks.Text(d, line); })));
                        var rich = d.GetStr("richHtml");
                        o.Set("rich", J.S(rich.Length > 0 ? Clean.Xiumi(rich) : ""));
                    }
                    draftsOut.Add(o);
                }
            }
            output.Set("drafts", draftsOut);

            var assetsOut = J.Arr();
            foreach (var a in store.Library.Items)
            {
                var o = J.Obj();
                o.Set("name", J.S(a.GetStr("name")));
                o.Set("template", J.S(Clean.LayoutTemplate(a.GetStr("html"))));
                o.Set("xiumi", J.S(Clean.Xiumi(a.GetStr("html"))));
                assetsOut.Add(o);
            }
            output.Set("assets", assetsOut);

            var fixtures = J.Obj();
            const string fixture = "<section style=\"background-color:#fff;display:flex;color:red;behavior:url(https://example.org/bad)\" onclick=\"bad()\"><span style=\"font-size:20px\">秀米标题</span><img data-src=\"https://example.org/p.png\"><svg viewBox=\"0 0 20 20\"><path d=\"M 0 0\"/></svg><a href=\"javascript:bad()\">链接</a><script>FAIL_SCRIPT</script></section>";
            fixtures.Set("xiumi", J.S(Clean.Xiumi(Fmt.ClipboardHtml(fixture))));
            fixtures.Set("candidates", J.S(string.Join("||", Clean.LayoutCandidates("<section><section><p>标题一</p><p>正文甲</p><p>正文乙</p><p>正文丙</p></section></section>").ToArray())));
            fixtures.Set("clipboardStart", J.S(Fmt.ClipboardHtml("<p>x</p>").Substring(0, 120)));
            output.Set("fixtures", fixtures);

            // 组件翻译：小程序转官方标签、后台组件占位被剔除、图注和表格保留但清掉内部标记
            var widgets = J.Obj();
            var sample = "<p>前文</p>"
                + "<section data-wb-widget=\"mp-card\" data-wb-id=\"w1\" data-miniprogram-appid=\"wxabc\" "
                + "data-miniprogram-path=\"pages/a/index\" data-miniprogram-title=\"报名入口\" "
                + "data-miniprogram-imageurl=\"https://mmbiz.qpic.cn/x.png\" style=\"margin:18px 0;\"><p>报名入口</p></section>"
                + "<section data-wb-widget=\"video-channel\" data-wb-id=\"w2\" data-wb-name=\"视频号：测试\" style=\"margin:18px 0;\"><p>占位</p></section>"
                + "<p data-wb-widget=\"caption\" data-wb-id=\"w3\" style=\"margin:6px 0;\">截图来源：某品牌官网</p>"
                + "<table data-wb-widget=\"table\" data-wb-id=\"w4\" style=\"width:100%;\"><tbody><tr><td>甲</td></tr></tbody></table>";
            widgets.Set("clip", J.S(Fmt.WechatWidgets(sample)));
            output.Set("widgets", widgets);

            // 正文里粘进去的图是 base64 内嵌的：上传前必须先解成字节，别再当文件路径去找
            var uploads = J.Obj();
            string imgName;
            const string png1x1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
            var imgBytes = WxApi.Bytes(png1x1, out imgName);
            uploads.Set("dataUrlBytes", J.Num(imgBytes.Length));
            uploads.Set("dataUrlName", J.S(imgName));
            output.Set("uploads", uploads);

            // 改动记录：句级对照要认出改了哪一句，没改的不列；文字没变就不写文件
            var probe = Path.Combine(Path.GetTempPath(), "wb-changelog-probe");
            if (Directory.Exists(probe)) Directory.Delete(probe, true);
            Directory.CreateDirectory(probe);
            Func<string, int, J> draftOf = delegate(string body, int rev)
            {
                var d = J.Obj();
                d.Set("id", J.S("selftest-draft"));
                d.Set("title", J.S("自测稿"));
                d.Set("kind", J.S("article"));
                d.Set("rev", J.Num(rev));
                d.Set("content", J.S(body));
                return d;
            };
            Func<J, J> wrap = delegate(J draft)
            {
                var day = J.Obj();
                day.Set("date", J.S("2026-01-01"));
                var arr = J.Arr();
                arr.Add(draft);
                day.Set("drafts", arr);
                var days = J.Arr();
                days.Add(day);
                return days;
            };
            var beforeDays = wrap(draftOf("第一句保持不变。\n第二句原来的说法。", 1));
            var afterDays = wrap(draftOf("第一句保持不变。\n第二句改之前的说法。", 2));
            var wrote = ChangeLog.Record(probe, beforeDays, afterDays, true, "自测", null);
            var mdRoot = Path.Combine(probe, ChangeLog.DirName);
            var mdFiles = Directory.Exists(mdRoot) ? Directory.GetFiles(mdRoot, "*.md", SearchOption.AllDirectories) : new string[0];
            var md = mdFiles.Length > 0 ? File.ReadAllText(mdFiles[0]) : "";
            uploads.Set("changeLogWritten", J.Num(wrote));
            uploads.Set("changeLogSkipsSameSentence", J.Flag(md.Length > 0 && md.IndexOf("第一句保持不变") < 0));
            uploads.Set("changeLogShowsBoth", J.Flag(md.IndexOf("第二句原来的说法") >= 0 && md.IndexOf("第二句改之前的说法") >= 0));
            uploads.Set("changeLogSkipsNoChange", J.Num(ChangeLog.Record(probe, afterDays, afterDays, true, "自测", null)));

            // 改了标题：目录跟着挪，一篇稿子的历史不能散在两个文件夹里
            var renamed = draftOf("第一句保持不变。\n第三句是新改法。", 3);
            renamed.Set("title", J.S("自测稿改过名"));
            ChangeLog.Record(probe, afterDays, wrap(renamed), true, "自测", null);
            var titleDirs = Directory.Exists(mdRoot) ? Directory.GetDirectories(Path.Combine(mdRoot, "2026-01-01")) : new string[0];
            var renamedMd = titleDirs.Length > 0 ? Directory.GetFiles(titleDirs[0], "*.md") : new string[0];
            uploads.Set("changeLogMovedByTitle", J.Num(titleDirs.Length));
            uploads.Set("changeLogKeptHistory", J.Num(renamedMd.Length));

            File.WriteAllText(outPath, J.Write(output), new UTF8Encoding(false));
        }
    }
}
