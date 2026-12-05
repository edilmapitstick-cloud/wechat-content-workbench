using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Windows.Forms;

namespace Wb
{
    // 稿件配图：文章一张封面、贴图多张。
    // 图先按用途、再按日期放：数据\图片\封面\<稿件日期>\、数据\图片\贴图\<稿件日期>\，
    // 企微二维码不按日期（数据\图片\企微二维码\）。
    // 工作台只「引用」这些文件：已经在目录里的图直接记路径，不复制、不改名；目录外的图才拷进来。
    public partial class ShellForm
    {
        string ImagesRoot { get { return Path.Combine(root, "图片"); } }

        /// <summary>当前稿件所在的日期层：有发布日就用日期，存稿箱的稿子进「存稿箱」。</summary>
        string CurrentDayName()
        {
            if (stashMode) return ImageNames.StashDay;
            var day = store == null ? null : store.Day(dayIndex);
            return ImageNames.DayName(day == null ? "" : day.GetStr("date"));
        }

        string ImageSubDir(string name, string day)
        {
            var dir = string.IsNullOrEmpty(day)
                ? Path.Combine(ImagesRoot, name)
                : Path.Combine(ImagesRoot, name, day);
            Directory.CreateDirectory(dir);
            return dir;
        }

        string RelImagePath(string absPath)
        {
            var rel = absPath.Substring(root.Length).TrimStart(Path.DirectorySeparatorChar, '/');
            return rel.Replace('\\', '/');
        }

