namespace Wb
{
    /// <summary>
    /// 界面当前停在哪：哪个日期、第几篇、是不是在存稿箱。
    ///
    /// 这四个值原来散在 ShellForm 的字段里，谁都能改，合法范围靠每处自己写 Math.Min/Math.Max 兜。
    /// 收进一个对象之后有三件好处：
    ///   1. 越界钳制只有一个写法（ClampDay / ClampStash），不会这处兜了那处忘；
    ///   2. 能整体序列化（界面状态.json）、整体打日志、整体被测试断言；
    ///   3. "切换"有了名字（SelectDay / SelectDraft / SelectStash），不再靠同时改三个字段的组合来表达。
    ///
    /// 注意：它只描述"选中在哪"，不碰稿件内容；稿件本身仍以 Store 里的数据为准。
    /// </summary>
    public sealed class WorkspaceState
    {
        public int DayIndex;
        public int DraftIndex;
        public bool StashMode;
        public int StashIndex;

        public void ClampDay(int dayCount)
        {
            if (dayCount <= 0) { DayIndex = 0; DraftIndex = 0; return; }
            if (DayIndex < 0) DayIndex = 0;
            if (DayIndex > dayCount - 1) DayIndex = dayCount - 1;
        }

        public void ClampStash(int stashCount)
        {
            if (stashCount <= 0) { StashIndex = 0; return; }
            if (StashIndex < 0) StashIndex = 0;
            if (StashIndex > stashCount - 1) StashIndex = stashCount - 1;
        }

        /// <summary>切到某个日期：离开存稿箱，稿件序号归零（新日期没有"上一篇"）。</summary>
        public void SelectDay(int index, int dayCount)
        {
            StashMode = false;
            DayIndex = index;
            ClampDay(dayCount);
            DraftIndex = 0;
        }

        /// <summary>在当天里换一篇；不改日期，也不进存稿箱。</summary>
        public void SelectDraft(int index)
        {
            StashMode = false;
            DraftIndex = index;
        }

        /// <summary>切到存稿箱的某一篇；日期游标保留，回来时还停在原来那天。</summary>
        public void SelectStash(int index, int stashCount)
        {
            StashMode = true;
            StashIndex = index;
            ClampStash(stashCount);
        }

        public WorkspaceState Copy()
        {
            var c = new WorkspaceState();
            c.DayIndex = DayIndex;
            c.DraftIndex = DraftIndex;
            c.StashMode = StashMode;
            c.StashIndex = StashIndex;
            return c;
        }

        public override string ToString()
        {
            return "day=" + DayIndex + " draft=" + DraftIndex + " stash=" + (StashMode ? "on" : "off") + "/" + StashIndex;
        }
    }
}
