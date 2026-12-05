using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace Wb
{
    /// <summary>剪贴板：读取原始 HTML Format 字节（保留偏移头），写入 HTML + 纯文本。</summary>
    public static class Clip
    {
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern uint RegisterClipboardFormat(string format);
        [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr owner);
        [DllImport("user32.dll")] static extern bool CloseClipboard();
        [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
        [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr handle);
        [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr handle);
        [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr handle);

        public static byte[] ReadHtmlBytes()
        {
            for (int attempt = 0; attempt < 5; attempt++)
            {
                if (OpenClipboard(IntPtr.Zero))
                {
                    try
                    {
                        IntPtr handle = GetClipboardData(RegisterClipboardFormat("HTML Format"));
                        if (handle == IntPtr.Zero) return null;
                        ulong size = GlobalSize(handle).ToUInt64();
                        if (size > 4000000) throw new Exception("剪贴板内容超过 4 MB，无法导入。");
                        if (size == 0) return null;
                        IntPtr pointer = GlobalLock(handle);
                        if (pointer == IntPtr.Zero) throw new Exception("剪贴板数据不可用。");
                        try
                        {
                            byte[] bytes = new byte[(int)size];
                            Marshal.Copy(pointer, bytes, 0, bytes.Length);
                            return bytes;
                        }
                        finally { GlobalUnlock(handle); }
                    }
                    finally { CloseClipboard(); }
                }
                Thread.Sleep(25);
            }
            throw new Exception("剪贴板正被其它程序占用，请稍后再试。");
        }

        public static string ReadHtmlFragment()
        {
            var bytes = ReadHtmlBytes();
            if (bytes == null) return "";
            return Clean.ClipboardBytesToFragment(bytes);
        }

        public static void SetText(string text)
        {
            Clipboard.SetDataObject(new DataObject(DataFormats.UnicodeText, text ?? ""), true, 4, 100);
        }

        public static void SetRich(string fragment, string plain)
        {
            var bundle = new DataObject();
            bundle.SetData(DataFormats.Html, Fmt.ClipboardHtml(fragment));
            bundle.SetData(DataFormats.UnicodeText, plain ?? "");
            Clipboard.SetDataObject(bundle, true, 4, 100);
        }
    }
}
