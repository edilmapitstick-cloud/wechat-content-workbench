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
    // 公众号接口：草稿箱
    // ShellForm 的一部分：所有成员都是一个类，只是按做的事分开写，编译后没区别。
    public partial class ShellForm
    {
        // ---------- 公众号接口（草稿箱） ----------
        string WxConfigPath { get { return Path.Combine(root, "公众号配置.json"); } }
        string wxToken = "";
        string wxTokenKey = "";
        DateTime wxTokenAt = DateTime.MinValue;
        /// <summary>密钥解不开时的原因。界面要能看见，否则用户只会看到「还没填 AppSecret」这种误导提示。</summary>
        string wxSecretError = "";
        bool wxSecretMigrated;

        J ReadWxConfig()
        {
            var cfg = J.Obj();
            try
            {
                if (File.Exists(WxConfigPath)) cfg = J.Parse(File.ReadAllText(WxConfigPath, Encoding.UTF8));
            }
            catch { cfg = J.Obj(); }
            return cfg;
        }

        /// <summary>
        /// 取密钥：优先 secretEnc（DPAPI），其次旧的明文 secret。
        /// 旧的明文只要读到了，就在下一次保存时换成密文——不做"启动即改写"，避免在只读目录或异常时把配置弄坏。
        /// </summary>
        string WxSecretOf(J cfg)
        {
            wxSecretError = "";
            var enc = cfg.GetStr("secretEnc");
            if (enc.Length > 0)
            {
                string plain, error;
                if (SecretBox.TryUnprotect(enc, out plain, out error)) return plain;
                wxSecretError = error;
                return "";
            }
            return cfg.GetStr("secret");
        }

        J WxConfig()
        {
            var cfg = ReadWxConfig();
            var o = J.Obj();
            o.Set("appid", J.S(cfg.GetStr("appid")));
            var secret = WxSecretOf(cfg);
            o.Set("hasSecret", J.Flag(secret.Length > 0));
            o.Set("secretTail", J.S(secret.Length > 4 ? secret.Substring(secret.Length - 4) : ""));
            o.Set("encrypted", J.Flag(cfg.GetStr("secretEnc").Length > 0));
            o.Set("legacyPlain", J.Flag(cfg.GetStr("secret").Length > 0));
            if (wxSecretError.Length > 0) o.Set("secretError", J.S(wxSecretError));
            o.Set("path", J.S(WxConfigPath));
            return o;
        }

        J WxSaveConfig(J p)
        {
            var appid = p.GetStr("appid").Trim();
            var secret = p.GetStr("secret").Trim();
            var cfg = ReadWxConfig();
            if (secret.Length == 0) secret = WxSecretOf(cfg);
            if (appid.Length == 0) throw new Exception("AppID 不能为空。");
            if (secret.Length == 0) throw new Exception(wxSecretError.Length > 0 ? wxSecretError : "AppSecret 不能为空。");
            var enc = SecretBox.Protect(secret);
            if (enc.Length == 0) throw new Exception("无法加密 AppSecret（DPAPI 不可用），为免明文落盘，这次没有保存。");
            var save = J.Obj();
            save.Set("appid", J.S(appid));
            save.Set("secretEnc", J.S(enc));
            save.Set("说明", J.S("secretEnc 用 Windows DPAPI 加密，只有当前 Windows 账户能解开；换账户或换机器需要重新填。"));
            // 不留在场备份：.bak 里会是上一版（可能是明文）的密钥，加密就白做了
            FileStore.WriteAtomicUnique(WxConfigPath, J.Write(save), false);
            DropPlaintextBackup();
            wxSecretMigrated = true;
            wxToken = ""; wxTokenKey = "";
            return WxConfig().Set("message", J.S("凭据已加密保存到本机 公众号配置.json（只有当前 Windows 账户能解密）"));
        }

        /// <summary>旧版留下的是明文 secret：下次启动悄悄换成密文，并在返回里标一句"已加密"。</summary>
        void MigrateWxSecretOnce()
        {
            if (wxSecretMigrated) return;
            wxSecretMigrated = true;
            try
            {
                var cfg = ReadWxConfig();
                var legacy = cfg.GetStr("secret");
                if (legacy.Length == 0) return;
                var enc = SecretBox.Protect(legacy);
                if (enc.Length == 0) return;
                var save = J.Obj();
                save.Set("appid", J.S(cfg.GetStr("appid")));
                save.Set("secretEnc", J.S(enc));
                save.Set("说明", J.S("secretEnc 用 Windows DPAPI 加密，只有当前 Windows 账户能解开；换账户或换机器需要重新填。"));
                FileStore.WriteAtomicUnique(WxConfigPath, J.Write(save), false);
                DropPlaintextBackup();
            }
            catch { /* 迁移失败不致命：旧明文照样能用，下次保存再试 */ }
        }

        /// <summary>旧版保存会留 公众号配置.json.bak，里面是明文密钥。迁移/重存时把它删掉。</summary>
        void DropPlaintextBackup()
        {
            try
            {
                var bak = WxConfigPath + ".bak";
                if (File.Exists(bak)) File.Delete(bak);
            }
            catch { }
        }

        string WxCredentials(J p)
        {
            var appid = p.GetStr("appid").Trim();
            var secret = p.GetStr("secret").Trim();
            if (appid.Length == 0 || secret.Length == 0)
            {
                var cfg = ReadWxConfig();
                if (appid.Length == 0) appid = cfg.GetStr("appid");
                if (secret.Length == 0) secret = WxSecretOf(cfg);
            }
            if (appid.Length == 0) throw new Exception("还没填 AppID，请先在公众号后台「设置与开发 → 基本配置」里拿。");
            if (secret.Length == 0) throw new Exception(wxSecretError.Length > 0 ? wxSecretError : "还没填 AppSecret，请先在公众号后台重置并复制，只显示一次。");
            return appid + "\u0001" + secret;
        }

        string WxTokenFor(string appid, string secret)
        {
            var key = appid + "\u0001" + secret;
            if (wxToken.Length > 0 && wxTokenKey == key && (DateTime.Now - wxTokenAt).TotalMinutes < 110) return wxToken;
            var r = WxApi.Token(appid, secret);
            wxToken = r.GetStr("access_token");
            wxTokenKey = key;
            wxTokenAt = DateTime.Now;
            return wxToken;
        }

        J WxCheck(J p)
        {
            var pair = WxCredentials(p);
            var parts = pair.Split('\u0001');
            var r = WxApi.Token(parts[0], parts[1]);
            wxToken = r.GetStr("access_token"); wxTokenKey = pair; wxTokenAt = DateTime.Now;
            var o = J.Obj();
            o.Set("ok", J.Flag(true));
            o.Set("expires", J.Num(r.GetInt("expires_in", 7200)));
            o.Set("message", J.S("接口通了，access_token 已取到，有效期 " + (r.GetInt("expires_in", 7200) / 60) + " 分钟。"));
            return o;
        }

        void WxProgress(string text)
        {
            Emit("wxProgress", J.Obj().Set("text", J.S(text)));
        }

        /// <summary>存草稿走后台线程：正文图片要逐张上传，同步跑会把界面冻住。</summary>
        J WxDraft(J p)
        {
            var pair = WxCredentials(p);
            deferUsed = true;
            var id = deferId;
            var request = J.Parse(J.Write(p));
            var thread = new Thread(delegate() { RunWxDraft(id, pair, request); });
            thread.IsBackground = true;
            thread.Start();
            return J.Null();
        }

        void RunWxDraft(string id, string pair, J p)
        {
            string error = null;
            J result = J.Null();
            try { result = DraftWork(pair, p); }
            catch (Exception ex) { error = ex.Message; }
            var reply = J.Obj();
            reply.Set("id", J.S(id));
            if (error == null) { reply.Set("ok", J.Flag(true)); reply.Set("result", result); }
            else reply.Set("ok", J.Flag(false)).Set("error", J.S(error));
            Post(reply);
        }

        J DraftWork(string pair, J p)
        {
            var parts = pair.Split('\u0001');
            var appid = parts[0]; var secret = parts[1];
            var warnings = J.Arr();
            WxProgress("取 access_token…");
            var token = WxTokenFor(appid, secret);

            var raw = p.GetStr("html");
            var dropped = 0;
            dropped += Regex.Matches(raw, "data-wb-widget=\"(?:video-channel|audio|location|shop|vote)\"").Count;
            if (dropped > 0) warnings.Add(J.S("正文里有 " + dropped + " 个视频号/音频/位置/商品/投票占位，草稿接口带不过去，需要在后台编辑器里手动插入。"));

            var html = Fmt.WechatWidgets(Clean.Xiumi(raw));
            var images = 0;
            var rx = new Regex("(?i)<img\\b[^>]*?\\bsrc=\"([^\"]+)\"");
            html = rx.Replace(html, delegate(Match m)
            {
                var src = m.Groups[1].Value;
                if (src.IndexOf("mmbiz.qpic.cn", StringComparison.OrdinalIgnoreCase) >= 0) return m.Value;
                // 本地相对路径（图片/<稿件id>/xxx.jpg）换成绝对路径再去上传；http、data: 原样交给上传口
                var local = src;
                if (!src.StartsWith("http", StringComparison.OrdinalIgnoreCase) && !src.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                    local = ResolveImagePath(src);
                images++;
                WxProgress("上传正文图片 " + images + " …");
                string name;
                string url;
                try { url = WxApi.UploadContentImage(token, local, out name); }
                catch (Exception ex) { throw new Exception("第 " + images + " 张图上传失败：" + ex.Message); }
                return m.Value.Replace(src, url);
            });
            if (images > 0) warnings.Add(J.S("正文里 " + images + " 张图片已转存到公众号图床，链接不会失效。"));

            var title = p.GetStr("title").Trim();
            if (title.Length == 0) throw new Exception("标题是空的，后台不收。");
            var cover = p.GetStr("cover").Trim();
            if (cover.Length == 0) throw new Exception("缺封面图。公众号草稿必须有封面，请填一张图的地址或本机路径。");
            WxProgress("上传封面…");
            var thumb = WxApi.UploadCover(token, cover.StartsWith("data:", StringComparison.OrdinalIgnoreCase) ? cover : ResolveImagePath(cover));

            var author = p.GetStr("author").Trim();
            var digest = p.GetStr("digest").Trim();
            if (digest.Length > 120) digest = digest.Substring(0, 120);
            var art = J.Obj();
            art.Set("title", J.S(title));
            art.Set("author", J.S(author));
            art.Set("digest", J.S(digest));
            art.Set("content", J.S(html));
            art.Set("content_source_url", J.S(""));
            art.Set("thumb_media_id", J.S(thumb));
            art.Set("need_open_comment", J.Num(p.GetBool("comment", false) ? 1 : 0));
            art.Set("only_fans_can_comment", J.Num(p.GetBool("fansOnly", false) ? 1 : 0));
            var arr = J.Arr(); arr.Add(art);

            WxProgress("提交草稿…");
            var r = WxApi.AddDraft(token, J.Write(arr));
            var o = J.Obj();
            o.Set("media_id", J.S(r.GetStr("media_id")));
            o.Set("images", J.Num(images));
            o.Set("warnings", warnings);
            o.Set("message", J.S("已存到公众号草稿箱（media_id " + r.GetStr("media_id") + "），进后台「草稿箱」点开就能预览发送。"));
            return o;
        }

        J WxDrafts(J p)
        {
            var pair = WxCredentials(p);
            var parts = pair.Split('\u0001');
            var token = WxTokenFor(parts[0], parts[1]);
            var r = WxApi.ListDrafts(token, p.GetInt("offset", 0), p.GetInt("count", 10));
            var list = J.Arr();
            var items = r.Prop("item");
            if (items != null && items.IsArray)
            {
                for (int i = 0; i < items.Items.Count; i++)
                {
                    var it = items.Item(i);
                    var news = it.Prop("content");
                    var one = news != null && news.IsArray && news.Items.Count > 0 ? news.Item(0) : J.Obj();
                    var o = J.Obj();
                    o.Set("media_id", J.S(it.GetStr("media_id")));
                    o.Set("title", J.S(one.GetStr("title")));
                    o.Set("update", J.S(it.GetStr("update_time") == "" ? "" : it.GetStr("update_time")));
                    list.Add(o);
                }
            }
            var outv = J.Obj();
            outv.Set("total", J.Num(r.GetInt("total_count", 0)));
            outv.Set("items", list);
            return outv;
        }
    }
}
