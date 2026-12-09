$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'dist/extension'
$manifest = Get-Content -Raw -LiteralPath (Join-Path $source 'manifest.json') | ConvertFrom-Json
$archive = Join-Path $root ('dist/NightShare-v' + $manifest.version + '-extension.zip')
Compress-Archive -Path (Join-Path $source '*') -DestinationPath $archive -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
  $allowed = '.css','.html','.js','.json','.png','.svg'
  $invalid = $zip.Entries | Where-Object {
    $_.Name -and ([IO.Path]::GetExtension($_.Name) -notin $allowed -or $_.FullName -match '(?i)(^|[/\\])(?:\.|node_modules|tests?[/\\])')
  }
  if ($invalid -or -not $zip.GetEntry('manifest.json')) { throw 'Conteúdo inesperado no ZIP da extensão.' }
} finally { $zip.Dispose() }
Get-Item -LiteralPath $archive | Select-Object FullName,Length
Get-FileHash -Algorithm SHA256 -LiteralPath $archive
