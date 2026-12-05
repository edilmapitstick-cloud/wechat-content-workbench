using System;
using System.IO;
using System.Text;

namespace Wb
{
    // 合集：给公众号关键词回复用的文章索引。
    // 一个合集 = 一个关键词 + 若干子栏 + 子栏下的文章条目。
    // 条目必须有线上链接（url）：草稿没有地址，关键词回复里只能挂已发表文章；
    // articleId 只是回看原稿的线索，可以为空。
    public partial class ShellForm
    {
        string CollectionsPath { get { return Path.Combine(root, "合集.json"); } }

        J CollectionsLoad()
        {
            J list = null;
            if (File.Exists(CollectionsPath))
            {
                try { list = J.Parse(File.ReadAllText(CollectionsPath, Encoding.UTF8)); }
                catch (Exception ex) { throw new Exception("合集.json 读不出来，先修好它：" + ex.Message); }
            }
            if (list == null || !list.IsArray) list = J.Arr();
            for (int i = 0; i < list.Count; i++) NormalizeCollection(list.Item(i));
            return J.Obj().Set("list", list).Set("file", J.S(CollectionsPath));
        }

        J CollectionsSave(J p)
        {
            var list = p.Prop("list");
            if (list == null || !list.IsArray) throw new Exception("合集数据不完整，没保存。");
            for (int i = 0; i < list.Count; i++) NormalizeCollection(list.Item(i));
            var text = J.Write(list);
            FileStore.WriteAtomicUnique(CollectionsPath, text);
            return J.Obj().Set("count", J.Num(list.Count));
        }

        /// <summary>老文件缺字段也照常打开：id、子栏、条目都补齐，不因为一处缺失整份打不开。</summary>
        static void NormalizeCollection(J c)
        {
            if (!c.IsObject) return;
            if (c.GetStr("id").Length == 0) c.Set("id", J.S("hj-" + Guid.NewGuid().ToString("N").Substring(0, 10)));
            if (c.Prop("name") == null) c.Set("name", J.S("未命名合集"));
            if (c.Prop("keyword") == null) c.Set("keyword", J.S(""));
            if (c.Prop("intro") == null) c.Set("intro", J.S(""));
            var sections = c.Prop("sections");
            if (sections == null || !sections.IsArray)
            {
                sections = J.Arr();
                c.Set("sections", sections);
            }
            for (int i = 0; i < sections.Count; i++)
            {
                var s = sections.Item(i);
                if (!s.IsObject) continue;
                if (s.GetStr("id").Length == 0) s.Set("id", J.S("s-" + Guid.NewGuid().ToString("N").Substring(0, 10)));
                if (s.Prop("title") == null) s.Set("title", J.S("未命名子栏"));
                var items = s.Prop("items");
                if (items == null || !items.IsArray)
                {
                    items = J.Arr();
                    s.Set("items", items);
                }
                for (int k = 0; k < items.Count; k++)
                {
                    var it = items.Item(k);
                    if (!it.IsObject) continue;
                    if (it.Prop("title") == null) it.Set("title", J.S(""));
                    if (it.Prop("url") == null) it.Set("url", J.S(""));
                    if (it.Prop("articleId") == null) it.Set("articleId", J.S(""));
                    if (it.Prop("note") == null) it.Set("note", J.S(""));
                    if (it.Prop("addedAt") == null) it.Set("addedAt", J.S(""));
                }
            }
        }
    }
}
