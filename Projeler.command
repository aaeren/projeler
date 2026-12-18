#!/bin/bash
# Mac: cift tiklayinca paneli acar. Node.js 18 ya da ustu gerekir, baska bir sey kurulmaz.
cd "$(dirname "$0")" || exit 1
# Finder kabugu Homebrew ve nodejs.org yollarini gormeyebilir.
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null || ! node -e "process.exit(parseInt(process.versions.node) >= 18 ? 0 : 1)"; then
  echo "Node.js 18 ya da üstü gerekli: https://nodejs.org adresinden kurup bu dosyayı yeniden aç."
  exit 1
fi
node exe/baslat.js "$@" && echo "Panel açılıyor. Bu pencereyi kapatabilirsin."
