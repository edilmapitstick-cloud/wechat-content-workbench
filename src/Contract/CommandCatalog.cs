using System;
using System.Collections.Generic;
using System.Reflection;
using System.Text;

namespace Wb
{
    /// <summary>
    /// 命令清单：整台程序"能做什么"的机器可读版本，输出 命令清单.json。
    ///
    /// 为什么另起一份而不是从代码反射生成：反射只能拿到名字，拿不到"这条会不会写盘、
    /// 失败时可能返回哪个错误码"。而这两件事正是接手的人（或 AI）最需要知道的。
    ///
    /// 和命令表的约束：Cmd.All + SourceCmd.All 里的每一条都必须在这里有一条，多一条少一条都直接抛错；
    /// 清单由程序自己生成（--manifest），构建时覆盖仓库里的 命令清单.json，
    /// 所以它不会像手写文档那样悄悄过时。
    ///
    /// 参数只对"本地接口"开放的那几条写：界面命令是界面自己组参数，外部不该照着清单去拼；
    /// 写一半反而会造成"照文档调不通"。
    /// </summary>
    public static class CommandCatalog
    {
        public const int Schema = 1;
        public const string FileName = "命令清单.json";

        sealed class Row
        {
            public string Name;
            public string Group;
            public string Summary;
            public string Returns;
            public bool Writes;
            public string Errors;
            public List<string> Surfaces = new List<string>();
        }

        static readonly List<Row> rows = new List<Row>();
        static readonly Dictionary<string, Row> byName = new Dictionary<string, Row>(StringComparer.Ordinal);

        static CommandCatalog() { Build(); Verify(); }

        // ---------- 登记 ----------

        static void A(string name, string group, string summary, string returns, bool writes, string errors, string surface)
        {
            Row row;
            if (!byName.TryGetValue(name, out row))
            {
                row = new Row();
                row.Name = name;
                row.Group = group;
                row.Summary = summary;
                row.Returns = returns;
                row.Writes = writes;
                row.Errors = errors;
                rows.Add(row);
                byName[name] = row;
            }
            // 同名命令可能同时挂在两个表上（sourceBridge 就是），合并而不是重复记
            if (!row.Surfaces.Contains(surface)) row.Surfaces.Add(surface);
        }

        static void Ui(string name, string group, string summary, string returns, bool writes, string errors)
        {
            A(name, group, summary, returns, writes, errors, "ui");
        }

        static void Src(string name, string group, string summary, string returns, bool writes, string errors)
        {
            A(name, group, summary, returns, writes, errors, "source");
        }

