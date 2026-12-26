# Starts WebEDI Suite. Without a suitable Node.js it offers to download one into the folder .runtime, nothing is installed on the system.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
Set-Location -LiteralPath $PSScriptRoot
$turkish = (Get-Culture).TwoLetterISOLanguageName -eq 'tr'
function Get-Text([string]$tr, [string]$en) { if ($turkish) { $tr } else { $en } }
function Test-Node([string]$path) {
  if (-not $path -or -not (Test-Path -LiteralPath $path)) { return $false }
  $v = & $path --version
  return ($v -match '^v(\d+)\.(\d+)') -and (([int]$Matches[1] -gt 24) -or ([int]$Matches[1] -eq 24 -and [int]$Matches[2] -ge 15))
}

$local = Join-Path $PSScriptRoot '.runtime\node\node.exe'
$found = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$node = @($local, $(if ($found) { $found.Source })) | Where-Object { Test-Node $_ } | Select-Object -First 1

if (-not $node) {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  $base = if ($env:WEBEDI_NODE_MIRROR) { $env:WEBEDI_NODE_MIRROR.TrimEnd('/') } else { 'https://nodejs.org/dist/latest-v24.x' }
  Write-Host (Get-Text "Node.js 24.15 ya da yenisi bulunamadı." "Node.js 24.15 or newer was not found.")
  Write-Host (Get-Text "$base adresinden indirilip yalnız bu klasöre (.runtime) konabilir, yaklaşık 35 MB." "It can be downloaded from $base into this folder only (.runtime), about 35 MB.")
  $answer = Read-Host (Get-Text "İndirilsin mi? [E/h]" "Download it? [Y/n]")
  if ($answer -and $answer -notmatch '^[eyEY]') { Write-Host (Get-Text "Node.js'i https://nodejs.org adresinden kurup yeniden deneyin." "Install Node.js from https://nodejs.org and try again."); exit 1 }
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $runtime = Join-Path $PSScriptRoot '.runtime'
  New-Item -ItemType Directory -Force $runtime | Out-Null
  $sums = Join-Path $runtime 'SHASUMS256.txt'
  try { Invoke-WebRequest -UseBasicParsing "$base/SHASUMS256.txt" -OutFile $sums } catch { Write-Host (Get-Text "$base adresine ulaşılamadı: $($_.Exception.Message)" "$base cannot be reached: $($_.Exception.Message)"); exit 1 }
  $line = Get-Content $sums | Where-Object { $_ -match "^([0-9a-f]{64})\s+(node-v[\d.]+-win-$arch\.zip)$" } | Select-Object -First 1
  if (-not ($line -match '^([0-9a-f]{64})\s+(\S+)$')) { throw 'SHASUMS256.txt' }
  $hash = $Matches[1]; $file = $Matches[2]
  $zip = Join-Path $runtime $file
  Write-Host "$base/$file"
  Invoke-WebRequest -UseBasicParsing "$base/$file" -OutFile $zip
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne $hash) {
    Remove-Item -LiteralPath $zip
    Write-Host (Get-Text 'İndirilen dosya bozuk (SHA-256 uyuşmuyor). Yeniden deneyin.' 'The downloaded file is damaged (SHA-256 differs). Please try again.')
    exit 1
  }
  $unpacked = Join-Path $runtime 'unpacked'
  if (Test-Path -LiteralPath $unpacked) { Remove-Item -Recurse -Force -LiteralPath $unpacked }
  Expand-Archive -LiteralPath $zip -DestinationPath $unpacked
  $target = Join-Path $runtime 'node'
  if (Test-Path -LiteralPath $target) { Remove-Item -Recurse -Force -LiteralPath $target }
  Move-Item -LiteralPath (Join-Path $unpacked ($file -replace '\.zip$', '')) -Destination $target
  Remove-Item -Recurse -Force -LiteralPath $unpacked, $zip, $sums
  $node = $local
  if (-not (Test-Node $node)) { throw 'node.exe' }
}
& $node (Join-Path $PSScriptRoot 'scripts\start.mjs') @args
exit $LASTEXITCODE
