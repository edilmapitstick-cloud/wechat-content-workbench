# 编译「公众号内容工作台」：稿件编辑器 + 内嵌浏览器
param([string]$Out = "")

$ErrorActionPreference = "Stop"
$v2 = $PSScriptRoot
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw "找不到 csc.exe：$csc（需要 .NET Framework 4.x）" }

# WebView2 SDK 的两个托管 DLL 不进版本库，第一次编译前自己放进来（见 README）
$core = Join-Path $v2 "WebView2\Microsoft.Web.WebView2.Core.dll"
$winforms = Join-Path $v2 "WebView2\Microsoft.Web.WebView2.WinForms.dll"
if (-not (Test-Path $core) -or -not (Test-Path $winforms)) {
    throw "缺少 WebView2 托管 DLL。把 NuGet 包 Microsoft.Web.WebView2（任意稳定版）里 lib\net45 下的 Microsoft.Web.WebView2.Core.dll 和 Microsoft.Web.WebView2.WinForms.dll 放到 $v2\WebView2\ 后再编译。"
}

$outPath = if ($Out) { $Out } else { Join-Path $v2 "公众号内容工作台.exe" }
# 源文件按目录递归收：src\ 下新增的子目录（Core\ Storage\ Application\ Presentation\）自动纳入，
# 不再需要手工维护列表（原来漏加一个文件只会表现为"改了没生效"）。
$srcDir = Join-Path $v2 "src"
$sources = @(Get-ChildItem -LiteralPath $srcDir -Recurse -Filter *.cs -File | Sort-Object FullName | ForEach-Object { $_.FullName })
if ($sources.Count -eq 0) { throw "src\ 下没有找到 .cs 源文件：$srcDir" }

# 命令清单：从 src\Contract\Commands.cs 生成 ui\cmd.js。
# 前端与外部脚本都从这份清单取命令名，避免"宿主的 case 改了、JS 还在发旧名字"。
$cmdFile = Join-Path $srcDir "Contract\Commands.cs"
if (Test-Path -LiteralPath $cmdFile) {
    $consts = [regex]::Matches([System.IO.File]::ReadAllText($cmdFile), 'public const string (\w+) = "([^"]+)";')
    if ($consts.Count -eq 0) { throw "Commands.cs 里没有解析到命令常量，生成 ui\cmd.js 失败。" }
    $pairs = @()
    foreach ($m in $consts) { $pairs += ('        {0}: "{1}"' -f $m.Groups[1].Value, $m.Groups[2].Value) }
    $js = @(
        "// 由 build2.ps1 从 src\Contract\Commands.cs 生成，不要手改。",
        "// 改命令名请改 Commands.cs，再重新编译。",
        "(function () {",
        "    window.WB_CMD = {",
        ($pairs -join ",`r`n"),
        "    };",
        "    window.WB_CMD_LIST = (function () { var a = []; for (var k in window.WB_CMD) { a.push(window.WB_CMD[k]); } return a; })();",
        "})();"
    ) -join "`r`n"
    [System.IO.File]::WriteAllText((Join-Path $v2 "ui\cmd.js"), $js + "`r`n", (New-Object System.Text.UTF8Encoding($true)))
}

