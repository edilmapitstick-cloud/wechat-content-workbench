using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace Wb
{
    /// <summary>
    /// 稿件落盘的门面：磁盘上的文件才是唯一真相。
    /// 界面里的改动要落盘时，先看磁盘这一份有没有被别人（agent、手改、别的程序）动过；
    /// 动过就交给 DraftRepository 做三方合并，这里只负责读文件、写冲突档、记报告。
    ///
    /// 合并规则本身（谁赢、rev 怎么走、什么算冲突）在 DraftRepository，那边是纯逻辑、可以逐条测；
    /// 这个文件只做「拿磁盘 → 要结果 → 落档」三件事，不放判断。
    /// </summary>
    public partial class Store
    {
        public string ConflictDir = "";
        public string PatchesPath = "";
        public string PatchResultPath = "";
        public string PatchArchiveDir = "";

        /// <summary>最近一次从磁盘读到（或刚写回）的内容快照，三方合并的基准。</summary>
        J draftBase;
        J stashBase;
        /// <summary>本次保存做了哪些合并、哪些冲突，界面可以显示给人看。</summary>
        public readonly List<string> LastMergeReport = new List<string>();
        /// <summary>本进程最后一次自己写盘的时间：监听外部改动时用来忽略自己的写入。</summary>
        public DateTime LastWriteAt = DateTime.MinValue;

        void InitMergePaths()
        {
            ConflictDir = Path.Combine(Root, "冲突");
            PatchesPath = Path.Combine(Root, "待应用补丁.json");
            PatchResultPath = Path.Combine(Root, "补丁结果.json");
            PatchArchiveDir = Path.Combine(Root, "补丁归档");
        }

        public static int RevOf(J d) { return DraftRepository.RevOf(d); }

        public static void EnsureId(J d) { DraftRepository.EnsureId(d); }

        /// <summary>刚读到/刚写出去的那份文字是不是就是它：用来分辨「自己写的」和「别人改的」。</summary>
        public bool OwnsFile(string name, string text)
        {
            var known = name == "存稿.json" ? StashVersion : Version;
            return known.Length > 0 && string.Equals(text, known, StringComparison.Ordinal);
        }

        // ---------- 合并 ----------

        /// <summary>磁盘被人改过：合并，留下报告，冲突各存一份档，返回合并后的结果。</summary>
        J MergeWithDisk(J mine, J baseSnapshot, J disk, bool isDays)
        {
            LastMergeReport.Clear();
            var outcome = isDays
                ? DraftRepository.MergeDays(mine, baseSnapshot, disk)
                : DraftRepository.MergeFlat(mine, baseSnapshot, disk);
            foreach (var line in outcome.Report) LastMergeReport.Add(line);
            foreach (var pack in outcome.ConflictPacks) WriteConflictPack(pack);
            return outcome.Result;
        }

        void WriteConflictPack(J pack)
        {
            try
            {
                if (!Directory.Exists(ConflictDir)) Directory.CreateDirectory(ConflictDir);
                var name = "冲突-" + DateTime.Now.ToString("yyyyMMdd-HHmmss-fff") + ".json";
                // 同一秒可能撞名（多条冲突一次落），唯一临时名的原子写顺手保证不覆盖别人的档
                FileStore.WriteAtomicUnique(Path.Combine(ConflictDir, name), J.Write(pack), false);
            }
            catch (Exception ex) { LastError = "冲突留档失败：" + ex.Message; }
        }

        void BumpRevs(J mineArr, J baseArr, bool isDays)
        {
            DraftRepository.BumpRevs(mineArr, baseArr, isDays);
        }

        // ---------- 待应用补丁：agent 用来改某篇稿子的某几个字段 ----------
        /// <summary>
        /// 补丁文件：{ "patches": [ { "date", "title"/"id", "rev", "set": {...}, "note" } ] }。
        /// 每条补丁的判断在 DraftRepository.ApplyPatch，这里只管读文件、逐条跑、落盘、归档。
        /// </summary>
        public J ApplyPatches()
        {
            if (!File.Exists(PatchesPath)) return null;
            var raw = File.ReadAllText(PatchesPath, Utf8);
            J root;
            try { root = J.Parse(raw); }
            catch (Exception ex)
            {
                var bad = J.Obj();
                bad.Set("at", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
                bad.Set("error", J.S("补丁文件不是合法 JSON：" + ex.Message));
                FileStore.WriteAtomicUnique(PatchResultPath, J.Write(bad), false);
                ArchivePatch(raw);
                return bad;
            }

            var applied = J.Arr();
            var rejected = J.Arr();
            var touchedDraft = false;
            var touchedStash = false;

            foreach (var p in DraftRepository.Items(root.Prop("patches")))
            {
                var outcome = DraftRepository.ApplyPatch(Days, Stash, p);
                if (!outcome.Applied) { rejected.Add(outcome.Entry); continue; }
                applied.Add(outcome.Entry);
                if (outcome.Note.Length > 0) PatchNotes[outcome.DraftId] = outcome.Note;
                if (outcome.ToStash) touchedStash = true; else touchedDraft = true;
            }

            var result = J.Obj();
            result.Set("at", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
            result.Set("applied", applied);
            result.Set("rejected", rejected);
            try
            {
                ChangeSource = "补丁应用";
                if (touchedDraft) SaveDrafts();
                if (touchedStash) SaveStash();
            }
            catch (Exception ex)
            {
                result.Set("error", J.S(ex.Message));
                LastError = "补丁应用失败：" + ex.Message;
            }
            finally { ChangeSource = "工作台保存"; }
            FileStore.WriteAtomicUnique(PatchResultPath, J.Write(result), false);
            ArchivePatch(raw);
            return result;
        }

        void ArchivePatch(string raw)
        {
            try
            {
                if (!Directory.Exists(PatchArchiveDir)) Directory.CreateDirectory(PatchArchiveDir);
                var name = "补丁-" + DateTime.Now.ToString("yyyyMMdd-HHmmss-fff") + ".json";
                FileStore.WriteAtomicUnique(Path.Combine(PatchArchiveDir, name), raw, false);
                File.Delete(PatchesPath);
            }
            catch (Exception ex) { LastError = "补丁归档失败：" + ex.Message; }
        }
    }
}
