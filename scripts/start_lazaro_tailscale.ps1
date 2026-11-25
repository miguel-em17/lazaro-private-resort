# Start Lazaro Flask + Tailscale Funnel at every Windows logon.
# Idempotent: safe to run again while the site is already running.

$ErrorActionPreference = 'SilentlyContinue'

$root    = 'C:\Projects\lazaro-private-resort'
$python  = Join-Path $root '.venv\Scripts\python.exe'
$tailsc  = 'C:\Program Files\Tailscale\tailscale.exe'
$port    = 5000
$logDir  = Join-Path $root 'logs'
$logFile = Join-Path $logDir 'tailscale_funnel_startup.log'

New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Write-Log($message) {
    $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message
    Add-Content -Path $logFile -Value $line
}

Set-Location $root
$env:LAZARO_DB = Join-Path $root 'lazaro_resort.db'

Write-Log '=== Startup check began ==='

# 1. Start Flask only if nothing is listening on the app port.
#    Also restart it when .env was edited after Flask started, so new email
#    credentials take effect without a manual kill.
$envFile  = Join-Path $root '.env'
$listening = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($listening -and (Test-Path $envFile)) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($listening.OwningProcess)" -ErrorAction SilentlyContinue
    if ($proc -and (Get-Item $envFile).LastWriteTime -gt $proc.CreationDate) {
        Write-Log '.env is newer than Flask; restarting so email settings reload'
        Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
        $listening = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    }
}
if (-not $listening) {
    Write-Log 'Flask not listening; starting app.py'
    Start-Process -FilePath $python `
        -ArgumentList 'app.py' `
        -WorkingDirectory $root `
        -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDir 'flask.out.log') `
        -RedirectStandardError (Join-Path $logDir 'flask.err.log')
} else {
    Write-Log ('Flask already listening on port ' + $port)
}

# 2. Wait until Flask accepts requests (max ~2 minutes).
$ready = $false
for ($i = 0; $i -lt 60; $i++) {
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
        $ready = $true
        break
    }
    Start-Sleep -Seconds 2
}
Write-Log ('Flask ready: ' + $ready)

# 3. Wait for the Tailscale daemon to be reachable (max ~2 minutes).
$tailscaleReady = $false
for ($i = 0; $i -lt 60; $i++) {
    if (Test-Path $tailsc) {
        $null = & $tailsc status 2>$null
        if ($LASTEXITCODE -eq 0) {
            $tailscaleReady = $true
            break
        }
    }
    Start-Sleep -Seconds 2
}
Write-Log ('Tailscale ready: ' + $tailscaleReady)

# 4. Re-apply Funnel. Persisted config normally survives a reboot; this also
#    repairs the case where the laptop was offline when Tailscale started.
if ($tailscaleReady) {
    $funnelStatus = (& $tailsc funnel status 2>&1 | Out-String)
    if ($funnelStatus -match 'Funnel on' -or $funnelStatus -match 'Available on the internet') {
        Write-Log 'Funnel already on.'
    } else {
        Write-Log 'Funnel not on; applying tailscale funnel --bg 5000'
        $funnelResult = (& $tailsc funnel --bg $port 2>&1 | Out-String)
        Write-Log ($funnelResult.Trim())
    }
}

# 5. Final status in the log for quick troubleshooting.
$final = (& $tailsc funnel status 2>&1 | Out-String)
Write-Log ('Final funnel status: ' + $final.Trim())
Write-Log '=== Startup check ended ==='
