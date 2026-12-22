param([Parameter(Mandatory=$true)][int]$AgentProcessId,[string]$AgentExecutable,[string]$SettingsPath,[string]$StatusPath,[string]$StopPath,[string]$DnsPath,[string]$DnsSha256,[switch]$BorrowOnly)
$ErrorActionPreference='Stop'
$created=@()
$record=@{status='starting'; agent_pid=$AgentProcessId; helper_pid=$PID; routes=@(); borrowed=@(); cleanup=@(); started_at=(Get-Date).ToString('o')}
function Save-Status { $record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $StatusPath -Encoding UTF8 }
function Read-DirectDns([string]$File,[string]$ExpectedHash,[string]$StatusFile,[string]$Hostname,[int]$OwnerPid) {
  if (![string]::Equals([IO.Path]::GetFullPath($File),[IO.Path]::ChangeExtension([IO.Path]::GetFullPath($StatusFile),'.dns'),[StringComparison]::OrdinalIgnoreCase)) { throw 'DNS source path mismatch.' }
  if (([IO.FileInfo]$File).Length -gt 8192) { throw 'DNS source identity mismatch.' }
  $bytes=[IO.File]::ReadAllBytes($File); $sha=[Security.Cryptography.SHA256]::Create()
  try { $actualHash=[BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','') } finally { $sha.Dispose() }
  if ($actualHash -ne $ExpectedHash) { throw 'DNS source identity mismatch.' }
  $answer=[Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
  if ($answer.schema -ne 'migo-route-dns-1' -or $answer.policy -ne 'bailian-default-resolve4-1' -or $answer.hostname -ne $Hostname -or $answer.agent_pid -ne $OwnerPid) { throw 'DNS endpoint or process mismatch.' }
  $age=((Get-Date).ToUniversalTime()-[DateTimeOffset]::Parse($answer.resolved_at).UtcDateTime).TotalSeconds
  if ($age -lt -30 -or $age -gt 120) { throw 'DNS source is not current.' }
  if ($answer.addresses -isnot [System.Array] -or $answer.addresses.Count -lt 1 -or $answer.addresses.Count -gt 8) { throw 'Unexpected DNS result.' }
  foreach ($address in $answer.addresses) {
    $ip=$null
    if (![Net.IPAddress]::TryParse($address,[ref]$ip) -or $ip.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork -or $address -match '^(0|10|127|169\.254|192\.168)\.' -or $address -match '^172\.(1[6-9]|2\d|3[01])\.') { throw 'Non-public DNS address.' }
  }
  return @($answer.addresses | Select-Object -Unique)
}
try {
  Save-Status
  $process=Get-Process -Id $AgentProcessId -ErrorAction Stop
  $started=$process.StartTime
  $info=Get-CimInstance Win32_Process -Filter ('ProcessId='+$AgentProcessId)
  if (![string]::Equals([IO.Path]::GetFullPath($info.ExecutablePath),[IO.Path]::GetFullPath($AgentExecutable),[StringComparison]::OrdinalIgnoreCase)) { throw 'Agent executable identity mismatch.' }
  $settings=Get-Content -LiteralPath $SettingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $credential=(& (Join-Path $PSScriptRoot '../backend/credentials.ps1') -Workbook $settings.credential_workbook) | ConvertFrom-Json
  $endpoint=[Uri]$credential.baseUrl
  $credential=$null
  if ($endpoint.Scheme -ne 'https' -or !$endpoint.DnsSafeHost.EndsWith('.maas.aliyuncs.com')) { throw 'Only the configured Bailian service is allowed.' }
  $addresses=@(Read-DirectDns $DnsPath $DnsSha256 $StatusPath $endpoint.DnsSafeHost $AgentProcessId)
  $record.hostname=$endpoint.DnsSafeHost; $record.dns_source_sha256=$DnsSha256; $record.dns_policy='bailian-default-resolve4-1'
  if ($addresses.Count -lt 1 -or $addresses.Count -gt 8) { throw 'Unexpected DNS result.' }
  $gateway=Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' | Where-Object {$_.InterfaceAlias -eq 'WLAN'} | Sort-Object RouteMetric | Select-Object -First 1
  if (!$gateway -or $gateway.NextHop -eq '0.0.0.0') { throw 'No verified WLAN gateway found.' }
  foreach ($address in $addresses) {
    if ($address -match '^(0|10|127|169\.254|192\.168)\.' -or $address -match '^172\.(1[6-9]|2\d|3[01])\.') { throw 'Non-public DNS address.' }
    $prefix=$address+'/32'
    $existing=@(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix $prefix -ErrorAction SilentlyContinue)
    if ($existing.Count) {
      if (@($existing | Where-Object {$_.InterfaceIndex -eq $gateway.InterfaceIndex -and $_.NextHop -eq $gateway.NextHop}).Count -ne $existing.Count) { throw ('Existing route does not match verified gateway: '+$prefix) }
      $record.borrowed+=$prefix
      continue
    }
    if ($BorrowOnly) { throw ('Read-only check: no existing direct route for '+$prefix) }
    $created+=New-NetRoute -DestinationPrefix $prefix -InterfaceIndex $gateway.InterfaceIndex -NextHop $gateway.NextHop -RouteMetric 1 -PolicyStore ActiveStore -ErrorAction Stop
    $record.routes+=$prefix
  }
  $record.status='ready'; Save-Status
  while (!(Test-Path -LiteralPath $StopPath)) {
    Start-Sleep -Milliseconds 750
    $current=Get-Process -Id $AgentProcessId -ErrorAction SilentlyContinue
    if (!$current -or $current.StartTime -ne $started) { break }
  }
} catch { $record.status='error'; $record.error=$_.Exception.Message; Save-Status }
finally {
  foreach ($route in $created) {
    try { $route | Remove-NetRoute -Confirm:$false -ErrorAction Stop; $record.cleanup+=@{prefix=$route.DestinationPrefix; removed=$true} }
    catch { $record.cleanup+=@{prefix=$route.DestinationPrefix; removed=$false}; $record.error='Temporary route cleanup failed.'; $record.status='error' }
  }
  if ($record.status -ne 'error') {$record.status='stopped'}
  $record.cleanup_completed=$true; $record.finished_at=(Get-Date).ToString('o')
  Save-Status
}
