# Einspiel-Merkliste vor der VdK-Weihnachtsfeier (19.12.2026)

Stand 2026-12-16. Was vor dem Fest noch auf den Cluster muss oder dort zu tun ist.
Ablauf im Einzelnen: [ausrollen-2026-12-12.md](ausrollen-2026-12-12.md). Erledigtes abhaken.

## 0. Erst nachsehen, was drauf ist

- [ ] Auf jedem Knoten (a: `/opt/prosit`, b und c: `~/prosit`): `git log -1 --oneline`
  - `69129a3` oder neuer: Abschnitt 1 ist schon erledigt.
  - `4db58af`: Abschnitt 1 steht noch aus.
  - etwas dazwischen (z. B. `10ddf96` vom 12.12.): Dann fehlt mindestens `69129a3` mit den
    Fehlerbehebungen aus der Rollout-Prüfung. Bundle ab diesem Stand bauen.
- [ ] Server-Log des Leaders: Sind `0055_arbeitsbon_schliesst_ab.sql` und `0056_mix_nur_eine.sql`
  angewendet?

## 1. Einspielen: feature/cluster bis 69129a3

Das Bundle `4db58af..feature/cluster` bringt den ganzen Branch. Die sieben Commits vom 11.12.
darin (Kiosk-Kaltstart, softdog, Phantom-Maus, Bon-Uhrzeit, USB-Bondrucker, Windows-Station,
Ansicht der Ausgabestelle) sind inhaltlich schon auf den Knoten; nur die Historie wurde neu
aufgesetzt. Neu sind:

| Commit | Inhalt | Wirkt auf |
| --- | --- | --- |
| `792b30f` | Kiosk: Mauszeiger bei echter Maus | web |
| `e7e278b` | Geräteprofil: geänderte Ansicht gilt sofort | server, web |
| `fb80ac7` | Gedruckter Arbeitsbon gilt als erledigt, **Migration 0055** | server, web |
| `10ddf96` | Mixgetränk „nur eine Auswahl“, **Migration 0056** | server, web |
| `b7ab016` | Begriffe: Artikel, Zutat, Ausgabestelle (nur Texte) | server, web |
| `58f1e2a` | Demodaten Grill statt Pizza-Ofen | nur Demo |
| `69129a3` | Rollout-Prüfung: Deadlock Druckbestätigung/Storno, Mix-Storno, Auth, Migrations-Sperrzeit, Kiosk-Kaltstart | server, web |

Nicht einzeln einspielen: `69129a3` behebt Fehler in `fb80ac7` und `10ddf96`.

Dazu kommt die **Versionskennung v0.1.0** (Christoph: „am 19. soll es mit 0.1.0 losgehen“,
erst auf sein Kommando). Vorbereitet, noch nicht committet:
- `infra/knoten.sh`: Images und `/health` tragen `git describe --tags --always --dirty`
  statt des kurzen Hashes, also `prosit-server:v0.1.0`.
- `apps/server/src/index.ts`: Der Server schreibt beim Start „PROSIT v0.1.0 gestartet“ ins Log.

- [ ] Vorher: keine Sicherung und kein langer Bericht auf dem Leader
- [x] Letzten Rollout-Commit machen, **dann** den Tag setzen:
  `git tag -a v0.1.0 -m "Stand Weihnachtsfeier 19.12.2026"`. Nicht nach GitHub pushen ohne
  Rückfrage (Repo ist öffentlich).
- [x] Bundle mit Tag (2026-12-18, Basis `920c29c`): `git bundle create prosit-v0.1.0.bundle <basis>..feature/cluster v0.1.0`
- [x] Auf prosit-a und prosit-c (prosit-b war aus): `git fetch <bundle> feature/cluster 'refs/tags/v0.1.0:refs/tags/v0.1.0'`,
  `git checkout -B feature/cluster FETCH_HEAD` geht dann nicht mehr (zwei Refs geholt), deshalb
  `git checkout -B feature/cluster v0.1.0`. `git describe --tags --dirty` muss `v0.1.0` zeigen;
  steht `-dirty` dahinter, hat der Knoten lokale Änderungen (`git status` ansehen).
