Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DesktopRoot = Resolve-Path (Join-Path $ScriptDir "..")
Set-Location -LiteralPath $DesktopRoot
npm.cmd run prepare:sidecar
if ($LASTEXITCODE -ne 0) { throw "Core sidecar build failed." }
npm.cmd run tauri:dev
if ($LASTEXITCODE -ne 0) { throw "Tauri development startup failed." }
