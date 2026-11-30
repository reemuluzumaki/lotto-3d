# Creates "Lotto 3D" and "Stop Lotto 3D" shortcuts on your Desktop (and in the Start menu with -StartMenu).
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -File .\create-desktop-shortcut.ps1
#   or double-click install-desktop-shortcut.bat
param([switch]$StartMenu)
$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent $MyInvocation.MyCommand.Path
$wsh = New-Object -ComObject WScript.Shell
$targets = @([Environment]::GetFolderPath('Desktop'))
if ($StartMenu) { $targets += (Join-Path ([Environment]::GetFolderPath('Programs')) 'Lotto 3D') }

function New-Lnk([string]$dir, [string]$name, [string]$script, [string]$icon, [string]$desc) {
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  $lnk = $wsh.CreateShortcut((Join-Path $dir "$name.lnk"))
  $lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
  $lnk.Arguments = '"' + (Join-Path $app $script) + '"'
  $lnk.WorkingDirectory = $app
  $lnk.IconLocation = (Join-Path $app "assets\$icon") + ',0'
  $lnk.Description = $desc
  $lnk.Save()
  Write-Host "Created $(Join-Path $dir "$name.lnk")"
}

foreach ($d in $targets) {
  New-Lnk $d 'Lotto 3D' 'launch-lotto-3d.vbs' 'lotto-3d.ico' 'Start the Lotto 3D physics draw machine and open it in your browser'
  New-Lnk $d 'Stop Lotto 3D' 'stop-lotto-3d.vbs' 'lotto-3d-stop.ico' 'Stop the Lotto 3D background server'
}
Write-Host 'Done. Double-click "Lotto 3D" on your Desktop.'
