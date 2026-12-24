# Windows x64 便携版构建

Migo 动作 Agent 1.0.2 可以从一个 Git 工作副本构建为 Windows x64 文件夹和 ZIP。构建以当前 Git 提交中的运行文件为输入。模型连接在首次使用时单独配置。

## 工具与下载

- Windows x64、PowerShell、Git、Node.js 和 npm。验证使用 Node.js 24.22.0、npm 11.19.1 和系统自带的 `tar.exe`。
- [Electron 44.9.3 Windows x64 官方 ZIP](https://github.com/electron/electron/releases/download/v44.9.3/electron-v44.9.3-win32-x64.zip)。可复用已经下载并通过校验的同版官方 ZIP。
- npm 上的 `electron-winstaller@5.4.0` tarball。此构建仅从中提取 `rcedit.exe`，用于写入程序图标和版本信息。

## 构建

在已克隆的仓库根目录运行以下命令。第一步假设 Electron ZIP 已下载到 Windows 的“下载”目录。按实际保存位置调整该变量即可。

```powershell
$electronZip = Join-Path $env:USERPROFILE 'Downloads/electron-v44.9.3-win32-x64.zip'
$toolDir = Join-Path $env:TEMP 'migo-1.0.2-build-deps'
New-Item -ItemType Directory -Path $toolDir -Force | Out-Null
npm pack electron-winstaller@5.4.0 --ignore-scripts --pack-destination $toolDir
if ($LASTEXITCODE -ne 0) { throw '下载构建工具失败' }

.\tools\build-windows.ps1 -ElectronZip $electronZip `
    -WindowsToolsPackage (Join-Path $toolDir 'electron-winstaller-5.4.0.tgz')
```

Windows PowerShell 执行策略阻止运行本地脚本时，可在同一目录用 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\build-windows.ps1`，并传入相同参数。

构建脚本校验 Electron ZIP、工具 tarball 和资源编辑器的哈希。输出在 `release-clean`，包含 `Migo动作Agent（1.0.2）.zip`、可直接运行的同名目录和 `build-verification.json`。指定 `-OutputDirectory` 可另选新目录。发布时请保留完整文件夹。

## 首次运行与试用

1. 把 ZIP 解压到可写的本地目录，启动包里的 `Migo-动作agent.exe`。
2. 打开「设置」，选择「阿里云百炼」并保存模型连接，选取自己有权使用的接入配置表，然后重开软件。
3. 选择普通模式生成一个动作，在同一对话里只改一个部位。预览新版本并下载「身体与逻辑眼部组合包」。

软件在安装目录新建自己的本机数据目录。构建产物不包含账号配置、历史动作文件或测试记录。
