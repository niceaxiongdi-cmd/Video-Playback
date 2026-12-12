# SoraPlay Android 构建环境准备（Windows / PowerShell 5.1+）
# 已在本机验证：Flutter 3.24.5 + Temurin/OpenJDK 17 + Gradle 7.6.3 + Android SDK 36 → flutter build apk 成功
#
# 实测可用的下载源（2026-12 验证）：
#   Flutter SDK   https://storage.googleapis.com/flutter_infra_release/...（官方，可用；storage.flutter-io.cn 已 522 不可用）
#   JDK 17        https://mirrors.huaweicloud.com/openjdk/17.0.2/openjdk-17.0.2_windows-x64_bin.zip
#   Gradle 7.6.3  https://mirrors.huaweicloud.com/gradle/gradle-7.6.3-all.zip
#   pub 依赖      https://pub.flutter-io.cn（可用）
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts\flutter-android-setup.ps1 -DryRun
#   powershell -ExecutionPolicy Bypass -File scripts\flutter-android-setup.ps1
[CmdletBinding()]
param(
  [string]$FlutterRoot = 'D:\flutter',
  [string]$JdkRoot = 'D:\jdk17',
  [string]$DownloadDir = 'D:\flutter_dl',
  [string]$FlutterVersion = '3.24.5',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$mobileDir = Join-Path $repoRoot 'apps\mobile'
$localProps = Join-Path $mobileDir 'android\local.properties'
$wrapperProps = Join-Path $mobileDir 'android\gradle\wrapper\gradle-wrapper.properties'

function Step([string]$m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Info([string]$m) { Write-Host "   $m" }
function Warn([string]$m) { Write-Host "   ! $m" -ForegroundColor Yellow }
function Fetch([string]$url, [string]$dst) {
  if ($DryRun) { Info "[dry-run] 下载 $url → $dst"; return }
  if ((Test-Path $dst) -and ((Get-Item $dst).Length -gt 1MB)) { Info "已存在：$dst"; return }
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
  Info "下载 $url"
  Invoke-WebRequest -Uri $url -OutFile $dst -UseBasicParsing -UserAgent $ua -TimeoutSec 1800
  Info ("完成 {0:N1} MB" -f ((Get-Item $dst).Length / 1MB))
}

Write-Host 'SoraPlay · Android 构建环境准备' -ForegroundColor Magenta
if ($DryRun) { Warn 'DryRun：只打印计划，不下载、不改文件' }

# 1. Flutter SDK
Step '1/6 Flutter SDK'
$flutterExe = Join-Path $FlutterRoot 'bin\flutter.bat'
if (Test-Path $flutterExe) {
  Info "已安装：$flutterExe"
} else {
  New-Item -ItemType Directory -Force -Path $DownloadDir | Out-Null
  $zip = Join-Path $DownloadDir "flutter_windows_$FlutterVersion-stable.zip"
  Fetch "https://storage.googleapis.com/flutter_infra_release/releases/stable/windows/flutter_windows_$FlutterVersion-stable.zip" $zip
  if (-not $DryRun) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    Info '解压中（约 1 GB，1 分钟左右）'
    [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, (Split-Path -Parent $FlutterRoot))
    $inner = Join-Path (Split-Path -Parent $FlutterRoot) 'flutter'
    if ((Test-Path $inner) -and ($inner -ne $FlutterRoot)) { Move-Item $inner $FlutterRoot -Force }
  }
}

# 2. JDK 17（免安装 zip）
Step '2/6 JDK 17'
if (Test-Path (Join-Path $JdkRoot 'bin\java.exe')) {
  Info "已安装：$JdkRoot"
} else {
  New-Item -ItemType Directory -Force -Path $DownloadDir | Out-Null
  $jdkZip = Join-Path $DownloadDir 'jdk17.zip'
  Fetch 'https://mirrors.huaweicloud.com/openjdk/17.0.2/openjdk-17.0.2_windows-x64_bin.zip' $jdkZip
  if (-not $DryRun) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $tmp = Join-Path $DownloadDir 'jdk'
    [System.IO.Compression.ZipFile]::ExtractToDirectory($jdkZip, $tmp)
    $inner = Get-ChildItem $tmp -Directory | Select-Object -First 1
    Move-Item $inner.FullName $JdkRoot -Force
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# 3. Gradle 7.6.3（wrapper 自带的下载器在本机写空文件，改为手动下载 + 本地 file:// 引用）
Step '3/6 Gradle 7.6.3'
$gradleZip = Join-Path $DownloadDir 'gradle-7.6.3-all.zip'
if (Test-Path $gradleZip) { Info "已存在：$gradleZip" } else {
  New-Item -ItemType Directory -Force -Path $DownloadDir | Out-Null
  Fetch 'https://mirrors.huaweicloud.com/gradle/gradle-7.6.3-all.zip' $gradleZip
}
if ($DryRun) {
  Info "[dry-run] 写入 $wrapperProps → distributionUrl=file:/$($gradleZip -replace '\\','/')"
} else {
  $c = Get-Content $wrapperProps -Raw
  $c = [regex]::Replace($c, '(?m)^distributionUrl=.*$', "distributionUrl=file\:/$(($gradleZip -replace '\\','/'))")
  Set-Content -Path $wrapperProps -Value $c -NoNewline -Encoding ASCII
  Info "wrapper 已指向本地包（换机器时改回 https\://mirrors.huaweicloud.com/gradle/gradle-7.6.3-all.zip）"
}

# 4. 环境变量
Step '4/6 环境变量（用户级）'
$vars = @{
  JAVA_HOME      = $JdkRoot
  PUB_HOSTED_URL = 'https://pub.flutter-io.cn'
}
foreach ($k in $vars.Keys) {
  Info "$k = $($vars[$k])"
  if (-not $DryRun) { [Environment]::SetEnvironmentVariable($k, $vars[$k], 'User'); Set-Item "Env:$k" $vars[$k] }
}
if (-not $DryRun) { [Environment]::SetEnvironmentVariable('FLUTTER_STORAGE_BASE_URL', $null, 'User') }
$bin = Join-Path $FlutterRoot 'bin'
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($userPath -notlike "*$bin*") {
  Info "PATH 前置 $bin"
  if (-not $DryRun) {
    [Environment]::SetEnvironmentVariable('Path', ($bin + ';' + $userPath.TrimStart(';')), 'User')
    $env:Path = "$bin;$env:Path"
  }
}

# 5. 工程指向 SDK
Step '5/6 工程指向官方 SDK'
if ($DryRun) { Info "[dry-run] $localProps  flutter.sdk=$FlutterRoot" } else {
  $c = Get-Content $localProps -Raw
  $line = "flutter.sdk=$(($FlutterRoot -replace '\\','\\'))"
  if ($c -match '(?m)^flutter\.sdk=.*$') { $c = [regex]::Replace($c, '(?m)^flutter\.sdk=.*$', $line) }
  else { $c = $c.TrimEnd() + "`r`n$line`r`n" }
  Set-Content -Path $localProps -Value $c -NoNewline -Encoding ASCII
  Info '已更新 flutter.sdk'
}

# 6. 预检与构建
Step '6/6 预检'
if ($DryRun) {
  Info '[dry-run] flutter config --jdk-dir <JdkRoot>'
  Info '[dry-run] flutter precache --android'
  Info '[dry-run] flutter pub get'
  Info '[dry-run] flutter build apk --debug'
  return
}
& $flutterExe config --jdk-dir $JdkRoot | Out-Null
& $flutterExe precache --android
Push-Location $mobileDir
try {
  & $flutterExe pub get
  & $flutterExe build apk --debug
} finally { Pop-Location }

Write-Host "`n完成。APK 在 apps\mobile\build\app\outputs\flutter-apk\" -ForegroundColor Green
