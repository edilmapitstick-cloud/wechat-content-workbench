using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace Wb
{
    /// <summary>
    /// 公众号后台接口的最小封装：取 access_token、上传正文图片、上传封面素材、存草稿。
    /// 全部是同步调用，调用方要把它放到后台线程，否则界面会卡住。
    /// </summary>
    public static class WxApi
    {
        const string Host = "https://api.weixin.qq.com";

        static WxApi()
        {
            // .NET 4 默认不启用 TLS1.2，微信接口只认 TLS1.2 以上
            try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; } catch { }
        }

        public static string Explain(int code)
        {
            if (code == 40001) return "（token 失效，请重新检测）";
            if (code == 40013) return "（AppID 不正确）";
            if (code == 40125) return "（AppSecret 不正确，请到后台重置后重填）";
            if (code == 40164) return "（当前出口 IP 不在公众号后台的 IP 白名单里）";
            if (code == 48001) return "（这个号没有该接口权限）";
            if (code == 45009) return "（当天接口调用次数已用完）";
            if (code == 40007) return "（thumb_media_id 无效）";
            if (code == 41005) return "（上传的文件数据不完整）";
            if (code == 40009) return "（图片超过 10MB）";
            if (code == 45002) return "（正文超过 2 万字上限）";
            return "";
        }

        public static void EnsureOk(J r, string what)
        {
            var code = r == null ? 0 : r.GetInt("errcode", 0);
            if (code != 0) throw new Exception(what + "失败：errcode=" + code + " " + r.GetStr("errmsg") + Explain(code));
        }

        static J Open(string url, string body, string contentType)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = body == null ? "GET" : "POST";
            req.Timeout = 30000;
            req.ReadWriteTimeout = 30000;
            req.UserAgent = "Mozilla/5.0 (workbench-workbench)";
            if (body != null)
            {
                var bytes = new UTF8Encoding(false).GetBytes(body);
                req.ContentType = contentType == null ? "application/json; charset=utf-8" : contentType;
                req.ContentLength = bytes.Length;
                using (var s = req.GetRequestStream()) { s.Write(bytes, 0, bytes.Length); }
            }
            return ReadResponse(req);
        }

        static J ReadResponse(HttpWebRequest req)
        {
            try
            {
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    return J.Parse(sr.ReadToEnd());
            }
            catch (WebException ex)
            {
                if (ex.Response != null)
                {
                    using (var sr = new StreamReader(ex.Response.GetResponseStream(), Encoding.UTF8))
                    {
                        var text = sr.ReadToEnd();
                        try { return J.Parse(text); } catch { }
                    }
                }
                throw new Exception("网络请求失败：" + ex.Message);
            }
        }

        public static J Get(string url) { return Open(url, null, null); }

        /// <summary>抓公众号文章页的标题：贴图文末关联原文时，用来把标题填成后台会自动显示的那一条。</summary>
        public static string FetchArticleTitle(string url)
        {
            if (url.Length == 0) throw new Exception("先填原文链接。");
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.Timeout = 15000;
            req.ReadWriteTimeout = 15000;
            req.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
            string html;
            try
            {
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    html = sr.ReadToEnd();
            }
            catch (WebException ex) { throw new Exception("打不开这个链接：" + ex.Message); }
            var m = Regex.Match(html, "<meta[^>]+property=\"og:title\"[^>]+content=\"([^\"]*)\"", RegexOptions.IgnoreCase);
            if (!m.Success) m = Regex.Match(html, "<meta[^>]+content=\"([^\"]*)\"[^>]+property=\"og:title\"", RegexOptions.IgnoreCase);
            if (!m.Success) m = Regex.Match(html, "var msg_title = '([^']*)'", RegexOptions.IgnoreCase);
            var title = m.Success ? WebUtility.HtmlDecode(m.Groups[1].Value).Trim() : "";
            if (title.Length == 0) throw new Exception("没从这一页读到标题，标题手动填一下。");
            return title;
        }

        public static J PostJson(string url, string json)
        {
            return Open(url, json, "application/json; charset=utf-8");
        }

        static J PostFile(string url, byte[] data, string fileName)
        {
            const string boundary = "----wbformboundary1a2b3c4d5e6f";
            var head = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"media\"; filename=\"" + fileName + "\"; filelength=" + data.Length + "\r\n"
                + "Content-Type: application/octet-stream\r\n\r\n";
            var tail = "\r\n--" + boundary + "--\r\n";
            var headBytes = Encoding.UTF8.GetBytes(head);
            var tailBytes = Encoding.UTF8.GetBytes(tail);
            var body = new byte[headBytes.Length + data.Length + tailBytes.Length];
            Buffer.BlockCopy(headBytes, 0, body, 0, headBytes.Length);
            Buffer.BlockCopy(data, 0, body, headBytes.Length, data.Length);
            Buffer.BlockCopy(tailBytes, 0, body, headBytes.Length + data.Length, tailBytes.Length);
            return RawPost(url, body, "multipart/form-data; boundary=" + boundary);
        }

        static J RawPost(string url, byte[] body, string contentType)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "POST";
            req.Timeout = 60000;
            req.ReadWriteTimeout = 60000;
            req.UserAgent = "Mozilla/5.0 (workbench-workbench)";
            req.ContentType = contentType;
            req.ContentLength = body.Length;
            using (var s = req.GetRequestStream()) { s.Write(body, 0, body.Length); }
            return ReadResponse(req);
        }

        public static J Token(string appid, string secret)
        {
            var r = Get(Host + "/cgi-bin/token?grant_type=client_credential&appid=" + Uri.EscapeDataString(appid)
                + "&secret=" + Uri.EscapeDataString(secret));
            EnsureOk(r, "获取 access_token ");
            var token = r.GetStr("access_token");
            if (token.Length == 0) throw new Exception("获取 access_token 失败：返回里没有 access_token。");
            return r;
        }

        /// <summary>字节来源：http(s)、file:// 或本机绝对路径。返回图片字节，name 用于上传时的文件名。</summary>
        public static byte[] Bytes(string src, out string name)
        {
            name = "image.png";
            if (src == null) throw new Exception("图片地址为空。");
            src = src.Trim();
            byte[] data;
            if (src.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
            {
                // 编辑区里直接粘进去的图是 base64 内嵌的，得先解出来，以前这里当成文件路径了
                var comma = src.IndexOf(',');
                if (comma < 0) throw new Exception("内嵌图片的数据不完整。");
                var meta = src.Substring(5, comma - 5);
                var payload = src.Substring(comma + 1);
                data = meta.IndexOf("base64", StringComparison.OrdinalIgnoreCase) >= 0
                    ? Convert.FromBase64String(payload)
                    : Encoding.UTF8.GetBytes(Uri.UnescapeDataString(payload));
                if (meta.IndexOf("jpeg", StringComparison.OrdinalIgnoreCase) >= 0 || meta.IndexOf("jpg", StringComparison.OrdinalIgnoreCase) >= 0) name = "image.jpg";
                else if (meta.IndexOf("gif", StringComparison.OrdinalIgnoreCase) >= 0) name = "image.gif";
                else if (meta.IndexOf("webp", StringComparison.OrdinalIgnoreCase) >= 0) name = "image.webp";
                else name = "image.png";
            }
            else if (src.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || src.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                var req = (HttpWebRequest)WebRequest.Create(src);
                req.Timeout = 30000;
                req.UserAgent = "Mozilla/5.0 (workbench-workbench)";
                try
                {
                    using (var resp = (HttpWebResponse)req.GetResponse())
                    using (var ms = new MemoryStream())
                    {
                        using (var rs = resp.GetResponseStream()) { var buf = new byte[8192]; int n; while ((n = rs.Read(buf, 0, buf.Length)) > 0) ms.Write(buf, 0, n); }
                        data = ms.ToArray();
                        var ct = resp.ContentType ?? "";
                        if (ct.IndexOf("png", StringComparison.OrdinalIgnoreCase) >= 0) name = "image.png";
                        else if (ct.IndexOf("jpeg", StringComparison.OrdinalIgnoreCase) >= 0 || ct.IndexOf("jpg", StringComparison.OrdinalIgnoreCase) >= 0) name = "image.jpg";
                        else if (ct.IndexOf("gif", StringComparison.OrdinalIgnoreCase) >= 0) name = "image.gif";
                    }
                }
                catch (Exception ex) { throw new Exception("下载图片失败：" + src + " · " + ex.Message); }
            }
            else
            {
                var path = src.StartsWith("file://", StringComparison.OrdinalIgnoreCase) ? new Uri(src).LocalPath : src;
                if (!File.Exists(path)) throw new Exception("找不到图片文件：" + path);
                data = File.ReadAllBytes(path);
                name = Path.GetFileName(path);
            }
            if (data.Length == 0) throw new Exception("图片是空的：" + src);
            if (data.Length > 10 * 1024 * 1024) throw new Exception("图片超过 10MB，公众号不收：" + name);
            return data;
        }

        /// <summary>正文图片上传到公众号图床，返回可写进草稿正文的 mmbiz 链接。</summary>
        public static string UploadContentImage(string token, string src, out string name)
        {
            var data = Bytes(src, out name);
            var r = PostFile(Host + "/cgi-bin/media/uploadimg?access_token=" + Uri.EscapeDataString(token), data, name);
            EnsureOk(r, "上传正文图片 ");
            var url = r.GetStr("url");
            if (url.Length == 0) throw new Exception("上传正文图片失败：返回里没有 url。");
            return url;
        }

        /// <summary>封面图上传成永久素材，拿 thumb_media_id。</summary>
        public static string UploadCover(string token, string src)
        {
            string name;
            var data = Bytes(src, out name);
            var r = PostFile(Host + "/cgi-bin/material/add_material?access_token=" + Uri.EscapeDataString(token) + "&type=image", data, name);
            EnsureOk(r, "上传封面 ");
            var id = r.GetStr("media_id");
            if (id.Length == 0) throw new Exception("上传封面失败：返回里没有 media_id。");
            return id;
        }

        public static J AddDraft(string token, string articlesJson)
        {
            var r = PostJson(Host + "/cgi-bin/draft/add?access_token=" + Uri.EscapeDataString(token),
                "{\"articles\":" + articlesJson + "}");
            EnsureOk(r, "存草稿 ");
            return r;
        }

        public static J ListDrafts(string token, int offset, int count)
        {
            var r = PostJson(Host + "/cgi-bin/draft/batchget?access_token=" + Uri.EscapeDataString(token),
                "{\"offset\":" + offset + ",\"count\":" + count + ",\"no_content\":1}");
            EnsureOk(r, "读取草稿列表 ");
            return r;
        }
    }
}
