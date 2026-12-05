# 能力对账：把「程序里做了什么」和「稿子里用了什么」摆在一起看。
# 用法：powershell -File 工具\能力对账.ps1 [-Data 数据目录] [-Out 输出.md]
param(
    [string]$Data = (Join-Path (Split-Path -Parent $PSScriptRoot) '..\数据'),
    [string]$Out = (Join-Path (Split-Path -Parent $PSScriptRoot) '能力清单.md')
)
$ErrorActionPreference = 'Stop'
$Data = [System.IO.Path]::GetFullPath($Data)
$Out = [System.IO.Path]::GetFullPath($Out)
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Read-Json($name, $fallback) {
    $path = Join-Path $Data $name
    if (-not (Test-Path -LiteralPath $path)) { return $fallback }
    return Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
}

$days = Read-Json '稿件.json' @()
$stash = Read-Json '存稿.json' @()
$library = Read-Json '排版素材.json' @()
$fav = Read-Json '文章收藏.json' @()

$articles = @(); $cards = @()
foreach ($d in $days) {
    foreach ($k in $d.drafts) {
        $k | Add-Member -NotePropertyName _date -NotePropertyValue $d.date -Force
        if ($k.kind -eq 'card') { $cards += $k } else { $articles += $k }
    }
}
$all = @($articles) + @($cards) + @($stash)

$widgetTypes = @{}
$withRich = 0; $textOnly = 0
foreach ($a in $all) {
    $rich = [string]$a.richHtml
    if ($rich.Length -gt 0) { $withRich++ } elseif ($a.kind -ne 'card') { $textOnly++ }
    foreach ($m in [regex]::Matches($rich, 'data-wb-widget="([a-z\-]+)"')) {
        $t = $m.Groups[1].Value
        if ($widgetTypes.ContainsKey($t)) { $widgetTypes[$t]++ } else { $widgetTypes[$t] = 1 }
    }
}

$images = 0; $captions = 0; $pairedCaptions = 0; $imgNoCaption = 0
# 固定开头图每篇都有，不能算“正文图”，否则图注比例永远是 0
$headerKey = '18b9836f43dfbad6e4a7a3579311bf7d'
foreach ($a in $all) {
    $rich = [string]$a.richHtml
    $imgs = 0
    $paired = 0
    foreach ($m in [regex]::Matches($rich, '<img\b[^>]*>')) {
        if ($m.Value -match $headerKey) { continue }
        $imgs++
        # 图注按「图下面紧挨着的那段灰字」算，和编辑区、发布前检查同一套判断
        $rest = $rich.Substring($m.Index + $m.Length)
        $close = [regex]::Match($rest, '^\s*(?:</p>|</section>|</figure>)\s*')
        if ($close.Success -and ($rest.Substring($close.Length) -match '^<p\b[^>]*data-wb-widget="caption"')) { $paired++ }
    }
    $captions += ([regex]::Matches($rich, 'data-wb-widget="caption"')).Count
    $images += $imgs
    $pairedCaptions += $paired
    if ($paired -lt $imgs) { $imgNoCaption++ }
}

$historyDir = Join-Path $Data '历史版本'
$history = if (Test-Path -LiteralPath $historyDir) { (Get-ChildItem -LiteralPath $historyDir -Filter *.json | Measure-Object).Count } else { 0 }

$lines = New-Object System.Collections.Generic.List[string]
$lines.Add('# 能力清单')
$lines.Add('')
$lines.Add("生成时间：$(Get-Date -Format 'yyyy-MM-dd HH:mm')")
$lines.Add('')
$lines.Add('## 数据规模')
$lines.Add('')
$lines.Add('| 项目 | 数量 |')
$lines.Add('| --- | --- |')
$lines.Add("| 日期 | $($days.Count) |")
$lines.Add("| 文章 | $($articles.Count) |")
$lines.Add("| 贴图 | $($cards.Count) |")
$lines.Add("| 存稿箱 | $(@($stash).Count) |")
$lines.Add("| 排版素材 | $(@($library).Count) |")
$lines.Add("| 收藏文章 | $(@($fav).Count) |")
$lines.Add("| 历史版本快照 | $history |")
$lines.Add('')
$lines.Add('## 正文与配图')
$lines.Add('')
$lines.Add('| 项目 | 数量 | 说明 |')
$lines.Add('| --- | --- | --- |')
$lines.Add("| 有富文本正文 | $withRich | 编辑区读的就是这份 |")
$lines.Add("| 只有纯文本 | $textOnly | 老稿或还没排版的稿 |")
$lines.Add("| 正文图片 | $images | |")
$lines.Add("| 图注 | $captions | 图片下面的灰字来源 |")
$lines.Add("| 配对上的图注 | $pairedCaptions | 紧挨在图片下面、算这张图的图注 |")
$lines.Add("| 图多于配对图注的篇数 | $imgNoCaption | 这些篇发布前该补来源 |")
$lines.Add('')
$lines.Add('## 组件使用')
$lines.Add('')
$lines.Add('| 类型 | 次数 |')
$lines.Add('| --- | --- |')
$known = @('mp-card', 'mp-text', 'mp-image', 'link-article', 'caption', 'table', 'video-channel', 'audio', 'location', 'shop', 'vote')
foreach ($t in $known) {
    $n = if ($widgetTypes.ContainsKey($t)) { $widgetTypes[$t] } else { 0 }
    $mark = if ($n -eq 0) { '（0 次）' } else { '' }
    $lines.Add("| $t | $n $mark |")
}
$lines.Add('')
$lines.Add('0 次的组件不是没用，是还没遇到该用的稿子；如果连着几次对账都是 0，再考虑要不要留。')
$lines.Add('')

[System.IO.File]::WriteAllText($Out, ($lines -join "`r`n"), $utf8)
"已写入 $Out"
"文章 $($articles.Count) / 贴图 $($cards.Count) / 存稿 $(@($stash).Count) / 图片 $images / 图注 $captions（配对 $pairedCaptions） / 历史版本 $history"