        static void Build()
        {
            // ---------- 启动与状态 ----------
            Ui(Cmd.Boot, "启动", "等界面就绪后拿第一份完整状态；重复调用无副作用。", "state", false, "");
            Ui(Cmd.State, "启动", "取全量界面快照（日期、存稿、素材、合集、分类与当前选中）。", "state", false, "data");
            Ui(Cmd.Refresh, "启动", "把界面上正在编辑的内容整包交回宿主并重算状态，不落盘。", "state", false, "input");
            Ui(Cmd.Reload, "启动", "从硬盘重读数据并重建界面，用于外部改了 json 之后。", "state", true, "data");
            Ui(Cmd.ApplyPatches, "启动", "应用 数据\\待应用补丁.json（采集脚本写的补丁），成功后清空它。", "state", true, "conflict data");

            // ---------- 选择 ----------
            Ui(Cmd.SelectDate, "选择", "选中某个发布日（index 为日期下标）。", "state", false, "stale input");
            Ui(Cmd.SelectDraft, "选择", "选中当前日期下的某篇稿件。", "state", false, "stale input");
            Ui(Cmd.SelectStash, "选择", "选中存稿箱里的某篇。", "state", false, "stale input");
            Ui(Cmd.SelectByTitle, "选择", "按标题找一篇并跳过去，找不到报 stale。", "state", false, "stale");

            // ---------- 日期与稿件 ----------
            Ui(Cmd.AddDate, "日期稿件", "新建一个发布日。", "state", true, "input stale");
            Ui(Cmd.DeleteDate, "日期稿件", "删掉当前发布日及其下的稿件。", "state", true, "stale fs");
            Ui(Cmd.AddDraft, "日期稿件", "在某个发布日下新建文章或贴图（kind=article|card）。", "state", true, "input stale fs");
            Ui(Cmd.DeleteDraft, "日期稿件", "删掉当前这篇稿件。", "state", true, "stale fs");
            Ui(Cmd.MoveDraft, "日期稿件", "把稿件在日期内或日期之间移动（拖拽用），越界会被拒绝。", "state", true, "input stale conflict fs");
            Ui(Cmd.AddStashDraft, "日期稿件", "往存稿箱里新建一篇。", "state", true, "input fs");
            Ui(Cmd.StashToDate, "日期稿件", "把存稿排到某个发布日（先写目标、再删来源）。", "state", true, "input stale conflict fs");
            Ui(Cmd.DraftToStash, "日期稿件", "把已定档的稿子退回存稿箱。", "state", true, "input stale conflict fs");
            Ui(Cmd.Save, "日期稿件", "把编辑区内容合并进内存并立即落盘，冲突按既定语序裁字段。", "obj", true, "conflict stale fs data");
            Ui(Cmd.Notes, "日期稿件", "取当前稿件的备注文本。", "text", false, "stale");
            Ui(Cmd.SaveNotes, "日期稿件", "保存备注文本。", "obj", true, "stale fs");

            // ---------- 配图 ----------
            Ui(Cmd.ImagePick, "配图", "选一张本机图片放进当前稿件的图片目录。", "obj", true, "input fs");
            Ui(Cmd.SaveBodyImage, "配图", "把粘贴或拖入的图片落成文件，返回可插入的地址。", "obj", true, "input fs");
            Ui(Cmd.ImageFolder, "配图", "取当前稿件的图片目录并打开它。", "obj", false, "stale fs");
            Ui(Cmd.ImageUrls, "配图", "把正文里的相对图片地址换成可用的绝对路径。", "obj", false, "input");
            Ui(Cmd.LinkTitle, "配图", "抓一条链接的标题（微信文章）。", "text", false, "network input");

            // ---------- 产出 ----------
            Ui(Cmd.Preview, "产出", "把当前编辑内容排成公众号阅读效果，返回 HTML 片段。", "text", false, "input");
            Ui(Cmd.CopyText, "产出", "把正文按纯文本复制到剪贴板。", "obj", false, "input");
            Ui(Cmd.CopyPlain, "产出", "复制不带内联样式的普通 HTML。", "obj", false, "input");
            Ui(Cmd.CopyRich, "产出", "复制内联样式的富文本，直接粘进公众号后台不跑版。", "obj", false, "input");
            Ui(Cmd.PasteRich, "产出", "把剪贴板里的富文本粘进编辑区。", "obj", false, "input");
            Ui(Cmd.HeaderHtml, "产出", "取固定开头图的 HTML。", "text", false, "");

            // ---------- 固定文末 ----------
            Ui(Cmd.Footer, "文末", "取文末模板渲染后的 HTML。", "text", false, "data");
            Ui(Cmd.FooterLoad, "文末", "重新读 数据\\文末模板.json 并渲染。", "text", false, "data");
            Ui(Cmd.FooterPreviewText, "文末", "按给出的 HTML 预览文末（不落盘）。", "text", false, "input");
            Ui(Cmd.FooterDefault, "文末", "把文末预览恢复成默认模板。", "text", false, "");
            Ui(Cmd.FooterSave, "文末", "保存文末模板。", "obj", true, "input fs");
            Ui(Cmd.FooterReset, "文末", "把文末模板恢复成出厂内容。", "obj", true, "fs");

            // ---------- 转贴图 ----------
            Ui(Cmd.CardPreview, "贴图", "预览转贴图的版面。", "text", false, "input");
            Ui(Cmd.CardCreate, "贴图", "把当前文章渲染成一张长图并落盘。", "obj", true, "input fs");

            // ---------- 素材库 ----------
            Ui(Cmd.LibraryState, "素材", "取排版素材库列表。", "list", false, "data");
            Ui(Cmd.LibraryCapture, "素材", "把当前选中的正文片段抓成素材草稿。", "obj", false, "input");
            Ui(Cmd.LibraryCaptureSave, "素材", "把素材草稿存进素材库。", "obj", true, "input fs");
            Ui(Cmd.LibraryMerge, "素材", "合并两条素材。", "obj", true, "input stale fs");
            Ui(Cmd.LibraryRename, "素材", "给素材改名。", "obj", true, "input stale fs");
            Ui(Cmd.LibraryDelete, "素材", "删掉一条素材。", "obj", true, "input stale fs");
            Ui(Cmd.LibraryPreview, "素材", "预览一条素材。", "text", false, "stale");
            Ui(Cmd.LibraryInsert, "素材", "把素材插进正文。", "obj", false, "input stale");

            // ---------- 收藏 ----------
            Ui(Cmd.FavoriteState, "收藏", "取收藏的文章列表。", "list", false, "data");
            Ui(Cmd.FavoriteAdd, "收藏", "把当前文章加进收藏。", "obj", true, "input fs");
            Ui(Cmd.FavoritePreview, "收藏", "预览一条收藏。", "text", false, "stale");
            Ui(Cmd.FavoriteCopy, "收藏", "复制一条收藏的正文。", "obj", false, "stale input");
            Ui(Cmd.FavoriteDelete, "收藏", "删掉一条收藏。", "obj", true, "stale fs");

            // ---------- 合集 ----------
            Ui(Cmd.CollectionsLoad, "合集", "取合集列表。", "list", false, "data");
            Ui(Cmd.CollectionsSave, "合集", "保存合集配置。", "obj", true, "input fs");

            // ---------- 公众号 ----------
            Ui(Cmd.WxConfig, "公众号", "取公众号凭据状态：是否加密、是否旧明文、能否解开（不返回密钥）。", "obj", false, "secret data");
            Ui(Cmd.WxSaveConfig, "公众号", "保存 AppID / AppSecret（密钥只以 DPAPI 密文落盘）。", "obj", true, "input secret fs");
            Ui(Cmd.WxCheck, "公众号", "调接口校验凭据，返回是否可用。", "obj", false, "network input secret");
            Ui(Cmd.WxDraft, "公众号", "把当前文章存进公众号草稿箱（上传图片、传封面、写正文）。", "obj", true, "network input secret data");
            Ui(Cmd.WxDrafts, "公众号", "列出公众号后台最近的草稿。", "list", false, "network secret");

            // ---------- 崩溃镜像 ----------
            Ui(Cmd.MirrorSave, "镜像", "把当前编辑内容写一份镜像，异常退出后可恢复。", "obj", true, "fs");
            Ui(Cmd.MirrorClear, "镜像", "清掉编辑镜像。", "obj", true, "fs");

            // ---------- 维护 ----------
            Ui(Cmd.DataFormat, "维护", "取数据格式世代号（必要时生成/升级并记一条历史）。", "obj", true, "data fs");
            Ui(Cmd.BackupCreate, "维护", "把 数据\\ + 信源\\ 打一份 zip 进 备份\\，保留最近 10 份。", "obj", true, "fs");
            Ui(Cmd.BackupList, "维护", "列出已有备份（名字、大小、时间）。", "list", false, "fs");
            Ui(Cmd.ExportDraft, "维护", "把当前稿件导出成 md 到 导出\\。", "obj", true, "input fs");
            Ui(Cmd.OpenFolder, "维护", "打开一个常用目录（backup/export/log/data/images，白名单）。", "obj", false, "input fs");
            Ui(Cmd.SeedDemo, "维护", "往空库里载入示例（已有内容会被拒绝，除非 force=true）。", "state", true, "input fs");
            Ui(Cmd.Diagnose, "维护", "体检：目录可写、数据可解析、格式号、凭据、备份、崩溃、WebView2，逐条给码与建议。", "obj", false, "");

            // ---------- 来源归因 ----------
            Ui(Cmd.SourceToDraft, "来源", "把一条信源线索开成存稿，并记下栏目、站点、链接。", "state", true, "input fs");
            Ui(Cmd.OriginStats, "来源", "按栏目统计开稿数（用于选题漏斗），不伪造「已发」。", "list", false, "data");

            // ---------- 窗口 ----------
            Ui(Cmd.SourceBridge, "窗口", "取本地接口的端口与信源根目录。", "obj", false, "");
            Ui(Cmd.SettingsReload, "窗口", "重读 数据\\设置.json，改配置不必重启。", "obj", false, "data");
            Ui(Cmd.OpenExternal, "窗口", "用系统浏览器打开一个 http(s) 链接。", "obj", false, "input");
            Ui(Cmd.CloseCommit, "窗口", "关窗前的保存握手：保存成功后由宿主关闭窗口。", "none", true, "conflict fs");
            Ui(Cmd.CloseAbort, "窗口", "关窗前的保存失败回执：放弃这次关闭，窗口保持打开。", "none", false, "");

            // ---------- 信源：只读 ----------
            Src(SourceCmd.Today, "信源·只读", "取某一天的信源记录（默认今天）。", "obj", false, "data input");
            Src(SourceCmd.Range, "信源·只读", "取最近 N 天的信源记录并按栏目归类。", "obj", false, "data input");
            Src(SourceCmd.Sites, "信源·只读", "取已配置的信源站点。", "list", false, "data");
            Src(SourceCmd.Logs, "信源·只读", "取采集日志的末尾 N 行。", "text", false, "fs");
            Src(SourceCmd.Bridge, "信源·只读", "取本地接口端口、信源根目录与数据根目录。", "obj", false, "");

            // ---------- 信源：线索 ----------
            Src(SourceCmd.Fetch, "信源·线索", "取一个页面的标题与正文摘要（只对白名单里的站点/地址开放）。", "obj", false, "network input");
            Src(SourceCmd.Status, "信源·线索", "取站点的登录/可达状态（会打开隐藏页面探测）。", "obj", false, "network input");
            Src(SourceCmd.Shot, "信源·线索", "给页面截一张图并落盘，返回路径。", "obj", true, "network input fs");
            Src(SourceCmd.Pick, "信源·线索", "把一条线索标成选题（keep=false 取消）。", "obj", true, "input fs");
            Src(SourceCmd.Evidence, "信源·线索", "给一条线索补证据（原文摘录、链接、时间）。", "obj", true, "input fs");
            Src(SourceCmd.AddExtra, "信源·线索", "手工补录一条线索进当天记录。", "obj", true, "input fs");

            // ---------- 信源：台账与栏目 ----------
            Src(SourceCmd.CheckLogin, "信源·台账", "检查各站点是否还处于登录态。", "obj", false, "network");
            Src(SourceCmd.Ledger, "信源·台账", "取台账（已收录、已写、已发的线索）。", "obj", false, "data");
            Src(SourceCmd.LedgerSave, "信源·台账", "保存台账。", "obj", true, "input fs");
            Src(SourceCmd.Columns, "信源·台账", "取栏目配置（名称、分类依据、关键词、站点、域名、路径）。", "obj", false, "data");
            Src(SourceCmd.ColumnsSave, "信源·台账", "保存栏目配置；删栏目会先查台账，有条目就拒绝。", "obj", true, "input conflict fs");

            // ---------- 信源：站点页签 ----------
            Src(SourceCmd.SiteOpen, "信源·页签", "打开一个站点页签。", "obj", false, "input");
            Src(SourceCmd.SiteRect, "信源·页签", "设置站点页签在窗口里的位置与大小。", "obj", false, "input");
            Src(SourceCmd.SiteReload, "信源·页签", "刷新当前站点页签。", "obj", false, "stale");
            Src(SourceCmd.SiteUrl, "信源·页签", "取当前站点页签的地址。", "text", false, "stale");
            Src(SourceCmd.SiteClose, "信源·页签", "关掉当前站点页签。", "obj", false, "stale");
            Src(SourceCmd.SiteDetect, "信源·页签", "探测当前站点页签的状态。", "obj", false, "network stale");

            // ---------- 信源：公众号页签 ----------
            Src(SourceCmd.WxTabOpen, "信源·公众号页签", "打开公众号后台页签（复用登录态）。", "obj", false, "input");
            Src(SourceCmd.WxTabShow, "信源·公众号页签", "把某个公众号页签显示出来。", "obj", false, "stale");
            Src(SourceCmd.WxTabHideAll, "信源·公众号页签", "把所有公众号页签收起来。", "obj", false, "");
            Src(SourceCmd.WxTabClose, "信源·公众号页签", "关掉一个公众号页签。", "obj", false, "stale");
            Src(SourceCmd.WxTabGo, "信源·公众号页签", "让公众号页签跳到某个地址（限公众号域名）。", "obj", false, "input network");
            Src(SourceCmd.WxTabReload, "信源·公众号页签", "刷新公众号页签。", "obj", false, "stale");
            Src(SourceCmd.WxTabRect, "信源·公众号页签", "设置公众号页签的位置与大小。", "obj", false, "input");
            Src(SourceCmd.WxTabInfo, "信源·公众号页签", "取公众号页签的编号、地址与标题。", "obj", false, "stale");
        }

