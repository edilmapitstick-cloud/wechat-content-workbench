using System;

namespace Wb
{
    /// <summary>
    /// 带分类的错误：界面按 code 决定是重试、让人处理，还是数据冲突。
    /// conflict=文件被外部改过；stale=引用的稿件已经不在了；network=接口或网络；input=用户输入不合规。
    /// </summary>
    public class WbError : Exception
    {
        public readonly string Code;

        public WbError(string code, string message) : base(message)
        {
            Code = code;
        }

        /// <summary>老代码直接 throw new Exception(...)，先按措辞归个类，后面逐条换成 WbError。</summary>
        public static string Classify(Exception ex)
        {
            var typed = ex as WbError;
            if (typed != null) return typed.Code;
            var text = ex == null ? "" : (ex.Message ?? "");
            if (text.IndexOf("外部改动", StringComparison.Ordinal) >= 0) return "conflict";
            if (text.IndexOf("已经不在了", StringComparison.Ordinal) >= 0
                || text.IndexOf("找不到", StringComparison.Ordinal) >= 0
                || text.IndexOf("不存在", StringComparison.Ordinal) >= 0) return "stale";
            if (text.IndexOf("网络", StringComparison.Ordinal) >= 0
                || text.IndexOf("请求", StringComparison.Ordinal) >= 0
                || text.IndexOf("超时", StringComparison.Ordinal) >= 0
                || text.IndexOf("errcode", StringComparison.Ordinal) >= 0) return "network";
            if (text.IndexOf("请选择", StringComparison.Ordinal) >= 0
                || text.IndexOf("请先", StringComparison.Ordinal) >= 0
                || text.IndexOf("请填写", StringComparison.Ordinal) >= 0
                || text.IndexOf("无效", StringComparison.Ordinal) >= 0
                || text.IndexOf("只支持", StringComparison.Ordinal) >= 0
                || text.IndexOf("是空的", StringComparison.Ordinal) >= 0) return "input";
            return "unknown";
        }
    }
}
