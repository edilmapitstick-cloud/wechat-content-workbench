using System;
using System.IO;
using System.Text;

namespace Wb
{
    /// <summary>
    /// 固定文末模板：整块文末就是一段 HTML——文案、公众号名片、企微双码、版权说明全在里面，
    /// 编辑的时候看到什么就改什么，存下来是什么插进去就是什么。
    /// 存 数据\文末模板.json；没有文件或写坏了就用代码里的默认文末。
    /// </summary>
    public class FooterTemplate
    {
        public const string FileName = "文末模板.json";

        public string Html = "";
        /// <summary>真正的模板文件在不在（不在就等于用默认）。</summary>
        public bool Stored;
        /// <summary>老版本只存了纯文本文案，双码还没在里面，需要补一次。</summary>
        public bool NeedsQr;

        public static FooterTemplate Load(string dataRoot)
        {
            var tpl = new FooterTemplate();
            var path = Path.Combine(dataRoot, FileName);
            if (!File.Exists(path)) { return tpl; }
            try
            {
                var doc = J.Parse(File.ReadAllText(path, new UTF8Encoding(false)));
                var html = doc.GetStr("html", "");
                if (html.Trim().Length > 0)
                {
                    tpl.Html = html;
                    tpl.Stored = true;
                    return tpl;
                }
                var text = doc.GetStr("text", "");
                if (text.Trim().Length > 0)
                {
                    tpl.Html = Fmt.PublishHtml(text, null, null);
                    tpl.Stored = true;
                    tpl.NeedsQr = tpl.Html.IndexOf("图片/企微二维码/", StringComparison.Ordinal) < 0;
                    return tpl;
                }
            }
            catch (Exception)
            {
                // 读坏了就当没有模板，用默认的，不让「固定文末」插不出来
            }
            return tpl;
        }

        public void Save(string dataRoot)
        {
            var html = (Html ?? "").Trim();
            if (html.Length == 0) throw new Exception("文末不能是空的。");
            Html = html;
            var o = J.Obj()
                .Set("html", J.S(html))
                .Set("updatedAt", J.S(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
            Directory.CreateDirectory(dataRoot);
            File.WriteAllText(Path.Combine(dataRoot, FileName), J.Write(o), new UTF8Encoding(false));
            Stored = true;
            NeedsQr = false;
        }
    }
}