        // ---------- 校验 ----------

        static void Verify()
        {
            for (int i = 0; i < Cmd.All.Length; i++) Need(Cmd.All[i], "ui");
            for (int i = 0; i < SourceCmd.All.Length; i++) Need(SourceCmd.All[i], "source");
            foreach (KeyValuePair<string, Row> pair in byName)
            {
                if (pair.Value.Group.Length == 0) throw new Exception("命令清单缺分组：" + pair.Key);
                if (pair.Value.Summary.Length < 4) throw new Exception("命令清单缺说明：" + pair.Key);
                if (Array.IndexOf(ReturnsLegend, pair.Value.Returns) < 0)
                    throw new Exception("命令清单的返回类型不在图例里：" + pair.Key + " → " + pair.Value.Returns);
                foreach (var code in Cites(pair.Value.Errors))
                    if (WbError.Find(code) == null) throw new Exception("命令清单引用了未登记的错误码：" + code + "（" + pair.Key + "）");
            }
        }

        static void Need(string name, string surface)
        {
            Row row;
            if (!byName.TryGetValue(name, out row)) throw new Exception("命令清单漏了一条命令：" + name);
            if (!row.Surfaces.Contains(surface)) throw new Exception("命令清单没标清这条命令属于哪一侧：" + name);
        }

