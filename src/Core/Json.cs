using System;
using System.Collections.Generic;
using System.Text;

namespace Wb
{
    public enum JKind { Null, Bool, Number, String, Array, Object }

    /// <summary>Ordered, dependency free JSON document used for 稿件.json / 排版素材.json.</summary>
    public class J
    {
        public JKind Kind = JKind.Null;
        public bool BoolValue;
        public string Text = "";
        public List<J> Items;
        public List<KeyValuePair<string, J>> Props;

        public static J Null() { return new J(); }
        public static J Flag(bool v) { var j = new J(); j.Kind = JKind.Bool; j.BoolValue = v; return j; }
        public static J Num(long v) { var j = new J(); j.Kind = JKind.Number; j.Text = v.ToString(); return j; }
        public static J Num(string raw) { var j = new J(); j.Kind = JKind.Number; j.Text = raw; return j; }
        public static J S(string v) { var j = new J(); j.Kind = JKind.String; j.Text = v ?? ""; return j; }
        public static J Arr() { var j = new J(); j.Kind = JKind.Array; j.Items = new List<J>(); return j; }
        public static J Obj() { var j = new J(); j.Kind = JKind.Object; j.Props = new List<KeyValuePair<string, J>>(); return j; }

        public bool IsObject { get { return Kind == JKind.Object; } }
        public bool IsArray { get { return Kind == JKind.Array; } }
        public int Count { get { return Items == null ? 0 : Items.Count; } }

        public J Prop(string name)
        {
            if (Props == null) return null;
            for (int i = 0; i < Props.Count; i++)
                if (Props[i].Key == name) return Props[i].Value;
            return null;
        }

        public bool Has(string name) { return Prop(name) != null; }

        public J Set(string name, J value)
        {
            if (Props == null) Props = new List<KeyValuePair<string, J>>();
            for (int i = 0; i < Props.Count; i++)
            {
                if (Props[i].Key == name) { Props[i] = new KeyValuePair<string, J>(name, value); return this; }
            }
            Props.Add(new KeyValuePair<string, J>(name, value));
            return this;
        }

        public void Remove(string name)
        {
            if (Props == null) return;
            for (int i = 0; i < Props.Count; i++)
                if (Props[i].Key == name) { Props.RemoveAt(i); return; }
        }

        public string GetStr(string name, string fallback = "")
        {
            var v = Prop(name);
            if (v == null || v.Kind == JKind.Null) return fallback;
            if (v.Kind == JKind.String) return v.Text;
            if (v.Kind == JKind.Number) return v.Text;
            if (v.Kind == JKind.Bool) return v.BoolValue ? "true" : "false";
            return fallback;
        }

        public int GetInt(string name, int fallback)
        {
            var v = Prop(name);
            if (v == null) return fallback;
            double d;
            if (double.TryParse(v.Text, out d)) return (int)Math.Round(d);
            return fallback;
        }

        public bool GetBool(string name, bool fallback)
        {
            var v = Prop(name);
            if (v == null) return fallback;
            if (v.Kind == JKind.Bool) return v.BoolValue;
            return fallback;
        }

        public J Item(int i)
        {
            if (Items == null || i < 0 || i >= Items.Count) return null;
            return Items[i];
        }

        public J Add(J value)
        {
            if (Items == null) Items = new List<J>();
            Items.Add(value);
            return this;
        }

        public string[] ToStrings()
        {
            var list = new List<string>();
            if (Items != null) for (int i = 0; i < Items.Count; i++) list.Add(Items[i].Text);
            return list.ToArray();
        }

        // ---------- serialization ----------
        public static string Write(J value)
        {
            var sb = new StringBuilder(1024);
            WriteValue(sb, value);
            return sb.ToString();
        }

        /// <summary>
        /// 两格缩进的版本，给"要进版本库、要人读"的清单用。
        /// 顺序完全按插入顺序，不排序：看清单的人按分组读，排序会把分组打散。
        /// </summary>
        public static string Pretty(J value)
        {
            var sb = new StringBuilder(8192);
            PrettyValue(sb, value, 0);
            return sb.ToString();
        }

        static void PrettyValue(StringBuilder sb, J v, int depth)
        {
            if (v == null) { sb.Append("null"); return; }
            if (v.Kind == JKind.Array && v.Items != null && v.Items.Count > 0)
            {
                sb.Append("[\r\n");
                for (int i = 0; i < v.Items.Count; i++)
                {
                    Indent(sb, depth + 1);
                    PrettyValue(sb, v.Items[i], depth + 1);
                    if (i < v.Items.Count - 1) sb.Append(',');
                    sb.Append("\r\n");
                }
                Indent(sb, depth);
                sb.Append(']');
                return;
            }
            if (v.Kind == JKind.Object && v.Props != null && v.Props.Count > 0)
            {
                sb.Append("{\r\n");
                for (int i = 0; i < v.Props.Count; i++)
                {
                    Indent(sb, depth + 1);
                    WriteString(sb, v.Props[i].Key);
                    sb.Append(": ");
                    PrettyValue(sb, v.Props[i].Value, depth + 1);
                    if (i < v.Props.Count - 1) sb.Append(',');
                    sb.Append("\r\n");
                }
                Indent(sb, depth);
                sb.Append('}');
                return;
            }
            WriteValue(sb, v);
        }

        static void Indent(StringBuilder sb, int depth)
        {
            for (int i = 0; i < depth; i++) sb.Append("  ");
        }

