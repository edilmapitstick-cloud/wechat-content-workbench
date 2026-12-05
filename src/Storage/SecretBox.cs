using System;
using System.Security.Cryptography;
using System.Text;

namespace Wb
{
    /// <summary>
    /// 本机密钥的保护：用 Windows DPAPI（CurrentUser）加密，只有当前 Windows 账户能解开。
    ///
    /// 为什么不自己写 AES：自己写就要自己管密钥，密钥最后还是要落在某个文件里，等于没加密。
    /// DPAPI 的密钥由系统保管，拷走 公众号配置.json 到别的机器上解不开，这才是有意义的保护。
    ///
    /// 代价说清楚：换 Windows 账户、重装系统、把数据目录搬到另一台机器，都读不出原来的密钥。
    /// 这时不是"报个错就算了"，而是要让界面能看出"凭据失效，请重填"（见 Shell.WxDraft 的 secretError）。
    /// </summary>
    public static class SecretBox
    {
        // 附加熵：同一个账户下别的程序拿到这段密文也解不开（它得知道这串字）。
        static readonly byte[] Entropy = Encoding.UTF8.GetBytes("wb.gzh.workbench.v1");

        /// <summary>加密成 base64。失败返回空串——调用方保留原明文，不要因此把用户的密钥弄丢。</summary>
        public static string Protect(string plain)
        {
            if (string.IsNullOrEmpty(plain)) return "";
            try
            {
                var bytes = Encoding.UTF8.GetBytes(plain);
                var enc = ProtectedData.Protect(bytes, Entropy, DataProtectionScope.CurrentUser);
                return Convert.ToBase64String(enc);
            }
            catch
            {
                return "";
            }
        }

        /// <summary>解密。成功返回 true；失败时 error 里是可读原因（DPAPI 的异常文本是英文的，这里翻译一句）。</summary>
        public static bool TryUnprotect(string text, out string plain, out string error)
        {
            plain = "";
            error = "";
            if (string.IsNullOrEmpty(text)) return false;
            try
            {
                var enc = Convert.FromBase64String(text);
                var bytes = ProtectedData.Unprotect(enc, Entropy, DataProtectionScope.CurrentUser);
                plain = Encoding.UTF8.GetString(bytes);
                return plain.Length > 0;
            }
            catch (FormatException)
            {
                error = "密钥字段不是有效的加密串，可能被手改过。";
                return false;
            }
            catch (CryptographicException)
            {
                error = "密钥解不开：换过 Windows 账户或这台机器，DPAPI 不认。请重新填一次 AppSecret。";
                return false;
            }
            catch (Exception ex)
            {
                error = "密钥解不开：" + ex.Message;
                return false;
            }
        }
    }
}
