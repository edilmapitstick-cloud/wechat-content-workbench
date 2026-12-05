using System;
using System.Collections.Generic;

namespace Wb
{
    /// <summary>
    /// 稿件集合的领域规则：怎么认出一篇、磁盘与本地怎么三方合并、补丁能不能落、
    /// 老字段怎么拆成「正文 / 摘要 / 追溯」。只吃 J、只吐 J，不读文件、不写文件、
    /// 不知道 Store 存在——落盘、留档、报告、界面提示都由 Store 负责。
    ///
    /// 之所以单独成类：这些规则决定「稿子会不会被写错」，是最该被逐条测的地方。
    /// 混在 Store（管路径、管版本快照、管历史）里时，想单测一条合并规则得先造一个数据目录。
    /// </summary>
    public static class DraftRepository
    {
        // ---------- 身份与查找 ----------

        public static List<J> Items(J arr)
        {
            if (arr == null || !arr.IsArray || arr.Items == null) return new List<J>();
            return arr.Items;
        }

        /// <summary>一篇稿子的身份：有 id 用 id，没有就退回标题。合并、补丁都靠它认出「同一篇」。</summary>
        public static string Key(J d)
        {
            if (d == null) return "";
            var id = d.GetStr("id");
            return id.Length > 0 ? "id:" + id : "t:" + d.GetStr("title");
        }

        /// <summary>老数据没有 id：读进来就补一个，只改内存，下次落盘才写进文件。</summary>
        public static void EnsureId(J d)
        {
            if (d == null || !d.IsObject) return;
            if (d.GetStr("id").Length == 0) d.Set("id", J.S(Guid.NewGuid().ToString("N")));
        }

        public static void EnsureIds(J days)
        {
            foreach (var day in Items(days))
                foreach (var d in Items(DraftsOfDay(day))) EnsureId(d);
        }

        public static void EnsureIdsFlat(J list)
        {
            foreach (var d in Items(list)) EnsureId(d);
        }

        public static J Find(J drafts, J like)
        {
            if (drafts == null || !drafts.IsArray) return null;
            var key = Key(like);
            foreach (var d in Items(drafts))
                if (Key(d) == key) return d;
            return null;
        }

        public static J FindIn(List<J> list, J like)
        {
            var key = Key(like);
            foreach (var d in list) if (Key(d) == key) return d;
            return null;
        }

        public static J FindDay(J days, string date)
        {
            if (days == null || !days.IsArray) return null;
            foreach (var d in Items(days)) if (d.GetStr("date") == date) return d;
            return null;
        }

        public static J FindInDays(J days, J like)
        {
            var key = Key(like);
            foreach (var day in Items(days))
                foreach (var d in Items(DraftsOfDay(day)))
                    if (Key(d) == key) return d;
            return null;
        }

        public static J DraftsOfDay(J day)
        {
            if (day == null) return null;
            var arr = day.Prop("drafts");
            return arr != null && arr.IsArray ? arr : null;
        }

        public static int RevOf(J d) { return d == null ? 0 : d.GetInt("rev", 0); }

        public static J Clone(J v) { return v == null ? null : J.Parse(J.Write(v)); }

        public static bool TitleIn(string title, List<string> list)
        {
            foreach (var t in list) if (t == title) return true;
            return false;
        }

        /// <summary>按 date 倒序排列日期（yyyy-MM-dd 字面序即可）。</summary>
        public static void SortDays(J days)
        {
            if (days == null || !days.IsArray) return;
            days.Items.Sort(delegate(J a, J b) { return string.CompareOrdinal(b.GetStr("date"), a.GetStr("date")); });
        }

