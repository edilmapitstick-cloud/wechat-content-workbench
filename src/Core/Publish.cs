using System;
using System.Collections.Generic;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace Wb
{
    /// <summary>公众号排版：文本 → 微信 HTML。逐条对齐旧版 公众号排版.ps1 的输出。</summary>
    public static class Fmt
    {
        public const string ProfileMarker = "[[示例公众号账号名片]]";
        public const string ProfileLabel = "公众号名片 · 示例公众号";

        /// <summary>
        /// 固定开头图：所有文章正文最前面都放这一张。
        /// 默认留空，也就是不插开头图。填自己的图地址后自动生效。
        /// 地址必须放在微信放行的域名上（公众号后台图片库、秀米这类编辑器），普通图床粘进后台会被过滤。
        /// </summary>
        /// <summary>开头图地址：来自 数据\设置.json 的 headerImageUrl，留空就不插。</summary>
        public static string HeaderImageUrl { get { return Settings.Current.HeaderImageUrl; } }

        /// <summary>开头图整块 HTML。每次现算：配置可以在运行中被重读，不该在类型初始化时定死。</summary>
        public static string HeaderMarkup { get { return BuildHeaderMarkup(); } }

        static string BuildHeaderMarkup()
        {
            if (HeaderImageUrl.Length == 0) return "";
            return "<section style=\"text-align:center;margin:0 0 10px;line-height:0;\">"
                + "<section style=\"max-width:100%;vertical-align:middle;display:inline-block;line-height:0;width:100%;box-sizing:border-box;\">"
                + "<img src=\"" + HeaderImageUrl + "\" alt=\"\" style=\"vertical-align:middle;max-width:100%;width:100%;box-sizing:border-box;\">"
                + "</section></section>";
        }

        static string WidgetAttr(string openTag, string name)
        {
            var m = Regex.Match(openTag, "\\b" + Regex.Escape(name) + "=\"([^\"]*)\"", RegexOptions.IgnoreCase);
            return m.Success ? m.Groups[1].Value : "";
        }

        /// <summary>
        /// 复制到公众号前，把工作台的组件块翻译成微信认识的结构：
        /// 小程序 → mp-common-miniprogram / 带 data-miniprogram-* 的 a 标签；图注、表格原样保留；
        /// 视频号、音频、地理位置、商品、投票这些后台组件，粘贴带不过去，直接剔除，留给发布清单去后台插。
        /// </summary>
        public static string WechatWidgets(string html)
        {
            if (string.IsNullOrEmpty(html) || html.IndexOf("data-wb-", StringComparison.Ordinal) < 0) return html;
            var text = WidgetBlock.Replace(html, delegate(Match m)
            {
                var type = m.Groups[2].Value;
                var inner = m.Groups[3].Value;
                var open = m.Value.Substring(0, m.Value.IndexOf('>') + 1);
                if (type == "mp-card")
                {
                    return "<mp-common-miniprogram data-miniprogram-appid=\"" + WidgetAttr(open, "data-miniprogram-appid")
                        + "\" data-miniprogram-path=\"" + WidgetAttr(open, "data-miniprogram-path")
                        + "\" data-miniprogram-title=\"" + WidgetAttr(open, "data-miniprogram-title")
                        + "\" data-miniprogram-imageurl=\"" + WidgetAttr(open, "data-miniprogram-imageurl")
                        + "\" data-miniprogram-type=\"card\"></mp-common-miniprogram>";
                }
                if (type == "mp-text" || type == "mp-image")
                {
                    return "<p><a data-miniprogram-appid=\"" + WidgetAttr(open, "data-miniprogram-appid")
                        + "\" data-miniprogram-path=\"" + WidgetAttr(open, "data-miniprogram-path")
                        + "\" href=\"\">" + inner + "</a></p>";
                }
                if (type == "caption")
                    return "<p style=\"margin:6px 0 18px;font-size:12px;line-height:1.7;color:#8A8F99;text-align:center;\">" + inner + "</p>";
                if (type == "table")
                    return Regex.Replace(m.Value, "\\s+data-wb-\\w+=\"[^\"]*\"", "");
                return "";
            });
            return Regex.Replace(text, "\\s+data-wb-\\w+=\"[^\"]*\"", "");
        }

        // 工作台里的「组件」块（小程序、后台组件占位、图注、表格）：带 data-wb-widget 标记。
        static readonly Regex WidgetBlock = new Regex("(?is)<(p|section|table|a)\\b[^>]*\\bdata-wb-widget=\"([\\w-]+)\"[^>]*>(.*?)</\\1>");
        public static readonly Regex ProfilePattern = new Regex("(?is)<p\\b[^>]*\\sdata-wechat-profile=\"workbench\"[^>]*>.*?</p>", RegexOptions.None);
        public static readonly Regex BoundaryPattern = new Regex("(?m)^(?:微信分享摘要|内部追溯|配图链接)[ \t]*\\r?$", RegexOptions.None);
        public static readonly Regex NotesBoundaryPattern = new Regex("(?m)^(?:内部追溯|配图链接)[ \t]*\\r?$", RegexOptions.None);
        public static readonly Regex SummaryPattern = new Regex("(?ms)^微信分享摘要[ \t]*(?:\\r?\\n|\\z)(.*?)(?=^(?:内部追溯|配图链接)[ \t]*\\r?$|\\z)", RegexOptions.None);

        // 公众号名片：来自 数据\设置.json 的 profile* 字段。ProfileId 留空就不插名片块，
        // 正文里的名片占位行会被抹掉。这几项在公众号后台「设置与开发 → 账号信息」里能看到。
        public static string ProfileNickname { get { return Settings.Current.ProfileNickname; } }
        public static string ProfileAlias { get { return Settings.Current.ProfileAlias; } }
        public static string ProfileId { get { return Settings.Current.ProfileId; } }
        public static string ProfileSignature { get { return Settings.Current.ProfileSignature; } }
        public static string ProfileAvatar { get { return Settings.Current.ProfileAvatar; } }

        public static string ProfileMarkup
        {
            get
            {
                if (ProfileId.Length == 0) return "";
                var nickname = ArticleHtmlText(ProfileNickname);
                var signature = ArticleHtmlText(ProfileSignature);
                return "<section class=\"mp_profile_iframe_wrp custom_select_card_wrp\" nodeleaf=\"\" style=\"margin-bottom:16px;\"><mp-common-profile class=\"mpprofile js_uneditable custom_select_card mp_profile_iframe\" data-pluginname=\"mpprofile\" "
                    + "data-nickname=\"" + nickname + "\" data-alias=\"" + ProfileAlias + "\" data-from=\"0\" data-headimg=\"http://" + ProfileAvatar + "\" data-signature=\"" + signature + "\" "
                    + "data-id=\"" + ProfileId + "\" data-is_biz_ban=\"0\" data-servicetype=\"0\" data-verify_status=\"2\"></mp-common-profile></section>\n";
            }
        }

        public static string ProfilePreview
        {
            get
            {
                if (ProfileId.Length == 0) return "";
                var nickname = ArticleHtmlText(ProfileNickname);
                var signature = ArticleHtmlText(ProfileSignature);
                var avatar = ProfileAvatar.Length == 0
                    ? ""
                    : "    <img src=\"https://" + ProfileAvatar + "\" alt=\"\" referrerpolicy=\"no-referrer\" style=\"width:44px;height:44px;flex:none;object-fit:cover;border-radius:50%;background:#eee;\">\n";
                return "<section aria-label=\"公众号名片\" style=\"box-sizing:border-box;max-width:350px;margin:10px auto 16px;background:#f7f7f7;border-radius:8px;padding:14px 14px 6px;\">\n"
                    + "  <div style=\"display:flex;align-items:center;gap:10px;padding:2px 0 12px;\">\n"
                    + avatar
                    + "    <div style=\"min-width:0;flex:1;\">\n"
                    + "      <p style=\"font-size:17px;font-weight:600;line-height:1.45;color:#191919;\">" + nickname + " <span aria-label=\"已认证\" style=\"display:inline-grid;place-items:center;width:12px;height:12px;vertical-align:2px;border-radius:50%;background:#1684ff;color:#fff;font-size:9px;line-height:1;\">&#10003;</span></p>\n"
                    + "      <p style=\"font-size:13px;line-height:1.5;color:#737373;\">" + signature + "</p>\n"
                    + "    </div>\n"
                    + "    <span aria-hidden=\"true\" style=\"font-size:21px;line-height:1;color:#8f8f8f;\">&#8250;</span>\n"
                    + "  </div>\n"
                    + "  <p style=\"border-top:1px solid #e8e8e8;padding-top:6px;font-size:13px;color:#919191;\">公众号</p>\n"
                    + "</section>\n";
            }
        }

        public const string FooterText = "有用就收藏～\n\n更多内容请关注**本公众号**\n\n⬇⬇⬇\n\n[[示例公众号账号名片]]\n\n▌说明：本文由本公众号整理发布，未经允许请勿转载！如涉及侵权或对版权有疑问，请联系我们删除处理。\n\n▌信息来源：\n\n▌编辑：小编";

        /// <summary>
        /// 固定文末的企微引导与双栏二维码，接在账号名片之后。
        /// 两个参数是图片地址：可以传图床地址，也可以传数据目录里的相对路径。
        /// </summary>
        public static string WecomBlock(string personalRel, string groupRel)
        {
            const string cell = "<td width=\"144\" style=\"width:144px;padding:0;text-align:center;vertical-align:top;border:0\">";
            const string imgBox = "<section style=\"display:block;width:128px;max-width:100%;margin:0 auto;text-align:center\"><p style=\"display:block;width:100%;margin:0;text-align:center;line-height:0\">";
            const string imgStyle = "\" width=\"128\" height=\"128\" style=\"display:block;width:128px;max-width:100%;height:auto;margin:0 auto;vertical-align:middle\"></p></section>";
            const string capStyle = "<p style=\"margin:6px 0 0;font-size:14px;line-height:1.5;text-align:center;color:#333333\">";
            var sb = new StringBuilder();
            sb.Append("<p style=\"margin:0 0 6px;font-size:15px;line-height:1.75;letter-spacing:1px;color:#333333;text-align:left\">我们会持续更新本领域的政策、办事指南和选购信息等。有文章里没讲到的想单独问问，可以添加小编的企业微信。也可以加入「读者交流群」，和更多有同样问题的朋友交流。长按识别下面对应的二维码即可加入。</p>");
            sb.Append("<section style=\"margin:22px 0 4px;text-align:left\">");
            sb.Append("<section style=\"width:288px;max-width:100%;margin:12px auto 20px;text-align:center\">");
            sb.Append("<table width=\"288\" style=\"width:288px;max-width:100%;margin:0 auto;border-collapse:collapse;border:0\"><tbody><tr>");
            sb.Append(cell).Append(imgBox).Append("<img src=\"").Append(personalRel).Append("\" alt=\"添加小编企微二维码").Append(imgStyle);
            sb.Append("</td>");
            sb.Append(cell).Append(imgBox).Append("<img src=\"").Append(groupRel).Append("\" alt=\"加入读者交流群二维码").Append(imgStyle);
            sb.Append("</td></tr><tr>");
            sb.Append(cell).Append(capStyle).Append("添加小编企微</p></td>");
            sb.Append(cell).Append(capStyle).Append("加入读者交流群</p></td>");
            sb.Append("</tr></tbody></table></section></section>");
            return sb.ToString();
        }


        public static string PublishText(string text)
        {
            if (text == null) return "";
            var parts = BoundaryPattern.Split(text, 2);
            return (parts[0] ?? "").Trim();
        }

        public static string Notes(string text)
        {
            if (text == null) return "";
            // 只认「内部追溯 / 配图链接」两种尾部边界：微信分享摘要由单独字段维护，
            // 若把摘要行也算成尾部起点，保存时会把摘要重复写进正文。
            var m = NotesBoundaryPattern.Match(text);
            if (m.Success) return text.Substring(m.Index).Trim();
            return "";
        }

        public static string ArticleHtmlText(string text)
        {
            var encoded = WebUtility.HtmlEncode(text ?? "");
            return Regex.Replace(encoded, "[^\\x00-\\x7f]", delegate(Match m) { return "&#" + ((int)m.Value[0]).ToString() + ";"; });
        }

        public static bool TestImageUrl(string value)
        {
            if (string.IsNullOrEmpty(value)) return false;
            Uri uri;
            if (!Uri.TryCreate(value, UriKind.Absolute, out uri)) return false;
            if (!(uri.Scheme == "https" || uri.Scheme == "http")) return false;
            if (string.IsNullOrEmpty(uri.Host)) return false;
            return !Regex.IsMatch(value, "[\\s<>\"()]");
        }

        public static string WechatClipboardFragment(string fragment)
        {
            return ProfilePattern.Replace(HeadingBadgeSpacing(FooterSpacing(fragment)), delegate(Match m) { return ProfileMarkup; });
        }

        public static string WechatPreviewFragment(string fragment)
        {
            return ProfilePattern.Replace(HeadingBadgeSpacing(FooterSpacing(fragment)), delegate(Match m) { return ProfilePreview; });
        }

        // ---------- 排版整理：压平粘回来的富文本，去掉锁死的内联包装 ----------
        static readonly Regex StyleDecl = new Regex("(?i)(?:^|;)\\s*([a-z-]+)\\s*:\\s*([^;]+)");
        static readonly string[] UpgradableStyleKeys = { "color", "font-size", "letter-spacing", "line-height", "font-family" };

        static string StyleValueKey(string key, string value)
        {
            var v = Regex.Replace(value ?? "", "\\s+", " ").Trim().ToLowerInvariant();
            if (key == "color")
            {
                var rgb = Regex.Match(v, @"^rgba?\\(\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*(?:,[^)]*)?\\)$");
                if (rgb.Success)
                    return "#"
                        + int.Parse(rgb.Groups[1].Value).ToString("x2")
                        + int.Parse(rgb.Groups[2].Value).ToString("x2")
                        + int.Parse(rgb.Groups[3].Value).ToString("x2");
            }
            return v;
        }

        static Dictionary<string, string> StyleDeclarations(string style)
        {
            var map = new Dictionary<string, string>();
            foreach (Match m in StyleDecl.Matches(style ?? ""))
            {
                var key = m.Groups[1].Value.Trim().ToLowerInvariant();
                var val = m.Groups[2].Value.Trim();
                if (key.Length == 0 || val.Length == 0 || map.ContainsKey(key)) continue;
                map[key] = val;
            }
            return map;
        }

        static string StyleOfAttrs(string attrs)
        {
            var m = Regex.Match(attrs ?? "", "(?is)\\bstyle\\s*=\\s*\"([^\"]*)\"");
            return m.Success ? m.Groups[1].Value : "";
        }

        static bool IsUpgradable(string key)
        {
            foreach (var k in UpgradableStyleKeys) if (k == key) return true;
            return false;
        }

        // 段落里那个 span 的样式能否整体上提到 p：只认可继承的文本属性，与 p 已有值冲突就不动
        static string MergeIntoStyle(string target, string extra)
        {
            var merged = StyleDeclarations(target);
            var add = StyleDeclarations(extra);
            var pieces = new List<string>();
            foreach (var pair in merged) pieces.Add(pair.Key + ":" + pair.Value);
            foreach (var pair in add)
            {
                if (!IsUpgradable(pair.Key)) return null;
                string current;
                if (merged.TryGetValue(pair.Key, out current))
                {
                    if (StyleValueKey(pair.Key, current) != StyleValueKey(pair.Key, pair.Value)) return null;
                    continue;
                }
                merged[pair.Key] = pair.Value;
                pieces.Add(pair.Key + ":" + pair.Value);
            }
            if (pieces.Count == 0) return null;
            return string.Join(";", pieces.ToArray());
        }

        // 整段文字只被一个纯文本 span 包着：把样式提到 p 上，文字直接成为段落文本，方便局部改样式
        public static string FlattenParagraphSpans(string html)
        {
            return Regex.Replace(html,
                "(?is)<p\\b(?<pattrs>[^>]*)>(?<lead>\\s*)<span\\b(?<sattrs>[^>]*)>(?<text>[^<]*)</span>(?<tail>\\s*)</p>",
                delegate(Match m)
                {
                    var sattrs = m.Groups["sattrs"].Value;
                    if (Regex.IsMatch(sattrs, "(?i)\\b(?:id|class|data-[\\w-]+)\\b")) return m.Value;
                    var sstyle = StyleOfAttrs(sattrs);
                    if (sstyle.Length == 0) return m.Value;
                    var pattrs = m.Groups["pattrs"].Value;
                    var merged = MergeIntoStyle(StyleOfAttrs(pattrs), sstyle);
                    if (merged == null) return m.Value;
                    var newAttrs = Regex.IsMatch(pattrs, "(?is)\\bstyle\\s*=")
                        ? Regex.Replace(pattrs, "(?is)\\bstyle\\s*=\\s*\"[^\"]*\"", "style=\"" + merged + "\"")
                        : pattrs + " style=\"" + merged + "\"";
                    return "<p" + newAttrs + ">" + m.Groups["lead"].Value + m.Groups["text"].Value + m.Groups["tail"].Value + "</p>";
                });
        }

        // 行内块图标（序号色块、竖条）后面紧贴文字时补一个不断行空格，留出可直接落字的位置
        public static string EnsureIconGap(string html)
        {
            return Regex.Replace(html,
                "(?is)(<span\\b[^>]*display\\s*:\\s*inline-block[^>]*>(?:(?!</span>).)*</span>)(?=<strong\\b|[^<&\\s])",
                "$1&#160;");
        }

        public static string NormalizeFragment(string html)
        {
            return EnsureIconGap(FlattenParagraphSpans(HeadingBadgeSpacing(html ?? "")));
        }

        // 标题三段式：序号色块 + 竖条 + 标题。竖条固定占住旧版的空白间隙，
        // 色块里只留数字（顿号收掉），色块与标题之间保留两个不断行空格，粘贴后仍能落字。
        static string HeadingRuleMarkup(string color)
        {
            return "<span style=\"display:inline-block;width:3px;height:15px;background-color:"
                + (color.Length > 0 ? color : "#174578")
                + ";margin-right:6px;vertical-align:middle\"></span>";
        }

        public static string HeadingTriplet(string number, string title)
        {
            var num = ArticleHtmlText(number);
            var text = Regex.Replace(ArticleHtmlText(title), "\\*\\*([^\\r\\n*]+)\\*\\*", "<strong>$1</strong>");
            return "<p style=\"margin:20px 0 10px;font-size:16px;text-align:left;\">"
                + "<span style=\"display:inline-block;padding:0 7px;margin-right:8px;border-radius:4px;background-color:#174578;color:#ffffff;font-size:13px;line-height:1.8;vertical-align:middle\"><strong>" + num + "</strong></span>"
                + HeadingRuleMarkup("")
                + "<strong style=\"vertical-align:middle;color:#333333;\">" + text + "</strong></p>";
        }

        const string GapPattern = @"(?:\s|&nbsp;|&#(?:32|160|12288);|&#x(?:20|a0|3000);)*";

        static string HeadingBadgeRewrite(Match m)
        {
            var attrs = m.Groups["attrs"].Value;
            if (!Regex.IsMatch(attrs, @"(?i)\bdisplay\s*:\s*inline-block\b") ||
                !Regex.IsMatch(attrs, @"(?i)\bbackground-color\s*:\s*#[0-9a-f]{3,8}\b")) return m.Value;
            var color = Regex.Match(attrs, @"(?i)\bbackground-color\s*:\s*(#[0-9a-f]{3,8})\b").Groups[1].Value;
            var inner = m.Groups["inner"].Value;
            var num = m.Groups["num"].Value;
            string badge;
            if (inner.Length > 0)
                badge = "<span" + attrs + ">" + inner + num + "</strong></span>";
            else
                badge = "<strong" + attrs + ">" + num + "</strong>";
            return badge + HeadingRuleMarkup(color) + "&#160;&#160;" + m.Groups["heading"].Value;
        }

        // 两种存量写法都归到「色块(只留数字) + 竖条 + 标题」：
        // ① 色块样式挂在 strong 上；② 色块样式挂在外层 span、内层 strong 只放数字。
        public static string HeadingBadgeSpacing(string fragment)
        {
            var text = Regex.Replace(fragment,
                @"(?is)(?<badge><span\b(?<attrs>[^>]*)>\s*(?<inner><strong\b[^>]*>)\s*(?<num>\d{1,2})[、.．]?\s*</strong></span>)" + GapPattern + @"(?<heading><(?:strong|b)\b[^>]*>)(?=[^<])",
                delegate(Match m) { return HeadingBadgeRewrite(m); });
            text = Regex.Replace(text,
                @"(?is)(?<badge><strong\b(?<attrs>[^>]*)>\s*(?<num>\d{1,2})[、.．]?\s*</strong>)" + GapPattern + @"(?<heading><(?:strong|b)\b[^>]*>)(?=[^<])",
                delegate(Match m) { return HeadingBadgeRewrite(m); });
            return text;
        }

        // 更新旧稿中的默认值。作者自设的箭头段距和其他段落按原样保留。
        public static string FooterSpacing(string fragment)
        {
            return Regex.Replace(fragment ?? "", "(?is)(<p\\b[^>]*>)(.*?)</p>", delegate(Match paragraph)
            {
                var start = paragraph.Groups[1].Value;
                var text = WebUtility.HtmlDecode(Regex.Replace(paragraph.Groups[2].Value, "<[^>]*>", "")).Trim();
                if (text != "⬇⬇⬇" && !start.Contains("data-wechat-profile=\"workbench\"")) return paragraph.Value;
                var updated = Regex.Replace(start, "style=\"([^\"]*)\"", delegate(Match attr)
                {
                    var style = attr.Groups[1].Value;
                    if (text == "⬇⬇⬇")
                        style = Regex.Replace(style, @"(^|;)\s*margin\s*:\s*0\s+0\s+4px(?=\s*(?:;|$))", "$1margin:0");
                    else
                        style = Regex.Replace(style, @"(^|;)\s*margin\s*:\s*12px\s+0(?=\s*(?:;|$))", "$1margin:12px 0 16px");
                    return "style=\"" + style + "\"";
                });
                return updated + paragraph.Value.Substring(start.Length);
            });
        }

        /// <summary>把稿件纯文本转为公众号 HTML。blockLookup 按占位行取已收藏排版块。</summary>
        /// <summary>判断是否为「固定文末」的句子（这些行使用更紧的段间距）。</summary>
        static bool IsFooterLine(string text)
        {
            if (text == null) return false;
            if (text.StartsWith("▌", StringComparison.Ordinal)) return true;
            return text == "有用就收藏～"
                || text == "更多内容请关注本公众号"
                || text == "更多内容请关注**本公众号**"
                || text == "⬇⬇⬇";
        }

        public static string PublishHtml(string source, Func<string, string> blockLookup, string afterProfile = null)
        {
            var text = PublishText(source);
            text = text.Replace("\r", "");
            text = Regex.Replace(text, "(?m)^(\\d{2})\\n(?:\\d{4}\\n)?([^\\n]+)$", "## $1 $2");
            var blocks = new List<string>();
            var lines = text.Split('\n');
            for (int index = 0; index < lines.Length; index++)
            {
                var line = lines[index].Trim();
                if (line.Length == 0) continue;
                if (string.Equals(line, ProfileMarker, StringComparison.Ordinal))
                {
                    var label = ArticleHtmlText(ProfileLabel);
                    blocks.Add("<p data-wechat-profile=\"workbench\" style=\"margin:12px 0 16px;padding:12px;border:1px solid #dde4e8;color:#595959;text-align:left;\">" + label + "</p>");
                    if (!string.IsNullOrEmpty(afterProfile)) blocks.Add(afterProfile);
                    continue;
                }
                if (Regex.IsMatch(line, "^\\[\\[(?:秀米排版|排版素材):"))
                {
                    var html = blockLookup == null ? null : blockLookup(line);
                    if (!string.IsNullOrEmpty(html)) blocks.Add(html);
                    continue;
                }
                var imageMatch = Regex.Match(line, "^!\\[[^\\]]*\\]\\((.+)\\)$");
                if (imageMatch.Success && TestImageUrl(imageMatch.Groups[1].Value))
                {
                    var image = ArticleHtmlText(imageMatch.Groups[1].Value);
                    blocks.Add("<p style=\"margin:16px 0;text-align:center;\"><img src=\"" + image + "\" alt=\"\" style=\"display:inline-block;max-width:100%;height:auto;\" /></p>");
                    continue;
                }

                var classification = Regex.Replace(line, "^\\*\\*(.+)\\*\\*$", "$1");
                var heading = Regex.IsMatch(classification, "^(?:#{1,3}\\s+|[一二三四五六七八九十]+、|\\d+\\s+\\S|\\d+[、.]\\s*.+[？?]$)");
                var centeredFooter = classification == "有用就收藏～"
                    || classification == "更多内容请关注本公众号"
                    || classification == "更多内容请关注**本公众号**"
                    || classification == "⬇⬇⬇";
                line = Regex.Replace(line, "^#{1,3}\\s+", "");
                if (line == "更多内容请关注本公众号") line = "更多内容请关注**本公众号**";
                var encoded = ArticleHtmlText(line);
                encoded = Regex.Replace(encoded, "\\*\\*([^\\r\\n*]+)\\*\\*", "<strong>$1</strong>");
                if (heading)
                {
                    var numbered = Regex.Match(line, "^(\\d{1,2})\\s+([^\\s].*)$");
                    if (numbered.Success)
                    {
                        blocks.Add(HeadingTriplet(numbered.Groups[1].Value, numbered.Groups[2].Value));
                        continue;
                    }
                    blocks.Add("<p style=\"margin:20px 0 10px;font-size:16px;font-weight:bold;color:#333333;text-align:left;\">" + encoded + "</p>");
                    continue;
                }
                var alignment = centeredFooter ? "center" : "left";
                var color = line.StartsWith("▌", StringComparison.Ordinal) ? "#595959" : "#333333";
                if (IsFooterLine(classification))
                {
                    // 固定文末各句收紧段间距，避免整块显得松散
                    var spacing = classification == "⬇⬇⬇" ? "0" : (centeredFooter ? "4px" : "6px");
                    blocks.Add("<p style=\"margin:0 0 " + spacing + ";font-size:15px;line-height:1.75;letter-spacing:1px;color:" + color + ";text-align:" + alignment + ";\">" + encoded + "</p>");
                    continue;
                }
                blocks.Add("<p style=\"margin:0 0 12px;font-size:15px;line-height:2;letter-spacing:1px;color:" + color + ";text-align:" + alignment + ";\">" + encoded + "</p>");
            }
            return "<section>" + string.Join("", blocks.ToArray()) + "</section>";
        }

        public static string ClipboardHtml(string fragment)
        {
            const string template = "Version:1.0\r\nStartHTML:{0:D10}\r\nEndHTML:{1:D10}\r\nStartFragment:{2:D10}\r\nEndFragment:{3:D10}\r\n";
            const string prefix = "<html><head><meta charset=\"utf-8\"></head><body><!--StartFragment-->";
            const string suffix = "<!--EndFragment--></body></html>";
            var start = string.Format(template, 0, 0, 0, 0).Length;
            var startFragment = start + Encoding.UTF8.GetByteCount(prefix);
            var endFragment = startFragment + Encoding.UTF8.GetByteCount(fragment ?? "");
            var end = endFragment + Encoding.UTF8.GetByteCount(suffix);
            return string.Format(template, start, end, startFragment, endFragment) + prefix + (fragment ?? "") + suffix;
        }

        public static string PlainPublishText(string text, Func<string, string> blockLookup)
        {
            var body = PublishText(text);
            body = Regex.Replace(body, "(?m)^\\[\\[(?:秀米排版|排版素材):\\d+\\][ \t]*\\r?$", delegate(Match m)
            {
                var block = blockLookup == null ? null : blockLookup(m.Value.Trim());
                return block ?? "";
            });
            body = Regex.Replace(body, "(?m)^!\\[[^\\]]*\\]\\([^\\r\\n]*\\)[ \t]*\\r?$", "");
            body = Regex.Replace(body, "(?m)^#{1,3}\\s+", "");
            body = Regex.Replace(body, "\\*\\*([^\\r\\n*]+)\\*\\*", "$1");
            return body.Trim();
        }

        public static string DraftSummary(string content)
        {
            var m = SummaryPattern.Match(content ?? "");
            if (m.Success) return Regex.Replace(m.Groups[1].Value.Trim(), "\\r?\\n", " ");
            return "";
        }

        /// <summary>从富文本正文还原纯文本：段落到行，行内空白收成一个空格，图片和标签丢掉。</summary>
        public static string PlainFromHtml(string html)
        {
            if (string.IsNullOrEmpty(html)) return "";
            var text = html;
            text = Regex.Replace(text, "(?is)<(script|style)\\b[^>]*>.*?</\\1>", "");
            text = Regex.Replace(text, "(?is)<p\\b[^>]*\\bdata-wechat-profile=\"[^\"]*\"[^>]*>.*?</p>", "");
            text = Regex.Replace(text, "(?i)<br\\s*/?>", "\n");
            text = Regex.Replace(text, "(?i)</?(?:p|div|section|h[1-6]|li|tr|blockquote|figure|figcaption)\\b[^>]*>", "\n");
            text = Regex.Replace(text, "(?i)</?td\\b[^>]*>", " ");
            text = Regex.Replace(text, "(?i)<(?:img|svg|hr|mp-common-miniprogram)\\b[^>]*>", "");
            text = Regex.Replace(text, "(?is)<[^>]+>", "");
            text = WebUtility.HtmlDecode(text);
            text = text.Replace('\u00a0', ' ');
            text = Regex.Replace(text, "[ \\t\\f\\v]+", " ");
            text = Regex.Replace(text, " *\\n *", "\n");
            text = Regex.Replace(text, "\\n{3,}", "\n\n");
            return text.Trim();
        }

        /// <summary>只比文字、不比分行的对比键：去掉全部空白。</summary>
        public static string Compact(string text)
        {
            return Regex.Replace(WebUtility.HtmlDecode(text ?? ""), "[\\s\\u00a0]+", "");
        }

        /// <summary>
        /// 两份正文能不能自动校对：带排版素材标记（[[…]]）或小程序卡片时，纯文本和富文本本来就长得不一样，
        /// 这种情况不硬比，交给调用方提示人工核对。
        /// </summary>
        public static bool CanCompareBody(string plain, string html)
        {
            if (Regex.IsMatch(plain ?? "", "(?m)^\\[\\[")) return false;
            if (Regex.IsMatch(plain ?? "", "(?m)^!\\[[^\\]]*\\]\\(")) return false;
            if (Regex.IsMatch(html ?? "", "data-wb-widget|mp-common-miniprogram|data-miniprogram-appid", RegexOptions.IgnoreCase)) return false;
            return true;
        }

        public static string RemoveDraftSummary(string content)
        {
            return SummaryPattern.Replace(content ?? "", "").TrimEnd();
        }

        /// <summary>转贴图的统计：删掉了什么、留下几段、最长一段多少字。</summary>
        public class CardText
        {
            public string Text = "";
            public int Images;
            public int Widgets;
            public int Tables;
            public int Captions;
            public int Headings;
            public int Paragraphs;
            public int Longest;
        }

        static readonly Regex CardFooterPattern = new Regex(
            "(?m)^[ \\t　]*(?:有用就收藏|更多内容请关注|更多内容关注|⬇|▌说明|▌信息来源|▌编辑|本文由本公众号|如涉及侵权)");

        static readonly Regex CardNumberPrefix = new Regex("^[ \\t　]*(?:\\d{1,2})[ \\t　]*(?:[、.．]|[ \\t　]{2,})");

        /// <summary>
        /// 文章 → 贴图文案：只做“去壳”和断段，不改写句子。
        /// 去掉开头图、正文图、图注、非文本组件、表格、分隔线、文末固定尾巴和小节编号；
        /// 小节标题并到它下面那段开头；段落之间空一行，一段就是一张图。
        /// </summary>
        public static CardText CardTextFromArticle(string html, string plainFallback)
        {
            var result = new CardText();
            var src = html ?? "";
            if (src.Trim().Length == 0)
            {
                result.Text = NormalizeCardParagraphs(plainFallback ?? "", result);
                return result;
            }

            src = Regex.Replace(src, "(?is)<!--.*?-->", "");
            src = Regex.Replace(src, "(?is)<(script|style)\\b[^>]*>.*?</\\1>", "");

            // 非文本组件、图注、表格：整块删掉（小程序、视频号占位、表格在贴图里放不下）
            src = Regex.Replace(src, "(?is)<section\\b[^>]*data-wb-widget=\"[^\"]*\"[^>]*>.*?</section>", delegate(Match m)
            {
                if (m.Value.IndexOf("data-wb-widget=\"caption\"", StringComparison.OrdinalIgnoreCase) >= 0) result.Captions++;
                else if (m.Value.IndexOf("data-wb-widget=\"table\"", StringComparison.OrdinalIgnoreCase) >= 0) result.Tables++;
                else result.Widgets++;
                return "\n\n";
            });
            src = Regex.Replace(src, "(?is)<table\\b[^>]*>.*?</table>", delegate(Match m) { result.Tables++; return "\n\n"; });
            src = Regex.Replace(src, "(?is)<p\\b[^>]*data-wb-widget=\"caption\"[^>]*>.*?</p>", delegate(Match m) { result.Captions++; return "\n\n"; });
            src = Regex.Replace(src, "(?is)<p\\b[^>]*data-wb-widget=\"[^\"]*\"[^>]*>.*?</p>", delegate(Match m) { result.Widgets++; return "\n\n"; });

            // 图片一律不进文案
            src = Regex.Replace(src, "(?is)<img\\b[^>]*>", delegate(Match m) { result.Images++; return ""; });
            src = Regex.Replace(src, "(?is)<figure\\b[^>]*>.*?</figure>", "\n\n");

            // 小节标题先打标记，最后并到下一段开头
            src = Regex.Replace(src, "(?is)<h[1-6]\\b[^>]*>(.*?)</h[1-6]>", delegate(Match m)
            {
                result.Headings++;
                return "\n\n\u0001" + Regex.Replace(m.Groups[1].Value, "(?is)<[^>]+>", "") + "\u0002\n\n";
            });

            src = Regex.Replace(src, "(?i)<br\\s*/?>", "\n");
            src = Regex.Replace(src, "(?i)</?(?:p|div|section|article|li|tr|blockquote|ul|ol|header|footer)\\b[^>]*>", "\n\n");
            src = Regex.Replace(src, "(?i)</?td\\b[^>]*>", " ");
            src = Regex.Replace(src, "(?is)<[^>]+>", "");
            src = WebUtility.HtmlDecode(src);
            src = src.Replace('\u00a0', ' ').Replace("\u0001", "\n\u0001").Replace("\u0002", "\u0002\n");
            result.Text = NormalizeCardParagraphs(src, result);
            return result;
        }

        /// <summary>一眼像小标题的段落：很短，并以问号或冒号收尾。</summary>
        static bool IsCardHeading(string line)
        {
            if (line.Length > 22) return false;
            var last = line[line.Length - 1];
            return last == '？' || last == '?' || last == '：' || last == ':';
        }

        /// <summary>
        /// 把 HTML 剩下的文字整理成贴图块：去掉编号、合并标题、砍掉文末尾巴，
        /// 再把相邻的短段落拼到一块（一块约 60–90 字，就是一张图）。
        /// </summary>
        static string NormalizeCardParagraphs(string src, CardText result)
        {
            const int maxBlock = 90;
            src = src.Replace("\r\n", "\n").Replace('\r', '\n');
            var rawLines = src.Split('\n');
            var paragraphs = new List<string>();
            var heading = "";
            foreach (var raw in rawLines)
            {
                var line = raw.Trim(' ', '\t', '　', '\u00a0');
                if (line.Length == 0) continue;
                if (CardFooterPattern.IsMatch(line)) break;

                if (line.Length > 1 && line[0] == '\u0001' && line[line.Length - 1] == '\u0002')
                {
                    heading = CardNumberPrefix.Replace(line.Substring(1, line.Length - 2).Trim(), "").Trim();
                    continue;
                }
                if (line[0] == '\u0001')
                {
                    heading = CardNumberPrefix.Replace(line.Substring(1).TrimEnd('\u0002').Trim(), "").Trim();
                    continue;
                }

                line = CardNumberPrefix.Replace(line, "").Trim();
                if (line.Length == 0) continue;
                if (heading.Length > 0)
                {
                    line = heading + line;
                    heading = "";
                }
                paragraphs.Add(line);
            }
            if (heading.Length > 0) paragraphs.Add(heading);

            // 拼块：小标题自己起一块，其余往上块里塞，塞不下就换块
            var blocks = new List<string>();
            foreach (var para in paragraphs)
            {
                if (blocks.Count == 0 || IsCardHeading(para))
                {
                    blocks.Add(para);
                    continue;
                }
                var last = blocks[blocks.Count - 1];
                if (last.Length + para.Length <= maxBlock) blocks[blocks.Count - 1] = last + para;
                else blocks.Add(para);
            }
            // 最后剩一句很短的话，并回上一块，免得单独占一张图
            if (blocks.Count > 1)
            {
                var tail = blocks[blocks.Count - 1];
                var prev = blocks[blocks.Count - 2];
                if (tail.Length < 25 && prev.Length + tail.Length <= maxBlock + 12)
                {
                    blocks[blocks.Count - 2] = prev + tail;
                    blocks.RemoveAt(blocks.Count - 1);
                }
            }

            result.Paragraphs = blocks.Count;
            result.Longest = 0;
            foreach (var b in blocks) if (b.Length > result.Longest) result.Longest = b.Length;
            return string.Join("\r\n\r\n", blocks.ToArray());
        }

        const string RelatedIcon = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAwAAAAOCAIAAACU32q7AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACNSURBVChTY3j04l1Y+dyA4plYUVj53Ccv3zNsOngpsGTW0Qt3saLAklmbD11m2HjgYkrz0v///6e1LNt08NJ/VJDctGTTwUtQRXtO3hB3rQgunY1P0f///zcfuvzu41d8ijYdvDRr3RFkhF1RzbTNyAi7IogBaG5HVwQxgIAiKpmELIEMoIqIihZiIhgAhAV1N1W5AmYAAAAASUVORK5CYII=";

        public static string PreviewDoc(string fragment, int padding, bool phoneWidth)
        {
            const int phoneViewportWidth = 360;
            var opening = phoneWidth
                ? "<main style=\"box-sizing:border-box;width:100%;max-width:" + (phoneViewportWidth - padding * 2) + "px;margin:0 auto\">"
                : "";
            var closing = phoneWidth ? "</main>" : "";
            return "<!doctype html><html><head><meta charset=\"utf-8\"><style>"
                + "body{margin:0;padding:" + padding + "px;font:15px/1.6 system-ui,sans-serif;color:#333;overflow-wrap:break-word}"
                + "p{margin:0}img{max-width:100%;height:auto}"
                + "a[href*=\"mp.weixin.qq.com\"]{color:#576B95;text-decoration:underline}"
                + "a[href*=\"mp.weixin.qq.com\"]::before{content:\"\";display:inline-block;width:12px;height:14px;margin-right:5px;vertical-align:-3px;background:url(" + RelatedIcon + ") no-repeat left center}"
                + "</style></head><body>"
                + opening + (fragment ?? "") + closing + "</body></html>";
        }
    }
}
