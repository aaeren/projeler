#!/bin/bash
# Mac: Projeler.command'i (ya da verilen Projeler.app'i) Finder'dan cift tiklanmis gibi acar, gercek Chrome penceresini gorur, kapaninca her seyin kapandigini sinar.
# Acik bir panel varken calismaz. Ekran goruntusu PROJELER_DENE_RESIM klasorune (verilirse).
cd "$(dirname "$0")/.." || exit 1
NE="${1:-Projeler.command}"
DIR="$HOME/Library/Application Support/Projeler"
LOCK="$DIR/uygulama.json"
fail() { echo "HATA: $1"; tail -20 "$DIR/uygulama.log" 2>/dev/null; exit 1; }
wait_for() { for _ in $(seq "$1"); do eval "$2" && return 0; sleep 1; done; return 1; }
chrome() { pgrep -f "user-data-dir=$DIR/pencere" >/dev/null; }

[ -e "$LOCK" ] && fail 'panel zaten acik'
open "$NE" || fail "$NE acilmadi"
wait_for 60 '[ -s "$LOCK" ]' || fail 'sunucu acilmadi'
PID=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).pid' "$LOCK")
wait_for 60 chrome || fail 'Chrome penceresi acilmadi'
# Sayfa sunucuya baglanana kadar bekle: Chrome'un bu porta acik baglantisi.
wait_for 60 'lsof -nP -a -p "$PID" -iTCP -sTCP:ESTABLISHED >/dev/null' || fail 'pencere panele baglanmadi'
sleep 5
if [ -n "$PROJELER_DENE_RESIM" ]; then mkdir -p "$PROJELER_DENE_RESIM"; screencapture -x "$PROJELER_DENE_RESIM/8-gercek-pencere-$(basename "$NE").png" || echo 'ekran goruntusu alinamadi'; fi

# Cmd+W: pencere kapanir, Chrome sureci Mac'te acik kalir. Panel kapanirken onu da kapatmali.
CHROME=$(pgrep -of "user-data-dir=$DIR/pencere")
osascript -e "tell application \"System Events\" to set frontmost of (first process whose unix id is $CHROME) to true" -e 'delay 1' -e 'tell application "System Events" to keystroke "w" using command down' \
  || { echo 'Cmd+W gonderilemedi, Chrome kapatiliyor'; kill "$CHROME"; }
wait_for 40 '! kill -0 "$PID" 2>/dev/null' || fail 'pencere kapaninca sunucu kapanmadi'
wait_for 10 '! chrome' || fail 'Chrome arkada acik kaldi'
[ -e "$LOCK" ] && fail 'kilit dosyasi kaldi'
echo 'CIFT TIKLAMA TAMAM'
