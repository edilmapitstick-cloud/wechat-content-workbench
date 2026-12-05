using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;

namespace Wb
{
    // 维护：数据格式、备份、导出、示例、来源归因。
    // 都是"不常点、但出事时必须有"的入口，放一起，免得散进各个面板文件里。
    public partial class ShellForm
    {
        // ---------- 体检 ----------
        /// <summary>窗口里跑体检：能拿到真实的 WebView2 版本，比命令行多这一条信息。</summary>
        J RunDiagnostics()
        {
            var runtime = (string)null;
            try
            {
                if (view != null && view.CoreWebView2 != null) runtime = view.CoreWebView2.Environment.BrowserVersionString;
            }
            catch { }
            return Diagnostics.Run(root, sourceRoot, exeDir, runtime);
        }

        // ---------- 数据格式 ----------
        J DataFormatInfo() { return DataFormat.Ensure(root); }

        // ---------- 备份与导出 ----------
        J BackupCreate() { return Backup.Create(root, sourceRoot); }

        J BackupList() { return Backup.Listing(root); }

        J ExportDraft(J p)
        {
            var draft = CurrentDraft();
            if (draft == null) throw new Exception("先在左边选一篇稿件。");
            var dateLabel = stashMode ? "存稿箱" : (store.Day(dayIndex) == null ? "" : store.Day(dayIndex).GetStr("date"));
            var column = "";
            var origin = draft.Prop("origin");
            if (origin != null && origin.IsObject) column = origin.GetStr("columnName");
            return Backup.ExportDraft(root, draft, dateLabel, column);
        }

        /// <summary>打开一个常用目录。只认白名单里的几种，不让界面随便传路径过来。</summary>
        J OpenFolder(J p)
        {
            var kind = p.GetStr("kind").Trim();
            string dir;
            if (kind == "backup") dir = Backup.DirOf(root);
            else if (kind == "export") dir = Backup.ExportDirOf(root);
            else if (kind == "log") dir = CrashLog.FolderOf(root);
            else if (kind == "data") dir = root;
            else dir = ImagesRoot;
            Directory.CreateDirectory(dir);
            Process.Start("explorer.exe", "\"" + dir + "\"");
            return J.Obj().Set("path", J.S(dir));
        }

        // ---------- 示例数据 ----------
        /// <summary>
        /// 新用户第一次打开是全空日历，不知道该干嘛。这里给一篇能直接改的示例稿 + 一条存稿，
        /// 只在"确实一篇都没有"时允许，避免把示例塞进已有内容里。
        /// </summary>
        J SeedDemo(J p)
        {
            var empty = store.Stash == null || store.Stash.Count == 0;
            if (store.Days != null)
            {
                for (int i = 0; i < store.Days.Count; i++)
                    if (store.DraftsOf(store.Day(i)).Count > 0) { empty = false; break; }
            }
            if (!empty && p.GetStr("force") != "true")
                throw new Exception("已经有稿件了，示例只在空库时载入。");

            var date = DateTime.Now.ToString("yyyy-MM-dd");
            var di = store.AddDay(date);
            var article = DraftMoves.NewDraft("article");
            article.Set("title", J.S("示例：这篇可以改成你的第一篇"));
            // richHtml 留空：正文按 content 排，用户一眼能看到"纯文本怎么变成公众号排版"
            article.Set("richHtml", J.S(""));
            article.Set("content", J.S(
                "第一段：这里是要发给读者看的正文。工作台会按公众号的段距、行距、字色把它排好，"
                + "左边写什么，右边看到的就是什么。\r\n\r\n"
                + "第二段：配图从右侧「插入组件」里放，放完记得给图配一句图注；"
                + "小程序、公众号内链也在那里。\r\n\r\n"
                + "第三段：写完之后点「复制排版」，粘进公众号后台，样式不会丢。"
                + "这篇看完就可以删。"));
            article.Set("summary", J.S("一篇用来熟悉流程的示例稿，看完可以直接删。"));
            article.Set("grade", J.S("yellow"));
            article.Set("audience", J.S("第一次打开这个工具的人"));
            store.AppendDraft(di, article);

            var stash = DraftMoves.NewDraft("article");
            stash.Set("title", J.S("示例：还没定日期的选题"));
            stash.Set("richHtml", J.S(""));
            stash.Set("content", J.S("没想好哪天发的东西先放存稿箱，不占日历；定好日期再拖到某一天。"));
            store.AppendStash(stash);

            stashMode = false;
            dayIndex = di;
            draftIndex = 0;
            var result = StatePackage();
            result.Set("message", J.S("已载入示例：今天的日历上一篇稿、存稿箱一条选题"));
            return result;
        }

