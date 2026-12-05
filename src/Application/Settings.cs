using System;
using System.IO;

namespace Wb
{
    /// <summary>
    /// 本机配置：开头图、公众号名片、两张二维码地址。
    ///
    /// 这些东西原来是 Publish.cs / Shell.Images.cs 里的 const，改一次要改源码再重新编译 ——
    /// 对一个拿到源码的用户来说这是第一道门槛，而且测试也被钉死在作者本人的值上。
    /// 现在统一落在 数据\设置.json，首次运行自动生成模板，留空的项就是"不插"。
    ///
    /// 读不出来不影响使用：配置坏了、缺字段，都按留空处理，程序照常起。
    /// </summary>
    public sealed class Settings
    {
        public const string FileName = "设置.json";

        public string HeaderImageUrl = "";

        public string ProfileNickname = "";
        public string ProfileAlias = "";
        public string ProfileId = "";
        public string ProfileSignature = "";
        public string ProfileAvatar = "";

        public string QrPersonalUrl = "";
        public string QrGroupUrl = "";

        /// <summary>最近一次读写配置出的问题。空串表示没问题；有值时界面启动会提示一句。</summary>
        public static string LastError = "";

        /// <summary>当前生效的配置。启动时由 Load 赋值；测试可用 --root 指向临时目录拿到另一份。</summary>
        public static Settings Current = new Settings();

        public static string PathOf(string root)
        {
            return Path.Combine(root, FileName);
        }

        public static Settings Load(string root)
        {
            var s = new Settings();
            var path = PathOf(root);
            if (!File.Exists(path)) { EnsureTemplate(root); return s; }
            try
            {
                var j = J.Parse(File.ReadAllText(path, FileStore.Utf8));
                if (j == null || !j.IsObject) return s;
                s.HeaderImageUrl = j.GetStr("headerImageUrl", "").Trim();
                s.ProfileNickname = j.GetStr("profileNickname", "");
                s.ProfileAlias = j.GetStr("profileAlias", "");
                s.ProfileId = j.GetStr("profileId", "").Trim();
                s.ProfileSignature = j.GetStr("profileSignature", "");
                s.ProfileAvatar = j.GetStr("profileAvatar", "").Trim();
                s.QrPersonalUrl = j.GetStr("qrPersonalUrl", "").Trim();
                s.QrGroupUrl = j.GetStr("qrGroupUrl", "").Trim();
            }
            catch (Exception ex)
            {
                // 配置是人手写的，写坏了不该让程序起不来：当作没配置，但要说出来是哪坏了。
                LastError = "数据\\设置.json 读不出来，已当作没配置：" + ex.Message;
            }
            return s;
        }

        /// <summary>首次运行写一份模板：字段齐全、全是空值，照着自己的号填。</summary>
        public static void EnsureTemplate(string root)
        {
            var path = PathOf(root);
            if (File.Exists(path)) return;
            try
            {
                var dir = Path.GetDirectoryName(path);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                var o = J.Obj();
                o.Set("说明", J.S("填自己的号，留空就不插对应内容。改完重开工作台生效；也可以执行命令 settingsReload 重新读。"));
                o.Set("headerImageUrl", J.S(""));
                o.Set("profileNickname", J.S(""));
                o.Set("profileAlias", J.S(""));
                o.Set("profileId", J.S(""));
                o.Set("profileSignature", J.S(""));
                o.Set("profileAvatar", J.S(""));
                o.Set("qrPersonalUrl", J.S(""));
                o.Set("qrGroupUrl", J.S(""));
                // 配置是给人手改的，写模板不留 .bak（备份反而让人困惑：哪一个才是我的配置）
                FileStore.WriteAtomic(path, J.Write(o), false);
                LastError = "";
            }
            catch (Exception ex)
            {
                // 写不出模板不致命（配置可以手建），但用户得知道"为什么什么都没插"
                LastError = "数据\\设置.json 写不出来：" + ex.Message;
            }
        }

        public J View()
        {
            var o = J.Obj();
            o.Set("headerImageUrl", J.S(HeaderImageUrl));
            o.Set("profileNickname", J.S(ProfileNickname));
            o.Set("profileAlias", J.S(ProfileAlias));
            o.Set("profileId", J.S(ProfileId));
            o.Set("profileSignature", J.S(ProfileSignature));
            o.Set("profileAvatar", J.S(ProfileAvatar));
            o.Set("qrPersonalUrl", J.S(QrPersonalUrl));
            o.Set("qrGroupUrl", J.S(QrGroupUrl));
            return o;
        }
    }
}
