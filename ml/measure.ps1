$ErrorActionPreference='Stop'
$watch=[Diagnostics.Stopwatch]::StartNew()
& "$PSScriptRoot/env/Scripts/python.exe" "$PSScriptRoot/profile_run.py"
if ($LASTEXITCODE -ne 0) {throw 'Run failed'}
Write-Output "Wall seconds $($watch.Elapsed.TotalSeconds)"
Get-Content "$PSScriptRoot/work/5b/producer-runtime.json"
