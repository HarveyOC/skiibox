# Keeps LG Developer Mode from expiring, so the TV doesn't remove skiibox.
# Task Scheduler runs this every hour. It only extends when the last extension was
# more than $EveryDays ago, and only succeeds while the TV is on, so the Developer
# Mode app pops up for a few seconds about once a week.
param(
  [string]$Device = 'tv',
  [int]$EveryDays = 7
)

$dir = Join-Path $env:LOCALAPPDATA 'skiibox'
$state = Join-Path $dir 'devmode-last-extend.txt'
$log = Join-Path $dir 'devmode-extend.log'
New-Item -ItemType Directory -Force $dir | Out-Null

function Write-Log($msg) {
  "$((Get-Date).ToString('s'))  $msg" | Add-Content $log
}

if (Test-Path $state) {
  $last = [datetime]::Parse((Get-Content $state -Raw).Trim(), [Globalization.CultureInfo]::InvariantCulture)
  if (((Get-Date) - $last).TotalDays -lt $EveryDays) { exit 0 }
}

# LG's documented way to extend the session (ares-extend-dev was removed in CLI 3.0).
$out = & ares-launch --device $Device com.palmdts.devmode -p "extend=true" 2>&1 | Out-String
if ($LASTEXITCODE -ne 0) {
  # Usually the TV is off. Try again next hour.
  Write-Log "Not extended (TV off?): $($out.Trim())"
  exit 0
}

(Get-Date).ToString('s', [Globalization.CultureInfo]::InvariantCulture) | Set-Content $state
Write-Log "Extended: $($out.Trim())"

# Close the Developer Mode app again.
Start-Sleep -Seconds 5
& ares-launch --device $Device --close com.palmdts.devmode 2>&1 | Out-Null
