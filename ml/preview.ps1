param([switch]$Replay)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$dir=if ($Replay) {'rehearsal'} else {'live'}
$env:NBA_PREDICTIONS_DIR=Join-Path $PSScriptRoot "work/5b/$dir"
$env:NBA_PREDICTIONS_PYTHON=Join-Path $PSScriptRoot 'env/Scripts/python.exe'
$env:NBA_SCENARIOS='true'
if ($Replay) { $env:NBA_5B_SOURCE=Join-Path $PSScriptRoot 'work/5b/replay-source' }
else { $env:NBA_5B_SOURCE=$null }
$process=Start-Process -FilePath (Get-Command node).Source -WorkingDirectory $root -ArgumentList '--import','tsx','ml/preview.ts' -WindowStyle Hidden -PassThru -RedirectStandardOutput "$env:NBA_PREDICTIONS_DIR/server.log" -RedirectStandardError "$env:NBA_PREDICTIONS_DIR/error.log"
$process.Id | Set-Content "$env:NBA_PREDICTIONS_DIR/server.pid"
$process.Id
