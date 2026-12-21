#!/bin/bash
# bash exe/derle-mac.sh  →  dist/Projeler.app ve dist/Projeler-mac.zip   (yalnizca Mac'te)
# Tek uygulama: icinde Node, panel ve betikler var, Apple ve Intel islemcide calisir. Once bir kez: cd exe && npm ci
# Apple hesabiyla imzali degildir (yalnizca yerel imza): tarayiciyla indirilince macOS bir kez onay ister.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(uname)" = Darwin ] || { echo 'Yalnızca Mac'; exit 1; }
SURUM=$(node -p 'require("./package.json").version'); NODE=$(node -p process.version)
FUSE=NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
APP=dist/Projeler.app; W=dist/yapim-mac
rm -rf "$APP" "$W" dist/Projeler-mac.zip
mkdir -p "$W" "$APP/Contents/MacOS" "$APP/Contents/Resources/app"

node -e '
const fs = require("fs"), path = require("path");
for (const f of require("./exe/derle.js").macFiles()) { const to = path.join(process.argv[1], f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(f, to); }
' "$APP/Contents/Resources/app"

echo "{\"main\":\"exe/baslat.js\",\"output\":\"$W/sea.blob\",\"disableExperimentalSEAWarning\":true}" > "$W/sea.json"
node --experimental-sea-config "$W/sea.json"
curl -sSfL -o "$W/SHASUMS256.txt" "https://nodejs.org/dist/$NODE/SHASUMS256.txt"
for a in arm64 x64; do
  T="node-$NODE-darwin-$a"
  curl -sSfL -o "$W/$T.tar.gz" "https://nodejs.org/dist/$NODE/$T.tar.gz"
  (cd "$W" && grep " $T.tar.gz\$" SHASUMS256.txt | shasum -a 256 -c - && tar xzf "$T.tar.gz")
  cp "$W/$T/bin/node" "$W/$a"
  codesign --remove-signature "$W/$a"
  node exe/node_modules/postject/dist/cli.js "$W/$a" NODE_SEA_BLOB "$W/sea.blob" --sentinel-fuse "$FUSE" --macho-segment-name NODE_SEA
done
lipo -create "$W/arm64" "$W/x64" -output "$APP/Contents/MacOS/Projeler"
chmod 755 "$APP/Contents/MacOS/Projeler"
cp "$W/node-$NODE-darwin-arm64/LICENSE" "$APP/Contents/Resources/Node-LICENSE.txt"

mkdir "$W/simge.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s simge.png --out "$W/simge.iconset/icon_${s}x$s.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) simge.png --out "$W/simge.iconset/icon_${s}x$s@2x.png" >/dev/null
done
iconutil -c icns "$W/simge.iconset" -o "$APP/Contents/Resources/simge.icns"

# LSUIElement: Dock'ta gorunen panelin tarayici penceresidir, arkadaki sunucu ayrica gorunmez.
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Projeler</string>
<key>CFBundleDisplayName</key><string>Projeler</string>
<key>CFBundleIdentifier</key><string>io.github.aaeren.projeler</string>
<key>CFBundleExecutable</key><string>Projeler</string>
<key>CFBundleIconFile</key><string>simge</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$SURUM</string>
<key>CFBundleVersion</key><string>$SURUM</string>
<key>LSMinimumSystemVersion</key><string>13.5</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
plutil -lint "$APP/Contents/Info.plist"
# Node'un calisirken kod uretebilmesi icin (V8) gereken izinler
cat > "$W/izin.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
</dict></plist>
PLIST
codesign --force --sign - --entitlements "$W/izin.plist" "$APP"
codesign --verify --strict --verbose=2 "$APP"
lipo -archs "$APP/Contents/MacOS/Projeler"
ditto -c -k --keepParent "$APP" dist/Projeler-mac.zip
rm -rf "$W"
ls -l dist/Projeler-mac.zip