        /// <summary>把稿件里的相对路径还原成磁盘路径；http(s) 链接原样返回。</summary>
        string ResolveImagePath(string rel)
        {
            if (string.IsNullOrEmpty(rel)) return "";
            if (rel.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || rel.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return rel;
            var p = rel.Replace('/', Path.DirectorySeparatorChar);
            return Path.IsPathRooted(p) ? p : Path.Combine(root, p);
        }

        /// <summary>选图：role=cover 单选，role=gallery 可多选（贴图那组）。已经在配图目录里的图只引用不复制。</summary>
        J ImagePick(J p)
        {
            var draft = CurrentDraft();
            if (draft == null) throw new Exception("先选一篇稿件。");
            var role = p.GetStr("role", "gallery") == "cover" ? "cover" : "gallery";
            var dir = ImageSubDir(role == "cover" ? ImageNames.CoverFolder : ImageNames.GalleryFolder, CurrentDayName());
            using (var dlg = new OpenFileDialog())
            {
                dlg.Title = role == "cover" ? "选一张封面图" : "选图片，可以多选";
                dlg.Filter = "图片|*.jpg;*.jpeg;*.png;*.gif;*.bmp;*.webp";
                dlg.Multiselect = role != "cover";
                dlg.InitialDirectory = dir;   // 直接从这篇稿件当天的配图目录开始选
                if (dlg.ShowDialog(this) != DialogResult.OK) return J.Obj().Set("cancel", J.Flag(true));
                var paths = J.Arr();
                var absList = J.Arr();
                for (int i = 0; i < dlg.FileNames.Length; i++)
                {
                    var dest = KeepOrCopy(dlg.FileNames[i], dir);
                    paths.Add(J.S(RelImagePath(dest)));
                    absList.Add(J.S(dest));
                }
                Browser.Diag("image pick role=" + role + " count=" + absList.Count);
                return J.Obj().Set("paths", paths).Set("abs", absList).Set("role", J.S(role));
            }
        }

        /// <summary>编辑区粘进来的图：解到 图片\正文\&lt;日期&gt;\ 里落盘，正文只留相对路径。</summary>
        J BodyImageSave(J p)
        {
            var draft = CurrentDraft();
            if (draft == null) throw new Exception("先选一篇稿件再插图。");
            var data = p.GetStr("data").Trim();
            if (!data.StartsWith("data:image/", StringComparison.OrdinalIgnoreCase))
                throw new Exception("只认识图片数据。");
            var comma = data.IndexOf(',');
            if (comma < 0) throw new Exception("图片数据不完整。");
            var meta = data.Substring(5, comma - 5);
            var payload = data.Substring(comma + 1);
            var bytes = meta.IndexOf("base64", StringComparison.OrdinalIgnoreCase) >= 0
                ? Convert.FromBase64String(payload)
                : Encoding.UTF8.GetBytes(Uri.UnescapeDataString(payload));
            if (bytes.Length == 0) throw new Exception("图片是空的。");
            var day = CurrentDayName();
            var dir = ImageSubDir(ImageNames.BodyFolder, day);
            var dest = ImageNames.FreeTarget(dir, ImageNames.SafeName(p.GetStr("name"), ImageNames.ExtOf(meta)));
            File.WriteAllBytes(dest, bytes);
            Browser.Diag("body image saved " + dest + " " + bytes.Length + "B");
            return J.Obj().Set("path", J.S(RelImagePath(dest))).Set("abs", J.S(dest)).Set("day", J.S(day));
        }

        // 微信后台只放行 mmbiz.qpic.cn 和秀米这类编辑器域名，本机图直接粘过去会被过滤掉。
        // 两张码传到放行的图床后，地址填在 数据\设置.json（qrPersonalUrl / qrGroupUrl）；
        // 留空就退回 数据\图片\企微二维码\ 里的本机图。
        static string QrPersonalUrl { get { return Settings.Current.QrPersonalUrl; } }
        static string QrGroupUrl { get { return Settings.Current.QrGroupUrl; } }

        /// <summary>文末双码拿不拿得到：要么两个图床地址都填了，要么本机两张码能挑出来。界面据此判断能不能插双码。</summary>
        bool QrConfigured()
        {
            if (QrPersonalUrl.Length > 0 && QrGroupUrl.Length > 0) return true;
            try
            {
                var dir = ImageSubDir(ImageNames.QrFolder, "");
                PickQr(dir, new[] { "小编", "个人" }, "小编-个人企微二维码-396px.png", "小编个人企微二维码");
                PickQr(dir, new[] { "交流群", "入群" }, "读者交流群-入群二维码-20261201.jpg", "入群二维码");
                return true;
            }
            catch { return false; }
        }

        /// <summary>文末企微：两个地址都填了就用图床地址；留空退回 图片\企微二维码\ 里的本机图。</summary>
        string WecomFooterHtml()
        {
            var draft = CurrentDraft();
            if (draft != null && draft.GetStr("kind", "article") == "card") throw new Exception("贴图稿没有文章正文，插不了固定文末。");
            if (QrPersonalUrl.Length > 0 && QrGroupUrl.Length > 0) return Fmt.WecomBlock(QrPersonalUrl, QrGroupUrl);
            var dir = ImageSubDir(ImageNames.QrFolder, "");
            var personal = RelImagePath(PickQr(dir, new[] { "小编", "个人" }, "小编-个人企微二维码-396px.png", "小编个人企微二维码"));
            var group = RelImagePath(PickQr(dir, new[] { "交流群", "入群" }, "读者交流群-入群二维码-20261201.jpg", "入群二维码"));
            return Fmt.WecomBlock(personal, group);
        }

        /// <summary>按文件名里的关键词挑二维码；名片类不算，找不到就报清楚该往哪个目录放什么图。</summary>
        string PickQr(string dir, string[] words, string fallback, string label)
        {
            var files = new List<string>();
            if (Directory.Exists(dir))
            {
                files.AddRange(Directory.GetFiles(dir, "*.png"));
                files.AddRange(Directory.GetFiles(dir, "*.jpg"));
                files.AddRange(Directory.GetFiles(dir, "*.jpeg"));
            }
            files.Sort(StringComparer.Ordinal);
            foreach (var f in files)
            {
                var name = Path.GetFileName(f);
                if (name.IndexOf("名片") >= 0) continue;
                foreach (var w in words)
                    if (name.IndexOf(w, StringComparison.Ordinal) >= 0) return f;
            }
            var alt = Path.Combine(dir, fallback);
            if (File.Exists(alt)) return alt;
            throw new Exception("图片\\企微二维码\\ 里没找到" + label + "，先把图放进去再插。");
        }

        /// <summary>打开图片文件夹。role=root 打开 图片\；cover/gallery 进当天那两个；qr 进二维码目录。</summary>
        J ImageFolder(J p)
        {
            var role = p.GetStr("role", "").Trim();
            string dir;
            if (role == "root" || role.Length == 0)
            {
                dir = ImagesRoot;
                Directory.CreateDirectory(dir);
            }
            else if (role == ImageNames.QrFolder || role == "qr")
            {
                dir = ImageSubDir(ImageNames.QrFolder, "");
            }
            else if (role == "cover" || role == "gallery" || role == "body")
            {
                var sub = role == "cover" ? ImageNames.CoverFolder : role == "gallery" ? ImageNames.GalleryFolder : ImageNames.BodyFolder;
                dir = ImageSubDir(sub, CurrentDayName());
            }
            else
            {
                var draft = CurrentDraft();
                var kind = draft == null ? "article" : draft.GetStr("kind", "article");
                dir = ImageSubDir(kind == "card" ? ImageNames.GalleryFolder : ImageNames.CoverFolder, CurrentDayName());
            }
            System.Diagnostics.Process.Start("explorer.exe", "\"" + dir + "\"");
            return J.Obj().Set("path", J.S(dir));
        }

        /// <summary>图已经在目标目录里就原样引用；在别处才拷进来，保留原文件名。</summary>
        string KeepOrCopy(string src, string dir)
        {
            var srcPath = Path.GetFullPath(src);
            var target = Path.GetFullPath(dir);
            if (string.Equals(Path.GetDirectoryName(srcPath), target, StringComparison.OrdinalIgnoreCase)) return srcPath;
            Directory.CreateDirectory(dir);
            var dest = ImageNames.FreeTarget(dir, Path.GetFileName(srcPath));
            File.Copy(srcPath, dest, false);
            return dest;
        }

    }
}
