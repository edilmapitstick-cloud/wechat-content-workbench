using System;
using System.Collections.Generic;
using System.Windows.Forms;

namespace Wb
{
    // 命令表：界面能调什么、每个命令由哪个方法接，只在这一张表里说。
    // 这一层只做路由，不写业务；业务在各自被调用的方法里（Shell.*.cs）。
    //
    // 为什么要有这张表：
    //   原来是一个 170 行的 switch，命令名是散落的字符串字面量，漏一个分支只会表现为
    //   "点了没反应"；改名、删命令编译器都不管。现在名字来自 Cmd（唯一来源），
    //   登记漏了、多了、重了，启动时 BuildCommands 末尾的核对直接抛错。
    public partial class ShellForm
    {
        delegate J Handler(J p);

        readonly Dictionary<string, Handler> handlers = new Dictionary<string, Handler>(StringComparer.Ordinal);

        void BuildCommands()
        {
            handlers.Clear();

            // 启动与状态
            Register(Cmd.Boot, delegate(J p) { return Boot(); });
            Register(Cmd.State, delegate(J p) { return StatePackage(); });
            Register(Cmd.Refresh, delegate(J p) { return Refresh(p.Prop("payload")); });
            Register(Cmd.Reload, delegate(J p) { return ReloadQuiet(); });
            Register(Cmd.ApplyPatches, CmdApplyPatches);

            // 选择
            Register(Cmd.SelectDate, CmdSelectDate);
            Register(Cmd.SelectDraft, CmdSelectDraft);
            Register(Cmd.SelectStash, CmdSelectStash);
            Register(Cmd.SelectByTitle, delegate(J p) { return SelectByTitle(p); });

            // 增删改
            Register(Cmd.AddDate, delegate(J p) { return AddDate(p.GetStr("date"), p.Prop("payload")); });
            Register(Cmd.DeleteDate, delegate(J p) { return DeleteDate(); });
            Register(Cmd.AddDraft, delegate(J p) { return AddDraft(p.GetStr("kind", "article"), p.Prop("payload")); });
            Register(Cmd.DeleteDraft, delegate(J p) { return DeleteDraft(); });
            Register(Cmd.MoveDraft, delegate(J p) { return MoveDraft(p); });
            Register(Cmd.AddStashDraft, delegate(J p) { return AddStashDraft(p.GetStr("kind", "article"), p.Prop("payload")); });
            Register(Cmd.StashToDate, delegate(J p) { return StashToDate(p.GetStr("date"), p.GetInt("toIndex", -1), p.GetInt("index", -1), p.Prop("payload")); });
            Register(Cmd.DraftToStash, delegate(J p) { return DraftToStash(p.GetInt("dayIndex", -1), p.GetInt("index", -1), p.Prop("payload")); });
            Register(Cmd.Save, CmdSave);
            Register(Cmd.Notes, delegate(J p) { return J.Obj().Set("text", J.S(CurrentDraft() == null ? "" : CurrentDraft().GetStr("notes"))); });
            Register(Cmd.SaveNotes, delegate(J p) { return SaveNotes(p.GetStr("text")); });

            // 配图
            Register(Cmd.ImagePick, delegate(J p) { return ImagePick(p); });
            Register(Cmd.SaveBodyImage, delegate(J p) { return BodyImageSave(p); });
            Register(Cmd.ImageFolder, delegate(J p) { return ImageFolder(p); });
            Register(Cmd.ImageUrls, delegate(J p) { return ImageUrls(p.Prop("payload")); });
            Register(Cmd.LinkTitle, delegate(J p) { return J.Obj().Set("title", J.S(WxApi.FetchArticleTitle(p.GetStr("url").Trim()))); });

            // 产出
            Register(Cmd.Preview, delegate(J p) { return Preview(p.Prop("payload")); });
            Register(Cmd.CopyText, delegate(J p) { return CopyText(p.Prop("payload")); });
            Register(Cmd.CopyPlain, delegate(J p) { return CopyPlain(p); });
            Register(Cmd.CopyRich, delegate(J p) { return CopyRich(p.Prop("payload")); });
            Register(Cmd.PasteRich, delegate(J p) { return PasteRich(); });
            Register(Cmd.HeaderHtml, delegate(J p) { return J.Obj().Set("html", J.S(Fmt.HeaderMarkup)); });

            // 固定文末
            Register(Cmd.Footer, delegate(J p) { return FooterRender(FooterTemplate.Load(root)); });
            Register(Cmd.FooterLoad, delegate(J p) { return FooterRender(FooterTemplate.Load(root)); });
            Register(Cmd.FooterPreviewText, delegate(J p) { return FooterPreview(p.GetStr("html")); });
            Register(Cmd.FooterDefault, delegate(J p) { return FooterResetPreview(); });
            Register(Cmd.FooterSave, delegate(J p) { return FooterSave(p); });
            Register(Cmd.FooterReset, delegate(J p) { return FooterReset(); });

            // 转贴图
            Register(Cmd.CardPreview, delegate(J p) { return CardPreview(p); });
            Register(Cmd.CardCreate, delegate(J p) { return CardCreate(p); });

            // 素材库 / 收藏
            Register(Cmd.LibraryState, delegate(J p) { return LibraryState(); });
            Register(Cmd.LibraryCapture, delegate(J p) { return LibraryCapture(); });
            Register(Cmd.LibraryCaptureSave, delegate(J p) { return LibraryCaptureSave(p); });
            Register(Cmd.LibraryMerge, delegate(J p) { return LibraryMerge(p); });
            Register(Cmd.LibraryRename, delegate(J p) { return LibraryRename(p); });
            Register(Cmd.LibraryDelete, delegate(J p) { return LibraryDelete(p); });
            Register(Cmd.LibraryPreview, delegate(J p) { return LibraryPreview(p); });
            Register(Cmd.LibraryInsert, delegate(J p) { return LibraryInsert(p); });
            Register(Cmd.FavoriteState, delegate(J p) { return FavoriteState(); });
            Register(Cmd.FavoriteAdd, delegate(J p) { return FavoriteAdd(); });
            Register(Cmd.FavoritePreview, delegate(J p) { return FavoritePreview(p); });
            Register(Cmd.FavoriteCopy, delegate(J p) { return FavoriteCopy(p); });
            Register(Cmd.FavoriteDelete, delegate(J p) { return FavoriteDelete(p); });

            // 合集
            Register(Cmd.CollectionsLoad, delegate(J p) { return CollectionsLoad(); });
            Register(Cmd.CollectionsSave, delegate(J p) { return CollectionsSave(p); });

            // 公众号接口
            Register(Cmd.WxConfig, delegate(J p) { return WxConfig(); });
            Register(Cmd.WxSaveConfig, delegate(J p) { return WxSaveConfig(p); });
            Register(Cmd.WxCheck, delegate(J p) { return WxCheck(p); });
            Register(Cmd.WxDraft, delegate(J p) { return WxDraft(p); });
            Register(Cmd.WxDrafts, delegate(J p) { return WxDrafts(p); });

            // 崩溃镜像
            Register(Cmd.MirrorSave, delegate(J p) { return MirrorSave(p.Prop("payload"), p); });
            Register(Cmd.MirrorClear, delegate(J p) { return MirrorClear(); });

            // 维护：数据格式、备份、导出、示例
            Register(Cmd.DataFormat, delegate(J p) { return DataFormatInfo(); });
            Register(Cmd.BackupCreate, delegate(J p) { return BackupCreate(); });
            Register(Cmd.BackupList, delegate(J p) { return BackupList(); });
            Register(Cmd.ExportDraft, delegate(J p) { return ExportDraft(p); });
            Register(Cmd.OpenFolder, delegate(J p) { return OpenFolder(p); });
            Register(Cmd.SeedDemo, delegate(J p) { return SeedDemo(p); });
            Register(Cmd.Diagnose, delegate(J p) { return RunDiagnostics(); });
            // 信源 → 稿件
            Register(Cmd.SourceToDraft, delegate(J p) { return SourceToDraft(p); });
            Register(Cmd.OriginStats, delegate(J p) { return OriginStats(); });

            // 宿主与窗口
            Register(Cmd.SourceBridge, delegate(J p) { return J.Obj().Set("port", J.Num(bridgePort)).Set("root", J.S(sourceRoot)); });
            Register(Cmd.SettingsReload, CmdSettingsReload);
            Register(Cmd.OpenExternal, delegate(J p) { return OpenExternal(p); });
            Register(Cmd.CloseCommit, CmdCloseCommit);
            Register(Cmd.CloseAbort, CmdCloseAbort);

            VerifyCommands();
        }

