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
    // 选择与状态：日期、稿件、存稿箱
    // ShellForm 的一部分：所有成员都是一个类，只是按做的事分开写，编译后没区别。
    public partial class ShellForm
    {
        // ---------- 选择与状态 ----------
        J CurrentDraft()
        {
            if (store == null) return null;
            return stashMode ? store.StashItem(stashIndex) : store.Draft(dayIndex, draftIndex);
        }
        string CurrentContent() { var d = CurrentDraft(); return d == null ? "" : d.GetStr("content"); }

        // 上次关闭前的选中（日期 + 稿件标题），存在程序目录，不进数据目录。
        string UiStatePath { get { return Path.Combine(exeDir, "界面状态.json"); } }
        bool UiStateEnabled { get { return uiTestPath.Length == 0; } }

        // 哪些命令会改变"当前选中"：只有这些命令回包后需要记一次界面状态。
        // 用 Cmd 常量而不是字符串，改名时编译器会替你找齐。
        static readonly string[] SelectionCommands = new string[]
        {
            Cmd.SelectDate, Cmd.SelectDraft, Cmd.SelectStash, Cmd.AddStashDraft,
            Cmd.StashToDate, Cmd.DraftToStash, Cmd.AddDate, Cmd.AddDraft,
            Cmd.DeleteDraft, Cmd.MoveDraft, Cmd.DeleteDate, Cmd.Refresh, Cmd.SourceToDraft
        };

        static bool SelectionChanged(string cmd)
        {
            return Array.IndexOf(SelectionCommands, cmd) >= 0;
        }

        void SaveUiState()
        {
            if (!UiStateEnabled || store == null) return;
            var day = store.Day(dayIndex);
            var draft = CurrentDraft();
            var o = J.Obj();
            o.Set("stash", J.Flag(stashMode));
            o.Set("date", J.S(day == null ? "" : day.GetStr("date")));
            o.Set("title", J.S(draft == null ? "" : draft.GetStr("title")));
            o.Set("dayIndex", J.Num(dayIndex));
            o.Set("draftIndex", J.Num(draftIndex));
            o.Set("stashIndex", J.Num(stashIndex));
            try
            {
                // 界面状态是"上次停在哪儿"，可随时重建，不值当留备份
                FileStore.WriteAtomic(UiStatePath, J.Write(o), false);
            }
            catch (Exception ex)
            {
                Log("ui-state save failed: " + ex.Message);
            }
        }

        /// <summary>还原上次关闭前的选中；日期没了就退回最新日期，稿件标题对不上就按旧序号夹在范围内。</summary>
        void RestoreUiState()
        {
            if (!UiStateEnabled) return;
            try
            {
                if (!File.Exists(UiStatePath)) return;
                var s = J.Parse(File.ReadAllText(UiStatePath, FileStore.Utf8));
                var date = s.GetStr("date");
                var title = s.GetStr("title");
                if (s.GetStr("stash") == "true" && store.Stash != null && store.Stash.Count > 0)
                {
                    int si = -1;
                    if (title.Length > 0)
                        for (int i = 0; i < store.Stash.Count; i++)
                            if (store.Stash.Item(i).GetStr("title") == title) { si = i; break; }
                    if (si < 0) si = Math.Max(0, Math.Min(s.GetInt("stashIndex", 0), store.Stash.Count - 1));
                    stashMode = true;
                    stashIndex = si;
                    if (store.Days.Count > 0) dayIndex = Math.Max(0, Math.Min(dayIndex, store.Days.Count - 1));
                    Log("ui-state restored stash=" + stashIndex);
                    return;
                }
                var di = store.DayIndex(date);
                if (di < 0) { Log("ui-state date missing: " + date); return; }
                dayIndex = di;
                var drafts = store.DraftsOf(store.Day(di));
                int idx = -1;
                if (title.Length > 0)
                    for (int i = 0; i < drafts.Count; i++)
                        if (drafts.Item(i).GetStr("title") == title) { idx = i; break; }
                if (idx < 0)
                {
                    idx = s.GetInt("draftIndex", 0);
                    idx = Math.Max(0, Math.Min(idx, drafts.Count - 1));
                }
                draftIndex = idx;
                Log("ui-state restored date=" + date + " draft=" + draftIndex + " matched=" + (title.Length > 0 && idx >= 0));
            }
            catch (Exception ex) { Log("ui-state load failed: " + ex.Message); }
        }

        J Boot()
        {
            if (loadError.Length > 0)
                throw new Exception(loadError);
            // agent 直接改了文件、或写了补丁：开机先把补丁消费掉，再更新版本号
            ApplyPatchesQuiet();
            store.ReloadDrafts();
            var start = 0;
            for (int i = 1; i < store.Days.Count; i++)
            {
                if (string.CompareOrdinal(store.Days.Item(i).GetStr("date"), store.Days.Item(start).GetStr("date")) > 0) start = i;
            }
            dayIndex = start;
            var startDrafts = store.DraftsOf(store.Day(start));
            draftIndex = (startDrafts != null && startDrafts.Count > 0) ? startDrafts.Count - 1 : 0;
            Log("boot day=" + dayIndex + " of " + store.Days.Count + " draft=" + draftIndex + " count=" + (startDrafts == null ? 0 : startDrafts.Count));
            RestoreUiState();
            var package = StatePackage();
            var mirror = MirrorRead();
            if (mirror != null) package.Set("mirror", mirror);
            return package;
        }

        J StatePackage()
        {
            var o = J.Obj();
            var dates = J.Arr();
            for (int i = 0; i < store.Days.Count; i++)
            {
                var day = store.Days.Item(i);
                var item = J.Obj();
                item.Set("index", J.Num(i));
                item.Set("date", J.S(day.GetStr("date")));
                item.Set("weekday", J.S(Weekday(day.GetStr("date"))));
                item.Set("count", J.Num(store.DraftsOf(day).Count));
                dates.Add(item);
            }
            o.Set("dates", dates);
            o.Set("dayIndex", J.Num(dayIndex));
            o.Set("draftIndex", J.Num(draftIndex));
            o.Set("day", DayView(dayIndex));
            o.Set("stashMode", J.Flag(stashMode));
            o.Set("stash", StashView());
            o.Set("draft", DraftView());
            o.Set("libraryCount", J.Num(store.Library == null ? 0 : store.Library.Count));
            o.Set("canUndo", J.Flag(false));
            // 配置读写出过问题就带一句上去：否则用户只会看到"开头图、二维码都没插"，不知道是为什么。
            if (Settings.LastError.Length > 0) o.Set("cfgError", J.S(Settings.LastError));
            // 本机配置到什么程度：界面据此决定"插入开头图/名片/双码"这类动作是可直接做，还是要先让用户去填。
            o.Set("cfg", ConfigView());
            stateSeq++;
            o.Set("seq", J.Num(stateSeq));
            AttachNotes(o);
            return o;
        }

        /// <summary>配置状态：这一份是给界面读的开关，不是配置本身（配置在 数据\设置.json）。</summary>
        J ConfigView()
        {
            var o = J.Obj();
            o.Set("header", J.Flag(Fmt.HeaderImageUrl.Length > 0));
            o.Set("profile", J.Flag(Settings.Current.ProfileId.Length > 0));
            o.Set("qr", J.Flag(QrConfigured()));
            return o;
        }

        /// <summary>把 store 里攒下的合并/冲突记录搬到待发给界面的一侧。</summary>
        void CollectStoreNotes()
        {
            if (store.LastMergeReport.Count == 0) return;
            pendingNotes.AddRange(store.LastMergeReport);
            store.LastMergeReport.Clear();
        }

        /// <summary>把攒下的合并记录、补丁结果挂到回包上（界面负责提示）。</summary>
        void AttachNotes(J payload)
        {
            if (payload == null) return;
            CollectStoreNotes();
            // 上一轮是闪退的话，第一屏就说明白，别让用户以为是这次又坏了。
            if (crashNote.Length > 0 && !crashNoteSent)
            {
                crashNoteSent = true;
                pendingNotes.Add(crashNote);
            }
            if (pendingNotes.Count > 0)
            {
                var arr = J.Arr();
                foreach (var n in pendingNotes) arr.Add(J.S(n));
                payload.Set("merged", arr);
                pendingNotes.Clear();
            }
            if (pendingPatch != null)
            {
                payload.Set("patch", pendingPatch);
                pendingPatch = null;
            }
        }

        void ApplyPatchesQuiet()        {
            try
            {
                var res = store.ApplyPatches();
                if (res == null) return;
                pendingPatch = res;
                if (res.Has("error")) Log("patch-failed: " + res.GetStr("error"));
            }
            catch (Exception ex)
            {
                Log("patch-failed: " + ex);
                store.LastError = "补丁没应用成功：" + ex.Message;
            }
        }

        static string Weekday(string date)
        {
            try
            {
                var d = DateTime.ParseExact(date, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
                return "周" + "日一二三四五六"[d.DayOfWeek.GetHashCode()];
            }
            catch { return ""; }
        }

        J DayView(int index)
        {
            var day = store.Day(index);
            if (day == null) return J.Null();
            var o = J.Obj();
            o.Set("index", J.Num(index));
            o.Set("date", J.S(day.GetStr("date")));
            var drafts = store.DraftsOf(day);
            var arr = J.Arr();
            int article = 0, card = 0;
            for (int i = 0; i < drafts.Count; i++)
            {
                var d = drafts.Item(i);
                var isCard = d.GetStr("kind") == "card";
                if (isCard) card++; else article++;
                var item = J.Obj();
                item.Set("index", J.Num(i));
                item.Set("title", J.S(d.GetStr("title")));
                item.Set("kind", J.S(isCard ? "card" : "article"));
                item.Set("number", J.Num(isCard ? card : article));
                item.Set("grade", J.S(d.GetStr("grade")));
                arr.Add(item);
            }
            o.Set("drafts", arr);
            o.Set("count", J.Num(arr.Count));
            return o;
        }

        /// <summary>存稿箱视图：列出全部未定日期的稿件。</summary>
        J StashView()
        {
            var o = J.Obj();
            var arr = J.Arr();
            int article = 0, card = 0;
            for (int i = 0; i < store.Stash.Count; i++)
            {
                var d = store.Stash.Item(i);
                var isCard = d.GetStr("kind") == "card";
                if (isCard) card++; else article++;
                var item = J.Obj();
                item.Set("index", J.Num(i));
                item.Set("title", J.S(d.GetStr("title")));
                item.Set("kind", J.S(isCard ? "card" : "article"));
                item.Set("number", J.Num(isCard ? card : article));
                item.Set("grade", J.S(d.GetStr("grade")));
                arr.Add(item);
            }
            o.Set("index", J.Num(stashIndex));
            o.Set("count", J.Num(arr.Count));
            o.Set("drafts", arr);
            return o;
        }

        J DraftView()
        {
            var draft = CurrentDraft();
            if (draft == null) return J.Null();
            var kind = draft.GetStr("kind", "article");
            var content = draft.GetStr("content");
            var body = kind == "card" ? content.Replace("\r", "") : Fmt.PublishText(content);
            var summary = draft.GetStr("summary");
            var notes = draft.GetStr("notes");
            if (summary.Length == 0) summary = Fmt.DraftSummary(content);
            if (notes.Length == 0) notes = Fmt.Notes(content);
            var o = J.Obj();
            o.Set("exists", J.Flag(true));
            o.Set("title", J.S(draft.GetStr("title")));
            o.Set("kind", J.S(kind));
            o.Set("rev", J.Num(Store.RevOf(draft)));
            o.Set("summary", J.S(summary));
            o.Set("audience", J.S(draft.GetStr("audience")));
            o.Set("grade", J.S(draft.GetStr("grade")));
            o.Set("cover", J.S(draft.GetStr("cover")));
            o.Set("sourceUrl", J.S(draft.GetStr("sourceUrl")));
            o.Set("sourceTitle", J.S(draft.GetStr("sourceTitle")));
            // 来源归因：这条线索是从哪一栏、哪个站点开的稿。只在"从信源开稿"时才有。
            var origin = draft.Prop("origin");
            o.Set("origin", origin != null && origin.IsObject ? origin : J.Null());
            var imgs = draft.Prop("images");
            o.Set("images", imgs != null && imgs.IsArray ? imgs : J.Arr());
            // 界面要用本地文件直接显示缩略图，再给一份绝对路径（相对路径存盘、绝对路径只用于显示）
            var imgsAbs = J.Arr();
            if (imgs != null && imgs.IsArray)
                for (int i = 0; i < imgs.Count; i++) imgsAbs.Add(J.S(ResolveImagePath(imgs.Item(i).Text)));
            o.Set("imagesAbs", imgsAbs);
            o.Set("coverAbs", J.S(ResolveImagePath(draft.GetStr("cover"))));
            o.Set("notes", J.S(notes));
            o.Set("text", J.S(body));
            var fragment = "";
            if (kind != "card")
            {
                var rich = draft.GetStr("richHtml");
                fragment = rich.Length > 0
                    ? Fmt.FooterSpacing(Fmt.NormalizeFragment(Clean.Xiumi(rich)))
                    : Fmt.PublishHtml(content, delegate(string line) { return Blocks.Html(draft, line); });
                if (Fmt.PublishText(content).Length == 0 && rich.Length == 0)
                    fragment = "<p style=\"font-size:15px;line-height:2;letter-spacing:1px;color:#333333\"><br></p>";
                // 固定开头图：所有文章正文最前面都应带这张图，缺了就补上
                if (Fmt.HeaderImageUrl.Length > 0 && fragment.Length > 0 && fragment.IndexOf(Fmt.HeaderImageUrl, StringComparison.Ordinal) < 0)
                    fragment = Fmt.HeaderMarkup + fragment;
            }
            o.Set("fragment", J.S(fragment));
            return o;
        }
    }
}
