using System;

namespace Wb
{
    // 固定文末：整块就是一段 HTML，文案、公众号名片、企微双码、版权说明都在里面。
    // 模板存 数据\文末模板.json；右键「固定文末」可以预览、编辑、恢复默认。
    public partial class ShellForm
    {
        /// <summary>整块文末：模板存的是什么就是什么，不再额外拼东西。</summary>
        J FooterRender(FooterTemplate tpl)
        {
            var error = "";
            var html = tpl.Html;
            if (html == null || html.Trim().Length == 0)
            {
                html = DefaultFooterHtml(ref error);
            }
            else if (tpl.NeedsQr)
            {
                // 老模板只有文案，补上双码再交出去
                html = EnsureQr(html, ref error);
            }
            return FooterRenderResult(html, error);
        }

        /// <summary>编辑窗里临时改的那一版：照原样返回，预览看到的就是将要存下的。</summary>
        J FooterPreview(string html)
        {
            if (html == null || html.Trim().Length == 0) html = "";
            return FooterRenderResult(html, "");
        }

        J FooterRenderResult(string html, string error)
        {
            return J.Obj()
                .Set("html", J.S(html))
                .Set("error", J.S(error));
        }

        /// <summary>代码里的默认文末：默认文案 + 企微双码，整块一起拼好。</summary>
        string DefaultFooterHtml(ref string error)
        {
            var html = Fmt.PublishHtml(Fmt.FooterText, null, null);
            return EnsureQr(html, ref error);
        }

        /// <summary>文末里还没有二维码图就补上（插在版权说明之前）；图像缺了也不让整块插不出去。</summary>
        string EnsureQr(string html, ref string error)
        {
            if (html.IndexOf("图片/企微二维码/", StringComparison.Ordinal) >= 0) return html;
            // 已经用秀米图床地址放的码，也算双码在里面，别重复补一对
            if (html.IndexOf("img.xiumi.us", StringComparison.Ordinal) >= 0) return html;
            try { return InsertBeforeNotes(html, WecomFooterHtml()); }
            catch (Exception ex) { error = ex.Message; return html; }
        }

        /// <summary>把企微双码插到版权说明（▌ 开头那行）之前；没有版权说明就收在文末末尾。</summary>
        static string InsertBeforeNotes(string html, string block)
        {
            if (string.IsNullOrEmpty(html) || string.IsNullOrEmpty(block)) return html;
            var at = html.IndexOf("&#9612;", StringComparison.Ordinal);
            if (at < 0) at = html.IndexOf("▌", StringComparison.Ordinal);
            if (at >= 0)
            {
                var para = html.LastIndexOf("<p", at, StringComparison.Ordinal);
                if (para > 0) return html.Substring(0, para) + block + html.Substring(para);
            }
            var section = html.LastIndexOf("</section>", StringComparison.Ordinal);
            if (section >= 0) return html.Substring(0, section) + block + html.Substring(section);
            return html + block;
        }

        /// <summary>编辑窗点「恢复默认」：只回默认的那一块，不写盘，保存才生效。</summary>
        J FooterResetPreview()
        {
            var error = "";
            var html = DefaultFooterHtml(ref error);
            return FooterRenderResult(html, error);
        }

        J FooterSave(J p)
        {
            var tpl = FooterTemplate.Load(root);
            tpl.Html = p.GetStr("html", "");
            tpl.Save(root);
            return FooterRender(tpl);
        }

        J FooterReset()
        {
            var error = "";
            var html = DefaultFooterHtml(ref error);
            var tpl = new FooterTemplate();
            tpl.Html = html;
            tpl.Save(root);
            return FooterRenderResult(html, error);
        }
    }
}
