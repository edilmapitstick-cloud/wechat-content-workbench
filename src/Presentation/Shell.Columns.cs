using System;
using System.Collections.Generic;

namespace Wb
{
    // 栏目：宿主的接线部分。规则本身在 Storage\ColumnBook.cs（纯逻辑，不碰界面、不碰台账），
    // 这里只做三件事：把栏目交给界面、把界面改完的栏目存回去、给每日线索算一次归类。
    //
    // 归类在宿主算、界面只负责显示，是为了"一套规则":如果前端再抄一遍打分逻辑，
    // 迟早出现界面显示 A 栏、台账写进 B 栏，而这种错没人会去比对。
    public partial class ShellForm
    {
        J ColumnsPayload() { return columnBook.Payload(); }

        /// <summary>保存整份栏目配置。删掉一栏之前先看台账里还有没有条目——有就拒绝，别让数据变成看不见的孤儿。</summary>
        J ColumnsSave(J p)
        {
            var incoming = p.Prop("columns");
            if (incoming == null || !incoming.IsArray) throw new Exception("没有收到栏目列表。");
            var keep = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < incoming.Count; i++)
            {
                var c = incoming.Item(i);
                if (c != null && c.IsObject) keep[c.GetStr("key").Trim()] = true;
            }
            var ledger = LedgerLoad();
            var cols = ledger.Prop("columns");
            if (cols != null && cols.IsArray)
            {
                for (int i = 0; i < cols.Count; i++)
                {
                    var c = cols.Item(i);
                    if (c == null) continue;
                    var key = c.GetStr("key");
                    if (keep.ContainsKey(key)) continue;
                    var items = c.Prop("items");
                    var n = items == null ? 0 : items.Count;
                    if (n > 0)
                        throw new Exception("「" + c.GetStr("name") + "」里还有 " + n + " 条台账，不能直接删。先把它们移到别的栏目，或导出后再删。");
                }
            }
            columnBook.Save(p);
            var result = columnBook.Payload();
            result.Set("ledger", LedgerLoad());
            result.Set("message", J.S("栏目已保存"));
            return result;
        }

        /// <summary>给一批线索补上归类结果。原始文件一个字节都不改：这是"显示时的判断"，不是"归档"。</summary>
        J ClassifyRange(J range)
        {
            if (range == null || !range.IsObject) return range;
            ClassifyList(range.Prop("subscribe"));
            ClassifyList(range.Prop("patrol"));
            ClassifyList(range.Prop("extra"));
            ClassifyList(range.Prop("topics"));
            ClassifyList(range.Prop("inspect"));
            range.Set("columns", columnBook.Columns());
            range.Set("columnsError", J.S(columnBook.Corrupt ? columnBook.LastError : ""));
            return range;
        }

        void ClassifyList(J list)
        {
            if (list == null || !list.IsArray) return;
            for (int i = 0; i < list.Count; i++)
            {
                var it = list.Item(i);
                if (it == null || !it.IsObject) continue;
                var key = columnBook.Match(it);
                it.Set("columnKey", J.S(key));
                it.Set("columnWhy", J.S(columnBook.Explain(it)));
                if (key.Length > 0)
                {
                    var name = ColumnNameOf(key);
                    if (name.Length > 0 && it.GetStr("column").Length == 0) it.Set("column", J.S(name));
                }
            }
        }

        string ColumnNameOf(string key)
        {
            var cols = columnBook.Columns();
            if (cols == null) return "";
            for (int i = 0; i < cols.Count; i++)
            {
                if (string.Equals(cols.Item(i).GetStr("key"), key, StringComparison.OrdinalIgnoreCase))
                    return cols.Item(i).GetStr("name");
            }
            return "";
        }
    }
}
