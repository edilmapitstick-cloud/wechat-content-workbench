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
    // 崩溃镜像与按标题定位
    // ShellForm 的一部分：所有成员都是一个类，只是按做的事分开写，编译后没区别。
    public partial class ShellForm
    {
        // ---------- 崩溃镜像：编辑中每隔十来秒留一份，正常保存后删除 ----------
        string MirrorPath { get { return Path.Combine(exeDir, "编辑镜像.json"); } }

        J MirrorSave(J payload, J p)
        {
            if (payload == null || !payload.IsObject || !payload.Has("title")) return J.Null();
            var o = J.Obj();
            o.Set("at", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
            o.Set("date", J.S(p.GetStr("date")));
            o.Set("stash", J.Flag(p.GetBool("stash", false)));
            o.Set("title", J.S(payload.GetStr("title")));
            o.Set("kind", J.S(p.GetStr("kind", "article")));
            o.Set("summary", J.S(payload.GetStr("summary")));
            o.Set("html", J.S(payload.GetStr("html")));
            o.Set("text", J.S(payload.GetStr("text")));
            try
            {
                // 崩溃镜像是一次性的，不留 .bak
                FileStore.WriteAtomic(MirrorPath, J.Write(o), false);
            }
            catch (Exception ex)
            {
                Log("mirror save failed: " + ex.Message);
            }
            return J.Null();
        }

        J MirrorClear()
        {
            try { if (File.Exists(MirrorPath)) File.Delete(MirrorPath); } catch { }
            return J.Null();
        }

        J MirrorRead()
        {
            try
            {
                if (!File.Exists(MirrorPath)) return J.Null();
                return J.Parse(File.ReadAllText(MirrorPath, FileStore.Utf8));
            }
            catch { return J.Null(); }
        }

        /// <summary>按「日期+标题」定位一篇稿件，用于把崩溃镜像放回编辑区。</summary>
        J SelectByTitle(J p)
        {
            var title = p.GetStr("title");
            var date = p.GetStr("date");
            var found = false;
            if (p.GetBool("stash", false))
            {
                for (int i = 0; i < store.Stash.Count; i++)
                {
                    if (store.Stash.Item(i).GetStr("title") != title) continue;
                    stashMode = true;
                    stashIndex = i;
                    found = true;
                    break;
                }
            }
            else
            {
                var di = store.DayIndex(date);
                if (di >= 0)
                {
                    var drafts = store.DraftsOf(store.Day(di));
                    for (int i = 0; i < drafts.Count; i++)
                    {
                        if (drafts.Item(i).GetStr("title") != title) continue;
                        stashMode = false;
                        dayIndex = di;
                        draftIndex = i;
                        found = true;
                        break;
                    }
                }
            }
            var o = StatePackage();
            o.Set("found", J.Flag(found));
            return o;
        }

        /// <summary>把一篇稿件移动到另一个日期，或在同一天里调整顺序。
        /// 下标算术、落盘、失败回滚都在 DraftMoves；这里只负责把结果贴到界面状态上。</summary>
        J MoveDraft(J p)
        {
            Apply(p.Prop("payload"));
            // 先把"当前打开的是哪篇"抓住：移动会把下标全部打乱，事后按 ReferenceEquals 找回来
            var current = CurrentDraft();
            var moved = DraftMoves.Move(store,
                p.GetInt("fromDay", -1), p.GetInt("fromIndex", -1),
                p.GetInt("toDay", -1), p.GetInt("toIndex", 0));
            if (moved.Unchanged) return StatePackage();
            dayIndex = moved.DayIndex;
            draftIndex = moved.DraftIndex;

            // 没被拖走的那一篇继续保持打开状态
            if (current != null && !object.ReferenceEquals(current, moved.Item))
            {
                for (int di = 0; di < store.Days.Count; di++)
                {
                    var drafts = store.DraftsOf(store.Days.Item(di));
                    for (int k = 0; k < drafts.Count; k++)
                        if (object.ReferenceEquals(drafts.Item(k), current)) { dayIndex = di; draftIndex = k; }
                }
            }

            var result = StatePackage();
            if (moved.Message.Length > 0) result.Set("message", J.S(moved.Message));
            return result;
        }
        J DeleteDraft()
        {
            if (stashMode)
            {
                if (!store.RemoveStashAt(stashIndex)) return StatePackage();
                stashIndex = Math.Min(stashIndex, store.Stash.Count - 1);
                if (stashIndex < 0) stashIndex = 0;
                var stashResult = StatePackage();
                stashResult.Set("message", J.S("已从存稿箱删除"));
                return stashResult;
            }
            var day = store.Day(dayIndex);
            var draft = CurrentDraft();
            if (day == null || draft == null) return StatePackage();
            store.RemoveDraftAt(dayIndex, draftIndex);
            draftIndex = Math.Min(draftIndex, store.DraftsOf(day).Count - 1);
            if (draftIndex < 0) draftIndex = 0;
            var result = StatePackage();
            result.Set("message", J.S("已删除稿件"));
            return result;
        }

        J DeleteDate()
        {
            store.RemoveDayAt(dayIndex);
            stashMode = false;
            dayIndex = Math.Min(dayIndex, store.Days.Count - 1);
            draftIndex = 0;
            var result = StatePackage();
            result.Set("message", J.S("已删除日期"));
            return result;
        }

        J SaveNotes(string notes)
        {
            var draft = CurrentDraft();
            if (draft == null) return J.Null();
            notes = (notes ?? "").Trim();
            if (notes.Length > 0 && !Regex.IsMatch(notes, "^(?:内部追溯|配图链接)[ \\t]*(?:\\r?\\n|\\z)"))
                notes = "内部追溯\n\n" + notes;
            draft.Set("notes", J.S(notes));
            var result = J.Obj();
            result.Set("draft", DraftView());
            result.Set("message", J.S("内部追溯已更新，保存后写入文件"));
            return result;
        }

        /// <summary>预览里的外链交给系统默认浏览器：预览是 iframe，外站普遍禁止被嵌入。</summary>
        J OpenExternal(J p)
        {
            var url = p.GetStr("url").Trim();
            if (!Regex.IsMatch(url, "^(?:https?):/", RegexOptions.IgnoreCase)) throw new Exception("只支持 http 或 https 链接。");
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            return J.Obj().Set("message", J.S("已用系统浏览器打开"));
        }
    }
}
