#!/usr/bin/env bash
# Übernimmt die Web-App von Bachata Musicality (Repo ggwpmedia/bachata-musicality, Ordner web/) nach musik/
# und Bachata Lab aus web/lab/ ins Hauptverzeichnis. Aufruf: tools/sync-musik.sh /pfad/zu/bachata-musicality
set -euo pipefail
SRC="${1:?Pfad zum bachata-musicality-Checkout angeben}"
DST="$(cd "$(dirname "$0")/.." && pwd)"
rm -rf "$DST/musik" && mkdir -p "$DST/musik"
cp "$SRC/web/index.html" "$DST/musik/index.html"
cp -r "$SRC/web/js" "$SRC/web/demo" "$DST/musik/"
cp "$SRC/web/lab/index.html" "$SRC/web/lab/sw.js" "$SRC/web/lab/manifest.webmanifest" "$SRC/web/lab/icon.svg" "$DST/"
echo "Musik und Lab aus $SRC übernommen."
