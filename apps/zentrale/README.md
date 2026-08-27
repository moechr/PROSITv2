# PROSIT Zentrale

Übersicht über mehrere PROSIT-Systeme und Ausrollen von Festprofilen — **auf dem
Einrichtungs-Notebook**, nicht auf einem Festserver.

```
npm install
npm start        # Oberfläche unter http://127.0.0.1:7080
npm run status   # einmalige Übersicht im Terminal
```

## Wofür das gut ist

Derselbe Hardware-Satz wandert zwischen Festen, und die Topologie ändert sich dabei
(Server mal auf einer Station, mal separat). Beim Aufbau soll der passende Stand schnell
drauf sein — Speisekarte, Räume und Tische, Personal, Ausgabestellen, Bon-Layout,
**Drucker samt Adressen und Zuordnung**, gekoppelte Druck-Agenten und Geräte-Rollen.

Dieses Werkzeug tut dafür genau zwei Dinge:

1. **Hinsehen.** Je System: erreichbar? Standby? Welcher Stand läuft? Drucker in Ordnung
   oder mit Fehler? Läuft die automatische Sicherung, und wann war die letzte? Wie viele
   Geräte sind da — und welche zugeordneten fehlen noch?
2. **Transportieren.** Profil von einem System ziehen, hier ablegen, auf ein anderes
   ausrollen.

## Was es ausdrücklich nicht ist

**Kein Teil des Betriebs.** Es gibt keinen Zentralen-Dienst auf dem Festserver, keine
eingehende Verbindung von außen und nichts, was mitlaufen muss. Das Notebook darf am
Festtag ausgeschaltet sein — und genau diese Abgrenzung ist der Grund, warum eine
Zentrale hier überhaupt vertretbar ist. Ein dauerhafter Cloud-Tunnel wurde in
`docs/architecture.md` verworfen, weil er am Festtag am Internet hinge; das trifft ein
Notebook im selben LAN nicht.

**Kein zweiter Konfigurations-Editor.** Zusammengestellt wird ein Fest in der ganz
normalen Verwaltung — mit Ungespeichert-Leiste, Bon-Vorschau, Zuordnungs-Warnungen und
Plausibilitätsprüfungen. Ein nachgebauter Editor hier hinkte ab dem ersten Tag hinterher:
Jedes neue Feld müsste an zwei Stellen gepflegt werden. Genau diese Art Dopplung ist in
diesem Projekt schon einmal als echter Fehler aufgeschlagen (die vergessene
`isMixable`-Spalte im Export).

**Kein zweiter Datenbestand.** Alles außer der Systemliste und den abgelegten Profilen
wird bei jedem Blick frisch geholt.

## Die Werkbank

Zum Vorbereiten läuft auf dem Notebook eine **eigene PROSIT-Instanz**:

```
docker compose -f infra/docker-compose.werkbank.yml up -d --build
docker compose -f infra/docker-compose.werkbank.yml exec server npm run migrate
# Verwaltung: http://localhost:5190   API: http://localhost:3010
```

Dort stellst du in Ruhe das nächste Fest zusammen, ziehst daraus das Profil und rollst es
aus. Drucker lassen sich dort ohne angeschlossene Hardware anlegen — Name, Anbindung,
Adresse und Zuordnung sind reine Daten.

Nebennutzen: Die Werkbank ist zugleich ein vollwertiges Ersatzsystem, falls am Festtag der
eigentliche Server ausfällt.

## Ablauf beim Aufbau

1. Systeme eintragen (Name + Adresse, z. B. `http://192.168.178.50:3000`).
2. Je System **Zugang hinterlegen**: Das Werkzeug meldet sich wie eine Person mit
   Verwaltungsrecht an — kein eigener Mechanismus, und damit gilt „Alle Anmeldungen dieser
   Person beenden" in Verwaltung → Personal auch für das Notebook.
3. Profil von der Werkbank **ziehen**, auf den Festserver **ausrollen**.
4. Vor Ort die **Druckeradressen prüfen**: Netzwerkdrucker kommen aus einem Profil als
   *ungeprüft* an, die Verwaltung des Zielsystems zeigt sie entsprechend an. Ein
   erfolgreicher Testdruck bestätigt die Adresse.

Ein **fabrikfrisches** System (frisch aufgesetzt, noch nie benutzt) nimmt ein Profil an,
ohne dass dort jemand angemeldet ist: Es hat noch kein Personal, also könnte sich niemand
anmelden. Die Ausnahme schließt sich mit dem ersten Import von selbst, weil er Personal
anlegt (siehe `apps/server/src/auth/requireAuth.ts`).

Ein System **mit Bestellungen** lehnt das Ausrollen ab — die Historie eines laufenden
Fests soll nicht durch ein Profil verschwinden. Der Weg dorthin ist „Nächstes Fest
vorbereiten" in Verwaltung → Sicherung (sichert zuerst, löscht dann).

## Wo die Daten liegen

- Systemliste und Zugänge: `%APPDATA%\prosit-zentrale\config.json` bzw.
  `~/.config/prosit-zentrale/config.json`, mit `mode 0600`. **Die Tokens darin sind
  vollwertige Verwaltungszugänge.**
- Profile: Unterverzeichnis `profile/` daneben, je Profil eine JSON-Datei — kopierbar,
  versionierbar und ohne dieses Werkzeug lesbar.

Die Oberfläche hört nur auf `127.0.0.1`. Wer sie von einem anderen Gerät aus sehen will,
setzt `PROSIT_ZENTRALE_HOST` bewusst; `PROSIT_ZENTRALE_PORT` ändert den Port (Standard
7080).

## Tests

`npm test` prüft das Werkzeug gegen einen nachgebauten PROSIT-Server — auch die Lagen, die
sich mit einem echten schlecht herstellen lassen: ein System, das gar nicht antwortet, eines
ohne hinterlegten Zugang, ein abgelehnter Import.

Die Gegenprobe gegen echte Server ersetzt das nicht und wurde eigens gefahren
(2026-08-27): Profil vom laufenden Dev-Server gezogen und auf einen frisch aufgesetzten,
leeren Knoten ausgerollt. Dort kamen 117 Produkte, 4 Personen, die Stations-Drucker-
Zuordnung und **dieselben Drucker-UUIDs** an — Letzteres ist der Punkt, an dem ein
gekoppelter Druck-Agent nach dem Umzug ohne Neukopplung weiterarbeitet.

Ebenso gefahren: Werkbank-Stack hochgezogen, migriert und über dieses Werkzeug bespielt
(4 Personen, 121 Produkte).
