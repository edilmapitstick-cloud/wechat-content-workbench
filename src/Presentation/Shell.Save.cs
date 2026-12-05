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
    // 保存稿件
    // ShellForm 的一部分：所有成员都是一个类，只是按做的事分开写，编译后没区别。
    public partial class ShellForm
    {
        // ---------- 保存 ----------
        /// <summary>当前打开的那一篇在哪份文件里，就落哪份盘。</summary>
        void SaveCurrent()
        {
            if (stashMode) store.SaveStash();
            else store.SaveDrafts();
            CollectStoreNotes();
        }

        void Apply(J payload)
        {
            if (payload == null || !payload.IsObject || !payload.Has("title")) return;
            var draft = CurrentDraft();
            if (draft == null) return;
            // 规则本身在 DraftEditing（有独立用例守着）；这里只管"存不进去就还原成改之前那一版"
            var savedFields = new List<KeyValuePair<string, J>>(draft.Props);
            try
            {
                if (!DraftEditing.ApplyEdit(draft, payload)) return;
                SaveCurrent();
            }
            catch
            {
                draft.Props = savedFields;
                throw;
            }
        }
        J Refresh(J payload)
        {
            Apply(payload);
            return ReloadCore("内容已刷新");
        }

        /// <summary>只重读磁盘、不把界面上的东西写回去；外部改了文件时用这条。</summary>
        J ReloadQuiet()
        {
            return ReloadCore("磁盘上的稿件有更新");
        }

        J ReloadCore(string message)
        {
            var wasStash = stashMode;
            var date = store.Day(dayIndex) == null ? "" : store.Day(dayIndex).GetStr("date");
            var title = CurrentDraft() == null ? "" : CurrentDraft().GetStr("title");
            store.ReloadDrafts();
            store.ImportPending();
            ApplyPatchesQuiet();
            store.ReloadDrafts();
            store.LoadLibrary();
            var newIndex = store.DayIndex(date);
            if (newIndex < 0) newIndex = 0;
            dayIndex = newIndex;
            draftIndex = 0;
            var day = store.Day(dayIndex);
            if (day != null && title.Length > 0)
            {
                var drafts = store.DraftsOf(day);
                for (int i = 0; i < drafts.Count; i++) if (drafts.Item(i).GetStr("title") == title) { draftIndex = i; break; }
            }
            if (wasStash)
            {
                stashMode = true;
                int si = -1;
                for (int i = 0; i < store.Stash.Count; i++)
                    if (store.Stash.Item(i).GetStr("title") == title) { si = i; break; }
                if (si < 0) si = Math.Max(0, Math.Min(stashIndex, store.Stash.Count - 1));
                stashIndex = store.Stash.Count == 0 ? 0 : si;
            }
            var result = StatePackage();
            if (store.LastError.Length > 0) { result.Set("warning", J.S(store.LastError)); store.LastError = ""; }
            result.Set("message", J.S(message));
            return result;
        }

        J AddDate(string date, J payload)
        {
            Apply(payload);
            if (!Regex.IsMatch(date, "^\\d{4}-\\d{2}-\\d{2}$")) throw new Exception("请选择有效的日期。");
            dayIndex = store.AddDay(date);
            draftIndex = 0;
            stashMode = false;
            return StatePackage();
        }

        J AddDraft(string kind, J payload)
        {
            Apply(payload);
            stashMode = false;
            draftIndex = DraftMoves.AddDraft(store, dayIndex, kind);
            return StatePackage();
        }
        J AddStashDraft(string kind, J payload)
        {
            Apply(payload);
            stashMode = true;
            stashIndex = DraftMoves.AddStashDraft(store, kind);
            var result = StatePackage();
            result.Set("message", J.S("已在存稿箱新建一篇，定好日期再移出去"));
            return result;
        }
        J StashToDate(string date, int toIndex, int index, J payload)
        {
            Apply(payload);
            var moved = DraftMoves.StashToDate(store, date, toIndex, index, stashIndex);
            stashMode = moved.StashMode;
            dayIndex = moved.DayIndex;
            draftIndex = moved.DraftIndex;
            var result = StatePackage();
            if (moved.Message.Length > 0) result.Set("message", J.S(moved.Message));
            return result;
        }
        J DraftToStash(int fromDay, int fromIndex, J payload)
        {
            Apply(payload);
            var moved = DraftMoves.DraftToStash(store, fromDay, fromIndex);
            stashMode = moved.StashMode;
            stashIndex = moved.StashIndex;
            var result = StatePackage();
            if (moved.Message.Length > 0) result.Set("message", J.S(moved.Message));
            return result;
        }
    }
}