#!/bin/sh
# Copia o jogo (index.html + assets) pra public/, que o relay serve em
# /entrar?codigo=XXXXX (link direto do QR). Rode antes de publicar o
# relay, sempre que o jogo mudar — senão o link direto serve versão velha.
# As imagens também ganham uma cópia <arquivo>.b64 (base64 em texto):
# é essa que vai pro GitHub, porque o push pelo conector só aceita
# UTF-8; o server.js decodifica ao servir. Os binários .webp ficam
# fora do push (servem pro teste local).
set -e
ORIGEM="${1:-$HOME/workspace/ts-spaces/pokemon-xadrez-e-damas}"
DESTINO="$(cd "$(dirname "$0")/.." && pwd)/public"
mkdir -p "$DESTINO"
cp "$ORIGEM/index.html" "$DESTINO/index.html"
cp "$ORIGEM/icon.webp" "$DESTINO/icon.webp" 2>/dev/null || true
rm -rf "$DESTINO/assets"
cp -R "$ORIGEM/assets" "$DESTINO/assets"
find "$DESTINO" -type f \( -name '*.webp' -o -name '*.png' -o -name '*.jpg' -o -name '*.jpeg' -o -name '*.gif' \) \
  -exec sh -c 'base64 -w 76 "$1" > "$1.b64"' _ {} \;
echo "Jogo sincronizado em $DESTINO ($(du -sh "$DESTINO" | cut -f1))"
