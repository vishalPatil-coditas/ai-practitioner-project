# Stops what start-local.ps1 started (backend, frontend, private Postgres).
$root = $PSScriptRoot
$pids = Join-Path $root '.local\pids.txt'
if (Test-Path $pids) { Get-Content $pids | ForEach-Object { if ($_) { taskkill /PID $_ /T /F 2>$null | Out-Null } }; Remove-Item $pids }
foreach ($p in 3000, 5173) { Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force } }
$pgBin = (Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_ctl.exe' | Sort-Object FullName -Descending | Select-Object -First 1).DirectoryName
& "$pgBin\pg_ctl.exe" -D (Join-Path $root '.local\pgdata') stop -m fast 2>$null | Out-Null
Write-Host 'Stopped.'
