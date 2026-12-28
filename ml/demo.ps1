param([ValidateSet('out','move','streak','swap','available','force')][string]$Kind='out',[switch]$Full)
$ErrorActionPreference='Stop'
$api='http://127.0.0.1:5317/api/predictions'
$s=Invoke-RestMethod "$api/status"
$body=@{snapshot=$s.snapshot;effective=$s.cutoff;kind=$Kind}
switch($Kind){
 'out' {$body+=@{player='203999';games=10}}
 'move' {$body+=@{player='203999';team='LAL';games=10}}
 'swap' {$body+=@{player='203999';other='1629029';games=10}}
 'available' {$body+=@{player='1629029';games=1}}
 'streak' {$body+=@{team='CLE';games=5}}
 'force' {$body+=@{team='PHI';game='0022600012'}}
}
$payload=$body | ConvertTo-Json -Compress
if ($Full) {
 $payload | & "$PSScriptRoot/env/Scripts/python.exe" "$PSScriptRoot/b_scenario.py" --full
 exit $LASTEXITCODE
}
$job=Invoke-RestMethod "$api/scenarios" -Method Post -Body $payload -ContentType 'application/json'
while ($job.status -eq 'running') {
 Start-Sleep -Milliseconds 400
 $job=Invoke-RestMethod "$api/scenarios/$($job.id)"
}
if ($job.status -ne 'complete') {throw $job.error}
$job.result | ConvertTo-Json -Depth 15 | Set-Content -Encoding utf8 "$PSScriptRoot/work/5b/$Kind.json"
$job.result.teams | ForEach-Object { $_; $job.result.results.$_ | ConvertTo-Json -Depth 4 }
