# FortiClient penceresini okuyup kullanan surucu. Karar vermez, kararlar forti.js icindedir.
# Standart girdiden satir satir JSON komut okur, her birine bir satir JSON yazar.
# Fare, klavye ya da odak kullanmaz: alanlar erisilebilirlik arayuzuyle (MSAA) doldurulur.
# Bu dosya yalnizca ASCII olmali, PowerShell 5.1 baska karakterleri bozar.
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies Accessibility, System @'
using System; using System.Collections.Generic; using System.Diagnostics; using System.Linq; using System.Net.NetworkInformation;
using System.Net.Security; using System.Net.Sockets; using System.Runtime.InteropServices; using System.Security.Authentication;
using System.Security.Cryptography; using System.Security.Cryptography.X509Certificates; using System.Text; using Accessibility;

public class Node { public IAccessible A; public int Role; public string Name, Value; }
public class View {
  /// Page: pencerenin icindeki sayfa okunabiliyor.
  public bool Open, Page; public string Tunnel, User; public int PassLength; public bool Login, Busy; public string Prompt, Notice;
  public bool Cert, Up;
}
public static class Forti {
  const int COMBO = 46, EDIT = 42, BUTTON = 43, OPTION = 34, TEXT = 41;
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, StringBuilder l);
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h, uint id, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out object o);
  [DllImport("oleacc.dll")] static extern int AccessibleChildren(IAccessible p, int s, int n, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 2)] object[] c, out int got);

  static IntPtr Find(string process, string cls, Func<IntPtr, bool> test) {
    var ids = new HashSet<int>(Process.GetProcessesByName(process).Select(p => p.Id));
    var hit = IntPtr.Zero;
    if (ids.Count > 0) EnumWindows((h, l) => {
      int p; GetWindowThreadProcessId(h, out p);
      if (!ids.Contains(p) || !IsWindowVisible(h)) return true;
      var s = new StringBuilder(99); GetClassName(h, s, 99);
      if (s.ToString() != cls || !test(h)) return true;
      hit = h; return false;
    }, IntPtr.Zero);
    return hit;
  }
  public static IntPtr Window() {
    return Find("FortiClient", "Chrome_WidgetWin_1", h => { var t = new StringBuilder(199); GetWindowText(h, t, 199); return t.ToString().StartsWith("FortiClient"); });
  }
  /// Sertifika uyarisi: basligi dile gore degistigi icin dugme numaralarindan taninir (1 Evet, 2 Hayir).
  static IntPtr CertWindow() {
    return Find("FortiTray", "#32770", h => new[] { 1, 2, 1630, 1181 }.All(i => GetDlgItem(h, i) != IntPtr.Zero));
  }
  public static bool AcceptCert() {
    var h = CertWindow();
    if (h == IntPtr.Zero) return false;
    PostMessage(GetDlgItem(h, 1), 0xF5, IntPtr.Zero, IntPtr.Zero);
    return true;
  }

  /// FortiClient'in hata kutusu: tek dugmeli (2) standart mesaj kutusu. Kapatilmadan FortiClient ekrani "Status: 48%" yazisinda takili kalir.
  static IntPtr NoticeWindow() {
    return Find("FortiTray", "#32770", h => GetDlgItem(h, 2) != IntPtr.Zero && GetDlgItem(h, 1) == IntPtr.Zero && GetDlgItem(h, 0xFFFF) != IntPtr.Zero);
  }
  static string NoticeText() {
    var h = NoticeWindow();
    if (h == IntPtr.Zero) return "";
    var t = new StringBuilder(999); SendMessage(GetDlgItem(h, 0xFFFF), 0xD, (IntPtr)998, t);
    return t.Length > 0 ? t.ToString().Trim() : "?";
  }
  public static bool Dismiss() {
    var h = NoticeWindow();
    if (h == IntPtr.Zero) return false;
    PostMessage(GetDlgItem(h, 2), 0xF5, IntPtr.Zero, IntPtr.Zero);
    return true;
  }
  /// FortiClient penceresini X'e basar gibi kapatir. Kurulu bir baglantiyi kesmez, o yuzden yalnizca bagli degilken cagrilir.
  public static bool CloseWindow() {
    var h = Window();
    if (h != IntPtr.Zero) PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero);
    for (int i = 0; i < 40 && Process.GetProcessesByName("FortiClient").Length > 0; i++) System.Threading.Thread.Sleep(150);
    return Window() == IntPtr.Zero;
  }

  static T Try<T>(Func<T> f, T d) { try { return f(); } catch { return d; } }
  static List<Node> Tree() {
    var list = new List<Node>();
    var w = Window();
    if (w == IntPtr.Zero) return list;
    var g = new Guid("618736e0-3c3d-11cf-810c-00aa00389b71"); object o;
    AccessibleObjectFromWindow(w, 0xFFFFFFFC, ref g, out o);
    var a = o as IAccessible;
    if (a != null) Walk(a, 0, list);
    return list;
  }
  static void Walk(IAccessible a, int depth, List<Node> list) {
    if (depth > 60 || list.Count > 1500) return;
    list.Add(new Node { A = a, Role = Try(() => Convert.ToInt32(a.get_accRole(0)), 0), Name = (Try(() => a.get_accName(0), "") ?? "").Trim(), Value = Try(() => a.get_accValue(0), "") ?? "" });
    int c = Try(() => a.accChildCount, 0), got;
    if (c <= 0) return;
    var kids = new object[c];
    AccessibleChildren(a, 0, c, kids, out got);
    for (int i = 0; i < got; i++) { var k = kids[i] as IAccessible; if (k != null) Walk(k, depth + 1, list); }
  }
  static Node One(List<Node> t, int role, string name) {
    var hits = t.Where(n => n.Role == role && n.Name == name).ToList();
    return hits.Count == 1 ? hits[0] : null;
  }
  static readonly string[] Known = { "VPN Name", "Username", "Password" };
  /// Kullanici adi ve sifre disinda yazilabilen alan: sunucu kod istiyor demektir.
  static Node AnswerField(List<Node> t) { return t.FirstOrDefault(n => n.Role == EDIT && n.Name != "" && !Known.Contains(n.Name)); }

  /// Simge yazi tipinden gelen ozel karakterleri atar.
  static string Clean(string s) { return new string(s.Where(c => c < 0xE000 || c > 0xF8FF).ToArray()).Trim(); }
  static View See(List<Node> t) {
    var v = new View { Open = Window() != IntPtr.Zero, Tunnel = "", User = "", Prompt = "" };
    v.Page = t.Any(n => n.Role == TEXT);
    var c = One(t, COMBO, "VPN Name"); if (c != null) v.Tunnel = c.Value;
    var u = One(t, EDIT, "Username"); if (u != null) v.User = u.Value;
    var p = One(t, EDIT, "Password"); if (p != null) v.PassLength = p.Value.Length;
    v.Login = c != null && u != null && p != null && One(t, BUTTON, "Connect") != null;
    v.Busy = One(t, BUTTON, "Disconnect") != null || One(t, BUTTON, "Cancel") != null;
    var a = AnswerField(t);
    if (a != null && One(t, BUTTON, "OK") != null) {
      var skip = new HashSet<string>(Known) { a.Name, "", "OK", "Cancel", "FortiClient VPN" };
      v.Prompt = string.Join(" ", t.Where(n => n.Role == TEXT && !skip.Contains(n.Name) && !n.Name.StartsWith("Upgrade")).Select(n => Clean(n.Name)).Where(n => n != "").Distinct().ToArray());
      if (v.Prompt == "") v.Prompt = a.Name;
    }
    v.Cert = CertWindow() != IntPtr.Zero; v.Notice = NoticeText();
    v.Up = AdapterUp();
    return v;
  }
  public static View Read() { return See(Tree()); }
  public static bool AdapterUp() {
    return NetworkInterface.GetAllNetworkInterfaces().Any(n => n.Description.StartsWith("Fortinet SSL VPN") && n.OperationalStatus == OperationalStatus.Up);
  }

  /// Listeden baglantiyi secer ve secili gorunen adi dondurur.
  public static string Select(string name) {
    var c = One(Tree(), COMBO, "VPN Name");
    if (c == null) throw new Exception("VPN listesi bulunamadi");
    if (c.Value == name) return c.Value;
    c.A.accDoDefaultAction(0);
    for (int i = 0; i < 20; i++) {
      System.Threading.Thread.Sleep(150);
      var o = One(Tree(), OPTION, name);
      if (o == null) continue;
      o.A.accDoDefaultAction(0);
      break;
    }
    for (int i = 0; i < 10; i++) { System.Threading.Thread.Sleep(150); c = One(Tree(), COMBO, "VPN Name"); if (c != null && c.Value == name) break; }
    return c == null ? "" : c.Value;
  }
  public static void Fill(string user, string pass) {
    var t = Tree();
    Node u = One(t, EDIT, "Username"), p = One(t, EDIT, "Password");
    if (u == null || p == null) throw new Exception("Kullanici ve sifre alani bulunamadi");
    u.A.set_accValue(0, user); p.A.set_accValue(0, pass);
  }
  static bool clicked;
  /// Ekrandaki her sey beklenenle birebir ayniysa Connect'e basar. Bir surucu omru boyunca yalnizca bir kez basar.
  public static void Connect(string tunnel, string user, int length) {
    if (clicked) throw new Exception("Bu calismada zaten bir kez baglanildi");
    var t = Tree(); var v = See(t);
    if (!v.Login || v.Up || v.Tunnel != tunnel || v.User != user || v.PassLength != length) throw new Exception("Ekrandaki bilgiler beklenenle ayni degil");
    clicked = true;
    One(t, BUTTON, "Connect").A.accDoDefaultAction(0);
  }
  static bool answered;
  public static void Answer(string code) {
    if (answered) throw new Exception("Bu calismada zaten bir kod gonderildi");
    var a = AnswerField(Tree());
    if (a == null) throw new Exception("Kod alani bulunamadi");
    a.A.set_accValue(0, code);
    System.Threading.Thread.Sleep(250);
    var t = Tree(); a = AnswerField(t); var ok = One(t, BUTTON, "OK");
    if (a == null || ok == null || a.Value.Length != code.Length) throw new Exception("Kod alana yazilamadi");
    answered = true;
    ok.A.accDoDefaultAction(0);
  }
  public static string Press(params string[] names) {
    var t = Tree();
    foreach (var n in names) { var b = One(t, BUTTON, n); if (b != null) { b.A.accDoDefaultAction(0); return n; } }
    return "";
  }

  /// Giris yapmadan yalnizca TLS kurup sunucunun sertifikasini okur.
  public static object[] Probe(string host, int port) {
    string print = "", subject = ""; bool valid = false; DateTime until = DateTime.MinValue;
    using (var c = new TcpClient()) {
      var r = c.BeginConnect(host, port, null, null);
      if (!r.AsyncWaitHandle.WaitOne(8000)) throw new Exception("ULASILAMADI");
      try { c.EndConnect(r); } catch { throw new Exception("ULASILAMADI"); }
      c.ReceiveTimeout = c.SendTimeout = 8000;
      using (var s = new SslStream(c.GetStream(), false, (o, cert, chain, err) => {
        using (var sha = SHA256.Create()) print = BitConverter.ToString(sha.ComputeHash(cert.GetRawCertData())).Replace("-", "").ToLowerInvariant();
        var x = new X509Certificate2(cert); subject = x.GetNameInfo(X509NameType.SimpleName, false); until = x.NotAfter;
        valid = err == SslPolicyErrors.None; return true;
      })) s.AuthenticateAsClient(host, null, (SslProtocols)0, false);
    }
    return new object[] { print, valid, subject, until.ToString("yyyy-MM-dd") };
  }

  // FortiClient'in olay gunlugu SQLite dosyasi. Windows'un kendi winsqlite3'u ile, kilit koymadan (immutable) okunur.
  [DllImport("winsqlite3.dll")] static extern int sqlite3_open_v2(byte[] f, out IntPtr db, int flags, IntPtr vfs);
  [DllImport("winsqlite3.dll")] static extern int sqlite3_close(IntPtr db);
  [DllImport("winsqlite3.dll")] static extern int sqlite3_prepare_v2(IntPtr db, byte[] sql, int n, out IntPtr st, IntPtr tail);
  [DllImport("winsqlite3.dll")] static extern int sqlite3_step(IntPtr st);
  [DllImport("winsqlite3.dll")] static extern int sqlite3_finalize(IntPtr st);
  [DllImport("winsqlite3.dll")] static extern long sqlite3_column_int64(IntPtr st, int i);
  [DllImport("winsqlite3.dll")] static extern IntPtr sqlite3_column_text(IntPtr st, int i);
  [DllImport("winsqlite3.dll")] static extern int sqlite3_column_bytes(IntPtr st, int i);
  public static List<object[]> Query(string file, string sql, bool live) {
    IntPtr db, st; var rows = new List<object[]>();
    var uri = "file:///" + Uri.EscapeUriString(file.Replace('\\', '/')) + (live ? "?mode=ro" : "?immutable=1");
    int rc = sqlite3_open_v2(Encoding.UTF8.GetBytes(uri + "\0"), out db, 0x41, IntPtr.Zero);
    try {
      if (rc != 0) throw new Exception("FortiClient gunlugu acilamadi (" + rc + ")");
      rc = sqlite3_prepare_v2(db, Encoding.UTF8.GetBytes(sql + "\0"), -1, out st, IntPtr.Zero);
      if (rc != 0) throw new Exception("FortiClient gunlugu okunamadi (" + rc + ")");
      try {
        while ((rc = sqlite3_step(st)) == 100) {
          var p = sqlite3_column_text(st, 1); int n = sqlite3_column_bytes(st, 1); var b = new byte[n]; if (n > 0) Marshal.Copy(p, b, 0, n);
          rows.Add(new object[] { sqlite3_column_int64(st, 0), Encoding.UTF8.GetString(b) });
        }
        if (rc != 101) throw new Exception("FortiClient gunlugu okunamadi (" + rc + ")");
      } finally { sqlite3_finalize(st); }
    } finally { sqlite3_close(db); }
    return rows;
  }
}
'@