- [x] `knoten.sh build server web` auf prosit-a und prosit-c.
  **Nie ein nacktes `knoten.sh up -d`:** Auch Patroni hängt am Tag (`prosit-patroni:v0.1.0`),
  compose würde es neu bauen und Patroni neu starten. Immer nur `--no-deps server web`.
- [x] `patronictl list`: Leader war prosit-c
- [x] `knoten.sh up -d --no-deps server web` zuerst auf dem Leader, dann auf den beiden anderen
  (am 18.12. versehentlich umgekehrt: erst prosit-a, dann Leader prosit-c; ohne Folgen)
- [ ] Prüfen nach Abschnitt 4 der Ausroll-Anleitung, dazu 0056 im Log
  (0056 auf prosit-c angewendet ✔, Health über VIP ok ✔, Bestellen/Kassieren noch nicht)
- [x] prosit-b nachgezogen (18.12., v0.1.0, Health ok): Bundle, `checkout -B feature/cluster v0.1.0`,
  `build server web`, `up -d --no-deps server web`
- [x] Version: `knoten.sh ps` zeigt `prosit-server:v0.1.0` und `prosit-web:v0.1.0`,
  `/api/health` liefert `"gitSha": "v0.1.0"`, im Server-Log steht „PROSIT v0.1.0 gestartet“
  (prosit-a und prosit-c ✔; Handänderung `Caddyfile.ha` auf prosit-a liegt in `git stash`)
- [ ] Verwaltungsgeräte: PWA neu laden
- [ ] Erst danach die Schalter „Gedruckter Bon gilt als erledigt“ und „nur eine Auswahl“ setzen
- [ ] Bedienung und Ausgabe kurz auf die neuen Begriffe hinweisen
  (Station heißt jetzt Ausgabestelle, Produkt heißt Artikel, Komponente heißt Zutat)

## 2. Vor dem Fest, ohne Einspielen

- [ ] Testdaten aufräumen (Lasttest 11.12.: u. a. 4.748 offene Theke-Positionen),
  „Nächstes Fest vorbereiten“, VdK-Profil einspielen (16 Personen)
- [ ] Danach eine Sicherung ziehen
- [ ] `/etc/sudoers.d/90-einrichtung` auf allen drei Knoten entfernen
- [ ] Theke-Drucker 10.10.10.196: IP direkt eintragen oder DNS-Eintrag im OpenWrt, dann Testdruck
- [ ] Windows-Küchen-PC: `infra/windows/setup-station.ps1` noch einmal laufen lassen
- [ ] Kaltstart einmal durchspielen: alle Knoten und Kiosk-Geräte aus, wieder an. Kiosks landen
  ohne Eingriff in ihrer Ansicht.

## 2a. Übungsinstanz auf denselben Stand

Damit Sicherungen und das VdK-Profil zwischen Fest und Übung passen, und die Bedienung die neuen
Begriffe und Schalter vorher üben kann. Die Zugangssperre ist schon in master (`9321117`).

