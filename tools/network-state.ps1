$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$result=@{read_only=$true; process_query=@{}; adapters_query=@{}; route_query=@{}; system_proxy_query=@{}}
try {
  $items=@(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object {$_.Name -match 'Migo' -or ($_.Name -match 'powershell' -and $_.CommandLine -match '(direct-route-watch|start-direct)\.ps1')})
  $result.process_query=@{status='OK';items=@($items | ForEach-Object {
    $statusPath=$null
    if ($_.CommandLine -match '-StatusPath\s+(?:"([^"]+)"|(\S+))') {if($Matches[1]){$statusPath=$Matches[1]}else{$statusPath=$Matches[2]}}
    @{name=$_.Name;pid=$_.ProcessId;executable=$_.ExecutablePath;helper=($_.CommandLine -match '(direct-route-watch|start-direct)\.ps1');status_path=$statusPath}
  })}
} catch {$result.process_query=@{status='UNOBSERVABLE';error=$_.Exception.Message}}
try {$result.adapters_query=@{status='OK';items=@(Get-NetAdapter -ErrorAction Stop | Where-Object {$_.Status -eq 'Up'} | Select-Object Name,InterfaceDescription,ifIndex)}}catch{$result.adapters_query=@{status='UNOBSERVABLE';error=$_.Exception.Message}}
try {$result.route_query=@{status='OK';items=@(Get-NetRoute -AddressFamily IPv4 -ErrorAction Stop | Where-Object {$_.DestinationPrefix -in @('0.0.0.0/0','0.0.0.0/1','128.0.0.0/1')} | Select-Object DestinationPrefix,InterfaceAlias,NextHop,RouteMetric)}}catch{$result.route_query=@{status='UNOBSERVABLE';error=$_.Exception.Message}}
try {$s=Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction Stop;$result.system_proxy_query=@{status='OK';enabled=($s.ProxyEnable -eq 1);server=$s.ProxyServer;pac=$s.AutoConfigURL}}catch{$result.system_proxy_query=@{status='UNOBSERVABLE';error=$_.Exception.Message}}
$result | ConvertTo-Json -Depth 8 -Compress
