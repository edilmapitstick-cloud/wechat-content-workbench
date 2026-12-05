using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace Wb
{
    /// <summary>稿件.json / 排版素材.json / 待导入文稿.json 的读写规则（含外部改动检查与 .bak 备份）。</summary>
    public partial class Store
    {
        public static readonly Encoding Utf8 = FileStore.Utf8;

        public readonly string Root;
        public readonly string DataPath;
        public readonly string PendingPath;
        public readonly string LibraryPath;
        public readonly string FavoritesPath;
        public readonly string StashPath;
        /// <summary>稿件历史版本：每次落盘前按时间间隔留一份快照，改坏了能翻回上一版。</summary>
        public readonly string HistoryDir;
        DateTime lastSnapshotAt = DateTime.MinValue;
        const int HistoryKeep = 120;
        const int HistoryMinutes = 3;

        public J Days { get; private set; }
        public string Version = "";
        public J Library { get; private set; }
        public J Favorites { get; private set; }
        /// <summary>存稿箱：没有定发布日期的稿件，不占任何日期。</summary>
        public J Stash { get; private set; }
        public string StashVersion = "";
        public string LastError = "";
        // 结构损坏的文件不许被覆盖：读进来时按空处理是为了让程序起得来，
        // 但「起得来」不等于「可以把它写成空」——那等于把用户手上的东西删掉。
        // 三个加载器都可能遇到被手改坏、编码写坏、写到一半断电的文件，所以各留一个标记。
        bool stashCorrupt;
        bool libraryCorrupt;
        bool favoritesCorrupt;
        /// <summary>这次落盘是谁改的：工作台保存 / 补丁应用 / 导入稿件 / 图片迁移 / 字段迁移。写进改动记录。</summary>
        public string ChangeSource = "工作台保存";
        /// <summary>agent 写补丁时给每篇的说明（key = 稿件 id），一并记进改动记录。</summary>
        public readonly Dictionary<string, string> PatchNotes = new Dictionary<string, string>();

        public Store(string root)
        {
            Root = root;
            DataPath = Path.Combine(root, "稿件.json");
            PendingPath = Path.Combine(root, "待导入文稿.json");
            LibraryPath = Path.Combine(root, "排版素材.json");
            FavoritesPath = Path.Combine(root, "文章收藏.json");
            StashPath = Path.Combine(root, "存稿.json");
            HistoryDir = Path.Combine(root, "历史版本");
            InitMergePaths();
        }

        public void Load()
        {
            if (!File.Exists(DataPath))
            {
                // 首次运行没有稿件库：写一个空数组，别让程序起不来
                var dir = Path.GetDirectoryName(DataPath);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                File.WriteAllText(DataPath, "[]", Utf8);
            }
            var raw = File.ReadAllText(DataPath, Utf8);
            Days = J.Parse(raw);
            if (!Days.IsArray) throw new Exception("稿件.json 结构异常：顶层应为日期数组。");
            DraftRepository.EnsureIds(Days);
            Version = raw;
            draftBase = DraftRepository.Clone(Days);
            LoadStash();
            LoadLibrary();
            LoadFavorites();
        }

        public void ReloadDrafts()
        {
            var raw = File.ReadAllText(DataPath, Utf8);
            Days = J.Parse(raw);
            if (!Days.IsArray) throw new Exception("稿件.json 结构异常：顶层应为日期数组。");
            DraftRepository.EnsureIds(Days);
            Version = raw;
            draftBase = DraftRepository.Clone(Days);
            LoadStash();
        }

        public void LoadStash()
        {
            if (File.Exists(StashPath))
            {
                var raw = File.ReadAllText(StashPath, Utf8);
                Stash = J.Parse(raw);
                StashVersion = raw;
            }
            else
            {
                Stash = J.Arr();
                StashVersion = "";
            }
            if (!Stash.IsArray)
            {
                Stash = J.Arr();
                // 版本号必须清空：否则下一次保存会认为「盘上这份就是我写的」，绕过合并直接覆盖，
                // 把一个结构损坏（但还能人工抢救）的文件换成空数组。
                StashVersion = "";
                stashCorrupt = true;
                LastError = "存稿.json 结构异常，已按空存稿处理；为保住原文件，这次不再写入存稿。";
            }
            else stashCorrupt = false;
            DraftRepository.EnsureIdsFlat(Stash);
            stashBase = DraftRepository.Clone(Stash);
        }

        /// <summary>存稿落盘：磁盘被别人改过就先按字段合并，不再直接抛「外部改动」卡住。</summary>
        public void SaveStash()
        {
            if (stashCorrupt)
                throw new Exception("存稿.json 结构异常，已停止写入以保住原文件。请把它修好或改名，再重新打开工作台。");
            var current = File.Exists(StashPath) ? File.ReadAllText(StashPath, Utf8) : "";
            if (!string.Equals(current, StashVersion, StringComparison.Ordinal))
            {
                var disk = current.Length == 0 ? J.Arr() : J.Parse(current);
                if (!disk.IsArray) throw new Exception("存稿.json 结构异常：顶层应为稿件数组。");
                Stash = MergeWithDisk(Stash, stashBase, disk, false);
                stashBase = DraftRepository.Clone(disk);
            }
            DraftRepository.BumpRevs(Stash, stashBase, false);
            var next = J.Write(Stash);
            if (string.Equals(next, current, StringComparison.Ordinal))
            {
                StashVersion = current;
                stashBase = DraftRepository.Clone(Stash);
                return;
            }
            FileStore.WriteAtomic(StashPath, next);
            StashVersion = FileStore.ReadText(StashPath);
            var beforeForLog = stashBase;
            stashBase = DraftRepository.Clone(Stash);
            LastWriteAt = DateTime.Now;
            TrySnapshot("存稿", StashVersion);
            ArchiveReleasedImages(beforeForLog, false);
            try { ChangeLog.Record(Root, beforeForLog, Stash, false, ChangeSource, PatchNotes); }
            catch (Exception ex) { LastError = "改动记录写入失败：" + ex.Message; }
        }

        /// <summary>
        /// 历史版本：按 3 分钟一次的节奏，把刚写好的整份数据留一份到 数据\历史版本\。
        /// 写失败只记 LastError，不影响正常保存。
        /// </summary>
        void TrySnapshot(string kind, string text)
        {
            var now = DateTime.Now;
            if (now - lastSnapshotAt < TimeSpan.FromMinutes(HistoryMinutes)) return;
            lastSnapshotAt = now;
            try
            {
                if (!Directory.Exists(HistoryDir)) Directory.CreateDirectory(HistoryDir);
                var path = Path.Combine(HistoryDir, kind + "-" + now.ToString("yyyyMMdd-HHmmss") + ".json");
                File.WriteAllText(path, text, Utf8);
                var files = new List<string>(Directory.GetFiles(HistoryDir, kind + "-*.json"));
                files.Sort(StringComparer.Ordinal);
                for (int i = 0; i < files.Count - HistoryKeep; i++)
                {
                    try { File.Delete(files[i]); } catch { }
                }
            }
            catch (Exception ex)
            {
                LastError = "历史版本写入失败：" + ex.Message;
            }
        }

        public J StashItem(int index)
        {
            if (Stash == null || index < 0 || index >= Stash.Count) return null;
            return Stash.Item(index);
        }

        public void LoadLibrary()
        {
            Library = File.Exists(LibraryPath) ? J.Parse(File.ReadAllText(LibraryPath, Utf8)) : J.Arr();
            if (!Library.IsArray)
            {
                Library = J.Arr();
                libraryCorrupt = true;
                LastError = "排版素材.json 结构异常，已按空库处理；为保住原文件，这次不再写入素材库。";
            }
            else libraryCorrupt = false;
        }

        public void SaveDrafts()
        {
            var current = File.Exists(DataPath) ? File.ReadAllText(DataPath, Utf8) : "";
            if (!string.Equals(current, Version, StringComparison.Ordinal))
            {
                var disk = J.Parse(current);
                if (!disk.IsArray) throw new Exception("稿件.json 结构异常：顶层应为日期数组。");
                Days = MergeWithDisk(Days, draftBase, disk, true);
                draftBase = DraftRepository.Clone(disk);
            }
            DraftRepository.BumpRevs(Days, draftBase, true);
            var next = J.Write(Days);
            // 内容没变就不重写：整份 500KB 的落盘只发生在真有改动时
            if (string.Equals(next, current, StringComparison.Ordinal))
            {
                Version = current;
                draftBase = DraftRepository.Clone(Days);
                return;
            }
            FileStore.WriteAtomic(DataPath, next);
            Version = FileStore.ReadText(DataPath);
            var beforeForLog = draftBase;
            draftBase = DraftRepository.Clone(Days);
            LastWriteAt = DateTime.Now;
            TrySnapshot("稿件", Version);
            ArchiveReleasedImages(beforeForLog, true);
            try { ChangeLog.Record(Root, beforeForLog, Days, true, ChangeSource, PatchNotes); }
            catch (Exception ex) { LastError = "改动记录写入失败：" + ex.Message; }
        }

        // 保存生效后，才归档从稿件库或存稿箱解除引用的封面和贴图。
        void ArchiveReleasedImages(J previous, bool dated)
        {
            if (previous == null) return;
            try
            {
                var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var entry in previous.Items)
                {
                    var drafts = dated ? entry.Prop("drafts") : null;
                    if (dated && (drafts == null || !drafts.IsArray)) continue;
                    IEnumerable<J> entries = dated ? (IEnumerable<J>)drafts.Items : new[] { entry };
                    foreach (var draft in entries)
                    {
                        paths.Add(draft.GetStr("cover"));
                        var gallery = draft.Prop("images");
                        if (gallery == null || !gallery.IsArray) continue;
                        foreach (var image in gallery.Items) paths.Add(image.Text);
                    }
                }
                paths.Remove("");
                if (paths.Count == 0) return;

                var active = new StringBuilder();
                foreach (var file in new[] { DataPath, StashPath, LibraryPath, FavoritesPath, PendingPath, PatchesPath })
                    if (File.Exists(file)) active.AppendLine(File.ReadAllText(file, Utf8));
                var references = active.ToString();
                var images = Path.GetFullPath(Path.Combine(Root, "图片")) + Path.DirectorySeparatorChar;
                var archive = Path.Combine(Root, "图片-旧图");
                var cover = Path.Combine(images, ImageNames.CoverFolder) + Path.DirectorySeparatorChar;
                var galleryRoot = Path.Combine(images, ImageNames.GalleryFolder) + Path.DirectorySeparatorChar;
                foreach (var rel in paths)
                {
                    if (rel.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
                        || rel.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) continue;
                    var full = Path.GetFullPath(Path.Combine(Root, rel.Replace('/', Path.DirectorySeparatorChar)));
                    if (!full.StartsWith(cover, StringComparison.OrdinalIgnoreCase)
                        && !full.StartsWith(galleryRoot, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!File.Exists(full)) continue;
                    var name = Path.GetFileName(full);
                    // 同名已使用的图片也先留存，兼容富文本、备注和待处理文件中的手写路径。
                    if (references.IndexOf(name, StringComparison.OrdinalIgnoreCase) >= 0) continue;
                    var relative = full.Substring(images.Length);
                    var destination = Path.Combine(archive, Path.GetDirectoryName(relative));
                    Directory.CreateDirectory(destination);
                    File.Move(full, ImageNames.FreeTarget(destination, name));
                }
            }
            catch (Exception ex) { LastError = "旧图归档未完成：" + ex.Message; }
        }

        public void SaveLibrary()
        {
            if (libraryCorrupt)
                throw new Exception("排版素材.json 结构异常，已停止写入以保住原文件。请把它修好或改名，再重新打开工作台。");
            FileStore.WriteAtomicUnique(LibraryPath, J.Write(Library));
        }

        public void LoadFavorites()
        {
            Favorites = File.Exists(FavoritesPath) ? J.Parse(File.ReadAllText(FavoritesPath, Utf8)) : J.Arr();
            if (!Favorites.IsArray)
            {
                Favorites = J.Arr();
                favoritesCorrupt = true;
                LastError = "文章收藏.json 结构异常，已按空列表处理；为保住原文件，这次不再写入收藏。";
            }
            else favoritesCorrupt = false;
        }

        public void SaveFavorites()
        {
            if (favoritesCorrupt)
                throw new Exception("文章收藏.json 结构异常，已停止写入以保住原文件。请把它修好或改名，再重新打开工作台。");
            FileStore.WriteAtomicUnique(FavoritesPath, J.Write(Favorites));
        }

        // ---------- 改集合的唯一入口 ----------
        // 这几条是"改内存 + 立刻落盘"的一体操作：调用方不用再记得 SaveDrafts，
        // 也就不会出现"界面看着改了、重开发现没存"。
        // 带事务的流程（例如 存稿→日期 要按"先多后少"顺序落盘并回滚）不走这里，见 Shell.Save。

        /// <summary>某天末尾加一篇，返回它在当天的位置。</summary>
        public int AppendDraft(int dayIndex, J draft)
        {
            var day = Day(dayIndex);
            if (day == null) throw new Exception("请先选择一个日期。");
            var drafts = DraftsOf(day);
            drafts.Add(draft);
            SaveDrafts();
            return drafts.Count - 1;
        }

        /// <summary>存稿箱末尾加一篇，返回位置。</summary>
        public int AppendStash(J draft)
        {
            Stash.Add(draft);
            SaveStash();
            return Stash.Count - 1;
        }

        /// <summary>删某天的某篇；越界返回 false，不写盘。</summary>
        public bool RemoveDraftAt(int dayIndex, int index)
        {
            var day = Day(dayIndex);
            if (day == null) return false;
            var drafts = DraftsOf(day);
            if (index < 0 || index >= drafts.Count) return false;
            drafts.Items.RemoveAt(index);
            SaveDrafts();
            return true;
        }

        /// <summary>删存稿箱某篇；越界返回 false，不写盘。</summary>
        public bool RemoveStashAt(int index)
        {
            if (Stash == null || index < 0 || index >= Stash.Count) return false;
            Stash.Items.RemoveAt(index);
            SaveStash();
            return true;
        }

        /// <summary>加一个空日期并排好序；已存在就直接用。</summary>
        public int AddDay(string date)
        {
            if (DayIndex(date) < 0)
            {
                var day = J.Obj();
                day.Set("date", J.S(date));
                day.Set("drafts", J.Arr());
                Days.Add(day);
                SortDays();
                SaveDrafts();
            }
            return DayIndex(date);
        }

        /// <summary>删一个日期（至少留一个）；返回新数据里的天数。</summary>
        public int RemoveDayAt(int index)
        {
            if (Days.Count <= 1) throw new Exception("至少保留一个日期。");
            if (index < 0 || index >= Days.Count) return Days.Count;
            Days.Items.RemoveAt(index);
            SaveDrafts();
            return Days.Count;
        }
        // ---------- 查找 ----------
        public J Day(int index)
        {
            if (Days == null || index < 0 || index >= Days.Count) return null;
            return Days.Item(index);
        }

        public int DayIndex(string date)
        {
            if (Days == null) return -1;
            for (int i = 0; i < Days.Count; i++)
                if (Days.Item(i).GetStr("date") == date) return i;
            return -1;
        }

        public J Draft(int dayIndex, int draftIndex)
        {
            var day = Day(dayIndex);
            if (day == null) return null;
            var drafts = day.Prop("drafts");
            if (drafts == null || !drafts.IsArray) return null;
            return drafts.Item(draftIndex);
        }

        public J DraftsOf(J day)
        {
            if (day == null) return null;
            var drafts = day.Prop("drafts");
            if (drafts == null || !drafts.IsArray) { drafts = J.Arr(); day.Set("drafts", drafts); }
            return drafts;
        }

        /// <summary>按 date 倒序排列日期（yyyy-MM-dd 字面序即可）。</summary>
        public void SortDays() { DraftRepository.SortDays(Days); }


        // ---------- 正文单轨：规则在 DraftRepository，这里只留迁移的账 ----------
        public readonly List<string> NormalizeLog = new List<string>();

        /// <summary>拆字段（正文 / 摘要 / 追溯），返回改动篇数；对不上的写进 NormalizeLog，供迁移报告用。</summary>
        public int NormalizeDrafts()
        {
            NormalizeLog.Clear();
            return DraftRepository.NormalizeAll(Days, Stash, NormalizeLog);
        }

        /// <summary>只处理存稿箱里的稿件，返回改动篇数（开机时和日期分开落盘）。</summary>
        public int NormalizeStash()
        {
            return DraftRepository.NormalizeStashOnly(Stash, NormalizeLog);
        }

        /// <summary>迁移前把当前稿件整份留档，路径在「数据」同级的 历史备份 下。</summary>
        public string BackupForMigrate(string reason)
        {
            var parent = Path.GetDirectoryName(Root.TrimEnd(Path.DirectorySeparatorChar));
            if (string.IsNullOrEmpty(parent)) parent = Root;
            var dir = Path.Combine(Path.Combine(parent, "历史备份"), reason + "-" + DateTime.Now.ToString("yyyyMMdd-HHmmss"));
            Directory.CreateDirectory(dir);
            File.Copy(DataPath, Path.Combine(dir, "稿件.json"), true);
            if (File.Exists(StashPath)) File.Copy(StashPath, Path.Combine(dir, "存稿.json"), true);
            if (File.Exists(PendingPath)) File.Copy(PendingPath, Path.Combine(dir, "待导入文稿.json"), true);
            return dir;
        }

        public void WriteMigrateReport(string dir)
        {
            if (string.IsNullOrEmpty(dir)) return;
            var text = NormalizeLog.Count == 0 ? "没有需要人眼核对的正文差异。" : string.Join("\r\n", NormalizeLog.ToArray());
            File.WriteAllText(Path.Combine(dir, "迁移报告.txt"), text + "\r\n", Utf8);
        }

        // ---------- 待导入稿件的交接协议 ----------
        /// <summary>
        /// 读 待导入文稿.json 并进库。日期怎么认、稿件列表合不合法，规则在 PendingImport.Read；
        /// 这里只做「建日期、并进去、落盘、删交接文件」。
        /// 读不懂就抛错且不删文件——让写文件的人看到原样，比删掉再报错好追。
        /// </summary>
        public bool ImportPending()
        {
            if (!File.Exists(PendingPath)) return false;
            var pending = J.Parse(File.ReadAllText(PendingPath, Utf8));
            var plan = PendingImport.Read(pending);
            var previousDays = J.Write(Days);
            var previousStash = J.Write(Stash);
            try
            {
                ChangeSource = "导入稿件";
                if (plan.ToStash)
                {
                    DraftRepository.MergePending(pending, Stash, plan.Drafts, true);
                    SaveStash();
                }
                else
                {
                    var dayIndex = DayIndex(plan.Date);
                    J day;
                    if (dayIndex < 0)
                    {
                        day = J.Obj();
                        day.Set("date", J.S(plan.Date));
                        day.Set("drafts", J.Arr());
                        Days.Add(day);
                        SortDays();
                    }
                    else day = Days.Item(dayIndex);
                    DraftRepository.MergePending(pending, DraftsOf(day), plan.Drafts, false);
                    SaveDrafts();
                }
                ChangeSource = "工作台保存";
            }
            catch
            {
                Days = J.Parse(previousDays);
                Stash = J.Parse(previousStash);
                ChangeSource = "工作台保存";
                throw;
            }
            File.Delete(PendingPath);
            return true;
        }

    }
}
