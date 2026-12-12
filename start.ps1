$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "Starting Universal Studio Pro on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
Set-Location (Join-Path $root "backend")
& (Join-Path $root ".venv\Scripts\uvicorn.exe") main:app --host 127.0.0.1 --port 8000
