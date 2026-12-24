#!/usr/bin/env bash
# Übernimmt Bachata Lab (web/lab/) ins Hauptverzeichnis, die Musik-App (web/) nach musik/ und die Songsuche (lib/links.mjs) in die
# Server-Funktion. Quelle ist immer das Repo ggwpmedia/bachata-musicality.   Aufruf: tools/sync-musik.sh /pfad/zu/bachata-musicality
set -euo pipefail
SRC="${1:?Pfad zum bachata-musicality-Checkout angeben}"
DST="$(cd "$(dirname "$0")/.." && pwd)"
rm -rf "$DST/musik" "$DST/vendor" && mkdir -p "$DST/musik"
cp "$SRC/web/index.html" "$DST/musik/index.html"
cp -r "$SRC/web/js" "$SRC/web/demo" "$DST/musik/"
cp -r "$SRC/web/lab/." "$DST/"
cp "$SRC/lib/links.mjs" "$DST/supabase/functions/bachata-musik/links.mjs"
echo "Musik und Lab aus $SRC übernommen."
