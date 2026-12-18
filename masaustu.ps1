# Masaustune "Projeler" simgesi koyar: VS Code'u dogrudan projects klasorunde acar.
$code = Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\Code.exe'
if (-not (Test-Path $code)) { throw "VS Code bulunamadi: $code" }
$k = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Projeler.lnk'))
$k.TargetPath = $code
$k.Arguments = '--new-window "{0}"' -f (Join-Path $env:USERPROFILE 'projects')
$k.WorkingDirectory = $env:USERPROFILE
$k.IconLocation = (Join-Path $PSScriptRoot 'simge.ico') + ',0'
$k.Description = 'VS Code, projects klasoru ve Projeler paneli'
$k.Save()
