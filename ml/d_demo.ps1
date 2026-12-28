param([switch]$Full)
$ErrorActionPreference='Stop'
$api='http://127.0.0.1:5319/api/predictions'
$s=Invoke-RestMethod "$api/status"
if (!$s.available -or $s.stale -or !$s.paths) { throw "Season not ready. $($s.warnings)" }
$at=if ($s.cutoff -is [datetime]) {$s.cutoff.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.ffffffZ')} else {$s.cutoff}
$q=@{snapshot=$s.snapshot;effective=$at;kind='move';player='203999';team='LAL';games=10}|ConvertTo-Json -Compress
$depth=if($Full){'full'}else{'preview'}
$job=Invoke-RestMethod "$api/scenarios?depth=$depth" -Method Post -ContentType 'application/json' -Body $q
for($i=0;$i -lt 123 -and $job.status -eq 'running';$i++){
  Start-Sleep -Milliseconds 500
  $job=Invoke-RestMethod "$api/scenarios/$($job.id)" -TimeoutSec 5
}
if($job.status -ne 'complete'){throw "Scenario $($job.status) $($job.error)"}
$job | ConvertTo-Json -Depth 32 | Set-Content "$PSScriptRoot/work/5d/integrated-$depth-$($s.snapshot).json" -Encoding utf8
$job.result | Select-Object snapshot,paths
$job.result.results.LAL.wins | Format-List
$job.result.results.DEN.wins | Format-List
