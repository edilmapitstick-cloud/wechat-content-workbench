using System;
using System.Collections.Generic;
using System.Reflection;

namespace Wb
{
    /// <summary>
    /// 界面 ↔ 宿主的命令名清单。全系统只在这里写一次字符串：
    /// 宿主的命令表用这里的常量，构建时 build2.ps1 由本文件生成 ui\cmd.js 给前端用。
    ///
    /// 新增一个命令的规矩：
    ///   1. 在这里加常量，并加进 All（分组顺序无所谓，只是给人看的）；
    ///   2. 到 ShellForm.BuildCommands 里登记处理函数；
    ///   3. 两处对不上，程序启动时直接抛错 —— 不再出现"点了没反应"这种静默失败。
    /// </summary>
    public static class Cmd
    {
        // ---------- 启动与状态 ----------
        public const string Boot = "boot";
        public const string State = "state";
        public const string Refresh = "refresh";
        public const string Reload = "reload";
        public const string ApplyPatches = "applyPatches";

        // ---------- 日期与稿件选择 ----------
        public const string SelectDate = "selectDate";
        public const string SelectDraft = "selectDraft";
        public const string SelectStash = "selectStash";
        public const string SelectByTitle = "selectByTitle";

        // ---------- 日期与稿件增删改 ----------
        public const string AddDate = "addDate";
        public const string DeleteDate = "deleteDate";
        public const string AddDraft = "addDraft";
        public const string DeleteDraft = "deleteDraft";
        public const string MoveDraft = "moveDraft";
        public const string AddStashDraft = "addStashDraft";
        public const string StashToDate = "stashToDate";
        public const string DraftToStash = "draftToStash";
        public const string Save = "save";
        public const string Notes = "notes";
        public const string SaveNotes = "saveNotes";

        // ---------- 配图 ----------
        public const string ImagePick = "imagePick";
        public const string SaveBodyImage = "saveBodyImage";
        public const string ImageFolder = "imageFolder";
        public const string ImageUrls = "imageUrls";
        public const string LinkTitle = "linkTitle";

        // ---------- 产出：排版、预览、复制 ----------
        public const string Preview = "preview";
        public const string CopyText = "copyText";
        public const string CopyPlain = "copyPlain";
        public const string CopyRich = "copyRich";
        public const string PasteRich = "pasteRich";
        public const string HeaderHtml = "headerHtml";

        // ---------- 固定文末 ----------
        public const string Footer = "footer";
        public const string FooterLoad = "footerLoad";
        public const string FooterPreviewText = "footerPreviewText";
        public const string FooterDefault = "footerDefault";
        public const string FooterSave = "footerSave";
        public const string FooterReset = "footerReset";

        // ---------- 转贴图 ----------
        public const string CardPreview = "cardPreview";
        public const string CardCreate = "cardCreate";

        // ---------- 排版素材库与文章收藏 ----------
        public const string LibraryState = "libraryState";
        public const string LibraryCapture = "libraryCapture";
        public const string LibraryCaptureSave = "libraryCaptureSave";
        public const string LibraryMerge = "libraryMerge";
        public const string LibraryRename = "libraryRename";
        public const string LibraryDelete = "libraryDelete";
        public const string LibraryPreview = "libraryPreview";
        public const string LibraryInsert = "libraryInsert";
        public const string FavoriteState = "favoriteState";
        public const string FavoriteAdd = "favoriteAdd";
        public const string FavoritePreview = "favoritePreview";
        public const string FavoriteCopy = "favoriteCopy";
        public const string FavoriteDelete = "favoriteDelete";

        // ---------- 合集 ----------
        public const string CollectionsLoad = "collectionsLoad";
        public const string CollectionsSave = "collectionsSave";

        // ---------- 公众号接口（草稿箱） ----------
        public const string WxConfig = "wxConfig";
        public const string WxSaveConfig = "wxSaveConfig";
        public const string WxCheck = "wxCheck";
        public const string WxDraft = "wxDraft";
        public const string WxDrafts = "wxDrafts";

