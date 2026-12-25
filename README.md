# Bachata Lab

Mobile-first Web-App für deine Bachata-Tutorials. Mit Login, damit Lernstand, Notizen und eigene Videos auf Handy, Tablet und Laptop gleich sind.

## Funktionen

- **Lernen** (Startseite): Fortschrittsring, „Weiter üben“ mit Ein-Tipp-Häkchen, „Als Nächstes lernen“, „Mal wieder auffrischen“ und Fortschritt pro Kategorie.
- **Bibliothek**: Suche, schnelle Status-Chips und ein Filter-Sheet mit Stil, Kategorie, Rolle, Quelle sowie Reglern für Level, Videolänge und Sicherheit.
- **Board**: Spalten Offen → Will ich lernen → Lerne ich gerade → Kann ich. Auf dem Handy wischst du zwischen den Spalten, am Desktop ziehst du die Karten.
- **Videos**: YouTube (auch Shorts und mit Startzeit) und Vimeo laufen direkt in der App, mit Spiegeln-Funktion. Instagram, TikTok und ezdance öffnen als Link. Eigene Videos landen privat in der Cloud, dort gibt es auch 0,5× und 0,75× Tempo.
- **Große Videos**: Die App schneidet auf Wunsch einen Ausschnitt (Von/Bis) und komprimiert im Browser auf 720p oder 480p, bis die Datei unter 48 MB passt. Das läuft in Echtzeit, die App muss dabei offen bleiben. Bei 720p passen ca. 2,5 Minuten in voller Qualität, mit reduzierter Bitrate bis ca. 17 Minuten. Für längere Videos: nicht gelistet auf YouTube hochladen und den Link einfügen.
- **Teilen**: Als App installiert, kannst du auf Android einen Link aus der YouTube-App direkt an Bachata Lab teilen.
- **Offline**: Die App startet auch ohne Internet, der letzte Stand ist gespeichert. Änderungen werden nachgeladen, sobald wieder Netz da ist.

## Musik

Der Bereich „Musik“ gehört zur App: gleiche Seite, gleiches Design, gleiches Konto. Läuft ein Song und du wechselst zu den Figuren, bleibt unten ein kleiner Player.

- **Song suchen**: Name oder Link von Spotify, YouTube oder Apple Music. Geladen wird die offizielle Hörprobe (30 Sekunden), nie der ganze Song – das lassen die Nutzungsbedingungen der Dienste nicht zu.
- **Ganzer Song**: als Datei vom Gerät (auch Videos) oder mit dem Mikrofon mitgeschnitten.
- **Ergebnis**: Derecho/Majao/Mambo-Zeitleiste, Counts 1–8 mit TAP, besondere Stellen, Instrumente einzeln an- und ausschalten. Alles lässt sich korrigieren.
- **Im Konto**: Analyse, Korrekturen und Audio liegen privat im eigenen Konto und sind auf allen Geräten da, einmal geöffnete Songs auch ohne Internet. Dateien, die nicht jedes Gerät abspielt oder die größer als 12 MB sind, werden beim Speichern in MP3 umgewandelt.
- **Songs aus der bisherigen Musicality-App**: unter „Meine Songs“ auf „Songs aus Bachata Musicality übernehmen“ tippen und den alten Bibliotheks-Code eingeben.

Der Code für `index.html`, `sw.js`, `vendor/` und `musik/` stammt aus `ggwpmedia/bachata-musicality` (Ordner `web/`) und wird mit `tools/sync-musik.sh /pfad/zu/bachata-musicality` übernommen, nicht hier bearbeitet.

## Technik

- Eine einzige `index.html` ohne Build-Schritt. Gehostet über GitHub Pages (`.github/workflows/pages.yml`).
- Cloud: Supabase (Projekt HeimWerk). Tabellen `bachata_tutorials`, `bachata_songs`, `bachata_settings` und die privaten Speicher `bachata-videos`, `bachata-audio`, alle per Row Level Security pro Konto getrennt. Schema: `supabase/migrations/`.
- Songsuche, Hörproben und Übernahme alter Songs: Server-Funktion `bachata-musik` (`supabase/functions/`), nur mit Login erreichbar.
- Schriften und Supabase-Bibliothek liegen in `vendor/`, die App lädt nichts von fremden Schrift- oder Skript-Servern.
- Der Publishable Key in `index.html` ist zum Veröffentlichen gedacht. Ohne Login kommt niemand an Daten.

## Einrichtung

1. **Datenbank**: Inhalt der Dateien in `supabase/migrations/` in der Reihenfolge der Dateinamen im Supabase-Dashboard von HeimWerk unter *SQL Editor* ausführen.
2. **Login-Weiterleitung**: Supabase → *Authentication → URL Configuration → Redirect URLs* die App-Adresse hinzufügen, z. B. `https://ggwpmedia.github.io/bachata-lab/`.
3. **Hosting**: GitHub → *Settings → Pages → Source: GitHub Actions*. Bei privatem Repo braucht GitHub Pages einen bezahlten Plan, sonst das Repo öffentlich stellen (es enthält keine persönlichen Daten).

## Mehr Speicher

Der Supabase-Free-Plan erlaubt 50 MB pro Datei und 1 GB Speicher insgesamt (geteilt mit HeimWerk). Mit Supabase Pro (ca. 25 $/Monat) sind es 100 GB. Dann im Bucket `bachata-videos` das Dateilimit erhöhen und in `index.html` `MAX_UPLOAD` anpassen.

## Tests

*Actions → Live-Test* prüft den echten Server und bedient die App in Chrome und in der Safari-Technik auf einem Mac: Tutorial per Link anlegen, eigene Videos hochladen, verkleinern, in Schleife üben und löschen, Songs suchen, speichern, korrigieren, übernehmen und mitschneiden, alles auch auf einem zweiten Gerät. Außerdem geht er durch alle Ansichten und Dialoge und meldet, was über den Rand ragt. Dafür entstehen Wegwerf-Konten, die am Ende wieder gelöscht werden. Läuft automatisch auf Arbeits-Branches; von Hand auch gegen die veröffentlichte Adresse.

Ohne Supabase, zum Ausprobieren auf dem eigenen Rechner: `node tests/local.mjs live-lab.mjs` (ebenso `live-ui.mjs`, `live-layout.mjs`).
