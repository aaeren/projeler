# Verilen komutu kendi panosu olan ayri bir pencere istasyonunda calistirir: denemeler kullanicinin panosuna dokunmasin.
# Ciktisini -Out dosyasina yazar, komutun cikis koduyla biter. (pano-dene.js kullanir)
param([string]$Command, [string]$Out, [int]$Ms = 60000)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.ComponentModel; using System.Runtime.InteropServices; using System.Text;
public static class AyriPano {
  [StructLayout(LayoutKind.Sequential)] struct SA { public int size; public IntPtr sd; public int inherit; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int size; public string r1, desktop, title; public int x, y, w, h, cw, ch, fill, flags; public short show, r2; public IntPtr r3, stdin, stdout, stderr; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr process, thread; public int pid, tid; }
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowStation(string name, int flags, uint access, IntPtr sa);
  [DllImport("user32", SetLastError = true)] static extern bool SetProcessWindowStation(IntPtr h);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, uint access, IntPtr sa);
  [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h, int index, StringBuilder text, int bytes, out int need);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFile(string name, uint access, uint share, ref SA sa, uint how, uint flags, IntPtr template);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcess(string app, StringBuilder command, IntPtr psa, IntPtr tsa, bool inherit, uint flags, IntPtr env, string dir, ref SI si, out PI pi);
  [DllImport("kernel32")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32")] static extern bool GetExitCodeProcess(IntPtr h, out int code);
  [DllImport("kernel32")] static extern bool TerminateProcess(IntPtr h, uint code);
  static IntPtr Ok(IntPtr h, string what) { if (h == IntPtr.Zero || h == new IntPtr(-1)) throw new Win32Exception(Marshal.GetLastWin32Error(), what); return h; }
  public static int Run(string command, string outFile, int ms) {
    var station = Ok(CreateWindowStation(null, 0, 0x37F, IntPtr.Zero), "CreateWindowStation");
    var name = new StringBuilder(256); int need; GetUserObjectInformation(station, 2, name, 512, out need);
    if (!SetProcessWindowStation(station)) throw new Win32Exception(Marshal.GetLastWin32Error(), "SetProcessWindowStation");
    Ok(CreateDesktop("Default", IntPtr.Zero, IntPtr.Zero, 0, 0x1FF, IntPtr.Zero), "CreateDesktop");
    var sa = new SA(); sa.size = Marshal.SizeOf(sa); sa.inherit = 1;
    var si = new SI(); si.size = Marshal.SizeOf(si); si.desktop = name + "\\Default"; si.flags = 0x101;
    si.stdin = Ok(CreateFile("NUL", 0x80000000, 3, ref sa, 3, 0, IntPtr.Zero), "stdin");
    si.stdout = si.stderr = Ok(CreateFile(outFile, 0x40000000, 3, ref sa, 2, 0, IntPtr.Zero), "stdout");
    PI pi; if (!CreateProcess(null, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, true, 0x08000000, IntPtr.Zero, null, ref si, out pi)) throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateProcess");
    if (WaitForSingleObject(pi.process, (uint)ms) != 0) { TerminateProcess(pi.process, 99); return 99; }
    int code; GetExitCodeProcess(pi.process, out code); return code;
  }
}
'@
exit [AyriPano]::Run($Command, $Out, $Ms)
