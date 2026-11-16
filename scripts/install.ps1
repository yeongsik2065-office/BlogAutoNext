$ErrorActionPreference = 'Stop'
$source = [IO.Path]::GetFullPath($PSScriptRoot)
$destination = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'BlogAutoNext'))
if ($destination -ne [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'BlogAutoNext'))) { throw 'Invalid installation path' }
if (!(Test-Path -LiteralPath (Join-Path $source 'native-host.exe'))) { throw 'Unzip the whole release folder before installing.' }
$running = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.ExecutablePath -eq (Join-Path $destination 'node.exe') }
if ($running) { throw 'BlogAuto Next is running. Finish queued jobs, close Chrome, and use stop-helper.cmd before updating.' }
New-Item -ItemType Directory -Path $destination -Force | Out-Null
if ($source -ne $destination) {
  foreach ($name in @('node.exe','native-host.exe','engine','extension','vendor','node_modules','licenses','extension-identity.json','package.json','NOTICE.md','LICENSE','README.md','uninstall.ps1','stop-helper.cmd','stop-helper.ps1')) {
    $item = Join-Path $source $name
    if (Test-Path -LiteralPath $item) { Copy-Item -LiteralPath $item -Destination $destination -Recurse -Force }
  }
}
$identity = Get-Content -LiteralPath (Join-Path $destination 'extension-identity.json') -Raw | ConvertFrom-Json
$manifest = @{ name='com.blogauto.next'; description='BlogAuto Next local engine'; path=(Join-Path $destination 'native-host.exe'); type='stdio'; allowed_origins=@("chrome-extension://$($identity.id)/") }
$manifestPath = Join-Path $destination 'native-manifest.json'
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding($false)))
$key = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.blogauto.next'
New-Item -Path $key -Force | Out-Null
Set-Item -LiteralPath $key -Value $manifestPath
Write-Output "Installed: $destination"
Write-Output "Extension: $(Join-Path $destination 'extension')"
