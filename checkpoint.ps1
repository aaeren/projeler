# Check Point penceresini (TrGUI) okuyup kullanan surucu. Karar vermez, kararlar checkpoint.js icindedir.
# Standart girdiden satir satir JSON komut okur, her birine bir satir JSON yazar.
# Fare, klavye ya da odak kullanmaz: alanlar UI Automation ile doldurulur.
# Bu dosya yalnizca ASCII olmali, PowerShell 5.1 baska karakterleri bozar.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]
$Any = [System.Windows.Automation.Condition]::TrueCondition
$VP = [System.Windows.Automation.ValuePattern]::Pattern
$IP = [System.Windows.Automation.InvokePattern]::Pattern

function Get-Windows {
  foreach ($p in @(Get-Process TrGUI -ErrorAction SilentlyContinue)) {
    $c = New-Object System.Windows.Automation.PropertyCondition($AE::ProcessIdProperty, $p.Id)
    foreach ($w in $AE::RootElement.FindAll($TS::Children, $c)) { $w }
  }
}
# Gorunen butun elemanlar. Ekran degisirken kaybolan elemanlar atlanir.
function Get-Items($w) {
  foreach ($e in $w.FindAll($TS::Descendants, $Any)) {
    try {
      $n = $e.Current
      if ($n.IsOffscreen) { continue }
      [pscustomobject]@{ E = $e; Id = $n.AutomationId; Name = $n.Name; Type = ($n.ControlType.ProgrammaticName -replace '^ControlType\.', ''); On = $n.IsEnabled }
    } catch { }
  }
}
function Get-Val($i) { if (-not $i) { return '' }; $o = $null; if ($i.E.TryGetCurrentPattern($VP, [ref]$o)) { return [string]$o.Current.Value }; return '' }
function Set-Val($i, [string]$v) { $i.E.GetCurrentPattern($VP).SetValue($v) }
function Find-Item($items, [string]$end) { $items | Where-Object { $_.Id -like "*.$end" } | Select-Object -First 1 }

function Read-Main {
  foreach ($w in @(Get-Windows)) {
    $items = @(Get-Items $w)
    if (Find-Item $items 'SiteComboBox') { return @{ W = $w; Items = $items } }
  }
  return $null
}
# Sunucunun parmak izi degisince giristen once cikan uyari.
function Read-Changed {
  foreach ($w in @(Get-Windows)) { if ($w.Current.ClassName -eq 'TrChangedFingerprintDialog' -or $w.Current.AutomationId -like '*TrChangedFingerprintDialog') { return @{ W = $w; Items = @(Get-Items $w) } } }
  return $null
}
function Read-Screen {
  $m = Read-Main; $x = Read-Changed
  $r = [ordered]@{ Open = [bool]$m; Site = ''; Login = $false; User = ''; PassLength = 0; Prompt = ''; Code = $false; CanConnect = $false; Title = ''; Text = ''; Changed = '' }
  if ($x) { $r.Changed = [string](Get-Val (Find-Item $x.Items 'FingerprintEdit')); if (-not $r.Changed) { $r.Changed = '?' } }
  if ($m) {
    $it = $m.Items
    $r.Site = Get-Val (Find-Item $it 'SiteComboBox')
    $pw = Find-Item $it 'PasswordField'; $un = Find-Item $it 'UsernameField'; $cd = Find-Item $it 'UserResponse'
    $b = Find-Item $it 'ConnectButton'; $t = Find-Item $it 'labelAuthTitle'
    $r.Login = [bool]($pw -and $un); $r.User = Get-Val $un; $r.PassLength = (Get-Val $pw).Length
    $r.Code = [bool]$cd; $r.CanConnect = [bool]($b -and $b.On); if ($t) { $r.Title = $t.Name }
    $r.Text = (@($it | Where-Object { $_.Type -eq 'Text' -and $_.Name.Trim() } | ForEach-Object { $_.Name.Trim() }) -join ' | ')
  }
  return $r
}
function Show-Tree {
  foreach ($w in @(Get-Windows)) {
    "PENCERE $($w.Current.Name) | $($w.Current.ClassName)"
    foreach ($i in @(Get-Items $w)) { if ($i.Type -notmatch 'Custom|Image|Separator') { "  [$($i.Type)] $($i.Id) ad='$($i.Name)' deger uzunlugu=$((Get-Val $i).Length) etkin=$($i.On)" } }
  }
}

