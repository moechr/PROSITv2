# Animationen fürs README

Die GIFs unter `docs/film/` werden aus der laufenden App gedreht und nicht von Hand aufgenommen. Nach einem Umbau einfach neu drehen.

Gedreht wird gegen einen **eigenen, sauberen Stack**: eigene Datenbank `prosit_film`, Server auf `:3100`, Web auf `:5190`. Die Dev-Datenbank ist voller e2e-Testprodukte, und die sollen nicht öffentlich im README stehen. Dein Dev-Stack auf `:3000`/`:5183` bleibt dabei unberührt.

Ein Durchlauf (Git Bash, aus `apps/web`):

```sh
# 0. Heißt dein Postgres-Container anders als prosit-postgres-1 (siehe `docker ps`),
#    vorher setzen: export PG_CONTAINER=prositv2-postgres-1
# 1. Film-Datenbank aufbauen -- nur beim ersten Mal oder nach neuen Migrationen
#    (vorher einen evtl. laufenden Film-Server auf :3100 beenden)
sh film/vorbereiten.sh

# 2. Film-Server und Film-Web starten (je eigenes Terminal)
(cd ../server && DATABASE_URL=postgres://prosit:prosit@localhost:5432/prosit_film PORT=3100 npx tsx src/index.ts)
VITE_API_BASE_URL=http://localhost:3100 npx vite dev --port 5190 --strictPort

# 3. Beide Szenen drehen, dann schneiden
npx tsx film/aufnahme.mts zusammenspiel film/rohmaterial/zusammenspiel
npx tsx film/aufnahme.mts festbetrieb film/rohmaterial/festbetrieb
python film/schnitt.py film/rohmaterial ../../docs/film
```

## Szenen

- **zusammenspiel**: Anna (Handy) bestellt für Tisch 4, die Theke sieht es sofort, Anna kassiert, Peter hakt ab, der Thekendrucker druckt, und Anna sieht den Status am Tisch. Daraus entstehen `zusammenspiel.gif`, `bedienung.gif` und `ausgabe.gif`.
- **festbetrieb**: Anna (Festzelt) und Hermine (Biergarten) bestellen gleichzeitig. Theke, Küche und Grill bekommen nur ihren Teil, und jede Station druckt an ihrem eigenen Drucker. Daraus entsteht `festbetrieb.gif`.

## Wie es funktioniert

- `aufnahme.mts` spielt das Drehbuch mit allen Geräten gleichzeitig durch, jedes in einem eigenen Browser-Kontext mit eigener Anmeldung. Jedes Bild kommt per Chromium-Screencast mit Zeitstempel an. An jeder angetippten Stelle erscheint kurz eine Berührungsmarkierung (Punkt mit Ring), ohne wandernden Zeiger.
- Jeder Dreh beginnt leer: Bestellungen des letzten Drehs werden gelöscht und der Bestand wird aufgefüllt. Ein Neuaufbau der Datenbank ist dafür nicht nötig. Jede Station bekommt einen Drucker (Thekendrucker, Küchendrucker, Grilldrucker).
- `druckagent.mts` spielt den Druck-Agenten: Er holt die Aufträge ab, rendert sie mit **denselben Server-Funktionen** wie der echte Abholweg (`renderJob` + `renderPreviewLines`) und meldet sie über die API als gedruckt zurück. Die Bons im Film sind also echte Bons.
- `schnitt.py` (nur Pillow, kein ffmpeg) legt alle Geräte auf eine Zeitachse und zeichnet Rahmen, Untertitel und die Bondrucker, aus denen das Papier im Takt des echten Drucks herauskommt. Mit einem weiteren Argument schneidet es nur einzelne GIFs, z. B. `... ../../docs/film festbetrieb`.
- `film/rohmaterial/` ist Wegwerfmaterial und wird nicht eingecheckt.
