# Animationen fürs README

Die GIFs unter `docs/film/` werden aus der laufenden App gedreht und nicht von Hand aufgenommen. Nach einem Umbau einfach neu drehen.

Gedreht wird gegen einen **eigenen, sauberen Stack**: eigene Datenbank `prosit_film`, Server auf `:3100`, Web auf `:5190`. Die Dev-Datenbank ist voller e2e-Testprodukte, und die sollen nicht öffentlich im README stehen. Dein Dev-Stack auf `:3000`/`:5183` bleibt dabei unberührt.

Ein Durchlauf (Git Bash, aus `apps/web`):

```sh
# 1. Film-Datenbank frisch aufbauen (vorher einen evtl. laufenden Film-Server auf :3100 beenden)
sh film/vorbereiten.sh

# 2. Film-Server und Film-Web starten (je eigenes Terminal)
(cd ../server && DATABASE_URL=postgres://prosit:prosit@localhost:5432/prosit_film PORT=3100 npx tsx src/index.ts)
VITE_API_BASE_URL=http://localhost:3100 npx vite dev --port 5190 --strictPort

# 3. Drehen und schneiden
npx tsx film/aufnahme.mts film/rohmaterial
python film/schnitt.py film/rohmaterial ../../docs/film
```

- `aufnahme.mts` spielt das Drehbuch mit zwei Geräten gleichzeitig durch: Anna (Bedienung, Handy) und Peter (Ausgabe, Theke). Jedes Bild kommt per Chromium-Screencast mit Zeitstempel an. An jeder angetippten Stelle erscheint kurz eine Berührungsmarkierung (Punkt mit Ring), ohne wandernden Zeiger.
- `schnitt.py` (nur Pillow, kein ffmpeg) legt beide Geräte auf eine Zeitachse, zeichnet Rahmen und Untertitel und schreibt `zusammenspiel.gif`, `bedienung.gif`, `ausgabe.gif` und ein Standbild `zusammenspiel.png`.
- Das Drehbuch bestellt wirklich. Vor jedem neuen Dreh deshalb Schritt 1 wiederholen, sonst stehen die Bestellungen vom letzten Mal mit im Bild.
- `film/rohmaterial/` ist Wegwerfmaterial und wird nicht eingecheckt.
