# One-command local run: private Postgres (port 54330, no system DB or password needed), migrations,
# baseline seed, backend (:3000) and frontend (:5173). Re-runnable. Stop with .\stop-local.ps1
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$pgBin = (Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\initdb.exe' | Sort-Object FullName -Descending | Select-Object -First 1).DirectoryName
if (-not $pgBin) { throw 'PostgreSQL binaries not found under C:\Program Files\PostgreSQL' }
$data = Join-Path $root '.local\pgdata'
$port = 54330
$env:PGPORT = "$port"
New-Item -ItemType Directory -Force (Join-Path $root '.local') | Out-Null

if (-not (Test-Path (Join-Path $data 'PG_VERSION'))) {
  & "$pgBin\initdb.exe" -D $data -U ivm -A trust -E UTF8 | Out-Null
}
$running = (& "$pgBin\pg_ctl.exe" -D $data status) -match 'server is running'
if (-not $running) {
  # Start-Process, not "& pg_ctl ... | Out-Null": the server keeps the pipe open and would hang the script.
  $pgLog = Join-Path $root '.local\pg.log'
  Start-Process -FilePath "$pgBin\pg_ctl.exe" -ArgumentList @('-D', "`"$data`"", '-o', "`"-p $port -c timezone=UTC`"", '-l', "`"$pgLog`"", 'start') -WindowStyle Hidden
  for ($i = 0; $i -lt 30; $i++) { & "$pgBin\pg_isready.exe" -h localhost -p $port | Out-Null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 1 }
}
$exists = & "$pgBin\psql.exe" -h localhost -U ivm -d postgres -Atc "select 1 from pg_database where datname='ivm'"
if (-not $exists) { & "$pgBin\psql.exe" -h localhost -U ivm -d postgres -c 'create database ivm' | Out-Null }

$env:DATABASE_URL = "postgresql://ivm:ivm@localhost:$port/ivm?schema=public"

# Secrets are generated once and kept in .local\ (git-ignored), never stored in the repo.
# The pepper must stay stable or existing password hashes stop verifying, so it is reused on every run.
function New-RandomSecret([int]$bytes) {
  $b = New-Object byte[] $bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return (($b | ForEach-Object { $_.ToString('x2') }) -join '')
}
$pepperFile = Join-Path $root '.local\pepper.txt'
$adminFile = Join-Path $root '.local\admin-credentials.txt'
if (-not (Test-Path $pepperFile)) { Set-Content -NoNewline -Path $pepperFile -Value (New-RandomSecret 32) }
if (-not (Test-Path $adminFile)) { Set-Content -Path $adminFile -Value @('root', (New-RandomSecret 12)) }
$adminLines = Get-Content $adminFile
$env:CREDENTIAL_PEPPER = (Get-Content $pepperFile -Raw).Trim()
$env:COOKIE_SECURE = 'false'; $env:APP_BASE_URL = 'http://localhost:5173'; $env:CORS_ORIGINS = 'http://localhost:5173'
$env:PORT = '3000'; $env:NODE_ENV = 'development'; $env:TZ = 'Asia/Kolkata'
$env:SEED_ADMIN_USERNAME = $adminLines[0]; $env:SEED_ADMIN_PASSWORD = $adminLines[1]

Push-Location (Join-Path $root 'backend')
if (-not (Test-Path node_modules)) { npm ci }
npx prisma generate | Out-Null
npx prisma migrate deploy
if (-not (Test-Path dist\main.js)) { npm run build }
npm run db:seed
Pop-Location
Push-Location (Join-Path $root 'frontend')
if (-not (Test-Path node_modules)) { npm ci }
Pop-Location

$be = Start-Process -FilePath 'node' -ArgumentList 'dist/main.js' -WorkingDirectory (Join-Path $root 'backend') -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $root '.local\backend.log') -RedirectStandardError (Join-Path $root '.local\backend.err.log')
$fe = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c npx vite --port 5173 --strictPort' -WorkingDirectory (Join-Path $root 'frontend') -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $root '.local\frontend.log')
"$($be.Id)`n$($fe.Id)" | Set-Content (Join-Path $root '.local\pids.txt')

for ($i = 0; $i -lt 40; $i++) { try { if ((Invoke-WebRequest http://localhost:3000/api/health/ready -UseBasicParsing).StatusCode -eq 200) { break } } catch { Start-Sleep 1 } }
Write-Host "`nIVM is running:  http://localhost:5173"
Write-Host "Sign in as:      $($adminLines[0]) / $($adminLines[1])   (Admin; create TA and Security users in Admin > Users)"
Write-Host "                 (saved in .local\admin-credentials.txt; stops working once you change it on first sign-in)"
Write-Host "Stop with:       .\stop-local.ps1"