- [x] Skript auf den VPS: `scp infra/uebung-ausrollen.sh ubuntu@prosit-training.moehome.de:` (Schlüssel aus
  `Z:\DATEN\Projekte\BestellsystemPROSIT\OracleVPS\`)
- [x] Probelauf ohne Änderung: `NUR_PRUEFEN=1 sh ~/uebung-ausrollen.sh <ziel>`. Am 17.12. für
  `69129a3` geprüft: Quelle `~/prosit` (master) hat den Stand, `0056` wird ersetzt, 9 GB frei.
- [x] **2026-12-17 auf `69129a3` ausgerollt.** Sicherung `~/sicherungen/training-20261217-101848`,
  Server ohne Neustart-Schleife, Schema war schon aktuell (0056 lag von Hand vor), Zugang mit Link
  200, ohne 403. `/health` zeigt `gitSha: null`, weil die Übungs-Compose dem Server kein `GIT_SHA`
  mitgibt.
- [ ] Mit `v0.1.0` noch einmal: `sh ~/uebung-ausrollen.sh <ziel>`. Ziel ist der Stand der Festserver: `69129a3`, oder
  `v0.1.0`, sobald es den Tag gibt. Der Tag kommt nur über ein Bundle auf den VPS
  (`sh ~/uebung-ausrollen.sh v0.1.0 ~/prosit-v0.1.0.bundle`), solange er nicht gepusht ist.
  Sichert vorher Datenbank und die Handänderungen (gleich `10ddf96`, am 17.12. verglichen) nach
  `~/sicherungen/`, startet nur die Übungsinstanz neu.
- [ ] Übungs-Link öffnen, kurz bestellen und kassieren, Schalter „nur eine Auswahl“ ansehen.

## 3. Entscheidung offen

- [x] **VIP-Wächter (Befund B1)**: am 18.12. eingespielt und getestet (siehe unten). Ursprünglich: einspielen und testen bis spätestens 18.12., oder bis nach dem
  Fest liegen lassen. Liegt er nicht drauf: am Festtag kein geplanter Switchover; hängt ein Handy
  nach einem Leaderwechsel, WLAN aus und wieder an. Testablauf und Rückweg siehe unten.
- [ ] **Buchstaben-Suche ohne Umlaut-Tasten** (`e1cbc4f` auf `feature/verwaltung-mobil`): nur
  diesen Commit herüberholen, oder mit zerfallender Tastatur ins Fest gehen.
- [ ] **Speisekarte am Handy**: Falls Bestand oder Preise vor Ort am Handy geändert werden sollen,
  Übergangslösung nur mit CSS (siehe [konzept-verwaltung-mobil.md](konzept-verwaltung-mobil.md)).

### VIP-Wächter: Test und Rückweg

Übung lokal (2026-12-17): normale Wechsel, Neustarts, Reboot, alter Leader kommt zurück (Z3) und
kurzer Aussetzer (Z4) bestanden. Der alte Knoten antwortet nach dem Anstecken nie. Offen sind
vereinzelte 2-s-Zeitüberschreitungen nach Z3 (3 von 7 Läufen mit Wächter, 0 von 3 ohne). Die
Mitschrift zeigt ein voll ausgelastetes Notebook und eine unsaubere Nachstellung, keinen Bezug zum
Wächter; ausschließen lässt es sich nur am Cluster. Siehe Befund B1 in `docs/lasttest/plan-2026-12-cluster.md`.

**Stand 18.12.2026: Wächter auf allen drei Knoten eingebaut und am Cluster getestet.** Ohne
Wächter hing ein gesperrtes Handy nach dem Umschalten über 7 Minuten am alten Leader (B1 nachgestellt);
mit Wächter 12 von 12 Zufallsläufen bestanden. Einzelheiten im Ergebnis-Abschnitt von
[plan-2026-12-cluster-termin.md](lasttest/plan-2026-12-cluster-termin.md). Schritte 1–4 sind erledigt.

1. Vorher auf jedem Knoten das alte Image sichern, denn der Neubau überschreibt den Namen:
   `docker tag prosit-vip-manager:5.1.0 prosit-vip-manager:vor-waechter`
2. `Dockerfile.vip` und `vip-waechter.sh` committen, per Bundle verteilen, `knoten.sh build vip`.
3. vip-Dienst neu starten: beide Nicht-Leader zuerst, Leader zuletzt. Im Log je Knoten
   „Regel aktiv (iptables-…)“. Erscheint „WARNUNG: Regel konnte nicht gesetzt werden“, wirkt nur der
   Rundruf.
4. Test mit den Handys: Ablauf, Vorher-Messung mit altem Image, L5 und Protokoll in
   [plan-2026-12-cluster-termin.md](lasttest/plan-2026-12-cluster-termin.md).
5. Rückweg: `docker tag prosit-vip-manager:vor-waechter prosit-vip-manager:5.1.0`, vip-Dienst neu
   starten. Die Kette `PROSIT-VIP` bleibt bis zum Reboot im iptables stehen; sie schadet nicht,
   lässt sich aber mit `iptables -D FORWARD -i <IF> -d 10.10.10.10/32 -j PROSIT-VIP` entfernen.
