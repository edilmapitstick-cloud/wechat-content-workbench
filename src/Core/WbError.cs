using System;

namespace Wb
{
    /// <summary>错误码的一条：码、人话含义、接手的人（或 AI）该怎么办。</summary>
    public sealed class ErrCode
    {
        public readonly string Code;
        public readonly string Meaning;
        public readonly string Handling;
        public ErrCode(string code, string meaning, string handling)
        {
            Code = code;
            Meaning = meaning;
            Handling = handling;
        }
    }

    /// <summary>
    /// 带分类的错误。码是稳定契约（命令清单.json 里逐条列出），文案可以随便改——
    /// 接手的一侧应该按 code 决定"重试 / 问人 / 停手"，而不是去匹配中文。
    ///
    /// 为什么码只有这 8 个：再细分下去，每一类对应的处置其实一样，只会让调用方写更多 if。
    /// </summary>
    public class WbError : Exception
    {
        public readonly string Code;

        public WbError(string code, string message) : base(message)
        {
            Code = code;
        }

        // 顺序即清单里的展示顺序：先"你能自己解决"，再"要问人"，最后"别动"
        public static readonly ErrCode[] Codes = new ErrCode[]
        {
            new ErrCode("input", "输入不合规：空标题、日期写法不对、图片格式不支持等。",
                "按 error 文本改参数再试；不要原样重放。"),
            new ErrCode("stale", "引用的日期、稿件或线索已经不在了（下标过期）。",
                "重新取一次 state 再定位，不要继续用旧下标。"),
            new ErrCode("conflict", "文件被外部改过，或两边改到了同一处。",
                "把冲突细节交给用户在界面上裁；不要自动覆盖，也不要重试写入。"),
            new ErrCode("network", "微信接口或网络失败（含超时、errcode）。",
                "可以重试一次；仍失败就告诉用户检查网络与凭据。"),
            new ErrCode("secret", "凭据未配置或解不开（换过 Windows 账户/机器）。",
                "不要重试。请用户在「设置」里重填 AppSecret。"),
            new ErrCode("fs", "文件被占用、没有写权限或磁盘满。",
                "确认上一步是否已经写入，再让用户关掉占用程序；不要盲目重放写操作。"),
            new ErrCode("data", "数据文件读不出来或结构不对，或格式版本比程序新。",
                "立即停止写入。先备份 数据\\，再让用户决定是修复还是升级程序。"),
            new ErrCode("internal", "程序内部错误（没能归类）。",
                "记下 数据\\日志\\ 里的堆栈，不要反复重试。")
        };

        public static ErrCode Find(string code)
        {
            for (int i = 0; i < Codes.Length; i++)
                if (Codes[i].Code == code) return Codes[i];
            return null;
        }

        /// <summary>老代码直接 throw new Exception(...)，先按措辞归个类，后面逐条换成 WbError。</summary>
        public static string Classify(Exception ex)
        {
            var typed = ex as WbError;
            if (typed != null) return typed.Code;
            var text = ex == null ? "" : (ex.Message ?? "");
            if (text.IndexOf("密钥解不开", StringComparison.Ordinal) >= 0
                || text.IndexOf("DPAPI", StringComparison.Ordinal) >= 0
                || text.IndexOf("请重新填", StringComparison.Ordinal) >= 0) return "secret";
            if (text.IndexOf("外部改动", StringComparison.Ordinal) >= 0
                || text.IndexOf("冲突", StringComparison.Ordinal) >= 0) return "conflict";
            if (text.IndexOf("已经不在了", StringComparison.Ordinal) >= 0
                || text.IndexOf("找不到", StringComparison.Ordinal) >= 0
                || text.IndexOf("不存在", StringComparison.Ordinal) >= 0) return "stale";
            if (text.IndexOf("网络", StringComparison.Ordinal) >= 0
                || text.IndexOf("请求", StringComparison.Ordinal) >= 0
                || text.IndexOf("超时", StringComparison.Ordinal) >= 0
                || text.IndexOf("errcode", StringComparison.Ordinal) >= 0) return "network";
            if (text.IndexOf("写不进", StringComparison.Ordinal) >= 0
                || text.IndexOf("拒绝访问", StringComparison.Ordinal) >= 0
                || text.IndexOf("正在使用", StringComparison.Ordinal) >= 0
                || text.IndexOf("占用", StringComparison.Ordinal) >= 0
                || text.IndexOf("磁盘", StringComparison.Ordinal) >= 0
                || text.IndexOf("空间不足", StringComparison.Ordinal) >= 0) return "fs";
            if (text.IndexOf("读不出来", StringComparison.Ordinal) >= 0
                || text.IndexOf("不是数组", StringComparison.Ordinal) >= 0
                || text.IndexOf("不是对象", StringComparison.Ordinal) >= 0
                || text.IndexOf("格式版本", StringComparison.Ordinal) >= 0
                || text.IndexOf("解析", StringComparison.Ordinal) >= 0) return "data";
            if (text.IndexOf("请选择", StringComparison.Ordinal) >= 0
                || text.IndexOf("请先", StringComparison.Ordinal) >= 0
                || text.IndexOf("请填写", StringComparison.Ordinal) >= 0
                || text.IndexOf("无效", StringComparison.Ordinal) >= 0
                || text.IndexOf("只支持", StringComparison.Ordinal) >= 0
                || text.IndexOf("是空的", StringComparison.Ordinal) >= 0) return "input";
            return "internal";
        }
    }
}
