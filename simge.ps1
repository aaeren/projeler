# Panelin simgesini cizer: simge.png ve masaustu kisayolu icin simge.ico. Sadece simge degisecekse calistirilir.
Add-Type -AssemblyName System.Drawing
$n = 256; $u = $n / 32.0
$bmp = New-Object System.Drawing.Bitmap $n, $n
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode = 'AntiAlias'
function Add-Round($x, $y, $w, $h, $r, $color) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath; $d = 2 * $r
  $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90); $p.CloseFigure()
  $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($color))), $p)
}
Add-Round 0 0 ($n - 1) ($n - 1) (7 * $u) '#0B7077'
Add-Round (6 * $u) (7 * $u) (5 * $u) (18 * $u) (1.6 * $u) '#FFFFFF'
Add-Round (13.5 * $u) (7 * $u) (5 * $u) (12 * $u) (1.6 * $u) '#BFE3E5'
Add-Round (21 * $u) (7 * $u) (5 * $u) (15 * $u) (1.6 * $u) '#FFFFFF'
$g.Dispose(); $bmp.Save((Join-Path $PSScriptRoot 'simge.png'), 'Png')

# ico: basliktan sonra her boy icin 16 baytlik kayit, ardindan png'ler
$sizes = 16, 24, 32, 48, 256
$pngs = foreach ($s in $sizes) {
  $b = New-Object System.Drawing.Bitmap $s, $s; $k = [System.Drawing.Graphics]::FromImage($b)
  $k.InterpolationMode = 'HighQualityBicubic'; $k.PixelOffsetMode = 'HighQuality'; $k.DrawImage($bmp, 0, 0, $s, $s); $k.Dispose()
  $m = New-Object System.IO.MemoryStream; $b.Save($m, 'Png'); $b.Dispose(); , $m.ToArray()
}
$w = New-Object System.IO.BinaryWriter ([System.IO.File]::Create((Join-Path $PSScriptRoot 'simge.ico')))
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count); $at = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $w.Write([byte]($sizes[$i] % 256)); $w.Write([byte]($sizes[$i] % 256)); $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]32)
  $w.Write([uint32]$pngs[$i].Length); $w.Write([uint32]$at); $at += $pngs[$i].Length
}
foreach ($p in $pngs) { $w.Write([byte[]]$p) }
$w.Close(); $bmp.Dispose()