$dir = Join-Path $env:ProgramFiles 'Fortinet\FortiClient'
$log = if ($env:PROJELER_FORTI_GUNLUK) { $env:PROJELER_FORTI_GUNLUK } else { Join-Path $dir 'logs\fclog.dat' }

# Windows'un bildirim listesi. Telefon Baglantisi gelen SMS'i buraya bildirim olarak birakir.
$toasts = if ($env:PROJELER_BILDIRIM) { $env:PROJELER_BILDIRIM } else { Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\Notifications\wpndatabase.db' }

function Get-Row($sql) { @([Forti]::Query($log, $sql, $false) | ForEach-Object { @{ id = $_[0]; text = $_[1] } }) }

function Invoke-Step($q) {
  switch ($q.cmd) {
    'tunnel' {
      $k = Get-Item -LiteralPath "HKLM:\SOFTWARE\Fortinet\FortiClient\Sslvpn\Tunnels\$($q.name)" -ErrorAction SilentlyContinue
      return @{ found = [bool]$k; server = $(if ($k) { [string]$k.GetValue('Server') } else { '' }) }
    }
    'probe' { $p = [Forti]::Probe($q.host, $q.port); return @{ print = $p[0]; valid = $p[1]; subject = $p[2]; until = $p[3] } }
    'open' {
      # Bu bayrak olmadan acilan FortiClient sayfasini cogu zaman hic okutmuyor, yalnizca File ve Help gorunuyor.
      if ([Forti]::Window() -ne [IntPtr]::Zero) { return $false }
      Start-Process (Join-Path $dir 'FortiClient.exe') '--force-renderer-accessibility'
      return $true
    }
    'read' { return [Forti]::Read() }
    'up' { return [Forti]::AdapterUp() }
    'select' { return [Forti]::Select($q.name) }
    'fill' { [Forti]::Fill($q.user, $q.pass); return $true }
    'connect' { [Forti]::Connect($q.tunnel, $q.user, $q.length); return $true }
    'cert' { return [Forti]::AcceptCert() }
    'answer' { [Forti]::Answer($q.code); return $true }
    'dismiss' { return [Forti]::Dismiss() }
    'close' { return [Forti]::CloseWindow() }
    'stop' { return [Forti]::Press('Cancel', 'Disconnect') }
    'mark' {
      $a = @(Get-Row 'select max(Id), 1 from LogTable'); $b = @(Get-Row 'select max(id), 1 from Alerts')
      return @{ log = $a[0].id; alert = $b[0].id }
    }
    'events' {
      return @{ log = @(Get-Row "select Id, Text from LogTable where Id > $([long]$q.log) and Text like '%subtype=sslvpn%' order by Id")
        alert = @(Get-Row "select id, msg from Alerts where id > $([long]$q.alert) and source = 16 order by id") }
    }
    'outlook' { return Open-Outlook $q.start }
    'mailmark' { return @(Get-Mail -IdOnly) }
    'mail' { return @(Get-Mail $q.skip $q.after) }
    'sms' {
      # Yalnizca Telefon Baglantisi'nin mesaj bildirimleri ve yalnizca verilen andan sonrakiler.
      $sql = "select n.ArrivalTime, n.Payload from Notification n join NotificationHandler h on h.RecordId = n.HandlerId where h.PrimaryId like '%YourPhoneMessages%' and n.Type = 'toast' and n.ArrivalTime > $([long]$q.after) order by n.ArrivalTime desc limit 5"
      return @([Forti]::Query($toasts, $sql, $true) | ForEach-Object { $x = [xml]$_[1]; $t = @($x.GetElementsByTagName('text') | ForEach-Object { $_.InnerText }); @{ sender = [string]$t[0]; text = [string]$t[1] } })
    }
    'last' { return @(Get-Row "select Id, Text from LogTable where Text like '%subtype=sslvpn%' and Text like '%vpnstate=connected%' order by Id desc limit 1") }
    default { throw "bilinmeyen komut $($q.cmd)" }
  }
}

# Klasik Outlook'un durumu: 'hazir' (mailler okunabiliyor), 'aciliyor', 'kapali' ya da 'yok' (kurulu degil).
# start verilirse ve kapaliysa simge durumunda acar. Acilan Outlook acik kalir.
function Open-Outlook($start) {
  try {
    $o = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application')
    if ($o.GetNamespace('MAPI').Stores.Count -gt 0) { return 'hazir' }
  } catch {}
  if (Get-Process OUTLOOK -ErrorAction SilentlyContinue) { return 'aciliyor' }
  $exe = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\OUTLOOK.EXE' -ErrorAction SilentlyContinue).'(default)'
  if (-not $exe -or -not (Test-Path -LiteralPath $exe)) { return 'yok' }
  if (-not $start) { return 'kapali' }
  Start-Process -FilePath $exe -WindowStyle Minimized
  return 'aciliyor'
}

# Acik duran Outlook'un gelen kutularindaki en yeni mailler. Outlook kapaliysa bos doner.
# after (ms): bundan once gelen mailler atlanir. Yeni acilan Outlook eski mailleri sonradan esitler, onlar yeni sanilmasin.
# Mail sunucusunun saati bu bilgisayardan biraz geri olabilir diye 30 sn pay birakilir.
function Get-Mail($skip, $after, [switch]$IdOnly) {
  try { $o = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch { return }
  $from = if ($after) { [DateTimeOffset]::FromUnixTimeMilliseconds([long]$after - 30000).LocalDateTime } else { [DateTime]::MinValue }
  foreach ($s in $o.GetNamespace('MAPI').Stores) {
    try { $items = $s.GetDefaultFolder(6).Items } catch { continue }
    $items.Sort('[ReceivedTime]', $true)
    $m = $items.GetFirst()
    for ($i = 0; $m -and $i -lt 8; $i++) {
      if ($IdOnly) { [string]$m.EntryID }
      elseif ($m.Class -eq 43 -and $skip -notcontains $m.EntryID -and $m.ReceivedTime -ge $from) {
        $b = [string]$m.Body
        @{ sender = [string]$m.SenderEmailAddress; text = "$($m.Subject)`n$($b.Substring(0, [Math]::Min(600, $b.Length)))" }
      }
      $m = $items.GetNext()
    }
  }
}

function Write-Reply($o) {
  $j = ConvertTo-Json $o -Compress -Depth 6
  [Console]::Out.WriteLine([regex]::Replace($j, '[^\x20-\x7e]', { param($m) '\u{0:x4}' -f [int][char]$m.Value }))
  [Console]::Out.Flush()
}

Write-Reply @{ ready = $true }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $r = Invoke-Step (ConvertFrom-Json $line)
    if ($null -eq $r) { $r = $null }   # bos sonuc JSON'da {} olmasin
    Write-Reply @{ ok = $true; result = $r }
  }
  catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; Write-Reply @{ ok = $false; error = $e.Message } }
}
