using System;
using System.Text.RegularExpressions;

namespace Wb
{
    public static class Util
    {
        /// <summary>等价于 PowerShell 的 -split pattern, 2：只按第一个匹配切分。</summary>
        public static string[] SplitOnce(string input, string pattern)
        {
            input = input ?? "";
            var m = Regex.Match(input, pattern);
            if (!m.Success) return new[] { input };
            return new[] { input.Substring(0, m.Index), input.Substring(m.Index + m.Length) };
        }
    }
}
