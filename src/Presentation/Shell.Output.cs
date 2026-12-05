using System;
using System.Reflection;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Wb
{
    // 转贴图与复制/预览
    // ShellForm 的一部分：所有成员都是一个类，只是按做的事分开写，编译后没区别。
    public partial class ShellForm
    {
        // ---------- 转贴图：先去壳断段，改字由人来定 ----------
        J CardPreview(J p)
        {
            Apply(p.Prop("payload"));
            var draft = CurrentDraft();
            if (draft == null) throw new Exception("先选一篇稿件。");
            if (draft.GetStr("kind", "article") == "card") throw new Exception("这篇已经是贴图稿。");
            var html = p.GetStr("html");
            var content = draft.GetStr("content");
            if (html.Trim().Length == 0)
            {
                var rich = draft.GetStr("richHtml");
                html = rich.Length > 0
                    ? rich
                    : Fmt.PublishHtml(content, delegate(string line) { return Blocks.Html(draft, line); });
            }
            var card = Fmt.CardTextFromArticle(html, content);
            var over = 0;
            foreach (var para in card.Text.Split(new string[] { "\r\n\r\n" }, StringSplitOptions.RemoveEmptyEntries))
                if (para.Trim().Length > 80) over++;
            var o = J.Obj();
            o.Set("text", J.S(card.Text));
            o.Set("paragraphs", J.Num(card.Paragraphs));
            o.Set("longest", J.Num(card.Longest));
            o.Set("over", J.Num(over));
            o.Set("images", J.Num(card.Images));
            o.Set("widgets", J.Num(card.Widgets));
            o.Set("tables", J.Num(card.Tables));
            o.Set("captions", J.Num(card.Captions));
            o.Set("headings", J.Num(card.Headings));
            o.Set("title", J.S(draft.GetStr("title")));
            return o;
        }

        /// <summary>把转换结果落成一篇贴图稿：放在原文同一个日期（或同在存稿箱），原文一个字不动。</summary>
        J CardCreate(J p)
        {
            Apply(p.Prop("payload"));
            var source = CurrentDraft();
            if (source == null) throw new Exception("先选一篇稿件。");
            var title = p.GetStr("title").Trim();
            if (title.Length == 0) throw new Exception("贴图稿要有标题。");
            var text = p.GetStr("text").Replace("\r\n", "\n").Replace("\r", "\n").Trim();
            if (text.Length == 0) throw new Exception("贴图文案是空的。");

            var item = J.Obj();
            item.Set("title", J.S(title));
            item.Set("kind", J.S("card"));
            item.Set("content", J.S(text));
            var note = source.GetStr("notes");
            if (note.Length > 0) item.Set("notes", J.S(note));
            // 转化分级跟着稿子走：贴图是同一篇的另一种形态，别让分级在转换时丢掉
            var grade = source.GetStr("grade");
            if (grade.Length > 0) item.Set("grade", J.S(grade));

            if (stashMode)
            {
                stashIndex = store.AppendStash(item);
            }
            else
            {
                draftIndex = store.AppendDraft(dayIndex, item);
            }
            var result = StatePackage();
            result.Set("message", J.S("已生成贴图稿，原文没动"));
            return result;
        }

        // ---------- 复制 / 预览 ----------
        /// <summary>复制一段任意纯文本（发布清单里的路径、名称等）。</summary>
        J CopyPlain(J p)
        {
            var text = p.GetStr("text");
            if (text.Trim().Length == 0) throw new Exception("没有可复制的文字。");
            Clip.SetText(text);
            return J.Obj().Set("message", J.S("已复制"));
        }

        J CopyText(J payload)
        {            var draft = CurrentDraft();
            if (draft == null) throw new Exception("请先选择稿件。");
            string text;
            if (draft.GetStr("kind") == "card")
            {
                var live = payload == null ? "" : payload.GetStr("text");
                text = live.Length > 0
                    ? Fmt.PlainPublishText(live, null)
                    : Fmt.PlainPublishText(draft.GetStr("content"), delegate(string line) { return Blocks.Text(draft, line); });
            }
            else
                text = payload == null ? Fmt.PlainPublishText(draft.GetStr("content"), null) : payload.GetStr("text").Trim();
            if (text.Length == 0) throw new Exception("正文为空，暂无可复制的文字。");
            Clip.SetText(text);
            return J.Obj().Set("message", J.S(draft.GetStr("kind") == "card" ? "已复制文案" : "已复制正文"));
        }

        J CopyRich(J payload)
        {
            var draft = CurrentDraft();
            if (draft == null || draft.GetStr("kind") == "card") throw new Exception("贴图稿件不支持复制排版。");
            var html = payload == null ? "" : payload.GetStr("html");
            var fragment = Fmt.WechatWidgets(Clean.Xiumi(html));
            var plain = payload == null ? "" : payload.GetStr("text").Trim();
            if (fragment.Length == 0 || (plain.Length == 0 && !Regex.IsMatch(fragment, "<(?:img|svg|hr)\\b")))
                throw new Exception("正文为空，暂无可复制的排版。");
            var clipFragment = Fmt.WechatClipboardFragment(fragment);
            if (!string.Equals(clipFragment, fragment, StringComparison.Ordinal))
            {
                var lines = Regex.Split(plain, "\\r?\\n");
                var kept = new List<string>();
                foreach (var line in lines)
                {
                    var t = line.Trim();
                    if (t == Fmt.ProfileLabel || t == Fmt.ProfileMarker) continue;
                    kept.Add(line);
                }
                plain = string.Join("\r\n", kept.ToArray());
            }
            Clip.SetRich(clipFragment, plain);
            // 正文里的本机图（相对路径 / base64 内嵌）公众号后台都不认，粘过去必然是破图
            var inline = Regex.Matches(fragment, "(?i)<img\\b[^>]*?\\bsrc=\"(?:data:|图片/|file:)").Count;
            if (inline > 0)
                return J.Obj().Set("message", J.S("已复制排版；正文里 " + inline + " 张本机图后台传不上去，粘贴后要重新插图，或改用「存草稿」"));
            return J.Obj().Set("message", J.S("已复制排版，可粘贴到公众号"));
        }

        J PasteRich()
        {
            var fragment = Clip.ReadHtmlFragment();
            if (string.IsNullOrEmpty(fragment)) throw new Exception("请先复制带有格式的正文或排版片段。");
            var html = Clean.Xiumi(fragment);
            if (html.Length == 0) throw new Exception("剪贴板里没有可粘贴的正文。");
            return J.Obj().Set("html", J.S(html));
        }

        J Preview(J payload)
        {
            var html = payload == null ? "" : payload.GetStr("html");
            var fragment = Fmt.WechatPreviewFragment(Clean.Xiumi(html));
            return J.Obj().Set("html", J.S(Fmt.PreviewDoc(fragment, 18, true)));
        }

        J ImageUrls(J payload)
        {
            var urls = J.Arr();
            var draft = CurrentDraft();
            var notes = draft == null ? "" : draft.GetStr("notes");
            if (notes.Length == 0) notes = CurrentContent();
            var parts = Util.SplitOnce(notes, "(?m)^配图链接[ \\t]*\\r?$");
            if (parts.Length == 2)
            {
                foreach (var line in Regex.Split(parts[1], "\\r?\\n"))
                {
                    var v = line.Trim();
                    if (Fmt.TestImageUrl(v)) urls.Add(J.S(v));
                }
            }
            var current = payload == null ? "" : payload.GetStr("selected");
            if (Fmt.TestImageUrl(current) && urls.Count == 0) urls.Add(J.S(current));
            return J.Obj().Set("urls", urls).Set("selected", J.S(current));
        }
    }
}
