# Release gate (release.yml, Windows): a build that Microsoft Defender flags is never published.
# Meant for a GitHub runner only: it changes the Defender settings of the machine.
$ErrorActionPreference = "Stop"
$mp = "$env:ProgramFiles\Windows Defender\MpCmdRun.exe"

# Runner images switch Defender off and exclude whole drives, a scan there would always say "clean"
foreach ($path in @((Get-MpPreference).ExclusionPath)) { if ($path) { Remove-MpPreference -ExclusionPath $path } }
Set-MpPreference -DisableRealtimeMonitoring $false -MAPSReporting Advanced -SubmitSamplesConsent SendSafeSamples `
  -CloudBlockLevel High -CloudExtendedTimeout 50
Update-MpSignature

# The scanner must find the harmless EICAR test file, otherwise its "no threats" means nothing
$eicar = Join-Path $env:RUNNER_TEMP "eicar.com"
$text = 'X5O!P%@AP[4\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-' + 'TEST-FILE!$H+H*'
try { [IO.File]::WriteAllText($eicar, $text) } catch { Write-Host "Real time protection blocked the test file" }
Start-Sleep -Seconds 5
if (Test-Path $eicar) {
  & $mp -Scan -ScanType 3 -File $eicar -DisableRemediation
  if ($LASTEXITCODE -ne 2) { throw "Defender did not detect the test file, the scan cannot be trusted" }
}

# The setup, and the packed app as one archive (a ZIP of it was once flagged while the setup was not)
$packed = Join-Path $env:RUNNER_TEMP "app.zip"
Compress-Archive -Path "dist\win-unpacked\*" -DestinationPath $packed -Force
$targets = @(Get-ChildItem dist -Filter *.exe | ForEach-Object FullName) + $packed
if ($targets.Count -lt 2) { throw "No setup file in dist" }
foreach ($file in $targets) {
  # mark of a downloaded file, as on the computer of a user
  Set-Content -Path $file -Stream Zone.Identifier -Value "[ZoneTransfer]", "ZoneId=3"
  & $mp -Scan -ScanType 3 -File $file -DisableRemediation
  if ($LASTEXITCODE -ne 0) { throw "Defender flagged $file, nothing is published" }
}
Write-Host "Defender found no threats"
