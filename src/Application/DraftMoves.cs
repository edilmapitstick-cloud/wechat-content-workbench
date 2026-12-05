using System;
using System.Text.RegularExpressions;

namespace Wb
{
    /// <summary>
    /// 一次「稿件换位置」的结果。界面只认它，不自己算下标。
    /// </summary>
    public sealed class MoveOutcome
    {
        public bool StashMode;
        public int DayIndex = -1;
        public int DraftIndex = -1;
        public int StashIndex = -1;
        /// <summary>要显示给人的一句话；空表示什么都不用说。</summary>
        public string Message = "";
        /// <summary>挪动的那篇本身。界面用它判断"当前打开的还是不是它"。</summary>
        public J Item;
        /// <summary>位置没变（例如拖回原位），什么都没写。</summary>
        public bool Unchanged;
    }

    /// <summary>
    /// 稿件的位置类用例：新建、定日期、存稿与日期互转、拖拽换位。
    ///
    /// 这些动作的难点不在代码量，而在"两个文件都要改、先写哪份、失败怎么退回去"。
    /// 原来它们和界面状态（当前选中、提示文案）混在一起，改一次要靠点界面来验；
    /// 现在下标算术、事务顺序、回滚都在这一个类里，界面只把结果贴到状态上。
    ///
    /// 事务原则（不是随便定的）：先写"多一份"的那边，再写"少一份"的那边。
    /// 中途失败最多是同一篇在两处各有一份（重复），绝不会两头都没有（丢失）。
    /// </summary>
    public static class DraftMoves
    {
        static readonly Regex DatePattern = new Regex("^\\d{4}-\\d{2}-\\d{2}$");

        public static void RequireDate(string date)
        {
            if (!DatePattern.IsMatch(date ?? "")) throw new Exception("请选择有效的日期。");
        }

        /// <summary>新建稿件的初始形态：有 id、有标题占位、文章带固定开头。</summary>
        public static J NewDraft(string kind)
        {
            var item = J.Obj();
            DraftRepository.EnsureId(item);
            item.Set("title", J.S(kind == "card" ? "未命名贴图" : "未命名文章"));
            item.Set("kind", J.S(kind == "card" ? "card" : "article"));
            item.Set("content", J.S(""));
            if (kind != "card") item.Set("richHtml", J.S(Fmt.HeaderMarkup));
            return item;
        }

        public static int AddDraft(Store store, int dayIndex, string kind)
        {
            if (store.Day(dayIndex) == null) throw new Exception("请先选择一个日期。");
            return store.AppendDraft(dayIndex, NewDraft(kind));
        }

        public static int AddStashDraft(Store store, string kind)
        {
            return store.AppendStash(NewDraft(kind));
        }

        /// <summary>建一个空日期（已存在就返回它），返回下标。</summary>
        public static int AddDate(Store store, string date)
        {
            RequireDate(date);
            return store.AddDay(date);
        }

        /// <summary>存稿 → 指定日期：toIndex 为目标日期里的插入位置，-1 表示放到最后。</summary>
        public static MoveOutcome StashToDate(Store store, string date, int toIndex, int index, int currentStash)
        {
            RequireDate(date);
            if (store.Stash.Count == 0) throw new Exception("存稿箱是空的。");
            if (index < 0) index = currentStash;
            if (index < 0 || index >= store.Stash.Count) throw new Exception("这篇存稿已经不在了，刷新后再试。");
            var item = store.Stash.Item(index);

            var created = false;
            var day = store.Day(store.DayIndex(date));
            if (day == null)
            {
                day = J.Obj();
                day.Set("date", J.S(date));
                day.Set("drafts", J.Arr());
                store.Days.Add(day);
                store.SortDays();
                created = true;
                day = store.Day(store.DayIndex(date));
            }
            var drafts = store.DraftsOf(day);
            var at = toIndex < 0 ? drafts.Count : Math.Max(0, Math.Min(toIndex, drafts.Count));

            store.Stash.Items.RemoveAt(index);
            drafts.Items.Insert(at, item);
            try
            {
                store.SaveDrafts();
                store.SaveStash();
            }
            catch
            {
                store.Stash.Items.Insert(Math.Min(index, store.Stash.Count), item);
                drafts.Items.Remove(item);
                if (created) store.Days.Items.Remove(day);
                try { store.SaveDrafts(); store.SaveStash(); } catch { }
                throw;
            }

            var outcome = new MoveOutcome();
            outcome.StashMode = false;
            outcome.DayIndex = store.DayIndex(date);
            outcome.DraftIndex = at;
            outcome.Item = item;
            outcome.Message = "已排到 " + date + " · 第 " + (at + 1) + " 篇";
            return outcome;
        }

