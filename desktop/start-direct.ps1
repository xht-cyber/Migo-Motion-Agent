param([string]$WatchScript,[int]$AgentProcessId,[string]$AgentExecutable,[string]$SettingsPath,[string]$StatusPath,[string]$StopPath,[string]$DnsPath,[string]$DnsSha256)
$ErrorActionPreference = 'Stop'
function Quote-Argument([string]$Value) {
  if ($Value.Contains('"') -or $Value.Contains("`n")) { throw 'Invalid path argument.' }
  return '"' + $Value + '"'
}
try {
  $arguments = @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',(Quote-Argument $WatchScript),'-AgentProcessId',$AgentProcessId,'-AgentExecutable',(Quote-Argument $AgentExecutable),'-SettingsPath',(Quote-Argument $SettingsPath),'-StatusPath',(Quote-Argument $StatusPath),'-StopPath',(Quote-Argument $StopPath),'-DnsPath',(Quote-Argument $DnsPath),'-DnsSha256',(Quote-Argument $DnsSha256))
  $helper = Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -PassThru
  for ($i=0; $i -lt 90; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path -LiteralPath $StatusPath) {
      try { $record = Get-Content -LiteralPath $StatusPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { continue }
      if ($record.status -eq 'ready') { exit 0 }
      if ($record.status -eq 'error') { exit 1 }
    }
    $helper.Refresh()
    if ($helper.HasExited) { exit 1 }
  }
  throw 'Temporary direct route setup timed out.'
} catch {
  @{status='error'; error=$_.Exception.Message} | ConvertTo-Json | Set-Content -LiteralPath $StatusPath -Encoding UTF8
  exit 1
}
