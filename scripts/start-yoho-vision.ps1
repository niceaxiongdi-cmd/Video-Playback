param([switch]$WaitForExit)
$ErrorActionPreference='Stop'
$root=Join-Path $env:USERPROFILE '.ollama\models'
$bin=Join-Path $env:LOCALAPPDATA 'Programs\Ollama\lib\ollama\llama-server.exe'
$manifest=Get-Content -Raw -LiteralPath "$root\manifests\registry.ollama.ai\library\qwen3.5\4b" | ConvertFrom-Json
function Resolve-YohoModelBlob([string]$type) {
  $part=$manifest.layers | Where-Object mediaType -eq "application/vnd.ollama.image.$type" | Select-Object -First 1
  if ($part.digest -notmatch '^sha256:[a-f0-9]{64}$') { throw "Missing $type" }
  $path=Join-Path "$root\blobs" $part.digest.Replace(':','-')
  if ((Get-Item -LiteralPath $path).Length -ne $part.size) { throw "Invalid $type" }
  return '"'+$path+'"'
}
$model=Resolve-YohoModelBlob 'model'
$projector=Resolve-YohoModelBlob 'projector'
$arguments=@('--host','127.0.0.1','--port','11438','-m',$model,'--mmproj',$projector,'--alias','yoho-vision','--reasoning','off','-c','4096','-np','1','--no-warmup','--no-mmproj-offload','-ngl','18')
$process=Start-Process -FilePath $bin -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardError "$env:TEMP\yoho-llama.log" -RedirectStandardOutput "$env:TEMP\yoho-llama-out.log"
Write-Output $process.Id
if ($WaitForExit) { $process.WaitForExit() }
