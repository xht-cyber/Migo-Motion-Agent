param(
    [Parameter(Mandatory)] [string]$ElectronZip,
    [Parameter(Mandatory)] [string]$WindowsToolsPackage,
    [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (!$OutputDirectory) { $OutputDirectory = Join-Path $root 'release-clean' }
$output = [IO.Path]::GetFullPath($OutputDirectory)
$electron = (Resolve-Path -LiteralPath $ElectronZip).Path
$windowsTools = (Resolve-Path -LiteralPath $WindowsToolsPackage).Path

function Assert-Digest($Path, $Algorithm, $Digest) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm $Algorithm).Hash -ne $Digest) {
        throw "构建依赖校验失败 ($Algorithm)：$Path"
    }
}

function Invoke-Checked($Program, $Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program 退出码为 $LASTEXITCODE" }
}

$package = Invoke-Checked 'git' @('-C', $root, 'show', 'HEAD:package.json') | ConvertFrom-Json
$commit = Invoke-Checked 'git' @('-C', $root, 'rev-parse', 'HEAD')
if ($package.build.electronVersion -ne '44.9.3') {
    throw 'Electron 版本已变更，请同步更新此脚本中的官方校验和。'
}

Assert-Digest $electron 'SHA256' '41a1ffa0541cb0f2c9b9fe920dd2cef1793ad0ea2ada1a9582958880f4d1b23c'
Assert-Digest $windowsTools 'SHA512' '6cedf2d7462292e53052e0d441133829fc0d90a867a553bb20f75bb2b7a3c0df7f000049cf34d0e06787c32ccd4ab54efad107dff369db9e5adec559a590e3be'
if (Test-Path -LiteralPath $output) { throw "输出目录已存在，请选择其他目录：$output" }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$temp = Join-Path ([System.IO.Path]::GetTempPath()) ('migo-clean-build-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null
$previousEditor = $env:MIGO_RCEDIT
try {
    $appName = 'Migo动作Agent（' + ($package.version -split '-')[0] + '）'
    $appDir = Join-Path $output $appName
    New-Item -ItemType Directory -Path $output | Out-Null
    [IO.Compression.ZipFile]::ExtractToDirectory($electron, $appDir)
    $appResources = Join-Path $appDir 'resources/app'
    $sourceZip = Join-Path $temp 'source.zip'
    Invoke-Checked 'git' @('-C', $root, 'archive', '--format=zip', "--output=$sourceZip", 'HEAD', '--',
        'backend', 'desktop', 'public', 'tools', 'package.json', 'evaluation-policy.json')
    [IO.Compression.ZipFile]::ExtractToDirectory($sourceZip, $appResources)
    $unexpected = Get-ChildItem -LiteralPath $appResources -File -Recurse -Force | Where-Object {
        $relative = $_.FullName.Substring($appResources.Length)
        $_.Name -match 'settings\.(?:codex\.)?local\.json$|\.motion3\.json$|\.xlsx$|\.log$|^\.env' -or
        $relative -match '[\\/](?:results|jobs|conversations|reports|trial-assets|tests|node_modules)[\\/]'
    }
    if ($unexpected) { throw '提交中含有本机配置、历史动作或记录，请先检查源码范围。' }
    Invoke-Checked 'tar.exe' @('-xzf', $windowsTools, '-C', $temp, 'package/vendor/rcedit.exe')
    $env:MIGO_RCEDIT = Join-Path $temp 'package/vendor/rcedit.exe'
    Assert-Digest $env:MIGO_RCEDIT 'SHA256' 'e2df7b664db830f159d0dc6b3da8a95442cca175b9577f2d19952646d37ac32f'
    $exe = Join-Path $appDir ($package.productName + '.exe')
    Move-Item -LiteralPath (Join-Path $appDir 'electron.exe') -Destination $exe
    $hook = Join-Path $appResources 'desktop/after-pack.cjs'
    Invoke-Checked 'node' @('-e',
        'require(process.argv[1])({electronPlatformName:"win32",appOutDir:process.argv[2]}).catch(error=>{console.error(error);process.exitCode=1;})',
        $hook, $appDir)
    $archive = Join-Path $output ($appName + '.zip')
    [IO.Compression.ZipFile]::CreateFromDirectory($appDir, $archive, [IO.Compression.CompressionLevel]::Optimal, $true)
    $proof = [ordered]@{
        commit = $commit
        version = $package.version
        runtime = $package.build.electronVersion
        platform = 'win32-x64'
        executable = $exe
        executable_sha256 = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
        archive = $archive
        archive_sha256 = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
        file_count = @(Get-ChildItem -LiteralPath $appResources -File -Recurse -Force).Count
    }
    $proof | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'build-verification.json') -Encoding UTF8
    $proof | ConvertTo-Json
} finally {
    $env:MIGO_RCEDIT = $previousEditor
    $checkedTemp = (Get-Item -LiteralPath $temp).FullName
    if ((Split-Path -Parent $checkedTemp) -eq [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') -and
        (Split-Path -Leaf $checkedTemp) -match '^migo-clean-build-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $checkedTemp -Recurse -Force
    }
}
