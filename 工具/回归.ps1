# 回归：编译 → 内置自检 → 界面验收，一条命令跑完
#
#   pwsh -File .\工具\回归.ps1                全跑
#   pwsh -File .\工具\回归.ps1 -SkipUi        只跑编译 + 自检（程序开着时用这个）
#   pwsh -File .\工具\回归.ps1 -AcceptNew -Reason "为什么这次行为变化是对的"
#                                  接受新基线；必须写理由，每次都会记进 基线变更记录.md
#
# 退出码：0 全绿 / 1 编译失败 / 2 自检与基线不一致 / 3 界面验收有失败 / 4 合并与补丁验收有失败
#         / 5 接受新基线没写理由 / 6 命令清单与仓库那份不一致
#
# 为什么要这条通道：重构时最怕"改完看着没事"。自检报告是确定性的 JSON，
# 与基线逐字节比对，任何排版/清洗行为的漂移都会立刻暴露。
# 合并与补丁验收（--mergecheck）守的是另一件事：稿件文件被别人改过之后，保存会不会写错、
# 会不会丢稿、补丁 rev 对不上时会不会偷写。它全是纯文件操作，不开窗口，跑得很快。

param(
    [switch]$SkipUi,
    [switch]$AcceptNew,
    [string]$Reason = "",
    [int]$UiTimeoutSec = 300
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root "公众号内容工作台.exe"
$build = Join-Path $root "build2.ps1"
$resultDir = Join-Path $PSScriptRoot "回归结果"
$baselineDir = Join-Path $PSScriptRoot "回归基线"
$baseline = Join-Path $baselineDir "自检.json"

if (-not (Test-Path $resultDir)) { New-Item -ItemType Directory -Path $resultDir | Out-Null }

function Fail($code, $message) {
    Write-Host ""
    Write-Host ("✗ " + $message) -ForegroundColor Red
    exit $code
}

# ---------- 1. 编译 ----------
Write-Host "== 编译 ==" -ForegroundColor Cyan
$out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $build 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host ($out | Out-String)
    Fail 1 "编译失败（exe 被占用时先退出工作台）"
}
if (-not (Test-Path $exe)) { Fail 1 "没有找到产物：$exe" }
Write-Host ("  产物 " + [math]::Round((Get-Item $exe).Length / 1KB, 0) + " KB")

# ---------- 2. 内置自检 ----------
Write-Host "== 自检 ==" -ForegroundColor Cyan
$selfReport = Join-Path $resultDir "自检.json"
if (Test-Path $selfReport) { Remove-Item $selfReport -Force }
& $exe --selftest $selfReport
for ($i = 0; $i -lt 100 -and -not (Test-Path $selfReport); $i++) { Start-Sleep -Milliseconds 100 }
if (-not (Test-Path $selfReport)) { Fail 2 "自检没有产出报告" }

