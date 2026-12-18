# Windows oturumu acilinca telefon baglantisini baslatir: Baslangic klasorune "Projeler telefon" kisayolunu koyar.
# Kaynak klasordeki telefon.js'i gosterir, boylece eklenti guncellense de gecerli kalir.
$node = (Get-Command node.exe -ErrorAction Stop).Source
$k = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Projeler telefon.lnk'))
$k.TargetPath = $node
$k.Arguments = '"{0}" giris' -f (Join-Path $PSScriptRoot 'telefon.js')
$k.WorkingDirectory = $env:USERPROFILE
$k.WindowStyle = 7
$k.IconLocation = (Join-Path $PSScriptRoot 'simge.ico') + ',0'
$k.Description = 'Claude telefon baglantisini oturum acilisinda baslatir'
$k.Save()
