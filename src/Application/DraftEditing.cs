using System;
using System.Collections.Generic;

namespace Wb
{
    /// <summary>
    /// 「界面提交的编辑 → 稿件字段」的唯一入口。
    ///
    /// 这里放的全是"写错就麻烦"的规则：标题必填、卡片不认富文本、转化分级只有红黄蓝、
    /// 原文链接只收 http(s)、配图整体替换而不是合并、文章正文只留一份（富文本为准）。
    /// 原来这些散在 ShellForm.Apply 里，要测一条规则得先起窗口、点几下、再读事件。
    ///
    /// 只改传进来的这篇稿件，不落盘、不知道界面存在：落盘与回滚由调用方按上下文决定
    /// （稿件库还是存稿箱、保存失败要还原成哪一版）。
    /// </summary>
    public static class DraftEditing
    {
        /// <summary>
        /// 把一次编辑写进稿件，返回是否真的改了。没改就一个字段都不动（避免无谓落盘与版本号+1）。
        /// 输入不完整时抛异常，由调用方翻译成界面提示。
        /// </summary>
        public static bool ApplyEdit(J draft, J payload)
        {
            if (draft == null || payload == null || !payload.IsObject || !payload.Has("title")) return false;

            var title = payload.GetStr("title").Trim();
            if (title.Length == 0) throw new Exception("请填写稿件标题。");
            var kind = draft.GetStr("kind", "article");
            // 文章没有富文本就没法算正文，这次提交当没发生；卡片本来就是纯文本
            if (kind != "card" && !payload.Has("html")) return false;

            var text = payload.GetStr("text");
            var summary = payload.GetStr("summary").Trim();
            var audience = payload.GetStr("audience").Trim();
            // 转化分级只有红黄蓝三档；空表示还没定级，别的值一律当成没定级
            var grade = payload.GetStr("grade").Trim();
            if (grade != "red" && grade != "yellow" && grade != "blue") grade = "";
            // 配图：文章一张封面，贴图多张，都存相对路径（图片/<稿件id>/...）
            var cover = payload.GetStr("cover").Trim();
            var imagesIn = payload.Prop("images");
            var imagesKey = payload.Has("images") && imagesIn != null && imagesIn.IsArray ? J.Write(imagesIn) : null;
            // 贴图文末的「原文」：链接要能点，所以只收 http(s)，标题留空就只记链接
            var sourceUrl = payload.GetStr("sourceUrl").Trim();
            if (sourceUrl.Length > 0 && !(sourceUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || sourceUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase)))
                sourceUrl = "";
            var sourceTitle = payload.GetStr("sourceTitle").Trim();
            var notes = draft.GetStr("notes");

            string content;
            string rich = null;
            if (kind == "card")
            {
                content = text.Replace("\r", "");
            }
            else
            {
                // 正文只有一份：纯文本是"发布用正文"，富文本是"排版结果"，两者必须同源
                content = Fmt.PublishText(text);
                rich = Clean.Xiumi(payload.GetStr("html"));
                if (content.Length == 0) content = Fmt.PlainFromHtml(rich);
            }

            var changed = title != draft.GetStr("title")
                || content != draft.GetStr("content")
                || summary != draft.GetStr("summary")
                || audience != draft.GetStr("audience")
                || grade != draft.GetStr("grade")
                || cover != draft.GetStr("cover")
                || sourceUrl != draft.GetStr("sourceUrl")
                || sourceTitle != draft.GetStr("sourceTitle")
                || (imagesKey != null && imagesKey != J.Write(draft.Prop("images") == null ? J.Arr() : draft.Prop("images")));
            if (rich != null && !string.Equals(draft.GetStr("richHtml"), rich, StringComparison.Ordinal)) changed = true;
            if (!changed) return false;

            draft.Set("title", J.S(title));
            draft.Set("content", J.S(content));
            if (kind != "card") draft.Set("bodySource", J.S(rich.Length > 0 ? "rich" : "text"));
            if (summary.Length > 0) draft.Set("summary", J.S(summary)); else draft.Remove("summary");
            if (audience.Length > 0) draft.Set("audience", J.S(audience)); else draft.Remove("audience");
            if (grade.Length > 0) draft.Set("grade", J.S(grade)); else draft.Remove("grade");
            if (cover.Length > 0) draft.Set("cover", J.S(cover)); else draft.Remove("cover");
            if (sourceUrl.Length > 0) draft.Set("sourceUrl", J.S(sourceUrl)); else draft.Remove("sourceUrl");
            if (sourceUrl.Length > 0 && sourceTitle.Length > 0) draft.Set("sourceTitle", J.S(sourceTitle)); else draft.Remove("sourceTitle");
            if (imagesKey != null)
            {
                var list = J.Parse(imagesKey);
                var kept = J.Arr();
                if (list.IsArray) for (int i = 0; i < list.Items.Count; i++) kept.Add(list.Items[i]);
                draft.Set("images", kept);
            }
            if (notes.Length > 0) draft.Set("notes", J.S(notes)); else draft.Remove("notes");
            if (rich != null) draft.Set("richHtml", J.S(rich));
            return true;
        }
    }
}