# 界面源码分片：ui\app\*.js 按文件名顺序拼成 ui\app.js。
# 为什么要拼：界面是一整个闭包（(function(){ ... })()），拆成多个 <script> 会互相看不见；
# 拼回一个文件既保留原语义，源码又能按节分文件维护。产物与手写版逐字节相同。
$appDir = Join-Path $v2 "ui\app"
if (Test-Path -LiteralPath $appDir) {
    $parts = @(Get-ChildItem -LiteralPath $appDir -Filter *.js -File | Sort-Object Name)
    if ($parts.Count -eq 0) { throw "ui\app\ 下没有分片文件。" }
    $sbJs = New-Object System.Text.StringBuilder
    foreach ($p in $parts) {
        [void]$sbJs.Append([System.IO.File]::ReadAllText($p.FullName, (New-Object System.Text.UTF8Encoding($false))))
    }
    $joined = $sbJs.ToString()
    # 换行统一成 CRLF：分片是不同工具写出来的，混进几行裸 LF 时编辑器里看着一样，
    # 但 git diff 会把整段算成改动。产物只留一种换行。
    $joined = [regex]::Replace($joined, "(?<!`r)`n", "`r`n")
    # 收尾自检：拼出来的必须正好以 "}());" 结尾，且它只能出现一次。**先验后写**——
    # 否则校验失败时 app.js 已经被写坏了，下一次运行界面就是个坏的。
    # 起因：新加一片排在原最后一片后面，闭包提前关闭，后面的绑定跑到闭包外，
    # 浏览器里只报 "xxx is not defined"，界面照常打开、只是某些按钮点了没反应。
    # 只看"整行就是收尾"的行，注释里出现的字样不算。
    $closerLines = @([regex]::Matches($joined, "(?m)^[ \t]*\}\(\)\);[ \t]*\r?$")).Count
    $lastLine = ($joined.TrimEnd() -split "\r?\n")[-1].Trim()
    if ($closerLines -ne 1 -or $lastLine -ne "}());") {
        throw ("ui\app.js 闭包收尾不对：整行收尾出现 " + $closerLines + " 次，末行=[" + $lastLine + "]。检查分片顺序，收尾只应出现在 11-main.js 末尾。")
    }
    # 重名自检：同一闭包里，顶层函数名与顶层 var 名都不许重复。
    # 起因：`copyPlain` 曾在两个分片里各写一份，后者静默覆盖前者，前面那份从写下那天起就没跑过，
    # 而谁生效取决于文件名顺序——这种错误不报错，只会在某次重命名后突然变行为。
    foreach ($kind in @(@("function", "(?m)^    function ([A-Za-z0-9_`$]+)\s*\("), @("var", "(?m)^    var ([A-Za-z0-9_`$]+)\s*="))) {
        $dups = @([regex]::Matches($joined, $kind[1]) | ForEach-Object { $_.Groups[1].Value } |
            Group-Object | Where-Object { $_.Count -gt 1 } | ForEach-Object { $_.Name + " x" + $_.Count })
        if ($dups.Count -gt 0) {
            throw ("ui\app\ 分片里有重名顶层 " + $kind[0] + "：" + ($dups -join "、") + "。同一个闭包只会留最后一份，请改名或合并。")
        }
    }
    [System.IO.File]::WriteAllText((Join-Path $v2 "ui\app.js"), $joined, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host ("界面拼接: " + $parts.Count + " 个分片 -> ui\app.js")
}

# 样式自检：视觉系统只有一套 token，落在代码上的四条规矩由构建把关。
# 起因：收敛之前 app.css 里有 162 个字面颜色、16 种圆角、8 种半像素字号，
# 同一个灰在不同组件里能差 3 个色阶，改一处配色要翻几十行。规矩写进文档没人守，就交给构建。
$cssPath = Join-Path $v2 "ui\app.css"
if (Test-Path -LiteralPath $cssPath) {
    $css = [System.IO.File]::ReadAllText($cssPath, (New-Object System.Text.UTF8Encoding($true)))
    $cssRootEnd = $css.IndexOf("}", $css.IndexOf(":root")) + 1
    if ($cssRootEnd -le 1) { throw "ui\app.css 找不到 :root token 层。" }
    $cssBody = $css.Substring($cssRootEnd)

    $litColors = @([regex]::Matches($cssBody, '#[0-9a-fA-F]{3,8}\b') | ForEach-Object { $_.Value })
    if ($litColors.Count -gt 0) {
        throw ("ui\app.css 里有 " + $litColors.Count + " 处颜色字面量：" + (($litColors | Select-Object -Unique | Select-Object -First 6) -join "、") + "。颜色只能来自 :root 的 token。")
    }
    $halfPx = @([regex]::Matches($cssBody, 'font-size\s*:\s*[0-9]+\.[0-9]+(px|pt)') | ForEach-Object { $_.Value })
    if ($halfPx.Count -gt 0) {
        throw ("ui\app.css 里有半像素字号：" + ($halfPx -join "、") + "。Windows 下会发虚，字号只留整数 px。")
    }
    $badRadius = @()
    foreach ($m in [regex]::Matches($cssBody, 'border-radius\s*:\s*([^;]+);')) {
        foreach ($tok in ($m.Groups[1].Value -split '\s+')) {
            $v = $tok.Trim()
            if ($v.Length -eq 0) { continue }
            if ($v -eq "0" -or $v -eq "50%" -or $v -like "var(--radius*") { continue }
            $badRadius += $v
        }
    }
    if ($badRadius.Count -gt 0) {
        throw ("ui\app.css 里有没走档位的圆角：" + (($badRadius | Select-Object -Unique) -join "、") + "。只允许 var(--radius-xs|sm|md|lg|xl|pill)、0、50%。")
    }
    $nakedTime = @([regex]::Matches($cssBody, 'transition\s*:[^;]*[0-9]+\.?[0-9]*(s|ms)\b') | ForEach-Object { $_.Value })
    if ($nakedTime.Count -gt 0) {
        throw ("ui\app.css 里有写死时长的过渡：" + ($nakedTime | Select-Object -First 3) + "。时长用 var(--fast) / var(--base)，曲线用 var(--ease)。")
    }
    $nakedAnim = @([regex]::Matches($cssBody, 'animation\s*:[^;]*[0-9]+\.?[0-9]*(s|ms)\b') | ForEach-Object { $_.Value })
    if ($nakedAnim.Count -gt 0) {
        throw ("ui\app.css 里有写死时长的动画：" + ($nakedAnim | Select-Object -First 3) + "。用 var(--fast) / var(--base) / var(--loop)。")
    }
    $litShadow = @([regex]::Matches($cssBody, 'box-shadow\s*:[^;]*rgba') | ForEach-Object { $_.Value })
    if ($litShadow.Count -gt 0) {
        throw ("ui\app.css 里有现写的阴影：" + ($litShadow | Select-Object -First 3) + "。阴影只用 --shadow-* 档位，同屏两片阴影必须同一个光源。")
    }
    # 间距只走偶数栅格（0 与 1px 贴边除外）：7px、9px、11px 这种"看着差不多"的值肉眼分不出，
    # 攒多了整屏就是不齐，而且没人说得清当初为什么是 7 不是 8。
    $offGrid = @()
    foreach ($m in [regex]::Matches($cssBody, '(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z]+)?\s*:\s*([^;{}]+)')) {
        foreach ($n in [regex]::Matches($m.Groups[1].Value, '(?<![\w-])(\d+)px')) {
            $v = [int]$n.Groups[1].Value
            if ($v -gt 1 -and ($v % 2) -ne 0) { $offGrid += ($m.Value.Trim() + " ← " + $v + "px") }
        }
    }
    if ($offGrid.Count -gt 0) {
        throw ("ui\app.css 里有不在偶数栅格上的间距：" + (($offGrid | Select-Object -Unique | Select-Object -First 3) -join "；") + "。间距用 2 的倍数，贴边微调才用 1px。")
    }
    $open = ([regex]::Matches($css, '\{')).Count
    $close = ([regex]::Matches($css, '\}')).Count
    if ($open -ne $close) { throw ("ui\app.css 花括号不配平：" + $open + " 个 {，" + $close + " 个 }。") }

    # token 自检：不许自引用，不许引用不存在的名字。这两种错浏览器都不报错——
    # 自引用那次就发生在 --ring 上，属性直接失效，焦点样式静默消失，只有肉眼看才看得出来。
    $rootBlock = $css.Substring(0, $cssRootEnd)
    $defined = @{}
    foreach ($m in [regex]::Matches($rootBlock, '(?m)^\s*(--[A-Za-z0-9-]+)\s*:\s*([^;]+);')) {
        $name = $m.Groups[1].Value
        $defined[$name] = $true
        if ($m.Groups[2].Value -match ('var\(\s*' + [regex]::Escape($name) + '\s*[,)]')) {
            throw ("ui\app.css 的 " + $name + " 引用了它自己，这个属性会直接失效。")
        }
    }
    $unknown = @()
    # 带兜底的 var(--x, 默认值) 是合法的调参点（JSON 里每张卡片可覆写 --bar，脚本也能改 --rail-w），
    # 只查"没兜底却也没定义"的那种：那种错浏览器同样不报，属性直接失效。
    foreach ($m in [regex]::Matches($css, 'var\(\s*(--[A-Za-z0-9-]+)\s*([,)])')) {
        if ($m.Groups[2].Value -eq ',') { continue }
        if (-not $defined.ContainsKey($m.Groups[1].Value)) { $unknown += $m.Groups[1].Value }
    }
    if ($unknown.Count -gt 0) {
        throw ("ui\app.css 引用了没定义的 token：" + (($unknown | Select-Object -Unique) -join "、") + "。浏览器不会报错，只会让那条属性失效。")
    }
    Write-Host ("样式自检: 颜色/字号/圆角/过渡/括号/token 全过")
}

$cscArgs = @(
    "/nologo", "/target:winexe", "/platform:anycpu", "/optimize+", "/langversion:5",
    "/out:$outPath",
    ("/win32icon:" + (Join-Path $v2 "工作台图标.ico")),
    ("/win32manifest:" + (Join-Path $v2 "app.manifest")),
    "/r:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.Windows.Forms.dll",
    "/r:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.Drawing.dll",
    "/r:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.dll",
    "/r:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.Security.dll",
    "/r:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.IO.Compression.dll",
    "/r:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.IO.Compression.FileSystem.dll",
    ("/r:" + (Join-Path $v2 "WebView2\Microsoft.Web.WebView2.Core.dll")),
    ("/r:" + (Join-Path $v2 "WebView2\Microsoft.Web.WebView2.WinForms.dll"))
) + $sources

& $csc @cscArgs
if ($LASTEXITCODE -ne 0) { throw "编译失败（exit $LASTEXITCODE）" }
Write-Host ("编译完成: " + $outPath)

# 命令清单：由刚编出来的程序自己生成，写到源码根。
# 为什么不是手写：命令表一改，手写文档必然滞后；让程序生成，清单和命令表永远同一秒的版本。
# 为什么不是写进安装目录：它要进版本库、给接手的人读，属于源码而不是运行产物。
$manifestPath = Join-Path $v2 "命令清单.json"
$proc = Start-Process -FilePath $outPath -ArgumentList @("--manifest", $manifestPath) -Wait -PassThru
if ($proc.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $manifestPath)) { throw "生成 命令清单.json 失败（exit $($proc.ExitCode)）。" }
$manifest = [System.IO.File]::ReadAllText($manifestPath, (New-Object System.Text.UTF8Encoding($true))) | ConvertFrom-Json
Write-Host ("命令清单: " + $manifest.commands.Count + " 条命令 / " + $manifest.groups.Count + " 组 / 接口开放 " + (@($manifest.commands | Where-Object { $null -ne $_.http }).Count) + " 条")
