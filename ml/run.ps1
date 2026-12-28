param([ValidateSet('build','evaluate','all')][string]$Step='all')
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
  if ($Step -ne 'evaluate') {
    & .\node_modules\.bin\tsx.cmd ml/export.ts
    if ($LASTEXITCODE) { throw 'Snapshot failed. Retry after the journal settles.' }
  }
  if ($Step -ne 'build') {
    $python=Join-Path $PSScriptRoot 'env/Scripts/python.exe'
    foreach ($file in 'models','players','package_model','report','checks') {
      & $python -X utf8 "ml/$file.py"
      if ($LASTEXITCODE) { throw "$file failed" }
    }
  }
} finally {
  Pop-Location
}
