# Start Lazaro Flask + Tailscale Funnel at every Windows logon.
# Idempotent: safe to run again while the site is already running.
# Works from any checkout path (no hard-coded C:\Projects folder).

$ErrorActionPreference = 'SilentlyContinue'

$root    = Split-Path -Parent $PSScriptRoot
$python  = Join-Path $root '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) { $python = 'python' }
$port    = 5000
$logDir  = Join-Path $root 'logs'
$logFile = Join-Path $logDir 'tailscale_funnel_startup.log'

$tailsc = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
if (-not $tailsc) {
    foreach ($candidate in @(
        'C:\Program Files\Tailscale\tailscale.exe',
        'C:\Program Files (x86)\Tailscale\tailscale.exe',
        (Join-Path $env:LOCALAPPDATA 'Tailscale\tailscale.exe')
    )) {
        if ($candidate -and (Test-Path $candidate)) { $tailsc = $candidate; break }
    }
}

New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Write-Log($message) {
    $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message
    Add-Content -Path $logFile -Value $line
}

Set-Location $root
$env:LAZARO_DB = Join-Path $root 'lazaro_resort.db'

Write-Log '=== Startup check began ==='
Write-Log ('Project root: ' + $root)

# 0. Keep the logon shortcut pointed at this installation.
try {
    $startup = [Environment]::GetFolderPath('Startup')
    $lnk = Join-Path $startup 'Lazaro Tailscale Funnel.lnk'
    $bat = Join-Path $root 'scripts\start_lazaro_tailscale.bat'
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($lnk)
    if ($shortcut.TargetPath -ne $bat) {
        $shortcut.TargetPath = $bat
        $shortcut.WorkingDirectory = $root
        $shortcut.Description = 'Start Lazaro Flask and Tailscale Funnel'
        $shortcut.Save()
        Write-Log 'Startup shortcut refreshed'
    }
} catch {
    Write-Log ('Could not refresh startup shortcut: ' + $_.Exception.Message)
}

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

# 2b. Record whether booking / status / reset emails can actually send.
$mailCheck = (& $python -B -c "import app; print('MAIL_CONFIGURED', app.mail_configured())" 2>&1 | Out-String)
Write-Log ('Email config: ' + $mailCheck.Trim())

# 3. Tailscale is optional: if the CLI is missing, the local site still works.
if (-not $tailsc) {
    Write-Log 'Tailscale CLI not found; local Flask is running but the public ts.net URL cannot be restored until Tailscale is installed and signed in.'
} else {
    $tailscaleReady = $false
    for ($i = 0; $i -lt 60; $i++) {
        $null = & $tailsc status 2>$null
        if ($LASTEXITCODE -eq 0) { $tailscaleReady = $true; break }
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
        Write-Log ('Final funnel status: ' + ((& $tailsc funnel status 2>&1 | Out-String).Trim()))
    } else {
        Write-Log 'Tailscale not signed in; skipping Funnel.'
    }
}

Write-Log '=== Startup check ended ==='
