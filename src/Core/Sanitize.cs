using System;
using System.Collections.Generic;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace Wb
{
    /// <summary>富文本清洗与排版块工具，逐条对齐 公众号排版.ps1 / 排版素材库.ps1 的既有规则。</summary>
    public static class Clean
    {
        public const int MaxImportChars = 2000000;

        const string TagAllow = "^(?:section|article|div|p|span|br|img|strong|b|em|i|u|s|sub|sup|blockquote|ul|ol|li|h[1-6]|a|figure|figcaption|hr|table|thead|tbody|tr|th|td|svg|g|path|rect|circle|ellipse|line|polyline|polygon|text|tspan|defs|lineargradient|radialgradient|stop)$";
        const string AttrAllow = "^(?:alt|title|width|height|colspan|rowspan|viewbox|preserveaspectratio|d|fill|fill-opacity|fill-rule|stroke|stroke-width|stroke-linecap|stroke-linejoin|transform|x|x1|x2|y|y1|y2|rx|ry|cx|cy|r|points|offset|stop-color|stop-opacity|gradientunits|gradienttransform)$";

        static readonly Regex TagToken = new Regex("(?s)<!--.*?-->|</?[a-zA-Z][\\w:-]*(?:\"[^\"]*\"|'[^']*'|[^'\"<>])*?>|[^<]+|<", RegexOptions.None);
        static readonly Regex AttrToken = new Regex("\\s([a-zA-Z_][a-zA-Z0-9_:-]*)\\s*=\\s*(\"(?:([^\"]*))\"|'(?:([^']*)')|([^\\s\"'=<>]+))", RegexOptions.None);
        static readonly Regex StyleName = new Regex("^(?:color|display|position|top|right|bottom|left|z-index|opacity|overflow(?:-[xy])?|white-space|word-break|word-wrap|box-sizing|float|clear|vertical-align|line-height|letter-spacing|width|height|(?:min|max)-(?:width|height)|(?:font|text|margin|padding|border|background|flex|grid|align|justify|transform|list-style)(?:-[a-z]+)*|box-shadow|gap|fill|stroke(?:-[a-z]+)*)$", RegexOptions.None);
        static readonly Regex StyleUnsafe = new Regex("(?i)[\\\\<>{}\\x00-\\x1f]|/\\*|expression\\s*\\(|javascript:|vbscript:|data:|@import", RegexOptions.None);
        static readonly Regex StyleUrl = new Regex("(?i)url\\s*\\(\\s*[\"']?([^\"')\\s]+)[\"']?\\s*\\)", RegexOptions.None);
        static readonly Regex StyleUrlAny = new Regex("(?i)url\\s*\\(", RegexOptions.None);
        static readonly Regex EmptyBlock = new Regex("^<(?:br|p)[^>]*>(?:\\s|&nbsp;|<br\\s*/?>)*(?:</p>)?$", RegexOptions.None);

        public static string HtmlFragment(string html)
        {
            var m = Regex.Match(html ?? "", "(?is)<!--\\s*StartFragment\\s*-->(.*?)<!--\\s*EndFragment\\s*-->");
            if (!m.Success) m = Regex.Match(html ?? "", "(?is)<body\\b[^>]*>(.*?)</body\\s*>");
            if (m.Success) return m.Groups[1].Value;
            return html ?? "";
        }

        public static string ProtectStyle(string style)
        {
            var safe = new List<string>();
            if (style == null) return "";
            foreach (var declaration in style.Split(';'))
            {
                var parts = declaration.Split(new[] { ':' }, 2);
                if (parts.Length != 2) continue;
                var name = parts[0].Trim().ToLowerInvariant();
                var value = parts[1].Trim();
                if (!StyleName.IsMatch(name)) continue;
                if (StyleUnsafe.IsMatch(value)) continue;
                var urls = StyleUrl.Matches(value);
                if (StyleUrlAny.Matches(value).Count != urls.Count) continue;
                if (urls.Count > 0 && !Regex.IsMatch(name, "^background(?:-image)?$")) continue;
                var badUrl = false;
                foreach (Match u in urls) { if (!Fmt.TestImageUrl(u.Groups[1].Value)) { badUrl = true; break; } }
                if (badUrl) continue;
                safe.Add(name + ":" + value);
            }
            return string.Join(";", safe.ToArray());
        }

        /// <summary>秀米 / 微信复制出来的富文本 → 可入库的安全片段。</summary>
        public static string Xiumi(string clipboardHtml)
        {
            var source = clipboardHtml ?? "";
            if (source.Length > MaxImportChars) throw new Exception("排版内容过长，请分段导入。");
            var fragment = HtmlFragment(source);
            fragment = Regex.Replace(fragment, "(?is)<(script|style|iframe|object|form|title|template)\\b[^>]*>.*?</\\1\\s*>", "");
            var output = new StringBuilder(fragment.Length);
            foreach (Match token in TagToken.Matches(fragment))
            {
                var value = token.Value;
                if (value.StartsWith("<!--", StringComparison.Ordinal)) continue;
                var tagMatch = Regex.Match(value, "^<(/?)([a-zA-Z][\\w:-]*)");
                if (!tagMatch.Success)
                {
                    output.Append(Fmt.ArticleHtmlText(WebUtility.HtmlDecode(value)));
                    continue;
                }
                var closing = tagMatch.Groups[1].Value == "/";
                var tag = tagMatch.Groups[2].Value.ToLowerInvariant();
                if (!Regex.IsMatch(tag, TagAllow)) continue;
                if (closing) { output.Append("</").Append(tag).Append(">"); continue; }

                var pairs = new List<KeyValuePair<string, string>>();
                Action<string, string> setPair = delegate(string key, string val)
                {
                    for (int i = 0; i < pairs.Count; i++)
                        if (pairs[i].Key == key) { pairs[i] = new KeyValuePair<string, string>(key, val); return; }
                    pairs.Add(new KeyValuePair<string, string>(key, val));
                };

                foreach (Match attr in AttrToken.Matches(value))
                {
                    var name = attr.Groups[1].Value.ToLowerInvariant();
                    var raw = attr.Groups[3].Value + attr.Groups[4].Value + attr.Groups[5].Value;
                    var val = WebUtility.HtmlDecode(raw);
                    if (name == "style") { setPair(name, ProtectStyle(val)); continue; }
                    if (name == "data-wechat-profile")
                    {
                        if (tag == "p" && string.Equals(val, "workbench", StringComparison.Ordinal)) setPair(name, val);
                        continue;
                    }
                    if (name == "src" || name == "data-src")
                    {
                        if (tag == "img" && (Fmt.TestImageUrl(val) || IsLocalQrImage(val))) setPair(name, val);
                        continue;
                    }
                    if (name == "href")
                    {
                        if (tag == "a" && Fmt.TestImageUrl(val)) setPair(name, val);
                        continue;
                    }
                    if (Regex.IsMatch(name, AttrAllow))
                    {
                        if (!Regex.IsMatch(val, "(?i)url\\s*\\(")) setPair(name, val);
                    }
                }

                if (tag == "img")
                {
                    var dataSrc = Find(pairs, "data-src");
                    if (dataSrc.Value != null)
                    {
                        if (Find(pairs, "src").Value == null) setPair("src", dataSrc.Value);
                        pairs.RemoveAt(dataSrc.Key);
                    }
                }

                output.Append('<').Append(tag);
                foreach (var pair in pairs)
                {
                    if (string.IsNullOrEmpty(pair.Value)) continue;
                    var valueToWrite = tag == "img" && pair.Key == "src" && IsLocalQrImage(pair.Value)
                        ? pair.Value : Fmt.ArticleHtmlText(pair.Value);
                    output.Append(' ').Append(pair.Key).Append("=\"").Append(valueToWrite).Append('"');
                }
                if (value.EndsWith("/>", StringComparison.Ordinal) && !(tag == "img" || tag == "br" || tag == "hr")) output.Append("/>");
                else output.Append('>');
            }
            return output.ToString().Trim();
        }

        // Keep the workbench's local QR images reachable after saving or previewing.
        static bool IsLocalQrImage(string path)
        {
            return Regex.IsMatch(path ?? "", @"\A图片/企微二维码/[\p{L}\p{N}_ ().-]+\.(?i:png|jpe?g)\z");
        }

        static KeyValuePair<int, string> Find(List<KeyValuePair<string, string>> pairs, string key)
        {
            for (int i = 0; i < pairs.Count; i++)
                if (pairs[i].Key == key) return new KeyValuePair<int, string>(i, pairs[i].Value);
            return new KeyValuePair<int, string>(-1, null);
        }

        /// <summary>剪贴板 HTML Format 原始字节 → 片段字符串。</summary>
        public static string ClipboardBytesToFragment(byte[] bytes)
        {
            if (bytes == null || bytes.Length == 0) return "";
            var length = Array.IndexOf(bytes, (byte)0);
            if (length < 0) length = bytes.Length;
            var utf8 = new UTF8Encoding(false, true);
            var header = Encoding.ASCII.GetString(bytes, 0, Math.Min(1024, length));
            var start = Regex.Match(header, "(?m)^StartFragment:[ \t]*(\\d+)");
            var end = Regex.Match(header, "(?m)^EndFragment:[ \t]*(\\d+)");
            if (start.Success && end.Success)
            {
                var from = long.Parse(start.Groups[1].Value);
                var to = long.Parse(end.Groups[1].Value);
                if (from < to && to <= length) return utf8.GetString(bytes, (int)from, (int)(to - from));
            }
            return utf8.GetString(bytes, 0, length);
        }

        public static List<string> SplitLayoutBlocks(string html)
        {
            var blocks = new List<string>();
            if (string.IsNullOrEmpty(html)) return blocks;
            int depth = 0, chunkStart = 0;
            foreach (Match tag in Regex.Matches(html, "</?[a-z][a-z0-9]*\\b[^>]*>", RegexOptions.IgnoreCase))
            {
                var v = tag.Value;
                if (v.StartsWith("</", StringComparison.Ordinal))
                {
                    if (depth > 0) depth--;
                }
                else if (!Regex.IsMatch(v, "^<(?:img|br|hr)\\b|/>$"))
                {
                    depth++;
                }
                if (depth == 0)
                {
                    var chunkEnd = tag.Index + tag.Length;
                    var block = html.Substring(chunkStart, chunkEnd - chunkStart).Trim();
                    if (block.Length > 0) blocks.Add(block);
                    chunkStart = chunkEnd;
                }
            }
            if (chunkStart < html.Length)
            {
                var rest = html.Substring(chunkStart).Trim();
                if (rest.Length > 0) blocks.Add(rest);
            }
            return blocks;
        }

        public static List<string> LayoutCandidates(string html)
        {
            var fragments = SplitLayoutBlocks(html);
            if (fragments.Count != 1) return WithoutEmpty(fragments);
            var nested = fragments[0];
            for (int level = 0; level < 8; level++)
            {
                var wrapper = Regex.Match(nested, "(?is)^<(section|article|div)\\b[^>]*>(.*)</\\1>$");
                if (!wrapper.Success) break;
                nested = wrapper.Groups[2].Value.Trim();
                var children = WithoutEmpty(SplitLayoutBlocks(nested));
                if (children.Count > 1)
                {
                    var textBlocks = 0;
                    foreach (var child in children)
                        if (WebUtility.HtmlDecode(Regex.Replace(child, "<[^>]+>", "")).Trim().Length > 0) textBlocks++;
                    if (textBlocks > 1 && (children.Count >= 4 || nested.Length > 1000)) return children;
                    break;
                }
                if (children.Count == 0) break;
                nested = children[0];
            }
            return fragments;
        }

        static List<string> WithoutEmpty(List<string> blocks)
        {
            var list = new List<string>();
            foreach (var b in blocks) if (!EmptyBlock.IsMatch(b)) list.Add(b);
            return list;
        }

        public static string LayoutTemplate(string html)
        {
            var output = new StringBuilder(html == null ? 0 : html.Length);
            if (html == null) return "";
            foreach (Match token in Regex.Matches(html, "<[^>]*>|[^<]+"))
            {
                var value = token.Value;
                if (value.StartsWith("<", StringComparison.Ordinal))
                    output.Append(Regex.Replace(value, "\\s(?:alt|title|href)=\"[^\"]*\"", ""));
                else if (WebUtility.HtmlDecode(value).Trim().Length > 0)
                    output.Append(Fmt.ArticleHtmlText("填写文字"));
                else
                    output.Append(value);
            }
            return output.ToString();
        }

        public static List<J> NewLayoutAssets(List<string> candidates, string name, int libraryCount)
        {
            var list = new List<J>();
            name = (name ?? "").Trim();
            for (int index = 0; index < candidates.Count; index++)
            {
                var template = LayoutTemplate(candidates[index]);
                string assetName;
                if (name.Length == 0) assetName = "排版素材 " + (libraryCount + index + 1);
                else if (candidates.Count > 1) assetName = name + " " + (index + 1).ToString("00");
                else assetName = name;
                var asset = J.Obj();
                asset.Set("name", J.S(assetName));
                asset.Set("html", J.S(template));
                asset.Set("text", J.S(WebUtility.HtmlDecode(Regex.Replace(template, "<[^>]+>", ""))));
                list.Add(asset);
            }
            return list;
        }

        public static string JoinLayoutBlocks(List<string> blocks, string source, List<string> candidates)
        {
            if (blocks == null || blocks.Count == 0) return "";
            if (blocks.Count == 1) return blocks[0];
            if (!string.IsNullOrEmpty(source) && candidates != null && candidates.Count > 1)
            {
                if (blocks.Count == candidates.Count) return source;
                var start = source.IndexOf(candidates[0], StringComparison.Ordinal);
                var last = source.LastIndexOf(candidates[candidates.Count - 1], StringComparison.Ordinal);
                if (start >= 0 && last > start)
                {
                    var before = source.Substring(0, start);
                    var after = source.Substring(last + candidates[candidates.Count - 1].Length);
                    if (Regex.IsMatch(before, "^(?:\\s|<(?:section|article|div)\\b[^>]*>)*$") &&
                        Regex.IsMatch(after, "^(?:\\s|</(?:section|article|div)>)*$"))
                        return before + string.Join("", blocks.ToArray()) + after;
                }
            }
            return "<section>" + string.Join("", blocks.ToArray()) + "</section>";
        }

        public static string Excerpt(string html)
        {
            var text = WebUtility.HtmlDecode(Regex.Replace(html ?? "", "<[^>]+>", ""));
            text = Regex.Replace(text, "\\s+", " ").Trim();
            if (text.Length > 48) text = text.Substring(0, 48) + "…";
            return text.Length > 0 ? text : "图片或分隔组件";
        }
    }
}
