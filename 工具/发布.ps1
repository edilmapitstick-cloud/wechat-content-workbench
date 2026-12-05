param(
    [switch]$SkipUi,
    [switch]$NoRegression
)
# 发布：编译 -> 回归 -> 打包 -> 算哈希 -> 写发布说明。
# 不做的：不推 git、不改版本号、不签名。版本在 src\Properties\AssemblyInfo.cs 里改。
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $PSScriptRoot          # ...\源码
$root = Split-Path -Parent $src                  # ...\公众号内容工作台
$utf8 = New-Object System.Text.UTF8Encoding($false)

$infoPath = Join-Path $src 'src\Properties\AssemblyInfo.cs'
$m = [regex]::Match((Get-Content -LiteralPath $infoPath -Raw -Encoding UTF8), 'AssemblyVersion\("([0-9.]+)"\)')
if (-not $m.Success) { throw "AssemblyInfo.cs 里没有 AssemblyVersion，先补上再发布。" }
$parts = @($m.Groups[1].Value.Split('.') | Where-Object { $_ -ne '' })
while ($parts.Count -gt 2 -and $parts[$parts.Count - 1] -eq '0') { $parts = @($parts[0..($parts.Count - 2)]) }
$version = $parts -join '.'

Write-Output ("版本: " + $version)
if (-not $NoRegression) {
    Write-Output '回归中…'
    $regArgs = @()
    if ($SkipUi) { $regArgs = @('-SkipUi') }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $src '工具\回归.ps1') @regArgs | Out-String -Width 160 | Write-Output
    if ($LASTEXITCODE -ne 0) { throw ("回归未通过（exit " + $LASTEXITCODE + "），不打包。") }
}

$stage = Join-Path $env:TEMP ('wb-release-' + $version)
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null

$exe = Join-Path $src '公众号内容工作台.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw "没有编译产物，先跑 build2.ps1。" }
Copy-Item -LiteralPath $exe -Destination $stage -Force
Copy-Item -LiteralPath (Join-Path $src '工作台图标.ico') -Destination $stage -Force
# 使用说明给用户（含"怎么让 AI 接手"的开场白）；agent.md 与 命令清单.json 给接手的 AI；CHANGELOG 给版本对照
foreach ($doc in @('使用说明.md', 'agent.md', '命令清单.json', 'CHANGELOG.md')) {
    $p = Join-Path $src $doc
    if (-not (Test-Path -LiteralPath $p)) { throw ("缺少 " + $doc + "，发布包需要它。") }
    Copy-Item -LiteralPath $p -Destination $stage -Force
}

# 只带运行需要的界面文件，不带缓存、不带运行时 json
$uiStage = Join-Path $stage 'ui'
New-Item -ItemType Directory -Path $uiStage -Force | Out-Null
foreach ($name in @('index.html', 'editor.html', 'app.js', 'cmd.js', 'app.css', 'ArticleEditor.js', 'uitest.js')) {
    $p = Join-Path $src ('ui\' + $name)
    if (Test-Path -LiteralPath $p) { Copy-Item -LiteralPath $p -Destination $uiStage -Force }
}
Copy-Item -LiteralPath (Join-Path $src 'ui\app') -Destination $uiStage -Recurse -Force

# WebView2 的三个 DLL 从本地取：它们不进版本库，但发布包必须带，否则用户第一次打开就是白屏
$v2Stage = Join-Path $stage 'WebView2'
New-Item -ItemType Directory -Path $v2Stage -Force | Out-Null
foreach ($dll in @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll')) {
    $p = Join-Path $src ('WebView2\' + $dll)
    if (-not (Test-Path -LiteralPath $p)) { throw ("缺少 " + $dll + "：发布包必须带 WebView2 的托管 DLL。") }
    Copy-Item -LiteralPath $p -Destination $v2Stage -Force
}

$outDir = Join-Path $src '发布'
New-Item -ItemType Directory -Path $outDir -Force | Out-Null
$zipName = 'wechat-content-workbench-' + $version + '-win.zip'
$zipPath = Join-Path $outDir $zipName
if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zipPath -CompressionLevel Optimal
$hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
$size = [math]::Round((Get-Item -LiteralPath $zipPath).Length / 1MB, 2)

# 发布说明：版本、时间、哈希、回归结果、这一版改了什么（取 CHANGELOG 里对应版本一节）
$changelog = Get-Content -LiteralPath (Join-Path $src 'CHANGELOG.md') -Raw -Encoding UTF8
$section = ''
$sm = [regex]::Match($changelog, '(?ms)^## ' + [regex]::Escape($version) + '[^\r\n]*\r?\n(.*?)(?=^## |\z)')
if ($sm.Success) { $section = $sm.Groups[1].Value.Trim() }

$notes = @(
    '# 公众号内容工作台 ' + $version,
    '',
    ('- 打包时间：' + (Get-Date -Format 'yyyy-MM-dd HH:mm')),
    ('- 文件：' + $zipName + '（' + $size + ' MB）'),
    ('- SHA256：' + $hash),
    ('- 回归：' + $(if ($NoRegression) { '未跑（-NoRegression）' } elseif ($SkipUi) { '编译/自检/合并三绿，界面跳过（-SkipUi）' } else { '四段全绿' })),
    '',
    '## 这一版',
    '',
    $section
) -join "`r`n"
$notesPath = Join-Path $outDir ('发布说明-' + $version + '.md')
[System.IO.File]::WriteAllText($notesPath, $notes, $utf8)

Write-Output ''
Write-Output ('发布包: ' + $zipPath)
Write-Output ('大小  : ' + $size + ' MB')
Write-Output ('SHA256: ' + $hash)
Write-Output ('说明  : ' + $notesPath)