        void Register(string name, Handler handler)
        {
            if (handlers.ContainsKey(name)) throw new Exception("命令重复登记：" + name);
            handlers[name] = handler;
        }

        /// <summary>表与契约双向核对：契约里有的必须有处理函数，表里有的必须是契约里的命令。</summary>
        void VerifyCommands()
        {
            for (int i = 0; i < Cmd.All.Length; i++)
            {
                if (!handlers.ContainsKey(Cmd.All[i]))
                    throw new Exception("命令没有处理函数：" + Cmd.All[i]);
            }
            foreach (KeyValuePair<string, Handler> pair in handlers)
            {
                if (Array.IndexOf(Cmd.All, pair.Key) < 0)
                    throw new Exception("登记了未定义的命令：" + pair.Key);
            }
        }

        J Dispatch(string cmd, J p)
        {
            Handler handler;
            if (string.IsNullOrEmpty(cmd) || !handlers.TryGetValue(cmd, out handler))
                throw new Exception("未知指令：" + cmd);
            return handler(p);
        }

        // ---------- 需要多步的命令：状态与保存 ----------
        // 这些命令的顺序有意义（先落界面改动，再改游标，再回全量快照），所以不塞进一行。

        J CmdSelectDate(J p)
        {
            Apply(p.Prop("payload"));
            state.SelectDay(p.GetInt("index", 0), store.Days.Count);
            return StatePackage();
        }