        static IEnumerable<string> Cites(string errors)
        {
            if (string.IsNullOrEmpty(errors)) yield break;
            foreach (var s in errors.Split(new[] { ' ', ',' }, StringSplitOptions.RemoveEmptyEntries)) yield return s;
        }

        public static readonly string[] ReturnsLegend = new string[] { "state", "obj", "list", "text", "none" };

        // ---------- 输出 ----------

        /// <summary>生成清单对象。不含时间戳：同一版本编译两次应得到同一个文件，回归才能逐字节比对。</summary>
        public static J ToManifest()
        {
            var root = J.Obj();
            root.Set("schema", J.Num(Schema));
            root.Set("app", J.S("公众号内容工作台"));
            root.Set("version", J.S(Ver()));
            root.Set("dataFormat", J.Num(DataFormat.Current));
            root.Set("manifest", J.S(FileName));

            root.Set("transport", Transport());
            root.Set("legends", Legends());
            root.Set("errors", ErrorTable());

            var groups = J.Arr();
            var seen = new List<string>();
            foreach (var row in rows)
                if (!seen.Contains(row.Group)) { seen.Add(row.Group); groups.Add(J.S(row.Group)); }
            root.Set("groups", groups);

            var list = J.Arr();
            foreach (var row in rows) list.Add(RowJson(row));
            root.Set("commands", list);
            return root;
        }

