# Testvormittag am Festtag, 19.12.2026, 8–12 Uhr

Ziel: die Lasttests, die auf dem Cluster mit v0.1.0 noch fehlen, automatisch fahren, und bis
12 Uhr ein sauberes, unberührtes Cluster haben. Skript: [`infra/festtag-tests.sh`](../../infra/festtag-tests.sh).

## Was Christoph um 8 Uhr macht

1. Notebook unten anstecken: WLAN „PROSIT“ oder besser LAN, Netzteil dran.
2. Zwei Handys per USB (Datenkabel), USB-Debugging an, „Immer erlauben“ bestätigt, WLAN
   „PROSIT“, Chrome einmal geöffnet.
3. In der Verwaltung eine Person „Testleitung“ mit Verwaltungsrecht (nicht „Lasttest“, so heißen die Personen des Generators) und eigener PIN anlegen.
4. Die PIN selbst als Umgebungsvariable `LAST_ADMIN_PIN` setzen (nicht in den Chat schreiben),
   z. B. in PowerShell `[Environment]::SetEnvironmentVariable('LAST_ADMIN_PIN','…','User')`,
   danach Claude neu starten oder Bescheid geben.
5. Claude Bescheid geben: „steht“.

## Ablauf

| Uhrzeit (ca.) | Schritt |
| --- | --- |
| 8:00–8:20 | Vorprüfung (`TROCKEN=1`): Cluster gesund, Stand v0.1.0, sudo, Handys, PIN, Probe-Sicherung |
| 8:20 | Sicherung der Datenbank auf dem Leader (`~/sicherungen/vor-festtagtest-*.sql.gz`); ohne Sicherung kein Lauf |
| 8:25–8:45 | **L2** Spitze 15 min, Minute 7 Switchover |
| 8:45–9:10 | **L6** Kaltstart: alle drei Knoten gleichzeitig neu starten, unter Last |
| 9:10–9:40 | **L2a** Spitze 25 min mit Funklöchern, Server-Absturz, vip-Neustart, Switchover |
| 9:40–10:00 | **L5** Leader 2 min vom Netz (per `ip link`, Rückkehr über Zeitgeber auf dem Knoten) |
| 10:00–10:25 | **L1** Grundlast 20 min ohne Störung |
| auf Ansage | Kein fester Schluss. Sagt Christoph „Ende“, wird der laufende Lauf sauber beendet und kein weiterer gestartet; danach Handys zurücksetzen, Zustand prüfen, Bericht |
| danach, ca. 30 min | **Christoph:** Verwaltung → Sicherung → „Nächstes Fest vorbereiten“, dann VdK-Profil einspielen |
| danach | Claude prüft: keine Testbestellungen, Personen und Bestand aus dem Profil, alle Knoten synchron |
| danach | Claude entfernt (nach Rückfrage) `/etc/sudoers.d/90-einrichtung` auf allen drei Knoten (wird für L5/L6 noch gebraucht) |
| danach | Niemand fasst das Cluster mehr an. |

## Schutzregeln im Skript

- Vor jedem Lauf muss der Cluster gesund sein, sonst Schluss.
- Kein fester Schluss; Ende auf Ansage. Für Aufräumen und Prüfen ab der Ansage etwa 45 min einplanen, damit um 12 Uhr alles steht.
- Patroni wird nie abgeschossen, keine Neubauten, kein `knoten.sh up -d`.
- Virtuelle Drucker aus: Die echte Druckerzuordnung (Theke 10.10.10.196) bleibt unberührt.
- Bei L5 setzt der Knoten zwei Zeitgeber (2 und 5 min), die das Netz wieder einschalten, bevor
  er sich vom Netz nimmt.

## Nicht abgedeckt

- L4 Strom weg (braucht eine Hand am Stecker), Kiosk-Geräte beim Kaltstart (nur die Knoten
  starten neu), L7 Langlauf 6 h.