        J CmdSelectDraft(J p)
        {
            Apply(p.Prop("payload"));
            state.SelectDraft(p.GetInt("index", 0));
            return StatePackage();
        }

        J CmdSelectStash(J p)
        {
            Apply(p.Prop("payload"));
            state.SelectStash(p.GetInt("index", stashIndex), store.Stash.Count);
            return StatePackage();
        }

        J CmdSave(J p)
        {
            Apply(p.Prop("payload"));
            CollectStoreNotes();
            var saved = J.Obj();
            saved.Set("message", J.S("已保存到本地"));
            AttachNotes(saved);
            return saved;
        }

        J CmdApplyPatches(J p)
        {
            Apply(p.Prop("payload"));
            ApplyPatchesQuiet();
            store.ReloadDrafts();
            var patched = StatePackage();
            AttachNotes(patched);
            return patched;
        }

        J CmdCloseCommit(J p)
        {
            if (!closingRequested || p.GetInt("request", -1) != closeRequest) return J.Null();
            try { Apply(p.Prop("payload")); }
            catch (Exception ex)
            {
                closingRequested = false;
                MessageBox.Show(this, ex.Message + "\n\n本次修改没有写入文件，窗口保持打开。", "关闭前保存失败");
                return J.Null();
            }
            closing = true;
            SaveUiState();
            BeginInvoke(new Action(Close));
            return J.Null();
        }

        /// <summary>重新读 数据\设置.json：改完配置不必重启程序。</summary>
        J CmdSettingsReload(J p)
        {
            Settings.Current = Settings.Load(root);
            var o = Settings.Current.View();
            o.Set("cfg", ConfigView());
            return o;
        }

        J CmdCloseAbort(J p)
        {
            if (closingRequested && p.GetInt("request", -1) == closeRequest)
            {
                closingRequested = false;
                Toast("未能读取当前编辑，窗口保持打开。请保存后重试。", true);
            }
            return J.Null();
        }
    }
}