        static J RowJson(Row row)
        {
            var o = J.Obj();
            o.Set("name", J.S(row.Name));
            o.Set("group", J.S(row.Group));
            o.Set("summary", J.S(row.Summary));
            o.Set("returns", J.S(row.Returns));
            o.Set("writes", J.Flag(row.Writes));
            var surface = J.Arr();
            for (int i = 0; i < row.Surfaces.Count; i++) surface.Add(J.S(row.Surfaces[i]));
            o.Set("surface", surface);
            var http = Array.IndexOf(SourceCmd.BridgeOpen, row.Name) >= 0;
            o.Set("http", http ? J.Obj()
                .Set("method", J.S(Array.IndexOf(SourceCmd.BridgePostOnly, row.Name) >= 0 ? "POST" : "GET/POST"))
                .Set("params", Params(row.Name)) : J.Null());
            var errs = J.Arr();
            foreach (var code in Cites(row.Errors)) errs.Add(J.S(code));
            if (errs.Count > 0) o.Set("errors", errs);
            return o;
        }

        /// <summary>只给本地接口开的那几条写参数：界面命令由界面自己组参数，写一半会误导外部调用。</summary>
        static J Params(string name)
        {
            var spec = "";
            if (name == SourceCmd.Today) spec = "date:s=今天(yyyy-MM-dd)";
            else if (name == SourceCmd.Range) spec = "days:n=7";
            else if (name == SourceCmd.Fetch || name == SourceCmd.Status || name == SourceCmd.Shot) spec = "url:s, site:s";
            else if (name == SourceCmd.Logs) spec = "lines:n=40";
            else if (name == SourceCmd.Pick) spec = "entry:o!, keep:b=true";
            else if (name == SourceCmd.Evidence) spec = "entry:o!";
            else if (name == SourceCmd.AddExtra) spec = "entry:o!";
            if (spec.Length == 0) return J.Arr();
            var arr = J.Arr();
            foreach (var part in spec.Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries))
            {
                var text = part.Trim();
                var p = J.Obj();
                var cut = text.IndexOf(':');
                var field = cut < 0 ? text : text.Substring(0, cut);
                var rest = cut < 0 ? "s" : text.Substring(cut + 1);
                var required = rest.IndexOf('!') >= 0;
                rest = rest.Replace("!", "");
                var def = "";
                var eq = rest.IndexOf('=');
                if (eq >= 0) { def = rest.Substring(eq + 1); rest = rest.Substring(0, eq); }
                p.Set("name", J.S(field.Trim()));
                p.Set("type", J.S(TypeName(rest.Trim())));
                p.Set("required", J.Flag(required));
                if (def.Length > 0) p.Set("default", J.S(def));
                arr.Add(p);
            }
            return arr;
        }

