using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace Wb
{
    // 常驻台账：按栏目存「现在到底是怎么规定的」这类长期有效的条目。
    // 与每日线索流分开：采集脚本只写每日记录，台账只由人（或确认过的 agent）改。
    // 每条带核对日期和修订说明，改之前把整份文件归档到 台账历史，历史版本可追。
    public partial class ShellForm
    {
        string LedgerPath { get { return Path.Combine(sourceRoot, "台账.json"); } }
        string LedgerHistoryDir { get { return Path.Combine(sourceRoot, "台账历史"); } }

        // 栏目不再写死在这里：顺序、名称、依据都来自 信源\栏目.json（ColumnBook）。
        // 台账文件里只存"栏目 key + 条目"，名称与顺序显示时按配置来，改名字不用动数据。
        J LedgerSkeleton()
        {
            var o = J.Obj();
            var cols = J.Arr();
            var book = columnBook.Columns();
            for (int i = 0; i < book.Count; i++)
            {
                var c = J.Obj();
                c.Set("key", J.S(book.Item(i).GetStr("key")));
                c.Set("name", J.S(book.Item(i).GetStr("name")));
                c.Set("items", J.Arr());
                cols.Add(c);
            }
            o.Set("columns", cols);
            return o;
        }

        /// <summary>读台账；文件不存在就落一份空骨架。配置里的栏目缺失就补，旧栏目按规矩处理。</summary>
        J LedgerLoad()
        {
            J data = null;
            try
            {
                if (File.Exists(LedgerPath)) data = J.Parse(File.ReadAllText(LedgerPath, Encoding.UTF8));
            }
            catch (Exception ex)
            {
                Browser.Diag("ledger load fail " + ex.Message);
                throw new Exception("台账.json 读不出来，先修好它：" + ex.Message);
            }
            var skeleton = LedgerSkeleton();
            var dirty = data == null || !data.IsObject;
            var o = dirty ? skeleton : data;
            var cols = o.Prop("columns");
            if (cols == null || !cols.IsArray) { cols = J.Arr(); o.Set("columns", cols); dirty = true; }

            // 重排成「配置里有的（按配置顺序）+ 配置里没有但还有条目的（旧栏目，标 orphan）」
            var book = columnBook.Columns();
            var ordered = J.Arr();
            for (int i = 0; i < book.Count; i++)
            {
                var def = book.Item(i);
                var key = def.GetStr("key");
                var c = FindLedgerColumn(cols, key);
                if (c == null)
                {
                    c = J.Obj();
                    c.Set("key", J.S(key));
                    c.Set("items", J.Arr());
                    dirty = true;
                }
                if (c.GetStr("name") != def.GetStr("name")) { c.Set("name", J.S(def.GetStr("name"))); dirty = true; }
                var items0 = c.Prop("items");
                if (items0 == null || !items0.IsArray) { c.Set("items", J.Arr()); dirty = true; }
                ordered.Add(c);
            }
            for (int i = 0; i < cols.Count; i++)
            {
                var c = cols.Item(i);
                if (c == null || !c.IsObject) { dirty = true; continue; }
                var key = c.GetStr("key");
                var known = false;
                for (int k = 0; k < book.Count; k++)
                    if (string.Equals(book.Item(k).GetStr("key"), key, StringComparison.OrdinalIgnoreCase)) { known = true; break; }
                if (known) continue;
                var items = c.Prop("items");
                var n = items == null ? 0 : items.Count;
                if (n == 0) { dirty = true; continue; }   // 空栏目直接丢掉，不占位置
                // 有条目的旧栏目留着并标 orphan：界面上显示为"已停用"，能看、能导出，但不许再往里写
                if (!c.GetBool("orphan", false)) { c.Set("orphan", J.Flag(true)); dirty = true; }
                ordered.Add(c);
            }
            o.Set("columns", ordered);
            if (dirty) WriteLedger(o);
            return o;
        }

        static J FindLedgerColumn(J cols, string key)
        {
            for (int i = 0; i < cols.Count; i++)
            {
                var c = cols.Item(i);
                if (c.GetStr("key") == key) return c;
            }
            return null;
        }

        static J ReplaceItem(J items, int at, J value)
        {
            var outArr = J.Arr();
            for (int i = 0; i < items.Count; i++) outArr.Add(i == at ? value : items.Item(i));
            return outArr;
        }

        void WriteLedger(J data)
        {
            Directory.CreateDirectory(sourceRoot);
            if (File.Exists(LedgerPath))
            {
                // 每次写之前留一份，方便回头看「这条是哪天改的、改成什么」
                Directory.CreateDirectory(LedgerHistoryDir);
                var name = "台账-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".json";
                File.Copy(LedgerPath, Path.Combine(LedgerHistoryDir, name), true);
            }
            File.WriteAllText(LedgerPath, J.Write(data), new UTF8Encoding(false));
        }

        /// <summary>写一条台账：id 空=新建，有 id=修订。note 写这次改了什么，进修订记录。
        /// check=true 只更新核对日期（内容没变，不算更新）。</summary>
        J LedgerSave(J p)
        {
            var column = p.GetStr("column");
            var note = p.GetStr("note").Trim();
            var onlyCheck = p.GetBool("check", false);
            var item = p.Prop("item");
            if (onlyCheck && item == null) throw new Exception("核对需要给出条目");
            if (!onlyCheck && item == null) throw new Exception("没有要写的条目");
            var data = LedgerLoad();
            var cols = data.Prop("columns");
            var col = FindLedgerColumn(cols, column);
            if (col == null) throw new Exception("没有这一栏：" + column);
            if (col.GetBool("orphan", false))
                throw new Exception("「" + col.GetStr("name") + "」已经不在栏目配置里（停用状态），不能再写。要到「栏目管理」里把它加回来，或把条目移到别的栏目。");
            var items = col.Prop("items");
            var now = DateTime.Now;
            var today = now.ToString("yyyy-MM-dd");
            var stamp = now.ToString("yyyy-MM-dd HH:mm");

            var id = item.GetStr("id");
            int at = -1;
            if (id.Length > 0)
                for (int i = 0; i < items.Count; i++)
                    if (items.Item(i).GetStr("id") == id) { at = i; break; }

            J fresh;
            if (at < 0)
            {
                if (onlyCheck) throw new Exception("这条台账已经不存在：" + id);
                fresh = J.Parse(J.Write(item));
                if (id.Length == 0) id = Guid.NewGuid().ToString("N").Substring(0, 8);
                fresh.Set("id", J.S(id));
                fresh.Set("rev", J.Num(1));
                fresh.Set("updated", J.S(today));
                fresh.Set("checked", J.S(today));
                var revs = J.Arr();
                revs.Add(J.S(stamp + " 新建" + (note.Length > 0 ? "：" + note : "")));
                fresh.Set("修订", revs);
                items.Add(fresh);
            }
            else
            {
                var old = items.Item(at);
                if (onlyCheck)
                {
                    fresh = J.Parse(J.Write(old));
                    fresh.Set("checked", J.S(today));
                }
                else
                {
                    var rev = old.GetInt("rev", 1) + 1;
                    var revs = old.Prop("修订");
                    var list = J.Arr();
                    if (revs != null && revs.IsArray) for (int i = 0; i < revs.Count; i++) list.Add(revs.Item(i));
                    list.Add(J.S(stamp + " 修订" + (note.Length > 0 ? "：" + note : "")));
                    fresh = J.Parse(J.Write(item));
                    fresh.Set("id", J.S(old.GetStr("id")));
                    fresh.Set("rev", J.Num(rev));
                    fresh.Set("updated", J.S(today));
                    fresh.Set("checked", J.S(today));
                    fresh.Set("修订", list);
                }
                col.Set("items", ReplaceItem(items, at, fresh));
            }
            data.Set("updatedAt", J.S(stamp));
            WriteLedger(data);
            var result = LedgerLoad();
            result.Set("message", J.S(onlyCheck ? "已记录核对日期" : (at < 0 ? "已收进台账" : "已修订，第 " + fresh.GetInt("rev", 1) + " 版")));
            return result;
        }
    }
}
