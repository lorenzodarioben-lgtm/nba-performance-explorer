$dest=Join-Path $PSScriptRoot 'work/5b/pdf'
New-Item -ItemType Directory -Force $dest | Out-Null
foreach ($day in '01-14','01-21','01-28','02-04','03-04','03-11') {
  $file="Injury-Report_2026-${day}_10_00AM.pdf"
  $path=Join-Path $dest $file
  if (!(Test-Path $path)) {
    Invoke-WebRequest -UseBasicParsing "https://ak-static.cms.nba.com/referee/injury/$file" -OutFile "$path.part" -TimeoutSec 10 -ErrorAction Stop
    Move-Item -LiteralPath "$path.part" -Destination $path
  }
}
