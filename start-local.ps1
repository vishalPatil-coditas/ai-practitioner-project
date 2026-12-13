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
$env:CREDENTIAL_PEPPER = 'local-dev-pepper-0123456789abcdef-0123456789'
$env:COOKIE_SECURE = 'false'; $env:APP_BASE_URL = 'http://localhost:5173'; $env:CORS_ORIGINS = 'http://localhost:5173'
$env:PORT = '3000'; $env:NODE_ENV = 'development'; $env:TZ = 'Asia/Kolkata'
$env:SEED_ADMIN_USERNAME = 'root'; $env:SEED_ADMIN_PASSWORD = 'Local-admin-passphrase-2026'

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
Write-Host "Sign in as:      root / Local-admin-passphrase-2026   (Admin; create TA and Security users in Admin > Users)"
Write-Host "Stop with:       .\stop-local.ps1"
