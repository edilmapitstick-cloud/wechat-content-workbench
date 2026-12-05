using System;
using System.Reflection;

namespace Wb
{
    /// <summary>
    /// 信源侧的本地接口命令。和界面命令（Cmd）分开：这一组只有本机 HTTP 接口和信源页会发，
    /// 而且其中一部分涉及打开网页、取页面，属于"对外暴露面更小"的一类。
    /// 名字仍只在这里写一次，壳里的分发表与白名单都引用常量。
    /// </summary>
    public static class SourceCmd
    {
        public const string Today = "sourceToday";
        public const string Range = "sourceRange";
        public const string Sites = "sourceSites";
        public const string Fetch = "sourceFetch";
        public const string Status = "sourceStatus";
        public const string Shot = "sourceShot";
        public const string Logs = "sourceLogs";
        public const string Bridge = "sourceBridge";

        public const string Pick = "sourcePick";
        public const string Evidence = "sourceEvidence";
        public const string AddExtra = "sourceAddExtra";

        public const string CheckLogin = "sourceCheckLogin";
        public const string Ledger = "sourceLedger";
        public const string LedgerSave = "sourceLedgerSave";
        public const string Columns = "sourceColumns";
        public const string ColumnsSave = "sourceColumnsSave";

        public const string SiteOpen = "sourceSiteOpen";
        public const string SiteRect = "sourceSiteRect";
        public const string SiteReload = "sourceSiteReload";
        public const string SiteUrl = "sourceSiteUrl";
        public const string SiteClose = "sourceSiteClose";
        public const string SiteDetect = "sourceSiteDetect";

        public const string WxTabOpen = "sourceWxTabOpen";
        public const string WxTabShow = "sourceWxTabShow";
        public const string WxTabHideAll = "sourceWxTabHideAll";
        public const string WxTabClose = "sourceWxTabClose";
        public const string WxTabGo = "sourceWxTabGo";
        public const string WxTabReload = "sourceWxTabReload";
        public const string WxTabRect = "sourceWxTabRect";
        public const string WxTabInfo = "sourceWxTabInfo";

        /// <summary>全部信源命令（分发表必须一条不落）。</summary>
        public static readonly string[] All = new string[]
        {
            Today, Range, Sites, Fetch, Status, Shot, Logs, Bridge,
            Pick, Evidence, AddExtra,
            CheckLogin, Ledger, LedgerSave, Columns, ColumnsSave,
            SiteOpen, SiteRect, SiteReload, SiteUrl, SiteClose, SiteDetect,
            WxTabOpen, WxTabShow, WxTabHideAll, WxTabClose, WxTabGo, WxTabReload, WxTabRect, WxTabInfo
        };

        /// <summary>
        /// 本地 HTTP 接口对外开放的那一组。这是安全边界，不是随手写的白名单：
        /// 只有"取页面/取状态/存线索"开放，"开页签、关页面、改台账"一律不给外部调。
        /// </summary>
        public static readonly string[] BridgeOpen = new string[]
        {
            Today, Range, Sites, Logs, Bridge, Fetch, Status, Shot, Pick, Evidence, AddExtra
        };

        /// <summary>开放命令里必须走 POST 的那几条：它们会写文件或打开页面，GET 不该有副作用。</summary>
        public static readonly string[] BridgePostOnly = new string[]
        {
            Fetch, Status, Shot, Pick, Evidence, AddExtra
        };

        /// <summary>这条名字是不是一个真实的信源命令。调用方（例如兼容老写法的别名转换）不再抄命令名。</summary>
        public static bool Known(string name)
        {
            return !string.IsNullOrEmpty(name) && Array.IndexOf(All, name) >= 0;
        }

        static SourceCmd() { Verify(); }

        static void Verify()
        {
            var declared = new System.Collections.Generic.List<string>();
            foreach (FieldInfo f in typeof(SourceCmd).GetFields(BindingFlags.Public | BindingFlags.Static))
            {
                if (f.IsLiteral && f.FieldType == typeof(string)) declared.Add((string)f.GetRawConstantValue());
            }
            for (int i = 0; i < declared.Count; i++)
            {
                if (Array.IndexOf(All, declared[i]) < 0)
                    throw new Exception("信源命令常量没有登记进 SourceCmd.All：" + declared[i]);
            }
            for (int i = 0; i < All.Length; i++)
            {
                if (!declared.Contains(All[i]))
                    throw new Exception("SourceCmd.All 里有不存在的命令：" + All[i]);
                for (int k = i + 1; k < All.Length; k++)
                {
                    if (All[k] == All[i]) throw new Exception("SourceCmd.All 里有重复命令：" + All[i]);
                }
            }
            for (int i = 0; i < BridgeOpen.Length; i++)
            {
                if (Array.IndexOf(All, BridgeOpen[i]) < 0)
                    throw new Exception("本地接口白名单里有未定义命令：" + BridgeOpen[i]);
            }
            for (int i = 0; i < BridgePostOnly.Length; i++)
            {
                if (Array.IndexOf(BridgeOpen, BridgePostOnly[i]) < 0)
                    throw new Exception("POST 限定命令不在开放白名单里：" + BridgePostOnly[i]);
            }
        }
    }
}
