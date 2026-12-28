param([switch]$Expand)
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$dir='ml/work/5d/pdf'
New-Item -ItemType Directory -Force $dir | Out-Null
$requests=foreach($year in 2024,2025,2026) {
  $days=@('01-03','03-12')
  if($Expand) {
    $days=1..3 | ForEach-Object {
      $month=$_
      4,6,8,10,13,16,19,22,25,27 | ForEach-Object { '{0:00}-{1:00}' -f $month,$_ }
    }
  }
  foreach($day in $days){
    $hours=if($year -eq 2026){'10_00AM','06_30PM'}else{'10AM','06PM'}
    if ($Expand -and $day -notmatch '^01-(04|10|16|22|27)$'){$hours=@($hours[0])}
    foreach($hour in $hours){"Injury-Report_$year-${day}_$hour.pdf"}
  }
}
foreach($f in $requests){
  $dest="$dir/$f"
  if((Test-Path $dest) -or (Test-Path "ml/work/pdf/$f") -or (Test-Path "ml/work/5b/pdf/$f")) {continue}
  try {
    Invoke-WebRequest -Uri "https://ak-static.cms.nba.com/referee/injury/$f" -OutFile "$dest.part" -TimeoutSec 12
    if((Get-Item "$dest.part").Length -gt 3000000){throw 'oversize'}
    Move-Item -LiteralPath "$dest.part" -Destination $dest
    Write-Output $f
  } catch {Write-Output "$f $($_.Exception.Message)"}
  Start-Sleep -Milliseconds 350
}
