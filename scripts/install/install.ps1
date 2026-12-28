# Installs the latest XBPM Desktop for the current user (no administrator rights).
#   irm https://raw.githubusercontent.com/XCalibrum/xbpm-desktop/main/scripts/install/install.ps1 | iex
# Downloads the setup from GitHub Releases, checks it against SHA256SUMS.txt of the same release, then runs it.
$ErrorActionPreference = 'Stop'
# the progress bar of Windows PowerShell 5.1 makes a large download many times slower
$ProgressPreference = 'SilentlyContinue'
$repo = 'XCalibrum/xbpm-desktop'
$release = Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest"
$setup = $release.assets | Where-Object { $_.name -like 'XBPM-Desktop-Setup*.exe' } | Select-Object -First 1
$sums = $release.assets | Where-Object { $_.name -eq 'SHA256SUMS.txt' } | Select-Object -First 1
if (-not $setup -or -not $sums) { throw "Release $($release.tag_name) has no setup file or SHA256SUMS.txt." }

$dir = Join-Path ([IO.Path]::GetTempPath()) ("xbpm-" + [guid]::NewGuid())
New-Item -ItemType Directory $dir | Out-Null
try {
  $file = Join-Path $dir $setup.name
  Write-Host "Downloading XBPM Desktop $($release.tag_name) ($([math]::Round($setup.size / 1MB)) MB) ..."
  Invoke-WebRequest $setup.browser_download_url -OutFile $file -UseBasicParsing
  $line = (Invoke-RestMethod $sums.browser_download_url -UseBasicParsing).ToString() -split "`n" |
    Where-Object { $_ -match [regex]::Escape($setup.name) } | Select-Object -First 1
  $expected = ($line -split '\s+')[0].ToLower()
  $actual = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
  if (-not $expected -or $expected -ne $actual) { throw "Checksum mismatch for $($setup.name), not installing." }
  Write-Host "Installing XBPM Desktop $($release.tag_name) ..."
  # not Start-Process -Wait: it also waits for the app the setup starts, which stays in the tray
  $process = Start-Process $file -PassThru
  $null = $process.Handle
  $process.WaitForExit()
  if ($process.ExitCode -ne 0) { throw "The setup failed with exit code $($process.ExitCode)." }
  Write-Host 'XBPM Desktop is installed.'
} finally {
  Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
}