        // ---------- 来源归因 ----------
        /// <summary>
        /// 从一条信源线索开一篇稿：进存稿箱，标题带过来，origin 记住是哪一栏、哪个站点、哪个链接。
        /// 正文不预填——线索是"值得写"，不是"已经写好"，替用户写开头只会把稿子写歪。
        /// </summary>
        J SourceToDraft(J p)
        {
            var item = p.Prop("item");
            if (item == null || !item.IsObject) throw new Exception("没有收到这条线索。");
            var title = item.GetStr("title").Trim();
            if (title.Length == 0) title = "未命名文章";
            if (title.Length > 60) title = title.Substring(0, 60);

            // 先把当前这篇存了，再切走：否则切到新稿时未保存的编辑会丢
            Apply(p.Prop("payload"));

            var draft = DraftMoves.NewDraft("article");
            draft.Set("title", J.S(title));
            draft.Set("richHtml", J.S(""));
            var url = item.GetStr("url").Trim();
            if (!(url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))) url = "";
            var site = item.GetStr("site").Trim();
            var key = item.GetStr("columnKey").Trim();
            if (key.Length > 0) key = columnBook.ResolveKey(key);
            var name = key.Length > 0 ? ColumnNameOf(key) : item.GetStr("columnName").Trim();

            var origin = J.Obj();
            origin.Set("itemId", J.S(item.GetStr("id")));
            origin.Set("columnKey", J.S(key));
            origin.Set("columnName", J.S(name));
            origin.Set("site", J.S(site));
            origin.Set("url", J.S(url));
            origin.Set("title", J.S(title));
            origin.Set("at", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm")));
            draft.Set("origin", origin);

            var excerpt = item.GetStr("excerpt").Trim();
            if (excerpt.Length > 400) excerpt = excerpt.Substring(0, 400);
            var notes = "来源：" + (site.Length > 0 ? site : "信源") + "｜" + title;
            if (url.Length > 0) notes += "\r\n" + url;
            if (excerpt.Length > 0) notes += "\r\n\r\n原文摘录：\r\n" + excerpt;
            draft.Set("notes", J.S(notes));

            stashMode = true;
            stashIndex = store.AppendStash(draft);
            var result = StatePackage();
            result.Set("message", J.S("已把这条线索开成存稿" + (name.Length > 0 ? "（" + name + "）" : "") + "，标题和来源已带上"));
            return result;
        }

        /// <summary>
        /// 漏斗：线索 → 开稿 → 定档。没有"已发"这一档，因为工作台不代发、也拿不到发送回执；
        /// 硬编一个"已发"只会变成一个永远不更新的谎。
        /// </summary>
        J OriginStats()
        {
            var map = new Dictionary<string, J>(StringComparer.OrdinalIgnoreCase);
            var order = new List<string>();
            var cols = columnBook.Columns();
            if (cols != null)
            {
                for (int i = 0; i < cols.Count; i++)
                {
                    var c = cols.Item(i);
                    var k = c.GetStr("key");
                    var it = NewStat(k, c.GetStr("name"));
                    map[k] = it;
                    order.Add(k);
                }
            }
            int total = 0, traced = 0;
            if (store.Days != null)
            {
                for (int i = 0; i < store.Days.Count; i++)
                {
                    var drafts = store.DraftsOf(store.Day(i));
                    for (int k = 0; k < drafts.Count; k++)
                    {
                        total++;
                        if (BumpOrigin(map, order, drafts.Item(k), true)) traced++;
                    }
                }
            }
            if (store.Stash != null)
            {
                for (int i = 0; i < store.Stash.Count; i++)
                {
                    total++;
                    if (BumpOrigin(map, order, store.Stash.Item(i), false)) traced++;
                }
            }
            var arr = J.Arr();
            foreach (var k in order) arr.Add(map[k]);
            var o = J.Obj();
            o.Set("items", arr);
            o.Set("total", J.Num(total));
            o.Set("traced", J.Num(traced));
            o.Set("message", J.S("共 " + total + " 篇，其中 " + traced + " 篇来自信源"));
            return o;
        }

        static J NewStat(string key, string name)
        {
            var o = J.Obj();
            o.Set("key", J.S(key));
            o.Set("name", J.S(name.Length > 0 ? name : key));
            o.Set("dated", J.Num(0));
            o.Set("stash", J.Num(0));
            o.Set("total", J.Num(0));
            return o;
        }

        bool BumpOrigin(Dictionary<string, J> map, List<string> order, J draft, bool dated)
        {
            if (draft == null) return false;
            var origin = draft.Prop("origin");
            if (origin == null || !origin.IsObject) return false;
            var key = origin.GetStr("columnKey");
            if (key.Length == 0) key = "_none";
            J it;
            if (!map.TryGetValue(key, out it))
            {
                it = NewStat(key, key == "_none" ? "未标注栏目" : origin.GetStr("columnName"));
                map[key] = it;
                order.Add(key);
            }
            it.Set("total", J.Num(it.GetInt("total", 0) + 1));
            if (dated) it.Set("dated", J.Num(it.GetInt("dated", 0) + 1));
            else it.Set("stash", J.Num(it.GetInt("stash", 0) + 1));
            return true;
        }
    }
}