if (-not (Test-Path $baseline)) {
    if (-not (Test-Path $baselineDir)) { New-Item -ItemType Directory -Path $baselineDir | Out-Null }
    Copy-Item $selfReport $baseline -Force
    Write-Host "  首次运行：已把本次结果记为基线" -ForegroundColor Yellow
}
elseif ($AcceptNew) {
    # 接受新基线等于宣布"这个行为变化是我要的"。没有理由就不许按，且每次都要留痕：
    # 否则"红了一键接受"迟早会把真回归洗成基线。
    if (-not $Reason -or $Reason.Trim().Length -eq 0) {
        Fail 5 "接受新基线必须写 -Reason ""为什么这次行为变化是对的""，否则无从复核"
    }
    $oldHash = if (Test-Path $baseline) { (Get-FileHash $baseline -Algorithm SHA256).Hash.Substring(0, 16) } else { "（首次，无基线）" }
    Copy-Item $selfReport $baseline -Force
    $newHash = (Get-FileHash $baseline -Algorithm SHA256).Hash.Substring(0, 16)
    $logPath = Join-Path $baselineDir "基线变更记录.md"
    if (-not (Test-Path $logPath)) {
        Set-Content -LiteralPath $logPath -Encoding UTF8 -Value @(
            "# 自检基线变更记录",
            "",
            "每次 `回归.ps1 -AcceptNew -Reason ""...""` 都会在下面追加一条。复核时看这里：为什么变、从哪一版变到哪一版。",
            ""
        )
    }
    Add-Content -LiteralPath $logPath -Encoding UTF8 -Value @(
        ("## " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss")),
        ("- 旧基线：" + $oldHash),
        ("- 新基线：" + $newHash),
        ("- 原因：" + $Reason.Trim()),
        ""
    )
    Write-Host ("  已接受本次结果为新基线（旧 " + $oldHash + " → 新 " + $newHash + "，已记入 基线变更记录.md）") -ForegroundColor Yellow
}
else {
    $a = [System.IO.File]::ReadAllText($baseline)
    $b = [System.IO.File]::ReadAllText($selfReport)
    if ($a -ne $b) {
        $diffPath = Join-Path $resultDir "自检-基线对比.txt"
        $al = $a -split '(?<=\})'
        Set-Content -LiteralPath $diffPath -Value @("基线长度 $($a.Length) / 本次长度 $($b.Length)", "基线：", $a, "本次：", $b) -Encoding UTF8
        Fail 2 ("自检与基线不一致，详见 " + $diffPath)
    }
    Write-Host "  与基线一致" -ForegroundColor Green
}

# ---------- 2.5 命令清单 ----------
# 清单是给接手的人（和 AI）读的契约，错了不会有人报错、只会被照着做错事。
# 构建会重新生成它；这里再独立生成一份做逐字节比对，顺带证明"同一版本生成两次结果相同"。
Write-Host "== 命令清单 ==" -ForegroundColor Cyan
$manifestPath = Join-Path $root "命令清单.json"
$manifestTemp = Join-Path $resultDir "命令清单-本次.json"
if (-not (Test-Path $manifestPath)) { Fail 6 "没有 命令清单.json，先跑 build2.ps1。" }
if (Test-Path $manifestTemp) { Remove-Item $manifestTemp -Force }
& $exe --manifest $manifestTemp
for ($i = 0; $i -lt 100 -and -not (Test-Path $manifestTemp); $i++) { Start-Sleep -Milliseconds 100 }
if (-not (Test-Path $manifestTemp)) { Fail 6 "命令清单没有生成" }
$mA = [System.IO.File]::ReadAllText($manifestPath)
$mB = [System.IO.File]::ReadAllText($manifestTemp)
if ($mA -ne $mB) { Fail 6 "仓库里的 命令清单.json 与程序生成的不一致（改完命令表要重新构建并提交清单）" }
$manifest = $mB | ConvertFrom-Json
$cmds = @($manifest.commands)
$http = @($cmds | Where-Object { $null -ne $_.http })
Write-Host ("  " + $cmds.Count + " 条命令 / " + @($manifest.groups).Count + " 组 / 接口 " + $http.Count + " 条 / 错误码 " + @($manifest.errors).Count + " 个")

# ---------- 3. 合并与补丁验收 ----------
# 全在临时目录里造数据，不碰正式数据；不开窗口，所以程序开着也能跑。
Write-Host "== 合并与补丁验收 ==" -ForegroundColor Cyan
$mergeWork = Join-Path $resultDir "合并验收数据"
$mergeReport = Join-Path $resultDir "合并验收.json"
if (Test-Path $mergeWork) { Remove-Item $mergeWork -Recurse -Force }
if (Test-Path $mergeReport) { Remove-Item $mergeReport -Force }
& $exe --mergecheck $mergeWork $mergeReport
for ($i = 0; $i -lt 100 -and -not (Test-Path $mergeReport); $i++) { Start-Sleep -Milliseconds 100 }
if (-not (Test-Path $mergeReport)) { Fail 4 "合并验收没有产出报告" }

$merge = Get-Content -LiteralPath $mergeReport -Raw -Encoding UTF8 | ConvertFrom-Json
$msteps = @($merge.steps)
$mfail = @($msteps | Where-Object { -not $_.ok })
if ($mfail.Count -gt 0) {
    foreach ($f in $mfail) { Write-Host ("  ✗ " + $f.name + "：" + $f.detail) -ForegroundColor Red }
    Fail 4 ("合并与补丁验收失败 " + $mfail.Count + " 步，详见 " + $mergeReport)
}
Write-Host ("  步骤 " + $msteps.Count + " 个，失败 0 个") -ForegroundColor Green

# ---------- 4. 界面验收 ----------
if ($SkipUi) {
    Write-Host "== 界面验收：已跳过（-SkipUi） ==" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "✓ 编译、自检、合并与补丁验收通过" -ForegroundColor Green
    exit 0
}

# 单实例互斥：正开着的那个进程会占住信号量，测试实例会直接退出且不产出报告
$running = Get-Process -Name "公众号内容工作台" -ErrorAction SilentlyContinue
if ($running) {
    Write-Host "== 界面验收：跳过 ==" -ForegroundColor Yellow
    Write-Host ("  工作台正在运行（PID " + ($running | ForEach-Object { $_.Id }) + "），先关掉再跑，否则测试实例起不来") -ForegroundColor Yellow
    Write-Host ""
    Write-Host "✓ 编译、自检、合并与补丁验收通过（界面验收未跑）" -ForegroundColor Green
    exit 0
}

Write-Host "== 界面验收 ==" -ForegroundColor Cyan
$uiReport = Join-Path $resultDir "界面验收.json"
if (Test-Path $uiReport) { Remove-Item $uiReport -Force }

# 界面验收跑在一份固定的空数据上（工具\回归基线\数据），不用用户真实的 数据\：
# 测试会写文件，也会按"从空开始"假设编号和篇数。跑之前把这份基线复制成一份干净的临时数据，
# 传给 --root，宿主就不再走"拷贝真实数据"那条路。
$fixtureSrc = Join-Path $baselineDir "数据"
$fixture = Join-Path $resultDir "测试数据"
if (Test-Path $fixture) { Remove-Item $fixture -Recurse -Force }
New-Item -ItemType Directory -Path $fixture -Force | Out-Null
if (Test-Path $fixtureSrc) { Copy-Item -Path (Join-Path $fixtureSrc "*") -Destination $fixture -Recurse -Force }

$proc = Start-Process -FilePath $exe -ArgumentList @("--uitest", $uiReport, "--root", $fixture) -PassThru
$deadline = (Get-Date).AddSeconds($UiTimeoutSec)
while ((Get-Date) -lt $deadline) {
    if (Test-Path $uiReport) {
        # 报告写完再读，避免读到半个文件
        $size1 = (Get-Item $uiReport).Length
        Start-Sleep -Milliseconds 300
        if ((Get-Item $uiReport).Length -eq $size1) { break }
    }
    if ($proc.HasExited -and (Test-Path $uiReport)) { break }
    Start-Sleep -Milliseconds 500
}
if (-not (Test-Path $uiReport)) {
    try { if (-not $proc.HasExited) { $proc.Kill() } } catch { }
    Fail 3 "界面验收没有产出报告（超时 " + $UiTimeoutSec + " 秒）"
}
try { $proc.WaitForExit(3000) | Out-Null } catch { }
try { if (-not $proc.HasExited) { $proc.Kill() } } catch { }

$report = Get-Content -LiteralPath $uiReport -Raw -Encoding UTF8 | ConvertFrom-Json
if ($report.error) { Fail 3 ("界面验收报错：" + $report.error) }

# 已知失败：仓库里既有、与本轮改动无关的用例（清单在 工具\回归基线\已知失败.txt）。
# 目的是让回归网在"修既有问题"期间仍然可用 —— 只对**新增**失败报警，已知的照常打印出来。
$known = @()
$knownPath = Join-Path $baselineDir "已知失败.txt"
if (Test-Path $knownPath) {
    $known = @(Get-Content -LiteralPath $knownPath -Encoding UTF8 |
        ForEach-Object { $_.Trim() } |
        Where-Object { $_.Length -gt 0 -and -not $_.StartsWith("#") })
}

$failed = @($report.suites | Where-Object { -not $_.ok })
$unexpected = @($failed | Where-Object { $known -notcontains $_.name })
$knownHit = @($failed | Where-Object { $known -contains $_.name })

Write-Host ("  分组 " + @($report.suites).Count + " 个，失败 " + $failed.Count + " 个（已知 " + $knownHit.Count + "，新增 " + $unexpected.Count + "）")
foreach ($f in $knownHit) { Write-Host ("  ○ 已知失败：" + $f.name) -ForegroundColor DarkYellow }
if ($unexpected.Count -gt 0) {
    foreach ($f in $unexpected) { Write-Host ("  ✗ " + $f.name + "：" + $f.error) -ForegroundColor Red }
    Fail 3 ("界面验收新增失败 " + $unexpected.Count + " 组，详见 " + $uiReport)
}

Write-Host ""
Write-Host "✓ 编译、自检、合并与补丁验收、界面验收全部通过" -ForegroundColor Green
exit 0
