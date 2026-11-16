$expected = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'BlogAutoNext\node.exe'))
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.ExecutablePath -eq $expected } | ForEach-Object { Stop-Process -Id $_.ProcessId }
