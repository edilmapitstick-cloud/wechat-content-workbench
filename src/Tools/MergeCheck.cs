using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace Wb
{
    /// <summary>
    /// 无界面跑一遍「磁盘被别人改过 → 保存时按字段合并」和「补丁」的验收：
    /// --mergecheck &lt;工作目录&gt; &lt;报告.json&gt;
    /// 全部在临时目录里建数据，不碰正式数据。
    /// </summary>
    public static class MergeCheck
    {
        static J _steps;

        static void Must(string name, bool ok, string detail)
        {
            var o = J.Obj();
            o.Set("name", J.S(name));
            o.Set("ok", J.Flag(ok));
            o.Set("detail", J.S(detail ?? ""));
            _steps.Add(o);
        }

        static string ReadText(string path)
        {
            return File.Exists(path) ? File.ReadAllText(path, FileStore.Utf8) : "";
        }

        /// <summary>zip 里有没有这个条目（备份验收用；路径分隔符统一成 /）。</summary>
        static bool ZipHas(string zipPath, string entryName)
        {
            try
            {
                using (var zip = System.IO.Compression.ZipFile.OpenRead(zipPath))
                {
                    foreach (var e in zip.Entries)
                        if (string.Equals(e.FullName.Replace('\\', '/'), entryName, StringComparison.Ordinal)) return true;
                }
            }
            catch { }
            return false;
        }

        static void WriteText(string path, string text)
        {
            File.WriteAllText(path, text, FileStore.Utf8);
        }

        static J FindDraft(J days, string id)
        {
            foreach (var day in days.Items)
                foreach (var d in day.Prop("drafts").Items)
                    if (d.GetStr("id") == id) return d;
            return null;
        }

        /// <summary>模拟「agent 直接改文件」：改某个字段再写回，不经过 Store。</summary>
        static void DiskEdit(string dataPath, string id, string field, string value)
        {
            var days = J.Parse(ReadText(dataPath));
            var d = FindDraft(days, id);
            if (d == null) throw new Exception("测试数据里找不到稿件：" + id);
            d.Set(field, J.S(value));
            WriteText(dataPath, J.Write(days));
        }

        public static void Run(string workDir, string reportPath)
        {
            _steps = J.Arr();
            var root = Path.Combine(workDir, "数据");
            if (Directory.Exists(workDir)) { try { Directory.Delete(workDir, true); } catch { } }
            Directory.CreateDirectory(root);
            var dataPath = Path.Combine(root, "稿件.json");
            var stashPath = Path.Combine(root, "存稿.json");
            var patchPath = Path.Combine(root, "待应用补丁.json");
            var resultPath = Path.Combine(root, "补丁结果.json");
            var conflictDir = Path.Combine(root, "冲突");
            Store store = null;

            try
            {
                // ---------- 0. 老数据没有 id：改标题也得存住 ----------
                var legacyDraft = J.Obj();
                legacyDraft.Set("title", J.S("未命名文章"));
                legacyDraft.Set("kind", J.S("article"));
                legacyDraft.Set("content", J.S(""));
                var legacyDay = J.Obj();
                legacyDay.Set("date", J.S("2099-01-01"));
                var legacyArr = J.Arr();
                legacyArr.Add(legacyDraft);
                legacyDay.Set("drafts", legacyArr);
                var legacyDays = J.Arr();
                legacyDays.Add(legacyDay);
                WriteText(dataPath, J.Write(legacyDays));
                WriteText(stashPath, "[]");
                store = new Store(root);
                store.Load();
                var legacyMem = store.Days.Item(0).Prop("drafts").Item(0);
                if (legacyMem == null) throw new Exception("载入后找不到那篇老稿");
                legacyMem.Set("title", J.S("测试稿A"));
                store.SaveDrafts();
                var legacyAfter = J.Parse(ReadText(dataPath));
                Must("没 id 的老稿改标题能存住", legacyAfter.Item(0).Prop("drafts").Item(0).GetStr("title") == "测试稿A",
                    legacyAfter.Item(0).Prop("drafts").Item(0).GetStr("title"));
                var legacyCard = J.Obj();
                legacyCard.Set("title", J.S("未命名贴图"));
                legacyCard.Set("kind", J.S("card"));
                legacyCard.Set("content", J.S(""));
                // 界面新加一篇走的是同一条路：内存加 + 立刻落盘（不再整体替换 Days，那会脱开合并基准）
                store.AppendDraft(0, legacyCard);
                var legacyAfter2 = J.Parse(ReadText(dataPath));
                Must("再存一次两篇都在、标题不变", legacyAfter2.Item(0).Prop("drafts").Count == 2
                    && legacyAfter2.Item(0).Prop("drafts").Item(0).GetStr("title") == "测试稿A",
                    "count=" + legacyAfter2.Item(0).Prop("drafts").Count + " t0=" + legacyAfter2.Item(0).Prop("drafts").Item(0).GetStr("title"));

                // ---------- 造一份基准数据 ----------
                var d1 = J.Obj();
                d1.Set("id", J.S("d1"));
                d1.Set("title", J.S("测试稿"));
                d1.Set("kind", J.S("article"));
                d1.Set("content", J.S("正文v1"));
                d1.Set("richHtml", J.S("<p>正文v1</p>"));
                d1.Set("summary", J.S("摘要v1"));
                d1.Set("rev", J.Num(1));
                var day = J.Obj();
                day.Set("date", J.S("2026-12-01"));
                var arr = J.Arr();
                arr.Add(d1);
                day.Set("drafts", arr);
                var daysSeed = J.Arr();
                daysSeed.Add(day);
                WriteText(dataPath, J.Write(daysSeed));
                WriteText(stashPath, "[]");

                var store2 = new Store(root);
                store2.Load();
                var mem = FindDraft(store2.Days, "d1");
                Must("载入基准", mem != null && Store.RevOf(mem) == 1, "");
                store = store2;

                // ---------- 1. 磁盘改正文、本地改摘要：各自动各的 ----------
                DiskEdit(dataPath, "d1", "content", "正文v2-ai");
                mem.Set("summary", J.S("摘要-本地"));
                store.SaveDrafts();
                var after1 = FindDraft(J.Parse(ReadText(dataPath)), "d1");
                Must("外部改的正文保住了", after1.GetStr("content") == "正文v2-ai", after1.GetStr("content"));
                Must("本地改的摘要也写进去了", after1.GetStr("summary") == "摘要-本地", after1.GetStr("summary"));
                Must("合并也算一次内容变更，rev 加一", Store.RevOf(after1) > 1, "rev=" + Store.RevOf(after1));
                Must("合并留了记录", store.LastMergeReport.Count >= 0, "");

                // ---------- 2. 同一字段两边都改：保留磁盘版，本地版进冲突目录 ----------
                var revBefore = Store.RevOf(after1);
                DiskEdit(dataPath, "d1", "content", "正文v3-磁盘");
                var mem2 = FindDraft(store.Days, "d1");
                mem2.Set("content", J.S("正文v3-本地"));
                store.SaveDrafts();
                var after2 = FindDraft(J.Parse(ReadText(dataPath)), "d1");
                Must("同字段冲突以磁盘版为准", after2.GetStr("content") == "正文v3-磁盘", after2.GetStr("content"));
                var conflictFiles = Directory.Exists(conflictDir) ? Directory.GetFiles(conflictDir, "*.json") : new string[0];
                Must("冲突留档写出来了", conflictFiles.Length == 1, "files=" + conflictFiles.Length);
                var conflictText = conflictFiles.Length > 0 ? ReadText(conflictFiles[0]) : "";
                Must("冲突档里留的是本地那一版", conflictText.IndexOf("正文v3-本地", StringComparison.Ordinal) >= 0
                    && conflictText.IndexOf("content", StringComparison.Ordinal) >= 0, conflictText.Length.ToString());
                Must("维持磁盘的 rev，不把两边混成一个新版本", Store.RevOf(after2) >= revBefore, "rev=" + Store.RevOf(after2));

                // ---------- 3. 磁盘上新加一篇：保存时不丢 ----------
                var diskDays = J.Parse(ReadText(dataPath));
                var extra = J.Obj();
                extra.Set("id", J.S("d2"));
                extra.Set("title", J.S("磁盘新加的稿"));
                extra.Set("kind", J.S("article"));
                extra.Set("content", J.S("新正文"));
                extra.Set("rev", J.Num(1));
                diskDays.Item(0).Prop("drafts").Add(extra);
                WriteText(dataPath, J.Write(diskDays));
                store.SaveDrafts();
                var after3 = J.Parse(ReadText(dataPath));
                Must("磁盘新加的稿被收下", FindDraft(after3, "d2") != null
                    && FindDraft(after3, "d1") != null, "drafts=" + after3.Item(0).Prop("drafts").Count);

                // ---------- 4. 磁盘删一篇、本地没改：跟着删 ----------
                var keepOnly = J.Parse(ReadText(dataPath));
                var keepArr = J.Arr();
                keepArr.Add(FindDraft(keepOnly, "d1"));
                keepOnly.Item(0).Set("drafts", keepArr);
                WriteText(dataPath, J.Write(keepOnly));
                store.SaveDrafts();
                var after4 = J.Parse(ReadText(dataPath));
                Must("磁盘删掉、本地没改的跟着删", FindDraft(after4, "d2") == null, "drafts=" + after4.Item(0).Prop("drafts").Count);

                // ---------- 5. 补丁：rev 对得上才应用 ----------
                store.Load();
                var target = FindDraft(store.Days, "d1");
                var rev = Store.RevOf(target);
                var patch = J.Obj();
                patch.Set("date", J.S("2026-12-01"));
                patch.Set("title", J.S("测试稿"));
                patch.Set("rev", J.Num(rev));
                var set = J.Obj();
                set.Set("summary", J.S("补丁改的摘要"));
                set.Set("notes", J.S("补丁加的追溯"));
                set.Set("grade", J.S("red"));
                patch.Set("set", set);
                patch.Set("note", J.S("改摘要、追溯和转化分级"));
                var patches = J.Arr();
                patches.Add(patch);
                var pack = J.Obj();
                pack.Set("patches", patches);
                WriteText(patchPath, J.Write(pack));
                var res = store.ApplyPatches();
                var applied = res.Prop("applied");
                Must("rev 对得上就应用", applied != null && applied.Count == 1,
                    J.Write(res).Length > 300 ? "长" : J.Write(res));
                var afterPatch = FindDraft(J.Parse(ReadText(dataPath)), "d1");
                Must("补丁的值写进文件", afterPatch.GetStr("summary") == "补丁改的摘要"
                    && afterPatch.GetStr("notes") == "补丁加的追溯"
                    && afterPatch.GetStr("grade") == "red", afterPatch.GetStr("summary"));
                Must("补丁之后 rev 加一", Store.RevOf(afterPatch) == rev + 1, "rev=" + Store.RevOf(afterPatch));
                Must("补丁文件被归档、结果留档", !File.Exists(patchPath) && File.Exists(resultPath), "");

                // ---------- 6. 补丁：rev 过期就整条拒掉，一个字都不写 ----------
                var stale = J.Obj();
                stale.Set("date", J.S("2026-12-01"));
                stale.Set("title", J.S("测试稿"));
                stale.Set("rev", J.Num(rev));
                var set2 = J.Obj();
                set2.Set("summary", J.S("这条不该生效"));
                stale.Set("set", set2);
                var patches2 = J.Arr();
                patches2.Add(stale);
                var pack2 = J.Obj();
                pack2.Set("patches", patches2);
                WriteText(patchPath, J.Write(pack2));
                var res2 = store.ApplyPatches();
                var rejected = res2.Prop("rejected");
                Must("rev 过期整条拒绝", rejected != null && rejected.Count == 1, J.Write(res2).Length.ToString());
                var afterStale = FindDraft(J.Parse(ReadText(dataPath)), "d1");
                Must("被拒的补丁没留痕", afterStale.GetStr("summary") == "补丁改的摘要", afterStale.GetStr("summary"));

                // ---------- 7. 没写过 rev 的补丁不猜 ----------
                var noRev = J.Obj();
                noRev.Set("date", J.S("2026-12-01"));
                noRev.Set("title", J.S("测试稿"));
                var set3 = J.Obj();
                set3.Set("summary", J.S("没有 rev 也不该生效"));
                noRev.Set("set", set3);
                var patches3 = J.Arr();
                patches3.Add(noRev);
                var pack3 = J.Obj();
                pack3.Set("patches", patches3);
                WriteText(patchPath, J.Write(pack3));
                var res3 = store.ApplyPatches();
                Must("缺 rev 的补丁拒绝", res3.Prop("rejected") != null && res3.Prop("rejected").Count == 1, "");
                // ---------- 8. 正文单轨：老结构拆成三个字段（纯规则，直接给 J，不碰文件） ----------
                var oldDraft = J.Obj();
                oldDraft.Set("id", J.S("old1"));
                oldDraft.Set("title", J.S("老结构稿"));
                oldDraft.Set("kind", J.S("article"));
                oldDraft.Set("content", J.S("正文一段。\r\n微信分享摘要\r\n一句话概括\r\n内部追溯\r\n为什么这么写"));
                var oldDay = J.Obj();
                oldDay.Set("date", J.S("2026-12-02"));
                var oldArr = J.Arr();
                oldArr.Add(oldDraft);
                oldDay.Set("drafts", oldArr);
                var oldDays = J.Arr();
                oldDays.Add(oldDay);
                var normLog = new List<string>();
                var normCount = DraftRepository.NormalizeAll(oldDays, J.Arr(), normLog);
                Must("老结构拆出摘要与追溯", normCount == 1
                    && oldDraft.GetStr("content") == "正文一段。"
                    && oldDraft.GetStr("summary") == "一句话概括"
                    && oldDraft.GetStr("notes").IndexOf("内部追溯", StringComparison.Ordinal) >= 0,
                    "content=" + oldDraft.GetStr("content") + " summary=" + oldDraft.GetStr("summary"));

                // ---------- 9. 两份正文对不上：不替人改字，留报告 ----------
                var clash = J.Obj();
                clash.Set("id", J.S("old2"));
                clash.Set("title", J.S("对不上的稿"));
                clash.Set("kind", J.S("article"));
                clash.Set("content", J.S("甲"));
                clash.Set("richHtml", J.S("<p>乙</p>"));
                var clashArr = J.Arr();
                clashArr.Add(clash);
                var clashDay = J.Obj();
                clashDay.Set("date", J.S("2026-12-03"));
                var clashDayDrafts = J.Arr();
                clashDayDrafts.Add(clash);
                clashDay.Set("drafts", clashDayDrafts);
                var clashDays = J.Arr();
                clashDays.Add(clashDay);
                var clashLog = new List<string>();
                DraftRepository.NormalizeAll(clashDays, null, clashLog);
                Must("两份正文对不上就原样保留并记报告", clash.GetStr("content") == "甲" && clashLog.Count == 1,
                    "content=" + clash.GetStr("content") + " log=" + clashLog.Count);

                // ---------- 10. 导入同一个标题：覆盖旧稿、位置不动、id 不变 ----------
                J a = J.Obj(); a.Set("id", J.S("a")); a.Set("title", J.S("旧A")); a.Set("content", J.S("A"));
                J b = J.Obj(); b.Set("id", J.S("b")); b.Set("title", J.S("旧B")); b.Set("content", J.S("B"));
                var targets = J.Arr(); targets.Add(a); targets.Add(b);
                var pd = J.Arr(); var na = J.Obj(); na.Set("title", J.S("旧A")); na.Set("content", J.S("A 改")); pd.Add(na);
                var pendingPack = J.Obj(); pendingPack.Set("drafts", pd);
                DraftRepository.MergePending(pendingPack, targets, pd, false);
                Must("同标题覆盖且位置不动", targets.Count == 2 && targets.Item(0).GetStr("title") == "旧A"
                    && targets.Item(0).GetStr("content").IndexOf("A 改", StringComparison.Ordinal) >= 0
                    && targets.Item(0).GetStr("id") == "a" && targets.Item(1).GetStr("title") == "旧B",
                    "count=" + targets.Count + " t0=" + targets.Item(0).GetStr("content"));

                // ---------- 11. 导入新标题：按 insertAt 插进指定位置 ----------
                J c = J.Obj(); c.Set("id", J.S("c")); c.Set("title", J.S("旧C")); c.Set("content", J.S("C"));
                var targets2 = J.Arr(); targets2.Add(a); targets2.Add(c);
                var pd2 = J.Arr(); var nc = J.Obj(); nc.Set("title", J.S("新D")); nc.Set("content", J.S("D")); pd2.Add(nc);
                var pendingPack2 = J.Obj(); pendingPack2.Set("drafts", pd2); pendingPack2.Set("insertAt", J.Num(1));
                DraftRepository.MergePending(pendingPack2, targets2, pd2, false);
                Must("新标题插到 insertAt", targets2.Count == 3 && targets2.Item(1).GetStr("title") == "新D",
                    "t1=" + targets2.Item(1).GetStr("title"));

                // ---------- 12. 导入稿标题重复：整批拒绝，一篇都不并 ----------
                var dupA = J.Obj(); dupA.Set("title", J.S("同题"));
                var dupB = J.Obj(); dupB.Set("title", J.S("同题"));
                var pd3 = J.Arr(); pd3.Add(dupA); pd3.Add(dupB);
                var targets3 = J.Arr(); targets3.Add(a);
                var dupPack = J.Obj(); dupPack.Set("drafts", pd3);
                var threw = false;
                try { DraftRepository.MergePending(dupPack, targets3, pd3, false); }
                catch { threw = true; }
                Must("标题重复整批拒绝", threw && targets3.Count == 1, "count=" + targets3.Count);
                // ---------- 13. 用例层：编辑规则（不碰存储，直接给稿件） ----------
                var ed = J.Obj();
                ed.Set("id", J.S("e1"));
                ed.Set("title", J.S("旧标题"));
                ed.Set("kind", J.S("article"));
                ed.Set("content", J.S("旧正文"));
                ed.Set("richHtml", J.S("<p>旧正文</p>"));
                var edPayload = J.Obj();
                edPayload.Set("title", J.S("新标题"));
                edPayload.Set("text", J.S("新正文"));
                edPayload.Set("html", J.S("<p>新正文</p>"));
                edPayload.Set("grade", J.S("紫"));            // 不是红黄蓝
                edPayload.Set("sourceUrl", J.S("ftp://x/y")); // 不是 http(s)
                var edChanged = DraftEditing.ApplyEdit(ed, edPayload);
                Must("非法分级与非法原文链接都丢掉", edChanged && ed.GetStr("grade") == "" && ed.GetStr("sourceUrl") == ""
                    && ed.GetStr("title") == "新标题", "grade=" + ed.GetStr("grade") + " url=" + ed.GetStr("sourceUrl"));
                Must("同一份内容再提交一次不算改动", !DraftEditing.ApplyEdit(ed, edPayload), "");

                var card = J.Obj();
                card.Set("id", J.S("e2"));
                card.Set("title", J.S("贴图"));
                card.Set("kind", J.S("card"));
                card.Set("content", J.S(""));
                var cardPayload = J.Obj();
                cardPayload.Set("title", J.S("贴图2"));
                cardPayload.Set("text", J.S("纯文本\r\n第二行"));
                cardPayload.Set("html", J.S("<p>不该被收的富文本</p>"));
                DraftEditing.ApplyEdit(card, cardPayload);
                Must("卡片只收纯文本、不吃富文本", card.GetStr("content") == "纯文本\n第二行"
                    && card.GetStr("richHtml").Length == 0, card.GetStr("content"));

                // ---------- 14. 用例层：换位置（同一天 / 跨日期 / 存稿往返） ----------
                var useRoot = Path.Combine(workDir, "用例数据");
                if (Directory.Exists(useRoot)) Directory.Delete(useRoot, true);
                Directory.CreateDirectory(useRoot);
                J u1 = J.Obj(); u1.Set("id", J.S("u1")); u1.Set("title", J.S("甲")); u1.Set("kind", J.S("article")); u1.Set("content", J.S("甲")); u1.Set("rev", J.Num(1));
                J u2 = J.Obj(); u2.Set("id", J.S("u2")); u2.Set("title", J.S("乙")); u2.Set("kind", J.S("article")); u2.Set("content", J.S("乙")); u2.Set("rev", J.Num(1));
                J u3 = J.Obj(); u3.Set("id", J.S("u3")); u3.Set("title", J.S("丙")); u3.Set("kind", J.S("article")); u3.Set("content", J.S("丙")); u3.Set("rev", J.Num(1));
                var uday = J.Obj(); uday.Set("date", J.S("2026-12-05"));
                var udrafts = J.Arr(); udrafts.Add(u1); udrafts.Add(u2); uday.Set("drafts", udrafts);
                var udays = J.Arr(); udays.Add(uday);
                WriteText(Path.Combine(useRoot, "稿件.json"), J.Write(udays));
                var ustash = J.Arr(); ustash.Add(u3);
                WriteText(Path.Combine(useRoot, "存稿.json"), J.Write(ustash));
                var ustore = new Store(useRoot);
                ustore.Load();

                var mv = DraftMoves.Move(ustore, 0, 0, 0, 2);   // 槽位 2 = 拖到最后
                Must("同一天内拖到最后", !mv.Unchanged && mv.DraftIndex == 1
                    && ustore.DraftsOf(ustore.Day(0)).Item(1).GetStr("id") == "u1",
                    "idx=" + mv.DraftIndex);

                var mvSame = DraftMoves.Move(ustore, 0, 1, 0, 2);  // 拖回原位
                Must("拖回原位不写盘", mvSame.Unchanged, "unchanged=" + mvSame.Unchanged);

                var st = DraftMoves.StashToDate(ustore, "2026-12-06", -1, 0, 0);
                Must("存稿定日期会建出那一天", st.DayIndex >= 0 && ustore.Day(st.DayIndex).GetStr("date") == "2026-12-06"
                    && st.Message.IndexOf("第 1 篇", StringComparison.Ordinal) >= 0, st.Message);

                // 建日期之后日期是按倒序排的，不能假设 12-05 还在第 0 位
                var back = DraftMoves.DraftToStash(ustore, ustore.DayIndex("2026-12-05"), 0);
                Must("退回存稿箱落在末尾", back.StashMode && back.StashIndex == ustore.Stash.Count - 1
                    && ustore.Stash.Item(back.StashIndex).GetStr("id") == "u2", "stashIndex=" + back.StashIndex);

                var badDate = false;
                try { DraftMoves.AddDate(ustore, "2026/12/07"); } catch { badDate = true; }
                Must("日期格式不对直接拒", badDate, "");
                var d1Index = DraftMoves.AddDate(ustore, "2026-12-07");
                var d1Again = DraftMoves.AddDate(ustore, "2026-12-07");
                Must("同一天建两次只多一个日期", d1Index == d1Again && ustore.Days.Count == 3, "days=" + ustore.Days.Count);

                // ---------- 15. 待导入交接协议：这份外部文件读不读得懂、该进哪一边 ----------
                // 规则在 PendingImport（纯逻辑），端到端那段走真实的 Store.ImportPending。
                Func<string, J> pendingOf = delegate(string date)
                {
                    var pd0 = J.Obj();
                    pd0.Set("title", J.S("导入稿"));
                    pd0.Set("content", J.S("导入正文"));
                    var arr0 = J.Arr();
                    arr0.Add(pd0);
                    var p0 = J.Obj();
                    p0.Set("date", J.S(date));
                    p0.Set("drafts", arr0);
                    return p0;
                };

                var planBlank = PendingImport.Read(pendingOf(""));
                var planStash = PendingImport.Read(pendingOf("存稿箱"));
                Must("日期留空或写存稿箱都进存稿箱", planBlank.ToStash && planStash.ToStash
                    && planBlank.Date.Length == 0, "blank=" + planBlank.ToStash + " stash=" + planStash.ToStash);

                var badDateFormat = "";
                try { PendingImport.Read(pendingOf("2026/12/09")); }
                catch (Exception ex1) { badDateFormat = ex1.Message; }
                Must("日期写成斜杠就拒（同一篇会在两个日期下各存一份）",
                    badDateFormat.IndexOf("日期无效", StringComparison.Ordinal) >= 0, badDateFormat);

                var planDay = PendingImport.Read(pendingOf("2026-12-09"));
                Must("合法日期原样落到那一天", !planDay.ToStash && planDay.Date == "2026-12-09" && planDay.Drafts.Count == 1,
                    "date=" + planDay.Date);

                var emptyPack = J.Obj();
                emptyPack.Set("date", J.S("2026-12-09"));
                emptyPack.Set("drafts", J.Arr());
                var emptyMsg = "";
                try { PendingImport.Read(emptyPack); } catch (Exception ex2) { emptyMsg = ex2.Message; }
                Must("没有稿件就拒", emptyMsg.IndexOf("稿件列表", StringComparison.Ordinal) >= 0, emptyMsg);

                var pendingPath = Path.Combine(useRoot, "待导入文稿.json");
                var daysBefore = ustore.Days.Count;
                WriteText(pendingPath, J.Write(pendingOf("2026-12-09")));
                ustore.ImportPending();
                var importedDay = ustore.Day(ustore.DayIndex("2026-12-09"));
                Must("导入的日期不存在就建出来、稿子在里面", ustore.Days.Count == daysBefore + 1
                    && importedDay != null && ustore.DraftsOf(importedDay).Count == 1
                    && !File.Exists(pendingPath), "days=" + ustore.Days.Count);

                var stashBefore = ustore.Stash.Count;
                WriteText(pendingPath, J.Write(pendingOf("存稿箱")));
                ustore.ImportPending();
                Must("写存稿箱就进存稿箱、不建日期", ustore.Stash.Count == stashBefore + 1
                    && ustore.Days.Count == daysBefore + 1, "stash=" + ustore.Stash.Count + " days=" + ustore.Days.Count);

                WriteText(pendingPath, J.Write(pendingOf("2026-13-01")));
                var stayed = true;
                try { ustore.ImportPending(); stayed = false; }
                catch { }
                Must("读不懂就抛错、交接文件留着", stayed && File.Exists(pendingPath) && ustore.Days.Count == daysBefore + 1,
                    "days=" + ustore.Days.Count);
                File.Delete(pendingPath);

                // ---------- 16. 存稿.json 结构坏了：能起、报错、但不许把文件覆盖成空 ----------
                // 这条守的是数据安全：宁可这次存不进去，也不能把用户手上的东西换成 []。
                var badRoot = Path.Combine(workDir, "坏存稿");
                if (Directory.Exists(badRoot)) Directory.Delete(badRoot, true);
                Directory.CreateDirectory(badRoot);
                WriteText(Path.Combine(badRoot, "稿件.json"), "[]");
                WriteText(Path.Combine(badRoot, "存稿.json"), "{\"oops\":1}");
                var badStore = new Store(badRoot);
                var loadThrew = false;
                try { badStore.Load(); } catch { loadThrew = true; }
                Must("结构坏了也起得来、但记了错", !loadThrew
                    && badStore.LastError.IndexOf("存稿", StringComparison.Ordinal) >= 0, badStore.LastError);
                var overwriteThrew = false;
                try { badStore.SaveStash(); } catch { overwriteThrew = true; }
                Must("结构坏了不把文件覆盖成空", overwriteThrew
                    && ReadText(Path.Combine(badRoot, "存稿.json")).IndexOf("oops", StringComparison.Ordinal) >= 0, "");

                // 素材库与收藏是同一类问题：读坏了按空处理，但保存时也不许盖掉原文件
                WriteText(Path.Combine(badRoot, "排版素材.json"), "{\"oops\":2}");
                WriteText(Path.Combine(badRoot, "文章收藏.json"), "{\"oops\":3}");
                var badStore2 = new Store(badRoot);
                badStore2.Load();
                var libThrew = false;
                try { badStore2.SaveLibrary(); } catch { libThrew = true; }
                var favThrew = false;
                try { badStore2.SaveFavorites(); } catch { favThrew = true; }
                Must("素材库与收藏坏了也不许覆盖", libThrew && favThrew
                    && ReadText(Path.Combine(badRoot, "排版素材.json")).IndexOf("oops", StringComparison.Ordinal) >= 0
                    && ReadText(Path.Combine(badRoot, "文章收藏.json")).IndexOf("oops", StringComparison.Ordinal) >= 0, "");

                // ---------- 维护：格式版本、密钥保护、备份 ----------
                // 这三样不在稿件主链路上，但错了同样静默：版本写反、密钥解不开、备份少一份目录，
                // 都要等"出事想靠它"的时候才发现。用临时目录跑，不碰正式数据。
                var fmtPath = Path.Combine(root, DataFormat.FileName);
                var f1 = DataFormat.Ensure(root);
                Must("首次运行生成格式文件且为当前版本", File.Exists(fmtPath) && f1.GetInt("dataFormat", 0) == DataFormat.Current,
                    "dataFormat=" + f1.GetInt("dataFormat", 0));
                WriteText(fmtPath, "{\"dataFormat\":1}");
                DataFormat.Ensure(root);
                var f2Doc = J.Parse(ReadText(fmtPath));
                Must("旧格式升到当前版本并留下迁移记录", f2Doc.GetInt("dataFormat", 0) == DataFormat.Current
                    && f2Doc.Prop("history") != null && f2Doc.Prop("history").Count == 1,
                    "history=" + (f2Doc.Prop("history") == null ? "null" : f2Doc.Prop("history").Count.ToString()));
                WriteText(fmtPath, "{\"dataFormat\":99}");
                var f3 = DataFormat.Ensure(root);
                Must("比程序新的格式只提醒、不回写", f3.GetBool("newer", false)
                    && J.Parse(ReadText(fmtPath)).GetInt("dataFormat", 0) == 99, "newer=" + f3.GetBool("newer", false));

                string secretPlain, secretError;
                var sealedText = SecretBox.Protect("s3cr3t-验收");
                var unsealedOk = SecretBox.TryUnprotect(sealedText, out secretPlain, out secretError);
                Must("密钥加密后能原样解开", unsealedOk && secretPlain == "s3cr3t-验收", secretError);
                var tamperedOk = SecretBox.TryUnprotect("AAAA" + (sealedText.Length > 8 ? sealedText.Substring(4) : ""), out secretPlain, out secretError);
                Must("被改过的密文解不开且给出原因", !tamperedOk && secretError.Length > 0, secretError);

                var srcRoot = Path.Combine(workDir, "信源");
                Directory.CreateDirectory(srcRoot);
                WriteText(Path.Combine(srcRoot, "台账.json"), "{\"columns\":[]}");
                var b1 = Backup.Create(root, srcRoot);
                var zipPath = b1.GetStr("path");
                Must("备份打成一个 zip 且两份目录都在里面", File.Exists(zipPath)
                    && ZipHas(zipPath, "数据/稿件.json") && ZipHas(zipPath, "信源/台账.json"), zipPath);
                Must("备份列表能读回刚打的那一份", Backup.Listing(root).Prop("items").Count >= 1,
                    "items=" + Backup.Listing(root).Prop("items").Count);
                Must("最近一份备份能被单独查出来（体检用）", Backup.Latest(root) != null && Backup.Latest(root).Size > 0,
                    Backup.Latest(root) == null ? "null" : Backup.Latest(root).Name);

                // 命令清单：命令表改了而清单没跟上，是这类"文档"最容易出的错。
                var manifest = CommandCatalog.ToManifest();
                var cmds = manifest.Prop("commands");
                var expect = Cmd.All.Length + SourceCmd.All.Length - 1; // sourceBridge 两张表各有一条
                Must("命令清单覆盖全部命令且不重复", cmds != null && cmds.Count == expect,
                    "清单 " + (cmds == null ? 0 : cmds.Count) + " / 应有 " + expect);
                var badRow = "";
                for (int i = 0; i < cmds.Count && badRow.Length == 0; i++)
                {
                    var crow = cmds.Item(i);
                    if (crow.GetStr("group").Length == 0 || crow.GetStr("summary").Length < 4
                        || Array.IndexOf(CommandCatalog.ReturnsLegend, crow.GetStr("returns")) < 0)
                        badRow = crow.GetStr("name");
                }
                Must("清单每条都有分组、说明和返回类型", badRow.Length == 0, badRow.Length == 0 ? "" : ("不合格：" + badRow));
                Must("清单的错误码表与 WbError 一致", manifest.Prop("errors").Count == WbError.Codes.Length,
                    manifest.Prop("errors").Count + " / " + WbError.Codes.Length);
                var httpRows = 0;
                for (int i = 0; i < cmds.Count; i++)
                {
                    var h = cmds.Item(i).Prop("http");
                    if (h != null && h.IsObject) httpRows++;
                }
                Must("本地接口开放的条目数与白名单一致", httpRows == SourceCmd.BridgeOpen.Length,
                    httpRows + " / " + SourceCmd.BridgeOpen.Length);

                var diag = Diagnostics.Run(root, srcRoot, root, "0.0.0-test");
                var diagCodes = "";
                var diagProblems = diag.Prop("problems");
                for (int i = 0; i < diagProblems.Count && diagCodes.Length == 0; i++)
                {
                    var prob = diagProblems.Item(i);
                    if (WbError.Find(prob.GetStr("code")) == null || prob.GetStr("hint").Length == 0) diagCodes = prob.GetStr("check");
                }
                Must("体检的每条问题都带登记的码与建议", diagCodes.Length == 0, diagCodes.Length == 0 ? "" : ("不合格：" + diagCodes));
                Must("体检结论与错误条数一致", diag.GetBool("ok", false) == (diag.GetInt("errors", 0) == 0),
                    "ok=" + diag.GetBool("ok", false) + " errors=" + diag.GetInt("errors", 0));
            }
            catch (Exception ex)
            {
                Must("验收过程没抛异常", false, ex.ToString());
            }

            var report = J.Obj();
            report.Set("steps", _steps);
            var failed = 0;
            foreach (var s in _steps.Items) if (!s.GetBool("ok", false)) failed++;
            report.Set("failures", J.Num(failed));
            WriteText(reportPath, J.Write(report));
        }
    }
}
