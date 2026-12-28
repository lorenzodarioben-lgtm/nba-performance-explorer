param([ValidateSet('start','stop','status','offline','rollback')][string]$Action='start')
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$py=(Resolve-Path ml/env/Scripts/python.exe).Path
if ($Action -in 'stop','status') { & $py ml/d_local.py $Action; exit $LASTEXITCODE }
if($Action -eq 'rollback') { & $py ml/d_local.py stop; if($LASTEXITCODE){throw 'Could not stop owner'} }
$dir='ml/work/5d'
New-Item -ItemType Directory -Force $dir | Out-Null
$run=[guid]::NewGuid().ToString('N')
$p=Start-Process -WindowStyle Hidden -FilePath $py -ArgumentList '-u','ml/d_local.py',$Action -WorkingDirectory (Get-Location).Path -PassThru -RedirectStandardOutput "$dir/$run.log" -RedirectStandardError "$dir/$run.err"
for ($n=0;$n -lt 40;$n++){
  Start-Sleep -Seconds 1
  if($p.HasExited){ Get-Content "$dir/$run.err"; throw 'Preview exited' }
  try {
    $s=Invoke-RestMethod http://127.0.0.1:5319/api/predictions/status -TimeoutSec 2
    $expected=($Action -eq 'offline') -or ($Action -eq 'rollback' -and $s.model -like '5a-*') -or ($Action -eq 'start' -and $s.model -like '5d-*')
    if($s.available -and $expected -and $s.refresh.mode -eq $Action){Write-Output "http://127.0.0.1:5319/predictions $dir/$run.log";return}
  } catch {}
}
throw "Startup delayed. Check $dir/$run.err"
