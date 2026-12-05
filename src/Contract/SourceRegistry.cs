using System;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace Wb
{
    // 信源命令表：与界面命令（CommandRegistry.cs）同构 —— 名字来自 SourceCmd，
    // 这里只做"命令 → 处理函数"的路由，业务还在 Shell.Source.cs / Shell.WxTabs.cs。
    public partial class ShellForm
    {
        delegate Task<J> SourceHandler(J p);

        readonly Dictionary<string, SourceHandler> sourceHandlers = new Dictionary<string, SourceHandler>(StringComparer.Ordinal);

        void BuildSourceCommands()
        {
            sourceHandlers.Clear();

            RegisterSource(SourceCmd.Today, delegate(J p)
            {
                return Done(SourceToday(p.GetStr("date", DateTime.Now.ToString("yyyy-MM-dd"))));
            });
            RegisterSource(SourceCmd.Range, delegate(J p) { return Done(ClassifyRange(srcData.Range(p.GetInt("days", 7)))); });
            RegisterSource(SourceCmd.Sites, delegate(J p) { return Done(srcData.Sites()); });
            RegisterSource(SourceCmd.Logs, delegate(J p) { return Done(J.Obj().Set("text", J.S(srcData.LogTail(p.GetInt("lines", 40))))); });
            RegisterSource(SourceCmd.Bridge, delegate(J p)
            {
                return Done(J.Obj().Set("port", J.Num(bridgePort)).Set("root", J.S(sourceRoot)).Set("home", J.S(root)));
            });

            RegisterSource(SourceCmd.AddExtra, delegate(J p)
            {
                var entry = p.Prop("entry");
                if (entry == null) throw new Exception("补录内容为空");
                return Done(J.Obj().Set("count", J.Num(srcData.AddExtra(entry))));
            });
            RegisterSource(SourceCmd.Pick, delegate(J p)
            {
                var entry = p.Prop("entry");
                if (entry == null) throw new Exception("选题内容为空");
                return Done(srcData.TogglePick(entry, p.GetBool("keep", true)));
            });
            RegisterSource(SourceCmd.Evidence, delegate(J p)
            {
                var entry = p.Prop("entry");
                if (entry == null) throw new Exception("补证内容为空");
                return Done(srcData.AddEvidence(entry));
            });

            RegisterSource(SourceCmd.CheckLogin, delegate(J p) { return Done(CheckLogin()); });
            RegisterSource(SourceCmd.Ledger, delegate(J p) { return Done(LedgerLoad()); });
            RegisterSource(SourceCmd.LedgerSave, delegate(J p) { return Done(LedgerSave(p)); });
            RegisterSource(SourceCmd.Columns, delegate(J p) { return Done(ColumnsPayload()); });
            RegisterSource(SourceCmd.ColumnsSave, delegate(J p) { return Done(ColumnsSave(p)); });

            RegisterSource(SourceCmd.SiteOpen, delegate(J p) { return SourceSiteOpen(p); });
            RegisterSource(SourceCmd.SiteRect, delegate(J p) { return Done(SourceSiteRect(p)); });
            RegisterSource(SourceCmd.SiteReload, delegate(J p) { return Done(SourceSiteReload()); });
            RegisterSource(SourceCmd.SiteUrl, delegate(J p) { return Done(SourceSiteUrl()); });
            RegisterSource(SourceCmd.SiteClose, delegate(J p) { return Done(SourceSiteClose()); });
            RegisterSource(SourceCmd.SiteDetect, delegate(J p) { return SourceStatus(p); });

            RegisterSource(SourceCmd.WxTabOpen, delegate(J p) { return WxTabOpen(p); });
            RegisterSource(SourceCmd.WxTabShow, delegate(J p) { return WxTabShow(p); });
            RegisterSource(SourceCmd.WxTabHideAll, delegate(J p) { return Done(WxTabHideAll()); });
            RegisterSource(SourceCmd.WxTabClose, delegate(J p) { return Done(WxTabClose(p)); });
            RegisterSource(SourceCmd.WxTabGo, delegate(J p) { return WxTabGo(p); });
            RegisterSource(SourceCmd.WxTabReload, delegate(J p) { return Done(WxTabReload(p)); });
            RegisterSource(SourceCmd.WxTabRect, delegate(J p) { return Done(WxTabRect(p)); });
            RegisterSource(SourceCmd.WxTabInfo, delegate(J p) { return WxTabInfo(p); });

            RegisterSource(SourceCmd.Fetch, delegate(J p) { return SourceFetch(p); });
            RegisterSource(SourceCmd.Status, delegate(J p) { return SourceStatus(p); });
            RegisterSource(SourceCmd.Shot, delegate(J p) { return SourceShot(p); });

            VerifySourceCommands();
        }

        void RegisterSource(string name, SourceHandler handler)
        {
            if (sourceHandlers.ContainsKey(name)) throw new Exception("信源命令重复登记：" + name);
            sourceHandlers[name] = handler;
        }

        void VerifySourceCommands()
        {
            for (int i = 0; i < SourceCmd.All.Length; i++)
            {
                if (!sourceHandlers.ContainsKey(SourceCmd.All[i]))
                    throw new Exception("信源命令没有处理函数：" + SourceCmd.All[i]);
            }
            foreach (KeyValuePair<string, SourceHandler> pair in sourceHandlers)
            {
                if (Array.IndexOf(SourceCmd.All, pair.Key) < 0)
                    throw new Exception("登记了未定义的信源命令：" + pair.Key);
            }
        }

        static Task<J> Done(J value) { return Task.FromResult(value); }

        async Task<J> DispatchSource(string cmd, J p)
        {
            SourceHandler handler;
            if (string.IsNullOrEmpty(cmd) || !sourceHandlers.TryGetValue(cmd, out handler))
                throw new Exception("未知信源指令：" + cmd);
            return await handler(p);
        }
    }
}
