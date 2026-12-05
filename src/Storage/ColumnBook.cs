using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace Wb
{
    /// <summary>
    /// 栏目：信源的分类方式。原来六栏（展会/卖场/公积金/补贴/政策/办事）写死在三个地方——
    /// 界面导航的 HTML、前端的 LEDGER_COLUMNS、宿主的 LedgerColumns——换个号做别的领域，
    /// 不改代码就没有一栏对得上；而"这条算哪一栏"全靠采集脚本在条目里塞一个 column 字符串，
    /// 塞错、漏塞、改名都不会报错，界面只会静悄悄地少一条。
    ///
    /// 现在栏目是一份配置文件 信源\栏目.json，每栏三样东西：
    ///   name    栏目名称，界面上显示的字；
    ///   basis   分类依据，一句话说清"什么样的东西属于这一栏"（给人看，也是以后让 AI 归类的口径）；
    ///   match   匹配规则（给程序看）：keywords / exclude / sites / domains / paths。
    /// 依据和规则分开，是因为依据要能被审阅、规则要能被执行，混在一起两头都做不好。
    ///
    /// 归类只读，不改写 每日记录 里的原始文件。命中不了任何一栏的条目显示为"未归类"，
    /// 不硬塞——硬塞比不归类更糟，因为它会让人以为自己看全了。
    /// </summary>
    public class ColumnBook
    {
        public readonly string Path;
        public string LastError = "";
        public bool Corrupt;

        J data;

        public ColumnBook(string sourceRoot)
        {
            Path = System.IO.Path.Combine(sourceRoot, "栏目.json");
        }

        static readonly Regex KeyPattern = new Regex("^[a-z][a-z0-9_]{0,23}$", RegexOptions.CultureInvariant);

        // ---------- 种子 ----------
        // 默认六栏刻意不带领域词：本地生活、家装、母婴、餐饮都能直接用，想加"公积金"这种专题栏，
        // 在界面上加一栏、把关键词和站点填进去即可，不需要改代码。
        static J SeedDocument()
        {
            var cols = J.Arr();
            cols.Add(SeedColumn("policy", "政策与法规", 10,
                "主管部门发布的规章、通知、征求意见稿：与内容或经营合规直接相关，有明确发文机关和文号。",
                new string[] { "通知", "办法", "规定", "条例", "征求意见", "公告", "标准", "规范" },
                new string[] { "招聘", "中标结果", "成交公告" },
                new string[0], new string[] { "gov.cn" }, new string[0]));
            cols.Add(SeedColumn("service", "办事与入口", 20,
                "在线办事、查询入口、办理指南：长期可用，不随某次活动结束而失效。",
                new string[] { "办事", "指南", "办理", "查询入口", "服务大厅", "一网通办" },
                new string[] { "招聘", "采购" },
                new string[0], new string[] { "gov.cn" }, new string[] { "/bsfw", "/zwfw", "/service" }));
            cols.Add(SeedColumn("subsidy", "申报与补贴", 30,
                "有申报窗口期、要交材料清单的补贴、奖励与扶持：重点看截止日和申报条件。",
                new string[] { "补贴", "扶持", "申报", "奖励", "资助", "专项资金", "以旧换新" },
                new string[] { "名单公示", "结果公示" },
                new string[0], new string[0], new string[0]));
            cols.Add(SeedColumn("event", "活动与展会", 40,
                "展会、开业、周年庆、促销活动等有时效的线下节点：过期就该从可写里拿掉。",
                new string[] { "展会", "博览", "开业", "周年庆", "活动", "论坛", "市集" },
                new string[] { "招聘", "招标" },
                new string[0], new string[0], new string[0]));
            cols.Add(SeedColumn("market", "商品与市场", 50,
                "卖场、品牌、商品的价格与供给变化：调价、上新、闭店、开城这类能写成消费向内容的。",
                new string[] { "价格", "调价", "上新", "促销", "门店", "闭店", "卖场", "开业" },
                new string[] { "招聘", "加盟广告" },
                new string[0], new string[0], new string[0]));
            cols.Add(SeedColumn("other", "其他线索", 90,
                "暂时归不了类的线索。定期回看，要么补规则、要么删掉，不要让它变成垃圾桶。",
                new string[0], new string[0], new string[0], new string[0], new string[0]));

            var doc = J.Obj();
            doc.Set("version", J.Num(1));
            doc.Set("updatedAt", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm")));
            doc.Set("columns", cols);
            return doc;
        }

        static J SeedColumn(string key, string name, int order, string basis,
            string[] keywords, string[] exclude, string[] sites, string[] domains, string[] paths)
        {
            var match = J.Obj();
            match.Set("keywords", StrArray(keywords));
            match.Set("exclude", StrArray(exclude));
            match.Set("sites", StrArray(sites));
            match.Set("domains", StrArray(domains));
            match.Set("paths", StrArray(paths));

            var c = J.Obj();
            c.Set("key", J.S(key));
            c.Set("name", J.S(name));
            c.Set("order", J.Num(order));
            c.Set("basis", J.S(basis));
            c.Set("match", match);
            return c;
        }

        static J StrArray(string[] values)
        {
            var arr = J.Arr();
            if (values != null) for (int i = 0; i < values.Length; i++) arr.Add(J.S(values[i]));
            return arr;
        }

        // ---------- 读 ----------
        public J Load()
        {
            if (data != null) return data;
            var seed = SeedDocument();
            if (!File.Exists(Path))
            {
                data = seed;
                try { FileStore.WriteAtomic(Path, J.Write(seed), false); }
                catch (Exception ex) { LastError = "栏目.json 写不出来：" + ex.Message; }
                return data;
            }
            J parsed;
            try { parsed = J.Parse(File.ReadAllText(Path, FileStore.Utf8)); }
            catch (Exception ex)
            {
                // 读不懂就按种子用，但绝不回写：这是别人（或人）正在改的文件
                Corrupt = true;
                LastError = "栏目.json 读不出来（" + ex.Message + "），先修文件；这一轮按默认栏目显示，不会覆盖它。";
                data = seed;
                return data;
            }
            var cols = parsed != null && parsed.IsObject ? parsed.Prop("columns") : null;
            if (cols == null || !cols.IsArray || cols.Count == 0)
            {
                Corrupt = true;
                LastError = "栏目.json 里没有栏目数组，先修文件；这一轮按默认栏目显示，不会覆盖它。";
                data = seed;
                return data;
            }
            var bad = "";
            for (int i = 0; i < cols.Count && bad.Length == 0; i++)
            {
                var c = cols.Item(i);
                if (c == null || !c.IsObject) { bad = "第 " + (i + 1) + " 个栏目不是对象"; break; }
                var key = c.GetStr("key");
                if (!KeyPattern.IsMatch(key)) { bad = "第 " + (i + 1) + " 个栏目的 key 不合法（" + key + "），只允许小写字母开头、字母数字下划线"; break; }
                if (c.GetStr("name").Trim().Length == 0) { bad = "第 " + (i + 1) + " 个栏目没有名称"; break; }
            }
            if (bad.Length > 0)
            {
                Corrupt = true;
                LastError = "栏目.json " + bad + "；先修文件，这一轮不写它。";
                data = seed;
                return data;
            }
            data = parsed;
            return data;
        }

        public J Columns() { return Load().Prop("columns"); }

        /// <summary>丢给界面的形状：栏目数组 + 读坏时的原因（界面要显式提示，不能装作没事）。</summary>
        public J Payload()
        {
            var doc = Load();
            var o = J.Obj();
            o.Set("columns", doc.Prop("columns"));
            o.Set("corrupt", J.Flag(Corrupt));
            o.Set("error", J.S(LastError));
            return o;
        }

        /// <summary>key 或名称都能认：采集脚本和历史数据里 two 种写法都出现过。</summary>
        public string ResolveKey(string reference)
        {
            var text = (reference ?? "").Trim();
            if (text.Length == 0) return null;
            var cols = Columns();
            for (int i = 0; i < cols.Count; i++)
            {
                var c = cols.Item(i);
                if (string.Equals(c.GetStr("key"), text, StringComparison.OrdinalIgnoreCase)) return c.GetStr("key");
            }
            for (int i = 0; i < cols.Count; i++)
            {
                var c = cols.Item(i);
                if (string.Equals(c.GetStr("name"), text, StringComparison.Ordinal)) return c.GetStr("key");
            }
            return null;
        }

        // ---------- 归类 ----------
        /// <summary>
        /// 一条记录属于哪一栏。顺序：条目自己写的 column（人工指定优先）→ 命中规则 → 空（未归类）。
        /// 规则命中给分：域名 4、路径 3、站点 3、第一个关键词 2、之后每个 +1；命中排除词该栏直接不参与。
        /// 2 分才算命中：单独一个"活动"这种泛词不该把整页都吞进同一栏。
        /// </summary>
        public string Match(J item)
        {
            if (item == null) return "";
            var explicitKey = ResolveKey(item.GetStr("column"));
            if (explicitKey != null) return explicitKey;
            var cols = Columns();
            var bestKey = "";
            var bestScore = 0;
            for (int i = 0; i < cols.Count; i++)
            {
                var c = cols.Item(i);
                if (c.GetBool("orphan", false)) continue;
                var score = Score(c, item);
                if (score > bestScore) { bestScore = score; bestKey = c.GetStr("key"); }
            }
            return bestKey;
        }

        /// <summary>归类结果的可读理由，界面上鼠标停一下能看到"为什么算这一栏"。</summary>
        public string Explain(J item)
        {
            if (item == null) return "";
            var explicitKey = ResolveKey(item.GetStr("column"));
            if (explicitKey != null) return "条目自己写了栏目：" + explicitKey;
            var cols = Columns();
            var bestKey = "";
            var bestScore = 0;
            for (int i = 0; i < cols.Count; i++)
            {
                var c = cols.Item(i);
                if (c.GetBool("orphan", false)) continue;
                var score = Score(c, item);
                if (score > bestScore) { bestScore = score; bestKey = c.GetStr("key"); }
            }
            if (bestKey.Length == 0) return "没有命中任何栏目的规则";
            return "命中 " + bestKey + " 的规则（" + bestScore + " 分）";
        }

        static int Score(J column, J item)
        {
            var match = column.Prop("match");
            if (match == null || !match.IsObject) return 0;
            var text = (item.GetStr("title") + " " + item.GetStr("note") + " " +
                        item.GetStr("publisher") + " " + item.GetStr("summary")).ToLowerInvariant();

            var excludes = Strings(match, "exclude");
            for (int i = 0; i < excludes.Length; i++)
                if (excludes[i].Length > 0 && text.IndexOf(excludes[i].ToLowerInvariant(), StringComparison.Ordinal) >= 0) return 0;

            var url = item.GetStr("url");
            if (url.Length == 0) url = item.GetStr("listUrl");
            if (url.Length == 0) url = item.GetStr("link");
            var host = "";
            var pathQuery = "";
            Uri uri;
            if (url.Length > 0 && Uri.TryCreate(url, UriKind.Absolute, out uri))
            {
                host = uri.Host.ToLowerInvariant();
                pathQuery = (uri.PathAndQuery ?? "").ToLowerInvariant();
            }

            var score = 0;
            var domains = Strings(match, "domains");
            for (int i = 0; i < domains.Length; i++)
            {
                var d = domains[i].ToLowerInvariant();
                if (d.Length > 0 && host.Length > 0 && (host == d || host.EndsWith("." + d, StringComparison.Ordinal))) { score += 4; break; }
            }
            var paths = Strings(match, "paths");
            for (int i = 0; i < paths.Length; i++)
            {
                var p = paths[i].ToLowerInvariant();
                if (p.Length > 0 && pathQuery.Length > 0 && pathQuery.IndexOf(p, StringComparison.Ordinal) >= 0) { score += 3; break; }
            }
            var sites = Strings(match, "sites");
            for (int i = 0; i < sites.Length; i++)
            {
                var s = sites[i].ToLowerInvariant();
                if (s.Length > 0 && text.IndexOf(s, StringComparison.Ordinal) >= 0) { score += 3; break; }
            }
            var keywords = Strings(match, "keywords");
            var hits = 0;
            for (int i = 0; i < keywords.Length; i++)
            {
                var k = keywords[i].ToLowerInvariant();
                if (k.Length > 0 && text.IndexOf(k, StringComparison.Ordinal) >= 0) hits++;
            }
            if (hits > 0) score += (hits == 1 ? 2 : 2 + hits);
            return score >= 2 ? score : 0;
        }

        static string[] Strings(J obj, string name)
        {
            var arr = obj.Prop(name);
            if (arr == null || !arr.IsArray) return new string[0];
            var list = new List<string>();
            for (int i = 0; i < arr.Count; i++)
            {
                var s = (arr.Item(i) == null ? "" : arr.Item(i).Text).Trim();
                if (s.Length > 0) list.Add(s);
            }
            return list.ToArray();
        }

        // ---------- 写 ----------
        /// <summary>
        /// 整份保存（界面"栏目管理"用）。校验不过一律拒绝、不落盘：
        /// 栏目是分类依据，一旦写进半套，后面所有归类都是错的，而且没人看得出错在哪。
        /// </summary>
        public J Save(J payload)
        {
            if (Corrupt)
                throw new Exception("栏目.json 现在读不出来（" + LastError + "），先修好文件再改栏目。这次没有写入。");
            var incoming = payload == null ? null : payload.Prop("columns");
            if (incoming == null || !incoming.IsArray || incoming.Count == 0)
                throw new Exception("至少要保留一个栏目。");
            if (incoming.Count > 24)
                throw new Exception("栏目最多 24 个。再多就不是分类，是给自己找麻烦。");

            var seenKeys = new Dictionary<string, int>();
            var seenNames = new Dictionary<string, int>();
            var clean = new List<J>();
            for (int i = 0; i < incoming.Count; i++)
            {
                var c = CleanColumn(incoming.Item(i), i);
                var key = c.GetStr("key");
                var name = c.GetStr("name");
                if (seenKeys.ContainsKey(key)) throw new Exception("栏目 key 重复：" + key);
                if (seenNames.ContainsKey(name)) throw new Exception("栏目名称重复：" + name);
                seenKeys[key] = i;
                seenNames[name] = i;
                clean.Add(c);
            }
            // 按 order 稳定排序：同 order 保持界面里的先后
            for (int i = 1; i < clean.Count; i++)
            {
                var cur = clean[i];
                var j = i - 1;
                while (j >= 0 && clean[j].GetInt("order", 0) > cur.GetInt("order", 0)) { clean[j + 1] = clean[j]; j--; }
                clean[j + 1] = cur;
            }
            var cols = J.Arr();
            for (int i = 0; i < clean.Count; i++) cols.Add(clean[i]);

            var doc = J.Obj();
            doc.Set("version", J.Num(1));
            doc.Set("updatedAt", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm")));
            doc.Set("columns", cols);
            FileStore.WriteAtomicUnique(Path, J.Write(doc), true);
            data = doc;
            Corrupt = false;
            LastError = "";
            return doc;
        }

        J CleanColumn(J raw, int index)
        {
            if (raw == null || !raw.IsObject) throw new Exception("第 " + (index + 1) + " 个栏目不是对象。");
            var key = raw.GetStr("key").Trim().ToLowerInvariant();
            if (key.Length == 0) key = "col" + (index + 1);
            if (!KeyPattern.IsMatch(key))
                throw new Exception("栏目 key 不合法：" + key + "（小写字母开头，字母/数字/下划线，最长 24 位）。");
            var name = raw.GetStr("name").Trim();
            if (name.Length == 0) throw new Exception("栏目「" + key + "」没有名称。");
            if (name.Length > 20) throw new Exception("栏目名称太长：" + name + "（最多 20 字）。");
            var basis = raw.GetStr("basis").Trim();
            if (basis.Length > 400) throw new Exception("栏目「" + name + "」的分类依据太长（最多 400 字）。");

            var matchIn = raw.Prop("match");
            var match = J.Obj();
            match.Set("keywords", CleanList(matchIn, "keywords", name, 40, 40));
            match.Set("exclude", CleanList(matchIn, "exclude", name, 40, 40));
            match.Set("sites", CleanList(matchIn, "sites", name, 30, 60));
            match.Set("domains", CleanList(matchIn, "domains", name, 30, 80));
            match.Set("paths", CleanList(matchIn, "paths", name, 30, 80));

            var c = J.Obj();
            c.Set("key", J.S(key));
            c.Set("name", J.S(name));
            c.Set("order", J.Num(raw.GetInt("order", (index + 1) * 10)));
            c.Set("basis", J.S(basis));
            c.Set("match", match);
            return c;
        }

        static J CleanList(J match, string name, string columnName, int maxCount, int maxLength)
        {
            var outArr = J.Arr();
            if (match == null || !match.IsObject) return outArr;
            var arr = match.Prop(name);
            if (arr == null || !arr.IsArray) return outArr;
            var seen = new Dictionary<string, bool>();
            for (int i = 0; i < arr.Count && outArr.Count < maxCount; i++)
            {
                var s = (arr.Item(i) == null ? "" : arr.Item(i).Text).Trim();
                if (s.Length == 0) continue;
                if (s.Length > maxLength) throw new Exception("栏目「" + columnName + "」的 " + name + " 里有超长项：" + s.Substring(0, 12) + "…（最多 " + maxLength + " 字）。");
                if (seen.ContainsKey(s)) continue;
                seen[s] = true;
                outArr.Add(J.S(s));
            }
            return outArr;
        }
    }
}