        static string TypeName(string t)
        {
            if (t == "n") return "number";
            if (t == "b") return "bool";
            if (t == "o") return "object";
            if (t == "a") return "array";
            return "string";
        }

        static J Transport()
        {
            var o = J.Obj();
            o.Set("ui", J.S("WebView2 postMessage：{id,cmd,params} → {id,ok:true,result} 或 {id,ok:false,error,code}。"
                + "界面上所有按钮最终都走这条。"));
            o.Set("http", J.S("本机接口 http://127.0.0.1:18080-18090，需 Authorization: Bearer <令牌>；"
                + "令牌在 %LOCALAPPDATA%\\公众号工作台\\本地接口令牌.txt，端口与 pid 在程序目录 服务.json。"
                + "只开放 commands[].http != null 的这几条，其余一律 404。"));
            o.Set("uiOnly", J.S("命令清单里 http 为 null 的命令只给界面用：外部要触发它们，请操作界面，不要照着清单构造参数。"));
            return o;
        }

        static J Legends()
        {
            var o = J.Obj();
            o.Set("returns", J.S("state=全量界面快照；obj=业务对象；list=数组；text=一段文本；none=无返回"));
            o.Set("surface", J.S("ui=界面命令（Cmd）；source=信源命令（SourceCmd），两者同名时数组里两个都有"));
            o.Set("writes", J.S("true 表示可能写盘；这类命令重试前要先看状态，不要盲目重放"));
            return o;
        }

        static J ErrorTable()
        {
            var arr = J.Arr();
            foreach (var code in WbError.Codes)
            {
                var o = J.Obj();
                o.Set("code", J.S(code.Code));
                o.Set("meaning", J.S(code.Meaning));
                o.Set("handling", J.S(code.Handling));
                arr.Add(o);
            }
            return arr;
        }

        public static string Ver()
        {
            try
            {
                var v = Assembly.GetExecutingAssembly().GetName().Version;
                return v == null ? "" : (v.Major + "." + v.Minor + "." + v.Build);
            }
            catch { return ""; }
        }
    }
}
