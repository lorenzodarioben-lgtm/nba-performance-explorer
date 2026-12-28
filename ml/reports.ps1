$ErrorActionPreference='Stop'
$dest=Join-Path $PSScriptRoot 'work/pdf'
New-Item -ItemType Directory -Force $dest | Out-Null
foreach ($day in '02-11','01-07','03-25','02-22','02-24','03-01','03-10','01-02','01-09','01-11','02-01','02-03') {
  $file="Injury-Report_2026-${day}_10_00AM.pdf"
  $path=Join-Path $dest $file
  if (!(Test-Path $path)) {
    try { Invoke-WebRequest -UseBasicParsing "https://ak-static.cms.nba.com/referee/injury/$file" -OutFile $path -TimeoutSec 12 }
    catch { Write-Warning "$file $_" }
  }
}
