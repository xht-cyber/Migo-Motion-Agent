param([Parameter(Mandatory=$true)][string]$Workbook)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$stream = [IO.FileStream]::new($Workbook, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
$archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Read)
try {
  function Read-ZipXml([string]$Name) {
    $entry = $archive.GetEntry($Name)
    if (!$entry) { throw '配置表结构不支持' }
    $reader = [IO.StreamReader]::new($entry.Open())
    try { return [xml]$reader.ReadToEnd() } finally { $reader.Dispose() }
  }
  $strings = Read-ZipXml 'xl/sharedStrings.xml'
  $values = @($strings.sst.si | ForEach-Object { $_.InnerText })
  $sheet = Read-ZipXml 'xl/worksheets/sheet1.xml'
  $cells = @{}
  foreach ($cell in $sheet.worksheet.sheetData.row.c) {
    if ($cell.t -eq 's') { $cells[$cell.r] = $values[[int]$cell.v] }
    elseif ($cell.t -eq 'inlineStr') { $cells[$cell.r] = $cell.is.InnerText }
    else { $cells[$cell.r] = [string]$cell.v }
  }
  $settings = @{}
  foreach ($row in $sheet.worksheet.sheetData.row) { $settings[$cells['A'+$row.r]] = $cells['B'+$row.r] }
  if (!$settings.apiKey -or !$settings.openAiCompatible) { throw '配置表缺少 apiKey 或 openAiCompatible' }
  # This stdout is consumed privately by the Node process. Never invoke for display.
  @{apiKey=$settings.apiKey; baseUrl=$settings.openAiCompatible} | ConvertTo-Json -Compress
} finally { $archive.Dispose() }
