$ErrorActionPreference = 'Stop'
# Keep generated articles, images, and settings in APPDATA. Remove registration only.
$key = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.blogauto.next'
if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Recurse }
Write-Output 'Native host registration removed. Remove the Chrome extension separately. Your articles and settings are retained.'