        // ---------- 崩溃镜像 ----------
        public const string MirrorSave = "mirrorSave";
        public const string MirrorClear = "mirrorClear";

        // ---------- 维护：数据格式、备份、导出、示例 ----------
        public const string DataFormat = "dataFormat";
        public const string BackupCreate = "backupCreate";
        public const string BackupList = "backupList";
        public const string ExportDraft = "exportDraft";
        public const string OpenFolder = "openFolder";
        public const string SeedDemo = "seedDemo";

        // ---------- 体检 ----------
        public const string Diagnose = "diagnose";

        // ---------- 信源 → 稿件（来源归因） ----------
        // 注意：名字不能以 source 开头——那个前缀归信源命令（SourceCmd）走本地桥，宿主这里的表收不到。
        public const string SourceToDraft = "draftFromSource";
        public const string OriginStats = "originStats";

        // ---------- 宿主与窗口 ----------
        public const string SourceBridge = "sourceBridge";
        public const string SettingsReload = "settingsReload";
        public const string OpenExternal = "openExternal";
        public const string CloseCommit = "closeCommit";
        public const string CloseAbort = "closeAbort";

        /// <summary>界面可用的全部命令。顺序只是分组，不参与逻辑。</summary>
        public static readonly string[] All = new string[]
        {
            Boot, State, Refresh, Reload, ApplyPatches,
            SelectDate, SelectDraft, SelectStash, SelectByTitle,
            AddDate, DeleteDate, AddDraft, DeleteDraft, MoveDraft,
            AddStashDraft, StashToDate, DraftToStash, Save, Notes, SaveNotes,
            ImagePick, SaveBodyImage, ImageFolder, ImageUrls, LinkTitle,
            Preview, CopyText, CopyPlain, CopyRich, PasteRich, HeaderHtml,
            Footer, FooterLoad, FooterPreviewText, FooterDefault, FooterSave, FooterReset,
            CardPreview, CardCreate,
            LibraryState, LibraryCapture, LibraryCaptureSave, LibraryMerge, LibraryRename, LibraryDelete,
            LibraryPreview, LibraryInsert,
            FavoriteState, FavoriteAdd, FavoritePreview, FavoriteCopy, FavoriteDelete,
            CollectionsLoad, CollectionsSave,
            WxConfig, WxSaveConfig, WxCheck, WxDraft, WxDrafts,
            MirrorSave, MirrorClear,
            DataFormat, BackupCreate, BackupList, ExportDraft, OpenFolder, SeedDemo, Diagnose,
            SourceToDraft, OriginStats,
            SourceBridge, SettingsReload, OpenExternal, CloseCommit, CloseAbort
        };

        static Cmd() { Verify(); }

        /// <summary>
        /// 常量表 ⇄ All 双向核对：加了常量忘了入表、入表写了不存在的名字、重复登记，
        /// 三种情况都在类型首次使用时抛错，而不是等到某个按钮点了没反应。
        /// </summary>
        static void Verify()
        {
            var declared = new List<string>();
            foreach (FieldInfo f in typeof(Cmd).GetFields(BindingFlags.Public | BindingFlags.Static))
            {
                if (f.IsLiteral && f.FieldType == typeof(string)) declared.Add((string)f.GetRawConstantValue());
            }
            for (int i = 0; i < declared.Count; i++)
            {
                if (Array.IndexOf(All, declared[i]) < 0)
                    throw new Exception("命令常量没有登记进 Cmd.All：" + declared[i]);
            }
            for (int i = 0; i < All.Length; i++)
            {
                if (!declared.Contains(All[i]))
                    throw new Exception("Cmd.All 里有不存在的命令：" + All[i]);
                for (int k = i + 1; k < All.Length; k++)
                {
                    if (All[k] == All[i]) throw new Exception("Cmd.All 里有重复命令：" + All[i]);
                }
            }
        }
    }
}
