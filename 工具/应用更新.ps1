param([switch]$Force)
# 一条命令完成更新：当场编译 -> 停旧进程 -> 备份旧 exe -> 覆盖 -> 刷新图标缓存
$ErrorActionPreference = 'Stop'
$w = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $w '公众号内容工作台.exe'
$tmp = Join-Path $env:TEMP ('wb-build-' + (Get-Date).ToString('yyyyMMddHHmmss') + '.exe')
Write-Output '编译中…'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $w 'build2.ps1') -Out $tmp
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $tmp)) { throw "编译失败（exit $LASTEXITCODE）" }
$proc = Get-Process -Name '公众号内容工作台' -ErrorAction SilentlyContinue
if ($proc -and -not $Force) { throw '编译已完成，但工作台仍在运行。先关掉窗口再执行，或加 -Force 强制关闭（未保存内容会丢）。' }
if ($proc) { $proc | Stop-Process -Force; Start-Sleep -Seconds 3 }
$bakDir = Join-Path (Split-Path -Parent $w) '历史备份'
New-Item -ItemType Directory -Path $bakDir -Force | Out-Null
if (Test-Path -LiteralPath $exe) {
    $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss')
    Copy-Item -LiteralPath $exe -Destination (Join-Path $bakDir ("公众号内容工作台.旧-$stamp.exe")) -Force
}
Copy-Item -LiteralPath $tmp -Destination $exe -Force
Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
if (Test-Path -LiteralPath 'C:\Windows\System32\ie4uinit.exe') { & 'C:\Windows\System32\ie4uinit.exe' -show }
Write-Output ('已更新: ' + $exe)
Write-Output ('旧版备份: ' + $bakDir)