        static void Stamp(J d, int rev)
        {
            d.Set("rev", J.Num(rev));
            d.Set("updatedAt", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
        }

        // ---------- 字段比较 ----------

        static string Ser(J node) { return node == null ? null : J.Write(node); }

        /// <summary>字段名 → 序列化后的值。rev / updatedAt 不参与比较，它们是账本不是内容。</summary>
        static Dictionary<string, string> FieldsOf(J d)
        {
            var map = new Dictionary<string, string>();
            if (d == null || !d.IsObject || d.Props == null) return map;
            foreach (var p in d.Props)
            {
                if (p.Key == "rev" || p.Key == "updatedAt") continue;
                map[p.Key] = Ser(p.Value);
            }
            return map;
        }

        static string Get(Dictionary<string, string> map, string key)
        {
            string v;
            return map.TryGetValue(key, out v) ? v : null;
        }

        static bool Same(Dictionary<string, string> a, Dictionary<string, string> b, string key)
        {
            return string.Equals(Get(a, key), Get(b, key), StringComparison.Ordinal);
        }

        static List<string> UnionKeys(Dictionary<string, string> a, Dictionary<string, string> b, Dictionary<string, string> c)
        {
            var keys = new List<string>();
            foreach (var k in a.Keys) if (!keys.Contains(k)) keys.Add(k);
            foreach (var k in b.Keys) if (!keys.Contains(k)) keys.Add(k);
            foreach (var k in c.Keys) if (!keys.Contains(k)) keys.Add(k);
            return keys;
        }

        public static bool FieldsDiffer(J a, J b)
        {
            var fa = FieldsOf(a);
            var fb = FieldsOf(b);
            foreach (var k in UnionKeys(fa, fb, fb)) if (!Same(fa, fb, k)) return true;
            return false;
        }

        // ---------- 三方合并 ----------

        /// <summary>一次合并的产出：合并后的结果、给人看的说明、要留档的冲突包（每包一份文件）。</summary>
        public sealed class MergeOutcome
        {
            public J Result;
            public readonly List<string> Report = new List<string>();
            public readonly List<J> ConflictPacks = new List<J>();
        }

        /// <summary>顶层是日期数组的稿件.json。</summary>
        public static MergeOutcome MergeDays(J mine, J baseSnapshot, J disk)
        {
            var outcome = new MergeOutcome();
            var result = J.Arr();
            var mineByDate = new Dictionary<string, J>();
            foreach (var d in Items(mine)) mineByDate[d.GetStr("date")] = d;

            foreach (var diskDay in Items(disk))
            {
                var date = diskDay.GetStr("date");
                J mineDay;
                mineByDate.TryGetValue(date, out mineDay);
                if (mineDay != null) mineByDate.Remove(date);
                var baseDay = FindDay(baseSnapshot, date);
                var day = J.Obj();
                day.Set("date", J.S(date));
                day.Set("drafts", MergeDrafts(DraftsOfDay(mineDay), DraftsOfDay(baseDay), DraftsOfDay(diskDay), date, outcome));
                result.Add(day);
            }

            foreach (var kv in mineByDate)
            {
                var mineDrafts = DraftsOfDay(kv.Value);
                var baseDay = FindDay(baseSnapshot, kv.Key);
                if (baseDay == null) { result.Add(kv.Value); continue; }
                var baseDrafts = DraftsOfDay(baseDay);
                var kept = J.Arr();
                foreach (var md in Items(mineDrafts))
                {
                    var bd = Find(baseDrafts, md);
                    if (bd == null || FieldsDiffer(md, bd))
                    {
                        kept.Add(md);
                        outcome.Report.Add(kv.Key + "｜" + md.GetStr("title") + "｜磁盘上这天没了，本地改过，保留本地");
                    }
                }
                if (kept.Count > 0)
                {
                    var day = J.Obj();
                    day.Set("date", J.S(kv.Key));
                    day.Set("drafts", kept);
                    result.Add(day);
                }
                else outcome.Report.Add(kv.Key + "｜磁盘上这天被删了，本地没改，跟着删");
            }

            SortDays(result);
            outcome.Result = result;
            return outcome;
        }

        /// <summary>顶层就是稿件数组的存稿.json。</summary>
        public static MergeOutcome MergeFlat(J mine, J baseSnapshot, J disk)
        {
            var outcome = new MergeOutcome();
            outcome.Result = MergeDrafts(mine, baseSnapshot, disk, "存稿箱", outcome);
            return outcome;
        }

        static J MergeDrafts(J mine, J baseSnapshot, J disk, string where, MergeOutcome outcome)
        {
            var result = J.Arr();
            var conflicts = new List<J>();
            var mineLeft = Items(mine);

            foreach (var diskDraft in Items(disk))
            {
                var bd = Find(baseSnapshot, diskDraft);
                var md = FindIn(mineLeft, diskDraft);
                if (md == null)
                {
                    if (bd == null)
                    {
                        result.Add(diskDraft);
                        outcome.Report.Add(where + "｜" + diskDraft.GetStr("title") + "｜磁盘上新加的，已收下");
                    }
                    else outcome.Report.Add(where + "｜" + diskDraft.GetStr("title") + "｜本地删了这篇，以删除为准");
                    continue;
                }
                mineLeft.Remove(md);
                result.Add(MergeDraft(where, md, bd, diskDraft, conflicts, outcome));
            }

            foreach (var md in mineLeft)
            {
                var bd = Find(baseSnapshot, md);
                if (bd != null && !FieldsDiffer(md, bd))
                {
                    outcome.Report.Add(where + "｜" + md.GetStr("title") + "｜磁盘上这篇没了，本地没改，跟着删");
                    continue;
                }
                result.Add(md);
                if (bd != null)
                    outcome.Report.Add(where + "｜" + md.GetStr("title") + "｜磁盘上没有这篇，本地改过，保留本地");
            }

            if (conflicts.Count > 0) outcome.ConflictPacks.Add(ConflictPack(where, conflicts));
            return result;
        }

        static J MergeDraft(string where, J mine, J baseSnapshot, J disk, List<J> conflicts, MergeOutcome outcome)
        {
            var mf = FieldsOf(mine);
            var bf = FieldsOf(baseSnapshot);
            var df = FieldsOf(disk);
            var outDraft = J.Obj();
            var hit = new List<string>();
            var mineWon = false;

            foreach (var key in UnionKeys(mf, bf, df))
            {
                var mineChanged = !Same(mf, bf, key);
                var diskChanged = !Same(df, bf, key);
                string chosen;
                if (mineChanged && diskChanged)
                {
                    chosen = Get(mf, key) == Get(df, key) ? Get(mf, key) : Get(df, key);
                    if (Get(mf, key) != Get(df, key)) hit.Add(key);
                }
                else if (mineChanged)
                {
                    chosen = Get(mf, key);
                    mineWon = true;
                }
                else chosen = Get(df, key);
                if (chosen != null) outDraft.Set(key, J.Parse(chosen));
            }

            var rev = Math.Max(RevOf(disk), RevOf(mine));
            if (mineWon || hit.Count > 0) { rev += 1; Stamp(outDraft, rev); }
            else
            {
                outDraft.Set("rev", J.Num(RevOf(disk) > 0 ? RevOf(disk) : 1));
                var at = disk.GetStr("updatedAt");
                if (at.Length > 0) outDraft.Set("updatedAt", J.S(at));
            }

            if (hit.Count > 0)
            {
                var entry = J.Obj();
                entry.Set("where", J.S(where));
                entry.Set("title", J.S(disk.GetStr("title")));
                entry.Set("fields", J.S(string.Join("、", hit.ToArray())));
                entry.Set("mine", mine);
                conflicts.Add(entry);
                outcome.Report.Add(where + "｜" + disk.GetStr("title") + "｜" + string.Join("、", hit.ToArray())
                    + " 两边都改过，保留磁盘版，本地版已存进 数据\\冲突");
            }
            return outDraft;
        }

        static J ConflictPack(string where, List<J> entries)
        {
            var pack = J.Obj();
            pack.Set("at", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
            pack.Set("where", J.S(where));
            var arr = J.Arr();
            foreach (var e in entries) arr.Add(e);
            pack.Set("items", arr);
            return pack;
        }

        /// <summary>把内存里与基准不同的稿件 rev +1，作为「这一版」的编号。</summary>
        public static void BumpRevs(J mineArr, J baseArr, bool isDays)
        {
            var targets = new List<J>();
            if (isDays)
            {
                foreach (var day in Items(mineArr))
                {
                    var baseDay = FindDay(baseArr, day.GetStr("date"));
                    var baseDrafts = DraftsOfDay(baseDay);
                    foreach (var d in Items(DraftsOfDay(day)))
                    {
                        var bd = Find(baseDrafts, d);
                        if (bd == null || FieldsDiffer(d, bd)) targets.Add(d);
                    }
                }
            }
            else
            {
                foreach (var d in Items(mineArr))
                {
                    var bd = Find(baseArr, d);
                    if (bd == null || FieldsDiffer(d, bd)) targets.Add(d);
                }
            }
            foreach (var d in targets)
            {
                var bd = isDays ? FindInDays(baseArr, d) : Find(baseArr, d);
                var baseRev = RevOf(bd);
                // 合并时已经盖过章的（rev 已经比基准新）不再加一
                if (RevOf(d) <= baseRev) Stamp(d, baseRev + 1);
            }
        }

        // ---------- 待应用补丁 ----------

        /// <summary>一条补丁的处理结果：落了哪几个字段，或者为什么被拒。</summary>
        public sealed class PatchOutcome
        {
            public J Entry;          // applied / rejected 里的一项，交给调用方拼报告
            public bool Applied;
            public bool ToStash;
            public string Title = "";
            public string Note = "";
            public string DraftId = "";
        }

        static bool PatchFieldAllowed(string key)
        {
            return key == "title" || key == "content" || key == "richHtml"
                || key == "summary" || key == "notes" || key == "bodySource" || key == "kind"
                || key == "audience" || key == "grade" || key == "cover" || key == "images"
                || key == "sourceUrl" || key == "sourceTitle";
        }

        /// <summary>
        /// 补丁：{ "date", "title"/"id", "rev", "set": {...}, "note" }。
        /// rev 是写补丁时看到的版本，对不上就整条拒掉，绝不猜。返回结果，不落盘。
        /// </summary>
        public static PatchOutcome ApplyPatch(J days, J stash, J patch)
        {
            var o = new PatchOutcome();
            var date = patch.GetStr("date").Trim();
            var title = patch.GetStr("title").Trim();
            var id = patch.GetStr("id").Trim();
            var toStash = date.Length == 0 || date == "存稿箱" || date == "存稿" || date == "stash";
            o.ToStash = toStash;
            var target = id.Length > 0 ? FindById(days, stash, date, id, toStash) : FindByTitle(days, stash, date, title, toStash);
            if (title.Length == 0 && target != null) title = target.GetStr("title");
            o.Title = title;
            if (target == null) return Reject(o, "找不到这篇（日期「" + date + "」）");
            if (!patch.Has("rev")) return Reject(o, "补丁没写 rev（写补丁时看到的版本号）");
            var rev = patch.GetInt("rev", -1);
            var current = RevOf(target);
            if (current != rev)
                return Reject(o, "这篇已经改过：现在是 rev " + current + "，补丁基于 rev " + rev
                    + "。重新读一遍稿子再写补丁。");
            var set = patch.Prop("set");
            if (set == null || !set.IsObject) return Reject(o, "补丁没有 set 字段");
            var fields = new List<string>();
            foreach (var kv in set.Props)
                if (!PatchFieldAllowed(kv.Key)) return Reject(o, "不认识的字段：" + kv.Key);
            foreach (var kv in set.Props) fields.Add(kv.Key);

            foreach (var kv in set.Props) target.Set(kv.Key, Clone(kv.Value));
            target.Set("rev", J.Num(current + 1));
            target.Set("updatedAt", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));

            o.Applied = true;
            o.DraftId = target.GetStr("id");
            o.Note = patch.GetStr("note").Trim();
            o.Entry = PatchApplied(title, date, fields, o.Note);
            return o;
        }

        static PatchOutcome Reject(PatchOutcome o, string reason)
        {
            o.Applied = false;
            o.Entry = PatchReject(o.Title, reason);
            return o;
        }

        static J FindById(J days, J stash, string date, string id, bool toStash)
        {
            if (toStash)
            {
                foreach (var d in Items(stash)) if (d.GetStr("id") == id) return d;
                return null;
            }
            var day = FindDay(days, date);
            if (day == null) return null;
            foreach (var d in Items(DraftsOfDay(day))) if (d.GetStr("id") == id) return d;
            return null;
        }

        static J FindByTitle(J days, J stash, string date, string title, bool toStash)
        {
            if (toStash)
            {
                foreach (var d in Items(stash)) if (d.GetStr("title") == title) return d;
                return null;
            }
            var day = FindDay(days, date);
            if (day == null) return null;
            foreach (var d in Items(DraftsOfDay(day))) if (d.GetStr("title") == title) return d;
            return null;
        }

        static J PatchReject(string title, string reason)
        {
            var o = J.Obj();
            o.Set("title", J.S(title));
            o.Set("reason", J.S(reason));
            return o;
        }

        static J PatchApplied(string title, string date, List<string> fields, string note)
        {
            var o = J.Obj();
            o.Set("title", J.S(title));
            o.Set("date", J.S(date));
            var arr = J.Arr();
            foreach (var f in fields) arr.Add(J.S(f));
            o.Set("fields", arr);
            if (!string.IsNullOrEmpty(note)) o.Set("note", J.S(note));
            return o;
        }

        // ---------- 正文单轨：正文 / 摘要 / 追溯各归各的字段 ----------

        /// <summary>
        /// 把老结构（content 里塞着正文、微信分享摘要、内部追溯）拆成三个字段：
        /// content 只留正文，摘要进 summary，追溯进 notes。文章以 richHtml 为准重算正文。
        /// 返回改动篇数；对不上的地方写进 log，由调用方落成迁移报告。
        /// </summary>
        public static int NormalizeAll(J days, J stash, List<string> log)
        {
            var changed = 0;
            if (days != null && days.IsArray)
            {
                for (int i = 0; i < days.Count; i++)
                {
                    var day = days.Item(i);
                    var drafts = DraftsOfDay(day);
                    for (int k = 0; k < drafts.Count; k++)
                        if (NormalizeDraft(drafts.Item(k), day.GetStr("date"), log)) changed++;
                }
            }
            if (stash != null && stash.IsArray)
                for (int k = 0; k < stash.Count; k++)
                    if (NormalizeDraft(stash.Item(k), "存稿箱", log)) changed++;
            return changed;
        }

        /// <summary>只处理存稿箱：开机时和日期的落盘分开走。</summary>
        public static int NormalizeStashOnly(J stash, List<string> log)
        {
            if (stash == null || !stash.IsArray) return 0;
            var changed = 0;
            for (int k = 0; k < stash.Count; k++)
                if (NormalizeDraft(stash.Item(k), "存稿箱", log)) changed++;
            return changed;
        }

        static bool NormalizeDraft(J d, string date, List<string> log)
        {
            // 每篇给一个不随标题变的 id：合并、补丁都靠它认出「同一篇」
            var hasId = d.GetStr("id").Length > 0;
            if (!hasId) d.Set("id", J.S(Guid.NewGuid().ToString("N")));
            if (d.GetStr("kind", "article") == "card") return !hasId;
            var title = d.GetStr("title");
            var content = d.GetStr("content");
            var rich = d.GetStr("richHtml");
            var body = Fmt.PublishText(content);
            var summary = d.GetStr("summary");
            var notes = d.GetStr("notes");
            if (summary.Length == 0) summary = Fmt.DraftSummary(content);
            if (notes.Length == 0) notes = Fmt.Notes(content);
            var source = rich.Length > 0 ? "rich" : "text";
            // 改造只负责拆字段，不替用户改文字：两份正文对不上时留原样，写进报告等人核对
            if (rich.Length > 0 && body.Length > 0 && Fmt.CanCompareBody(body, rich)
                && Fmt.Compact(Fmt.PlainFromHtml(rich)) != Fmt.Compact(body))
                log.Add(date + "｜" + title + "｜编辑区富文本和存档纯文本不是同一版文字，已原样保留，请核对后再改。");
            var same = content == body && d.GetStr("summary") == summary && d.GetStr("notes") == notes
                && d.GetStr("bodySource") == source;
            if (same) return false;
            d.Set("content", J.S(body));
            d.Set("bodySource", J.S(source));
            if (summary.Length > 0) d.Set("summary", J.S(summary)); else d.Remove("summary");
            if (notes.Length > 0) d.Set("notes", J.S(notes)); else d.Remove("notes");
            return true;
        }

        // ---------- 待导入文稿 ----------

        /// <summary>
        /// 把 待导入文稿.json 里的稿件并进目标列表（某个日期，或存稿箱）。
        /// 规则：按标题认出旧稿就覆盖它、保留位置；认不出就按 insertAt 插入。
        /// 正文只有一份——同时给富文本和纯文本且文字对不上时抛错，不静默挑一个。
        /// </summary>
        public static void MergePending(J pending, J drafts, J pendingDrafts, bool appendWhenNoHint)
        {
            var importedTitles = new List<string>();
            if (pendingDrafts != null && pendingDrafts.IsArray)
            {
                foreach (var d in pendingDrafts.Items)
                {
                    var title = d.GetStr("title");
                    if (string.IsNullOrWhiteSpace(title) || TitleIn(title, importedTitles))
                        throw new Exception("待导入稿件标题为空或重复。");
                    importedTitles.Add(title);
                    var match = d.GetStr("match");
                    if (match.Length > 0 && match != title)
                    {
                        if (TitleIn(match, importedTitles)) throw new Exception("待导入稿件重复引用旧标题。");
                        importedTitles.Add(match);
                    }
                }
            }

            var otherDrafts = new List<J>();
            foreach (var d in drafts.Items)
                if (!TitleIn(d.GetStr("title"), importedTitles)) otherDrafts.Add(d);

            var imported = new List<J>();
            int originalPosition = -1;
            if (pendingDrafts != null && pendingDrafts.IsArray)
            {
                foreach (var d in pendingDrafts.Items)
                {
                    J previous = null;
                    var match = d.GetStr("match");
                    var title = d.GetStr("title");
                    foreach (var old in drafts.Items)
                    {
                        var oldTitle = old.GetStr("title");
                        if (oldTitle != title && oldTitle != match) continue;
                        if (previous != null) throw new Exception("待导入稿件匹配到多篇旧稿：" + title);
                        previous = old;
                        originalPosition = drafts.Items.IndexOf(old);
                    }
                    var rawText = d.Prop("content") != null && d.Prop("content").Kind != JKind.Null
                        ? d.GetStr("content")
                        : (previous == null ? "" : previous.GetStr("content"));
                    var kind = d.GetStr("kind", previous == null ? "article" : previous.GetStr("kind", "article"));
                    if (kind != "card" && kind != "article") throw new Exception("待导入稿件类型无效：" + title);
                    rawText += d.GetStr("append");
                    var richProp = d.Prop("richHtml");
                    var rich = richProp != null && richProp.Kind != JKind.Null ? richProp.Text : null;
                    var body = Fmt.PublishText(rawText);
                    var summary = d.Has("summary") ? d.GetStr("summary").Trim()
                        : (previous == null ? "" : previous.GetStr("summary"));
                    var notes = d.Has("notes") ? d.GetStr("notes").Trim()
                        : (previous == null ? "" : previous.GetStr("notes"));
                    // 转化分级跟摘要、追溯一样可以单独给；没给就沿用上一篇的，值不合法当没定级
                    var grade = d.Has("grade") ? d.GetStr("grade").Trim()
                        : (previous == null ? "" : previous.GetStr("grade"));
                    if (grade != "red" && grade != "yellow" && grade != "blue") grade = "";
                    if (summary.Length == 0) summary = Fmt.DraftSummary(rawText);
                    if (notes.Length == 0) notes = Fmt.Notes(rawText);

                    if (kind == "article")
                    {
                        var previousRich = previous == null ? "" : previous.GetStr("richHtml");
                        // 正文只有一份：同时给了富文本和纯文本时，先校对文字，对不上就拒绝，不静默挑一个
                        if (rich != null && body.Length > 0 && Fmt.CanCompareBody(body, rich)
                            && Fmt.Compact(Fmt.PlainFromHtml(rich)) != Fmt.Compact(body))
                            throw new Exception("标题「" + title + "」给了两份正文，富文本和纯文本的文字对不上。只提交一种，或把两边改成一致再导入。");
                        if (rich == null && previousRich.Length > 0
                            && Fmt.Compact(body) != Fmt.Compact(Fmt.PublishText(previous.GetStr("content"))))
                            throw new Exception("这篇稿件已有排版。更新正文时请一并提供富文本：" + title);
                    }

                    var item = previous == null ? J.Obj() : J.Parse(J.Write(previous));
                    item.Set("title", J.S(title));
                    item.Set("kind", J.S(kind));
                    item.Set("content", J.S(kind == "card" ? rawText.Replace("\r", "").Trim() : body));
                    if (kind == "article") item.Set("bodySource", J.S(rich != null ? "rich" : "text"));
                    if (rich != null) item.Set("richHtml", J.S(rich));
                    if (summary.Length > 0) item.Set("summary", J.S(summary)); else item.Remove("summary");
                    if (notes.Length > 0) item.Set("notes", J.S(notes)); else item.Remove("notes");
                    if (grade.Length > 0) item.Set("grade", J.S(grade)); else item.Remove("grade");
                    // 配图同理：给了就换，没给沿用上一篇；只认相对路径或 http 链接，绝对路径不写进稿件
                    if (d.Has("cover"))
                    {
                        var cover = d.GetStr("cover").Trim();
                        if (cover.Length > 0) item.Set("cover", J.S(cover)); else item.Remove("cover");
                    }
                    if (d.Has("images") && d.Prop("images") != null && d.Prop("images").IsArray)
                    {
                        var imgs = J.Arr();
                        for (int k = 0; k < d.Prop("images").Count; k++)
                        {
                            var one = d.Prop("images").Item(k).Text.Trim();
                            if (one.Length > 0) imgs.Add(J.S(one));
                        }
                        item.Set("images", imgs);
                    }
                    if (d.Has("xiumiBlocks")) item.Set("xiumiBlocks", d.Prop("xiumiBlocks"));
                    // 贴图的「原文」：链接只认 http(s)
                    if (d.Has("sourceUrl"))
                    {
                        var src = d.GetStr("sourceUrl").Trim();
                        if (src.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || src.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                            item.Set("sourceUrl", J.S(src));
                        else item.Remove("sourceUrl");
                    }
                    if (d.Has("sourceTitle"))
                    {
                        var srcTitle = d.GetStr("sourceTitle").Trim();
                        if (srcTitle.Length > 0) item.Set("sourceTitle", J.S(srcTitle)); else item.Remove("sourceTitle");
                    }
                    imported.Add(item);
                }
            }

            var insertAt = pending.Has("insertAt") ? pending.GetInt("insertAt", 0)
                : (appendWhenNoHint ? otherDrafts.Count
                    : (imported.Count == 1 ? Math.Max(0, originalPosition) : 0));
            insertAt = Math.Max(0, Math.Min(insertAt, otherDrafts.Count));
            var rebuilt = J.Arr();
            for (int i = 0; i < insertAt; i++) rebuilt.Add(otherDrafts[i]);
            foreach (var item in imported) rebuilt.Add(item);
            for (int i = insertAt; i < otherDrafts.Count; i++) rebuilt.Add(otherDrafts[i]);
            if (drafts.IsArray)
            {
                drafts.Items.Clear();
                foreach (var item in rebuilt.Items) drafts.Add(item);
            }
        }
    }
}
