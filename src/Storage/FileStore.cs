using System;
using System.IO;
using System.Text;

namespace Wb
{
    /// <summary>
    /// 落盘的唯一入口。
    ///
    /// 这个程序的数据是纯文件，还可能同时被人用编辑器改、被 agent 写补丁改。写坏一次就是整库丢失，
    /// 所以"原子写 + 留备份 + 清临时文件"这三件事必须只有一种写法，不能每个类各写一遍
    /// （原来 Store、界面状态、崩溃镜像、合集各有一套，临时文件命名都不一样）。
    ///
    /// 这里只管字节怎么安全落到磁盘，不判断该不该写、写什么 —— 那是 Store 的事。
    /// </summary>
    public static class FileStore
    {
        public static readonly Encoding Utf8 = new UTF8Encoding(false);

        /// <summary>
        /// 原子写：先写同目录的 .tmp，再整体替换。目标已存在时把旧内容留成 .bak。
        /// 中途断电/崩溃，磁盘上要么是旧文件，要么是新文件，不会是半个文件。
        /// </summary>
        public static void WriteAtomic(string path, string text, bool keepBackup = true)
        {
            WriteAtomic(path, text, path + ".tmp", keepBackup);
        }

        /// <summary>
        /// 同上，但临时文件名带随机后缀。同一份数据可能被两处同时写（例如界面保存与补丁应用），
        /// 固定 .tmp 会互相踩；用唯一名各写各的，最后 Replace 时只有一个能成。
        /// </summary>
        public static void WriteAtomicUnique(string path, string text, bool keepBackup = true)
        {
            WriteAtomic(path, text, path + "." + Guid.NewGuid().ToString("N") + ".tmp", keepBackup);
        }

        static void WriteAtomic(string path, string text, string temp, bool keepBackup)
        {
            try
            {
                File.WriteAllText(temp, text, Utf8);
                if (File.Exists(path)) File.Replace(temp, path, keepBackup ? path + ".bak" : null);
                else File.Move(temp, path);
            }
            finally
            {
                // Replace/Move 成功后临时文件已经不在了；失败时别把它留在目录里当垃圾
                try { if (File.Exists(temp)) File.Delete(temp); } catch { }
            }
        }

        /// <summary>读回文本。文件不在就返回空串，调用方自己决定当"空数据"还是"报错"。</summary>
        public static string ReadText(string path)
        {
            return File.Exists(path) ? File.ReadAllText(path, Utf8) : "";
        }

        /// <summary>整份复制到备份目录（迁移、快照用），不覆盖已有同名文件时由调用方保证命名。</summary>
        public static void CopyTo(string from, string to)
        {
            File.Copy(from, to, true);
        }
    }
}