        static void WriteValue(StringBuilder sb, J v)
        {
            if (v == null) { sb.Append("null"); return; }
            switch (v.Kind)
            {
                case JKind.Null: sb.Append("null"); break;
                case JKind.Bool: sb.Append(v.BoolValue ? "true" : "false"); break;
                case JKind.Number:
                    if (string.IsNullOrEmpty(v.Text) || !IsNumber(v.Text)) sb.Append('0'); else sb.Append(v.Text);
                    break;
                case JKind.String: WriteString(sb, v.Text); break;
                case JKind.Array:
                    sb.Append('[');
                    for (int i = 0; i < v.Items.Count; i++)
                    {
                        if (i > 0) sb.Append(',');
                        WriteValue(sb, v.Items[i]);
                    }
                    sb.Append(']');
                    break;
                case JKind.Object:
                    sb.Append('{');
                    for (int i = 0; i < v.Props.Count; i++)
                    {
                        if (i > 0) sb.Append(',');
                        WriteString(sb, v.Props[i].Key);
                        sb.Append(':');
                        WriteValue(sb, v.Props[i].Value);
                    }
                    sb.Append('}');
                    break;
            }
        }

        static bool IsNumber(string s)
        {
            if (s.Length == 0) return false;
            return "0123456789-+.eE".IndexOf(s[0]) >= 0 && "-.0123456789".IndexOf(s[s.Length - 1]) >= 0;
        }

        static void WriteString(StringBuilder sb, string s)
        {
            sb.Append('"');
            if (s != null)
            {
                for (int i = 0; i < s.Length; i++)
                {
                    char c = s[i];
                    switch (c)
                    {
                        case '"': sb.Append("\\\""); break;
                        case '\\': sb.Append("\\\\"); break;
                        case '\n': sb.Append("\\n"); break;
                        case '\r': sb.Append("\\r"); break;
                        case '\t': sb.Append("\\t"); break;
                        case '\b': sb.Append("\\b"); break;
                        case '\f': sb.Append("\\f"); break;
                        default:
                            if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("X4"));
                            else sb.Append(c);
                            break;
                    }
                }
            }
            sb.Append('"');
        }

        // ---------- parsing ----------
        public static J Parse(string json)
        {
            if (json == null) return J.Null();
            int pos = 0;
            var value = ParseValue(json, ref pos);
            return value ?? J.Null();
        }

        static void SkipSpace(string s, ref int i)
        {
            while (i < s.Length)
            {
                char c = s[i];
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\uFEFF') i++;
                else break;
            }
        }

        static J ParseValue(string s, ref int i)
        {
            SkipSpace(s, ref i);
            if (i >= s.Length) return J.Null();
            char c = s[i];
            if (c == '{') return ParseObject(s, ref i);
            if (c == '[') return ParseArray(s, ref i);
            if (c == '"') return J.S(ParseString(s, ref i));
            if (c == 't' && i + 3 < s.Length && s.Substring(i, 4) == "true") { i += 4; return J.Flag(true); }
            if (c == 'f' && i + 4 < s.Length && s.Substring(i, 5) == "false") { i += 5; return J.Flag(false); }
            if (c == 'n' && i + 3 < s.Length && s.Substring(i, 4) == "null") { i += 4; return J.Null(); }
            int start = i;
            while (i < s.Length && "+-.0123456789eE".IndexOf(s[i]) >= 0) i++;
            if (i == start) { i++; return J.Null(); }
            var raw = s.Substring(start, i - start);
            return J.Num(raw);
        }

        static J ParseObject(string s, ref int i)
        {
            var obj = J.Obj();
            i++; // {
            SkipSpace(s, ref i);
            if (i < s.Length && s[i] == '}') { i++; return obj; }
            while (i < s.Length)
            {
                SkipSpace(s, ref i);
                if (s[i] != '"') { i++; continue; }
                string key = ParseString(s, ref i);
                SkipSpace(s, ref i);
                if (i < s.Length && s[i] == ':') i++;
                var value = ParseValue(s, ref i);
                obj.Set(key, value);
                SkipSpace(s, ref i);
                if (i < s.Length && s[i] == ',') { i++; continue; }
                if (i < s.Length && s[i] == '}') { i++; break; }
                break;
            }
            return obj;
        }

        static J ParseArray(string s, ref int i)
        {
            var arr = J.Arr();
            i++; // [
            SkipSpace(s, ref i);
            if (i < s.Length && s[i] == ']') { i++; return arr; }
            while (i < s.Length)
            {
                arr.Add(ParseValue(s, ref i));
                SkipSpace(s, ref i);
                if (i < s.Length && s[i] == ',') { i++; continue; }
                if (i < s.Length && s[i] == ']') { i++; break; }
                break;
            }
            return arr;
        }

        static string ParseString(string s, ref int i)
        {
            i++; // "
            var sb = new StringBuilder();
            while (i < s.Length)
            {
                char c = s[i++];
                if (c == '"') break;
                if (c != '\\') { sb.Append(c); continue; }
                if (i >= s.Length) break;
                char e = s[i++];
                switch (e)
                {
                    case '"': sb.Append('"'); break;
                    case '\\': sb.Append('\\'); break;
                    case '/': sb.Append('/'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    case 'u':
                        if (i + 4 <= s.Length)
                        {
                            int code = 0;
                            try { code = Convert.ToInt32(s.Substring(i, 4), 16); } catch { }
                            sb.Append((char)code);
                            i += 4;
                        }
                        break;
                    default: sb.Append(e); break;
                }
            }
            return sb.ToString();
        }
    }
}
