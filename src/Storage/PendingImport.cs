using System;
using System.Globalization;

namespace Wb
{
    /// <summary>
    /// 待导入文稿的交接协议（待导入文稿.json）：外部工具把要进库的稿件写成这个文件，
    /// 工作台开机时读它，并进某一天或存稿箱。
    ///
    /// 这里只判断「这份文件读不读得懂、该进哪」，不读盘不写盘——落盘在 Store.ImportPending。
    /// 单独成类的理由：这是唯一一处「外部写的数据直接进库」的入口，判错了稿子会落进错误的一天，
    /// 而事后打开文件看内容完全正常，很难追。规则留在这里，--mergecheck 才能逐条盯住。
    /// </summary>
    public static class PendingImport
    {
        /// <summary>日期留空或写这几个词，表示进存稿箱、不占任何一天。</summary>
        static readonly string[] StashWords = new string[] { "", "存稿", "存稿箱", "stash" };

        /// <summary>读出来的处置方案：进存稿箱，还是落到某一天。</summary>
        public sealed class Plan
        {
            public bool ToStash;
            /// <summary>非空表示落到这一天，已校验为 yyyy-MM-dd。</summary>
            public string Date = "";
            /// <summary>待并入的稿件数组（原样引用，本类不改它的内容）。</summary>
            public J Drafts;
        }

        /// <summary>读不懂、或数据不成立时抛异常，调用方据此保住原文件、不落半截盘。</summary>
        public static Plan Read(J pending)
        {
            if (pending == null) throw new Exception("待导入文稿是空的。");

            var plan = new Plan();
            var raw = pending.GetStr("date").Trim();
            plan.ToStash = IsStashWord(raw);
            if (!plan.ToStash)
            {
                DateTime parsed;
                // 只认 yyyy-MM-dd：日期是日期数组的主键，宽容解析（2026/12/6、12-6）会让同一篇文章
                // 在两个看起来不同的日期下各存一份，合并时按 date 字面比对，永远对不上。
                if (!DateTime.TryParseExact(raw, "yyyy-MM-dd", CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out parsed))
                    throw new Exception("待导入文稿的日期无效（可以填 yyyy-MM-dd，或写「存稿箱」）。");
                plan.Date = raw;
            }

            var drafts = pending.Prop("drafts");
            if (drafts == null || !drafts.IsArray || drafts.Count == 0)
                throw new Exception("待导入文稿没有有效的稿件列表。");
            plan.Drafts = drafts;
            return plan;
        }

        static bool IsStashWord(string s)
        {
            foreach (var w in StashWords)
                if (string.Equals(w, s, StringComparison.Ordinal)) return true;
            return false;
        }
    }
}