        /// <summary>某天的稿件退回存稿箱（不占日期）。</summary>
        public static MoveOutcome DraftToStash(Store store, int fromDay, int fromIndex)
        {
            var day = store.Day(fromDay);
            if (day == null) throw new Exception("原日期不存在了，刷新后再试。");
            var drafts = store.DraftsOf(day);
            if (fromIndex < 0 || fromIndex >= drafts.Count) throw new Exception("这篇稿件已经不在了，刷新后再试。");
            var item = drafts.Item(fromIndex);

            drafts.Items.RemoveAt(fromIndex);
            store.Stash.Add(item);
            try
            {
                store.SaveStash();
                store.SaveDrafts();
            }
            catch
            {
                store.Stash.Items.Remove(item);
                drafts.Items.Insert(Math.Min(fromIndex, drafts.Count), item);
                try { store.SaveDrafts(); store.SaveStash(); } catch { }
                throw;
            }

            var outcome = new MoveOutcome();
            outcome.StashMode = true;
            outcome.StashIndex = store.Stash.Count - 1;
            outcome.Item = item;
            outcome.Message = "已退回存稿箱，不占发布日期";
            return outcome;
        }

        /// <summary>
        /// 拖拽换位：同一天内调顺序，或跨日期移动。
        /// fromIndex 是移动前源列表下标；toIndex 是移动前目标列表的插入槽位（等于列表长度表示放到最后）。
        /// 返回落定后的位置——界面不用再自己算 toIndex-- 那种账。
        /// </summary>
        public static MoveOutcome Move(Store store, int fromDay, int fromIndex, int toDay, int toIndex)
        {
            var src = store.Day(fromDay);
            var dst = store.Day(toDay);
            if (src == null) throw new Exception("原日期不存在了，刷新后再试。");
            if (dst == null) throw new Exception("目标日期不存在，先建日期再拖。");
            var srcDrafts = store.DraftsOf(src);
            if (fromIndex < 0 || fromIndex >= srcDrafts.Count) throw new Exception("这篇稿件已经不在了，刷新后再试。");

            var item = srcDrafts.Item(fromIndex);
            var dstDrafts = store.DraftsOf(dst);
            var outcome = new MoveOutcome();
            outcome.Item = item;
            outcome.StashMode = false;
            outcome.DayIndex = toDay;

            if (fromDay == toDay)
            {
                // 槽位是"移动前"的，往右拖要减一才是落点
                if (toIndex > fromIndex) toIndex--;
                if (toIndex < 0) toIndex = 0;
                if (toIndex > srcDrafts.Count - 1) toIndex = srcDrafts.Count - 1;
                if (toIndex == fromIndex) { outcome.Unchanged = true; outcome.DraftIndex = fromIndex; return outcome; }
                srcDrafts.Items.RemoveAt(fromIndex);
                srcDrafts.Items.Insert(toIndex, item);
                store.SaveDrafts();
                outcome.DraftIndex = toIndex;
                return outcome;
            }

            if (toIndex < 0) toIndex = 0;
            if (toIndex > dstDrafts.Count) toIndex = dstDrafts.Count;
            srcDrafts.Items.RemoveAt(fromIndex);
            dstDrafts.Items.Insert(toIndex, item);
            store.SaveDrafts();
            outcome.DraftIndex = toIndex;
            outcome.Message = "已移到 " + dst.GetStr("date") + " · 第 " + (toIndex + 1) + " 篇";
            return outcome;
        }
    }
}
