using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace Wb
{
    /// <summary>
    /// 配图的落盘规则：先按用途分三个固定目录，再按稿件所在日期分一层。
    /// 图片\封面\2026-12-02\、图片\贴图\2026-12-02\、图片\企微二维码\（不按日期，长期复用）。
    /// 工作台是「引用」这些文件，不是另存一份：图已经在目录里就只记路径，不在才拷进来。
    /// </summary>
    public static class ImageNames
    {
        public const string CoverFolder = "封面";
        public const string GalleryFolder = "贴图";
        /// <summary>正文插图：编辑区里直接粘进来的图，落到这里，正文只记相对路径。</summary>
        public const string BodyFolder = "正文";
        /// <summary>企微二维码：不归某一篇稿件，也不按日期，长期复用。</summary>
        public const string QrFolder = "企微二维码";
        /// <summary>没定发布日期的稿子（存稿箱）统一放这一层。</summary>
        public const string StashDay = "存稿箱";

        /// <summary>日期目录名：yyyy-MM-dd 原样用，空日期进「存稿箱」。</summary>
        public static string DayName(string date)
        {
            var d = (date ?? "").Trim();
            if (d.Length == 0) return StashDay;
            return d.Replace('/', '-').Replace('\\', '-');
        }

        public static string DayOf(J day, J draft)
        {
            if (day != null)
            {
                var d = day.GetStr("date").Trim();
                if (d.Length > 0) return DayName(d);
            }
            var own = draft == null ? "" : draft.GetStr("date").Trim();
            return DayName(own);
        }

        /// <summary>内嵌图的 mime 换成扩展名，认不出的一律按 png 存。</summary>
        public static string ExtOf(string mime)
        {
            var m = (mime ?? "").ToLowerInvariant();
            if (m.IndexOf("jpeg") >= 0 || m.IndexOf("jpg") >= 0) return ".jpg";
            if (m.IndexOf("gif") >= 0) return ".gif";
            if (m.IndexOf("webp") >= 0) return ".webp";
            if (m.IndexOf("bmp") >= 0) return ".bmp";
            return ".png";
        }

        /// <summary>粘来的图往往没名字或名字很脏，只留能安全落盘的部分。</summary>
        public static string SafeName(string raw, string ext)
        {
            var stem = Path.GetFileNameWithoutExtension((raw ?? "").Trim());
            var sb = new StringBuilder();
            foreach (var ch in stem)
            {
                if (char.IsLetterOrDigit(ch) || ch == '-' || ch == '_' || ch == '(' || ch == ')') sb.Append(ch);
                else if (ch == ' ' || ch == '.') sb.Append('-');
            }
            var clean = sb.ToString().Trim('-');
            if (clean.Length == 0) clean = "粘贴图-" + DateTime.Now.ToString("HHmmss");
            if (clean.Length > 40) clean = clean.Substring(0, 40);
            return clean + ext;
        }

        /// <summary>同名文件已占着就先放进来再算个后缀，绝不覆盖别人放好的图。</summary>
        public static string FreeTarget(string dir, string fileName)
        {
            var dest = Path.Combine(dir, fileName);
            if (!File.Exists(dest)) return dest;
            var stem = Path.GetFileNameWithoutExtension(fileName);
            var ext = Path.GetExtension(fileName);
            for (int n = 2; n < 1000; n++)
            {
                dest = Path.Combine(dir, stem + "-" + n + ext);
                if (!File.Exists(dest)) return dest;
            }
            return Path.Combine(dir, stem + "-" + DateTime.Now.ToString("HHmmss") + ext);
        }
    }

    /// <summary>
    /// 一次性迁移：把之前平铺在 图片\封面、图片\贴图 下的文件，按稿件日期挪进 图片\封面\&lt;日期&gt;、
    /// 图片\贴图\&lt;日期&gt;，并改稿件里的相对路径。先整份备份，引用改完才动文件。
    /// </summary>
    public static class ImageReorg
    {
        public static void Run(string root, string reportPath)
        {
            var store = new Store(root);
            store.Load();
            var imgRoot = Path.Combine(root, "图片");
            var backup = Path.Combine(Path.GetTempPath(), "图片-before-" + DateTime.Now.ToString("yyyyMMdd-HHmmss"));
            Directory.CreateDirectory(backup);
            foreach (var f in Directory.GetFiles(root, "*.json")) File.Copy(f, Path.Combine(backup, Path.GetFileName(f)), true);
            if (Directory.Exists(imgRoot)) CopyDir(imgRoot, Path.Combine(backup, "图片"));

            var moved = new List<string>();
            var missing = new List<string>();
            var dates = new List<string>();

            Action<J, J> migrate = (day, draft) =>
            {
                var dayName = ImageNames.DayOf(day, draft);
                var coverDir = Path.Combine(imgRoot, ImageNames.CoverFolder, dayName);
                var galleryDir = Path.Combine(imgRoot, ImageNames.GalleryFolder, dayName);
                Directory.CreateDirectory(coverDir);
                Directory.CreateDirectory(galleryDir);

                var cover = draft.GetStr("cover");
                if (cover.Length > 0)
                {
                    var abs = Resolve(root, cover);
                    if (File.Exists(abs))
                    {
                        var dest = MoveInto(abs, coverDir);
                        draft.Set("cover", J.S(Rel(root, dest)));
                        moved.Add(dest);
                    }
                    else missing.Add(cover);
                }

                var imgs = draft.Prop("images");
                if (imgs == null || !imgs.IsArray) return;
                var kept = J.Arr();
                var changed = false;
                for (int i = 0; i < imgs.Count; i++)
                {
                    var rel = imgs.Item(i).Text.Trim();
                    if (rel.Length == 0) continue;
                    var abs = Resolve(root, rel);
                    if (!File.Exists(abs))
                    {
                        kept.Add(J.S(rel));
                        missing.Add(rel);
                        continue;
                    }
                    var dest = MoveInto(abs, galleryDir);
                    kept.Add(J.S(Rel(root, dest)));
                    moved.Add(dest);
                    changed = true;
                }
                if (changed) draft.Set("images", kept);

                // 以前从编辑区粘进来的图是 base64 塞在正文里的：解出来放进 图片\正文\<日期>\，正文改记相对路径
                var rich = draft.GetStr("richHtml");
                if (rich.Length > 0 && rich.IndexOf("data:image/", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    var bodyDir = Path.Combine(imgRoot, ImageNames.BodyFolder, dayName);
                    Directory.CreateDirectory(bodyDir);
                    var index = 0;
                    var replaced = Regex.Replace(rich, "(?i)src=\"(data:image/[^\"']+)\"", delegate(Match m)
                    {
                        var src = m.Groups[1].Value;
                        var comma = src.IndexOf(',');
                        if (comma < 0) return m.Value;
                        var meta = src.Substring(5, comma - 5);
                        byte[] bytes;
                        try
                        {
                            bytes = meta.IndexOf("base64", StringComparison.OrdinalIgnoreCase) >= 0
                                ? Convert.FromBase64String(src.Substring(comma + 1))
                                : Encoding.UTF8.GetBytes(Uri.UnescapeDataString(src.Substring(comma + 1)));
                        }
                        catch { return m.Value; }
                        if (bytes.Length == 0) return m.Value;
                        index++;
                        var dest = ImageNames.FreeTarget(bodyDir, "正文图-" + index + ImageNames.ExtOf(meta));
                        File.WriteAllBytes(dest, bytes);
                        moved.Add(dest);
                        return "src=\"" + Rel(root, dest) + "\"";
                    });
                    if (!string.Equals(replaced, rich, StringComparison.Ordinal)) draft.Set("richHtml", J.S(replaced));
                }
            };

            if (store.Days != null && store.Days.IsArray)
                for (int i = 0; i < store.Days.Count; i++)
                {
                    var day = store.Days.Item(i);
                    dates.Add(day.GetStr("date"));
                    var drafts = day.Prop("drafts");
                    if (drafts == null || !drafts.IsArray) continue;
                    for (int k = 0; k < drafts.Count; k++) migrate(day, drafts.Item(k));
                }
            if (store.Stash != null && store.Stash.IsArray)
                for (int i = 0; i < store.Stash.Count; i++) migrate(null, store.Stash.Item(i));

            // 目录先建好：每个已有日期都给它备好 封面/贴图 两个文件夹，加上今天和存稿箱
            dates.Add(DateTime.Now.ToString("yyyy-MM-dd"));
            dates.Add(ImageNames.StashDay);
            foreach (var d in dates)
            {
                var name = ImageNames.DayName(d);
                Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.CoverFolder, name));
                Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.GalleryFolder, name));
                Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.BodyFolder, name));
            }
            Directory.CreateDirectory(Path.Combine(imgRoot, ImageNames.QrFolder));

            store.ChangeSource = "图片迁移";
            store.SaveDrafts();
            store.SaveStash();
            store.ChangeSource = "工作台保存";

            // 引用改完后，清掉平铺层里已经搬空的旧文件
            var removed = 0;
            foreach (var flat in new[] { ImageNames.CoverFolder, ImageNames.GalleryFolder })
            {
                var dir = Path.Combine(imgRoot, flat);
                if (!Directory.Exists(dir)) continue;
                foreach (var f in Directory.GetFiles(dir))
                {
                    try { File.Delete(f); removed++; } catch { }
                }
            }

            var o = J.Obj();
            o.Set("root", J.S(root));
            o.Set("backup", J.S(backup));
            o.Set("moved", J.Num(moved.Count));
            o.Set("cleanedFlat", J.Num(removed));
            var miss = J.Arr();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var m in missing) if (seen.Add(m)) miss.Add(J.S(m));
            o.Set("missing", miss);
            File.WriteAllText(reportPath, J.Write(o), new UTF8Encoding(false));
        }

        /// <summary>文件已经在目标目录里就原样留着（这就是「引用」），否则挪进来，重名加后缀。</summary>
        static string MoveInto(string abs, string dir)
        {
            var target = Path.Combine(dir, Path.GetFileName(abs));
            if (string.Equals(Path.GetFullPath(abs), Path.GetFullPath(target), StringComparison.OrdinalIgnoreCase)) return abs;
            if (File.Exists(target)) target = ImageNames.FreeTarget(dir, Path.GetFileName(abs));
            Directory.CreateDirectory(dir);
            File.Move(abs, target);
            return target;
        }

        static string Resolve(string root, string rel)
        {
            var p = rel.Replace('/', Path.DirectorySeparatorChar);
            return Path.IsPathRooted(p) ? p : Path.Combine(root, p);
        }

        static string Rel(string root, string abs)
        {
            return abs.Substring(root.Length).TrimStart(Path.DirectorySeparatorChar, '/').Replace('\\', '/');
        }

        static void CopyDir(string from, string to)
        {
            Directory.CreateDirectory(to);
            foreach (var f in Directory.GetFiles(from)) File.Copy(f, Path.Combine(to, Path.GetFileName(f)), true);
            foreach (var d in Directory.GetDirectories(from)) CopyDir(d, Path.Combine(to, Path.GetFileName(d)));
        }
    }
}
