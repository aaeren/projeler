#!/bin/bash
# Yalnizca GitHub'in Mac makinesi icin: gercek FortiClient'i kurar, macOS izinlerini verir ve sahte sunucuya iki baglanti tanimlar.
# Kendi bilgisayarinda calistirma: macOS'un izin ayarlarini degistirir.
[ "$GITHUB_ACTIONS" = true ] || { echo "Yalnızca GitHub makinesinde çalışır"; exit 1; }
cd "$(dirname "$0")/.." || exit 1
P() { perl -e 'alarm 150; exec @ARGV' osascript -l JavaScript deneme/pencere.jxa "$@" || exit 1; }

echo "== kurulum"
curl -sSfL -o /tmp/fc.dmg https://links.fortinet.com/forticlient/mac/vpnagent || exit 1
hdiutil attach /tmp/fc.dmg -nobrowse -mountpoint /tmp/fcvol >/dev/null
open /tmp/fcvol/FortiClientInstaller.app   # asil paketi indiren kucuk program
D="${TMPDIR%/}/fctupdate/FortiClient.dmg"; S=0
for _ in $(seq 90); do sleep 1; N=$(stat -f %z "$D" 2>/dev/null || echo 0); [ "$N" -gt 100000000 ] && [ "$N" = "$S" ] && break; S=$N; done
pkill -f FortiClientInstaller
hdiutil attach "$D" -nobrowse -mountpoint /tmp/fcpkg >/dev/null
K=$(find /tmp/fcpkg -maxdepth 2 \( -name '*.mpkg' -o -name '*.pkg' \) | grep -vi uninstall | head -1)
pkgutil --check-signature "$K" | sed -n 2,3p
sudo installer -pkg "$K" -target / | tail -1
hdiutil detach /tmp/fcvol -force >/dev/null; hdiutil detach /tmp/fcpkg -force >/dev/null
defaults read /Applications/FortiClient.app/Contents/Info CFBundleShortVersionString

echo "== baglantilar"
open -a FortiClient
yeni() { P FortiClient "$1" ${2:+"$2"} "yaz:#vpn-settings-name:$3" 'yaz:#vpn-ssl-gateway-input-0:127.0.0.1' 'bas:#vpn-settings-ssl-customize-port' 'yaz:#vpn-settings-ssl-port:10443' 'bas:#vpn-settings-add-button'; }
P FortiClient 'bas:#vpn-agreement-checkbox' 'bas:#vpn-agreement-button'
yeni 'bas:Configure VPN' '' TEST
yeni 'bas:#vpn-settings-menu-button-free' 'bas:#vpn-settings-menu-add' 'Işık VPN ğş'

echo "== izinler"
# GitHub'ın görüntüsünde bildirimler kapalı. İlk bildirim hiç gösterilmiyor, o burada harcanır.
launchctl load -w /System/Library/LaunchAgents/com.apple.notificationcenterui.plist
sleep 2; osascript -e 'display notification "deneme" with title "deneme"'
sudo security authorizationdb write com.apple.system-extensions.admin allow 2>/dev/null
# macOS'un iki sorusu: yeni ag uzantisi (OK) ve VPN ayari ekleme (Allow)
for b in OK Allow; do for _ in $(seq 20); do osascript -e "tell application \"System Events\" to tell process \"UserNotificationCenter\" to click button \"$b\" of (first window whose name of buttons contains \"$b\")" 2>/dev/null && break; sleep 1; done; done
# FortiTray uzantilar listesine gec dusebiliyor, o zaman baska programin ayrintisi acilir: pencere kapatilip yeniden denenir.
for i in 1 2 3 4; do
  open "x-apple.systempreferences:com.apple.LoginItems-Settings.extension"
  (P com.apple.systempreferences 'sonra:FortiTray:AXButton:Show Detail' 'sonra:FortiTray Extensions:AXCheckBox' 'bas:Done') && break
  mkdir -p ekran; screencapture -x "ekran/ayarlar-$i.png"; killall "System Settings"; sleep 5
done
osascript -e 'quit app "System Settings"'
for _ in $(seq 30); do systemextensionsctl list | grep -q 'fortinet.*activated enabled' && scutil --nc list | grep -q fortinet && break; sleep 1; done
systemextensionsctl list | grep fortinet; scutil --nc list | grep fortinet || { echo "izinler verilemedi"; exit 1; }
