using System;
using System.Reflection;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Wb
{
    // 排版素材库与文章收藏
    // ShellForm 的一部分：所有成员都是一个类，只是按做的事分开写，编译后没区别。
    public partial class ShellForm
    {
        // ---------- 排版素材库 ----------
        J LibraryState()
        {
            var o = J.Obj();
            var items = J.Arr();
            for (int i = 0; i < store.Library.Count; i++)
            {
                var a = store.Library.Item(i);
                var item = J.Obj();
                item.Set("index", J.Num(i));
                item.Set("name", J.S(a.GetStr("name")));
                item.Set("html", J.S(a.GetStr("html")));
                item.Set("excerpt", J.S(Clean.Excerpt(a.GetStr("html"))));
                items.Add(item);
            }
            o.Set("items", items);
            o.Set("count", J.Num(store.Library.Count));
            return o;
        }

        J LibraryCapture()
        {
            var fragment = Clip.ReadHtmlFragment();
            if (string.IsNullOrEmpty(fragment)) throw new Exception("剪贴板里没有富文本。请先复制带样式的内容。");
            var html = Clean.Xiumi(fragment);
            var candidates = Clean.LayoutCandidates(html);
            if (candidates.Count == 0) throw new Exception("剪贴板里没有可收藏的排版块。");
            captureId = Guid.NewGuid().ToString("N");
            captureHtml = html;
            captureCandidates = candidates;
            var labels = J.Arr();
            foreach (var c in candidates) labels.Add(J.S(Clean.Excerpt(c)));
            return J.Obj().Set("id", J.S(captureId)).Set("candidates", labels).Set("count", J.Num(candidates.Count));
        }

        J LibraryCaptureSave(J p)
        {
            if (p.GetStr("id") != captureId) throw new Exception("收藏会话已失效，请重新提取。");
            var indices = Indices(p.Prop("indices"), captureCandidates.Count);
            var combine = p.GetBool("combine", false);
            var blocks = new List<string>();
            foreach (var i in indices) blocks.Add(captureCandidates[i]);
            if (blocks.Count == 0) throw new Exception("请至少选择一个排版块。");
            if (combine) blocks = new List<string> { Clean.JoinLayoutBlocks(blocks, captureHtml, captureCandidates) };
            var name = p.GetStr("name").Trim();
            if (combine && name.Length == 0) name = "组合排版 " + (store.Library.Count + 1);
            var assets = Clean.NewLayoutAssets(blocks, name, store.Library.Count);
            foreach (var a in assets) store.Library.Add(a);
            store.SaveLibrary();
            captureId = ""; captureHtml = ""; captureCandidates.Clear();
            var result = LibraryState();
            result.Set("message", J.S(combine ? "已保存为一个组合样板" : "已收藏 " + blocks.Count + " 个排版块"));
            return result;
        }

        static List<int> Indices(J node, int limit)
        {
            var list = new List<int>();
            if (node != null && node.IsArray)
            {
                foreach (var item in node.Items)
                {
                    double d;
                    if (!double.TryParse(item.Text, out d)) continue;
                    int i = (int)d;
                    if (i >= 0 && i < limit && !list.Contains(i)) list.Add(i);
                }
            }
            return list;
        }

        J LibraryMerge(J p)
        {
            if (store.Library.Count < 2) throw new Exception("素材库不足 2 条，无法合并。");
            var indices = Indices(p.Prop("indices"), store.Library.Count);
            if (indices.Count < 2) throw new Exception("请至少勾选 2 个素材。");
            var parts = new List<string>();
            var texts = new List<string>();
            foreach (var i in indices) { parts.Add(store.Library.Item(i).GetStr("html")); texts.Add(store.Library.Item(i).GetStr("text")); }
            var name = p.GetStr("name").Trim();
            if (name.Length == 0) name = "组合排版 " + (store.Library.Count + 1);
            var asset = J.Obj();
            asset.Set("name", J.S(name));
            asset.Set("html", J.S(Clean.JoinLayoutBlocks(parts, "", null)));
            asset.Set("text", J.S(string.Join("\n", texts.ToArray())));
            store.Library.Add(asset);
            store.SaveLibrary();
            var result = LibraryState();
            result.Set("message", J.S("已合并为「" + name + "」"));
            return result;
        }

        J LibraryRename(J p)
        {
            var index = p.GetInt("index", -1);
            if (index < 0 || index >= store.Library.Count) throw new Exception("素材不存在。");
            var name = p.GetStr("name").Trim();
            if (name.Length == 0) throw new Exception("请输入素材名称。");
            store.Library.Item(index).Set("name", J.S(name));
            store.SaveLibrary();
            return LibraryState();
        }

        J LibraryDelete(J p)
        {
            var index = p.GetInt("index", -1);
            if (index < 0 || index >= store.Library.Count) throw new Exception("素材不存在。");
            store.Library.Items.RemoveAt(index);
            store.SaveLibrary();
            return LibraryState();
        }

        J LibraryPreview(J p)
        {
            var index = p.GetInt("index", -1);
            if (index < 0 || index >= store.Library.Count) throw new Exception("素材不存在。");
            var asset = store.Library.Item(index);
            var fragment = Clean.Xiumi(asset.GetStr("html"));
            return J.Obj().Set("name", J.S(asset.GetStr("name"))).Set("html", J.S(Fmt.PreviewDoc(fragment, 10, false)));
        }

        J LibraryInsert(J p)
        {
            var index = p.GetInt("index", -1);
            if (index < 0 || index >= store.Library.Count) throw new Exception("素材不存在。");
            var asset = store.Library.Item(index);
            return J.Obj().Set("html", J.S(asset.GetStr("html"))).Set("text", J.S(asset.GetStr("text"))).Set("name", J.S(asset.GetStr("name")));
        }

        // ---------- 文章收藏（整篇存成可回看的样板） ----------
        J FavoriteState()
        {
            if (store.Favorites == null) store.LoadFavorites();
            var o = J.Obj();
            var items = J.Arr();
            for (int i = 0; i < store.Favorites.Count; i++)
            {
                var f = store.Favorites.Item(i);
                var item = J.Obj();
                item.Set("index", J.Num(i));
                item.Set("id", J.S(f.GetStr("id")));
                item.Set("title", J.S(f.GetStr("title")));
                item.Set("kind", J.S(f.GetStr("kind", "article")));
                item.Set("date", J.S(f.GetStr("date")));
                item.Set("savedAt", J.S(f.GetStr("savedAt")));
                item.Set("summary", J.S(f.GetStr("summary")));
                item.Set("excerpt", J.S(Clean.Excerpt(f.GetStr("html"))));
                items.Add(item);
            }
            o.Set("items", items);
            o.Set("count", J.Num(store.Favorites.Count));
            return o;
        }

        J FavoriteAdd()
        {
            var draft = CurrentDraft();
            if (draft == null) throw new Exception("先选一篇稿件再收藏。");
            var title = draft.GetStr("title").Trim();
            if (title.Length == 0) throw new Exception("这篇还没有标题，先填标题再收藏。");
            var kind = draft.GetStr("kind", "article");
            var content = draft.GetStr("content");
            var day = store.Day(dayIndex);
            var date = day == null ? "" : day.GetStr("date");
            var html = draft.GetStr("richHtml");
            if (html.Length == 0 && kind != "card")
                html = Fmt.PublishHtml(Fmt.PublishText(content), delegate(string line) { return Blocks.Html(draft, line); });
            var summary = draft.GetStr("summary");
            if (summary.Length == 0) summary = Fmt.DraftSummary(content);
            var item = J.Obj();
            item.Set("id", J.S(Guid.NewGuid().ToString("N")));
            item.Set("title", J.S(title));
            item.Set("kind", J.S(kind));
            item.Set("date", J.S(date));
            item.Set("savedAt", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm")));
            item.Set("summary", J.S(summary));
            item.Set("content", J.S(content));
            item.Set("html", J.S(html));
            int replaced = -1;
            for (int i = 0; i < store.Favorites.Count; i++)
            {
                var f = store.Favorites.Item(i);
                if (f.GetStr("title") == title && f.GetStr("date") == date) { replaced = i; break; }
            }
            if (replaced >= 0) store.Favorites.Items[replaced] = item;
            else store.Favorites.Add(item);
            store.SaveFavorites();
            var result = FavoriteState();
            result.Set("message", J.S(replaced >= 0 ? "已更新收藏「" + title + "」" : "已收藏「" + title + "」"));
            return result;
        }

        J FavoriteItem(J p)
        {
            var index = p.GetInt("index", -1);
            if (index < 0 || index >= store.Favorites.Count) throw new Exception("收藏不存在。");
            return store.Favorites.Item(index);
        }

        J FavoritePreview(J p)
        {
            var f = FavoriteItem(p);
            var fragment = Clean.Xiumi(f.GetStr("html"));
            if (fragment.Length == 0) throw new Exception("这条收藏没有可预览的排版。");
            return J.Obj().Set("title", J.S(f.GetStr("title"))).Set("html", J.S(Fmt.PreviewDoc(fragment, 10, false)));
        }

        J FavoriteCopy(J p)
        {
            var f = FavoriteItem(p);
            return J.Obj().Set("title", J.S(f.GetStr("title")))
                .Set("html", J.S(f.GetStr("html")))
                .Set("text", J.S(Fmt.PublishText(f.GetStr("content"))));
        }

        J FavoriteDelete(J p)
        {
            var index = p.GetInt("index", -1);
            if (index < 0 || index >= store.Favorites.Count) throw new Exception("收藏不存在。");
            store.Favorites.Items.RemoveAt(index);
            store.SaveFavorites();
            return FavoriteState();
        }
    }
}