function Invoke-Cmd($q) {
  switch ($q.cmd) {
    'read' { return Read-Screen }
    'tree' { return (@(Show-Tree) -join "`n") }
    'gui' {
      # 'trac connectgui' pencereyi ancak TrGUI calisiyorsa acabiliyor.
      if (Get-Process TrGUI -ErrorAction SilentlyContinue) { return $false }
      Start-Process $q.exe; Start-Sleep -Seconds 3
      return $true
    }
    'fill' {
      $m = Read-Main; if (-not $m) { throw 'Pencere yok' }
      if ((Get-Val (Find-Item $m.Items 'SiteComboBox')) -ne $q.site) { throw 'Ekrandaki baglanti baska' }
      Set-Val (Find-Item $m.Items 'UsernameField') $q.user
      Set-Val (Find-Item $m.Items 'PasswordField') $q.pass
      return $true
    }
    'connect' {
      if ($script:clicked) { throw 'Bu calismada zaten bir kez baglanildi' }
      # Son anda bir kez daha bakilir: baglanti, kullanici ve sifre uzunlugu tutmuyorsa dugmeye basilmaz.
      $m = Read-Main; $b = if ($m) { Find-Item $m.Items 'ConnectButton' }
      if (-not $b -or -not $b.On -or (Get-Val (Find-Item $m.Items 'SiteComboBox')) -ne $q.site -or (Get-Val (Find-Item $m.Items 'UsernameField')) -cne $q.user -or (Get-Val (Find-Item $m.Items 'PasswordField')).Length -ne $q.length) { throw 'Ekrandaki bilgiler degisti' }
      $script:clicked = $true
      $b.E.GetCurrentPattern($IP).Invoke()
      return $true
    }
    'answer' {
      if ($script:answered) { throw 'Bu calismada zaten bir kod gonderildi' }
      $m = Read-Main; $c = if ($m) { Find-Item $m.Items 'UserResponse' }
      if (-not $c -or (Get-Val (Find-Item $m.Items 'SiteComboBox')) -ne $q.site) { throw 'Kod ekrani yok' }
      Set-Val $c $q.code
      for ($n = 0; $n -lt 20; $n++) {
        $b = Find-Item @(Get-Items $m.W) 'ConnectButton'
        if ($b -and $b.On) { $script:answered = $true; $b.E.GetCurrentPattern($IP).Invoke(); return $true }
        Start-Sleep -Milliseconds 100
      }
      throw 'Connect dugmesi acilmadi'
    }
    'trust' {
      # Yalnizca kullanicinin onayladigi parmak izi ekrandaysa.
      $x = Read-Changed; $b = if ($x) { Find-Item $x.Items 'OkButton' }
      if (-not $b -or (Get-Val (Find-Item $x.Items 'FingerprintEdit')) -ne $q.print) { throw 'Parmak izi ekrani degisti' }
      $b.E.GetCurrentPattern($IP).Invoke()
      return $true
    }
    'cancel' {
      $x = Read-Changed; $m = if ($x) { $x } else { Read-Main }; $b = if ($m) { Find-Item $m.Items 'CancelButton' }
      if (-not $b -or -not $b.On) { return $false }
      $b.E.GetCurrentPattern($IP).Invoke()
      return $true
    }
    default { throw "Bilinmeyen komut: $($q.cmd)" }
  }
}

$clicked = $false; $answered = $false
$in = New-Object IO.StreamReader([Console]::OpenStandardInput(), (New-Object Text.UTF8Encoding($false)))
$out = New-Object IO.StreamWriter([Console]::OpenStandardOutput(), (New-Object Text.UTF8Encoding($false)))
$out.AutoFlush = $true
$out.WriteLine('{"ready":true}')
while ($null -ne ($line = $in.ReadLine())) {
  if (-not $line.Trim()) { continue }
  try { $a = @{ ok = $true; result = (Invoke-Cmd ($line | ConvertFrom-Json)) } } catch { $a = @{ ok = $false; error = $_.Exception.Message } }
  $out.WriteLine(($a | ConvertTo-Json -Compress -Depth 5))
}
