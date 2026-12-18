# Lasttest Dezember 2026: neue Hardware, Handys dabei

**Stand:** 2026-12-11. Plan für die erste Runde auf den neuen Geräten. Grundlage sind
`docs/konzept-cluster.md`, Abschnitt 9 (Szenarien L1–L7, Zielwerte), und
`apps/server/load/README.md` (Generator).

## 1. Was gerade steht

| Gerät | Adresse | Hardware | Was läuft |
| --- | --- | --- | --- |
| prosit-a | 10.10.10.11, VIP 10.10.10.10 | i5-7300U, 4 Threads, 16 GB, SSD 240 GB | HA-Stack alter Bauart: Knoten A **und** B auf diesem einen Rechner, Replikation A → B asynchron, VIP fest per netplan (kein keepalived), Zertifikat für prosit1.moehome.de |
| prosit-b | 10.10.10.170 | i5-7300U, 4 Threads, 16 GB, SSD 120 GB | Ubuntu und Docker, noch kein Stack |
| Reservegerät | – | – | noch nicht eingerichtet |

Der Cluster aus dem Konzept (Patroni, etcd, vip-manager, synchrone Replikation) ist noch nicht
gebaut; das ist Schritt 3 und 4 in `konzept-cluster.md`, Abschnitt 10. Daraus folgt:

- **Jetzt messbar:** L1, L2, L3 auf der neuen Hardware, mit dem Replikat auf demselben Rechner.
  Das ist strenger als später, weil B dem Primary CPU und Platte wegnimmt. Dazu die Ausfälle
  innerhalb des Rechners (Server weg, Datenbank weg) und echte Funklöcher auf den Handys.
- **Noch nicht messbar:** L4 bis L6, also ein automatischer Wechsel auf einen anderen Rechner.
  Den gibt es erst mit Patroni. Ein Handwechsel per `ha-failover.sh` brächte nichts, weil die VIP
  fest auf prosit-a liegt und B nur unter Port 8452 erreichbar ist.

## 2. Werkzeuge

| Werkzeug | Wo | Wofür |
| --- | --- | --- |
| Lastgenerator `apps/server/load` | Notebook | 30 virtuelle Bedienungen und die Stationen, Abgleich am Ende |
| Handys `apps/web/stress/android.ts` | Notebook, Handys per USB | echte App im echten Chrome über das echte WLAN, Funkloch per adb |
| Mitschreiben `infra/lasttest-mitschreiben.sh` | jeder Knoten | CPU und Speicher je Container, vmstat, Verbindungen, Sperren, Deadlocks, Replikations-Rückstand, Rollenwechsel |

### Warum die Handys taugen, und wofür nicht

Zwei Handys erzeugen keine nennenswerte Last; das macht der Generator. Sie zeigen, was der
Generator nicht kann:

- **Die App selbst unter Last.** Der Generator spricht nur die API. Die Handys laufen durch Service
  Worker, Outbox, Live-Kanal und das Neuzeichnen der Oberfläche auf einem schwachen Gerät
  (Samsung A5 von 2016, Android 7). Gemessen wird, was die Bedienung spürt: Tischliste bis
  sichtbar, Tisch bis Speisekarte, Senden bis der Bon zu ist, Kassieren bis bestätigt.
- **Das echte WLAN.** Alle Geräte des Generators teilen sich die Funkkarte des Notebooks. Die
  Handys haben je ihre eigene, mit eigener Signalstärke (steht im Bericht).
- **Funkverlust.** Wo es geht, trennt `svc wifi disable` per adb das Handy wirklich vom Access
  Point; Playwright hängt am USB-Kabel und steuert weiter. Ein Wecker auf dem Handy schaltet das
  WLAN auch dann wieder ein, wenn das Skript abbricht. Wo `svc` nicht greift (Samsung A5 mit
  Android 7: das System beendet `svc` aus der adb-Shell) oder das Handy per WLAN an adb hängt,
  schaltet das Skript Chrome selbst offline. Die App sieht dann `offline`, jede Anfrage scheitert,
  auch über den Service Worker; Outbox und Wiederverbinden werden genauso gefordert. Nur das neue
  Einbuchen am Access Point fehlt dann. Im Verlauf steht je Funkloch „echt“ oder „nur im
  Browser“. Ein echter Funkverlust für alle geht weiter über den Stecker des Access Points.
- **Messmodus.** Die Handys öffnen die App mit `?messen=1` und melden ihre Antwortzeiten an den
  Server. Die Steuerseite des Generators zeigt sie unter „Echte Geräte“, der Generator-Bericht
  übernimmt sie.

### Handys vorbereiten

Einmal je Handy:

1. Entwickleroptionen an (Einstellungen → Telefoninfo → Softwareinformationen → siebenmal auf
   „Buildnummer“), darin **USB-Debugging** an.
2. Per USB ans Notebook. Auf dem Handy die Frage „USB-Debugging zulassen?“ mit „Immer von diesem
   Computer zulassen“ bestätigen.
3. Im WLAN PROSIT, Bildschirmsperre ohne PIN (oder vor dem Start entsperren), Chrome installiert.
4. Prüfen: `adb devices` zeigt das Handy als `device`.

**Ohne Kabel (WLAN-Debugging, ab Android 11):** In den Entwickleroptionen „Kabelloses Debugging“
an, darin „Gerät mit Kopplungscode koppeln“. Auf dem Notebook mit Adresse, Port und Code von
dort koppeln und danach mit der Adresse verbinden, die oben unter „Kabelloses Debugging“ steht:

```powershell
adb pair 10.10.10.236:37123 123456
```

```powershell
adb connect 10.10.10.236:41234
```

Ports und Code sind Beispiele; das Handy zeigt die echten. Die Steuerung läuft dann selbst über
das WLAN des Festes (wenig Verkehr, keine Bildschirmfotos). Ein echtes Funkloch geht so nicht,
weil adb mit abrisse; das Skript nimmt dann das Funkloch im Browser.

Das Skript braucht **keinen** Schalter in `chrome://flags` und installiert nichts auf dem Handy.
Es öffnet die App per adb in Chrome und übernimmt den Tab über den DevTools-Socket, so wie
`chrome://inspect`. Es legt je Handy eine Bedienung „Handy 1“, „Handy 2“ an und meldet sich
damit an. Während des Laufs bleibt der Bildschirm an, solange das Kabel steckt; am Ende wird das
WLAN in jedem Fall wieder eingeschaltet.

Geprüft am 2026-12-11 mit einem Samsung SM-A510F (Android 7.0, Chrome 119) gegen prosit-a:
Verbindung, Anmeldeseite in 2 s, Auswahl von Person und Ansicht, Funkloch im Browser. `svc wifi`
greift auf diesem Handy nicht. Außerdem mit einem OnePlus 7 (GM1903, Android 12, Chrome 152):
Anmeldeseite in 4,7 s, echtes Funkloch per `svc wifi` (nach 3 s kein Netz, jede Anfrage scheitert,
4 s nach dem Einschalten wieder 200). Ein ganzer Lauf mit Bestellen und Kassieren steht noch aus.

**Mobile Daten aus,** am einfachsten Flugmodus mit WLAN an. Sonst weicht ein Handy beim Funkloch
auf das Mobilnetz aus, und was dort ankommt, hängt davon ab, wohin die Adresse von außen zeigt.

## 3. Aufbau

- **Notebook mit Generator und Handys** möglichst per Kabel am Switch des Festnetzes. Im WLAN misst
  der Generator das WLAN des Notebooks mit (Lauf 2 im Oktober: sechs Minuten ohne Netz durch den
  Treiber). Die Handys sind ohnehin im WLAN.
- **Handys** im Zelt verteilt, eins weiter weg vom Access Point. Sie hängen am USB-Kabel; mit einem
  aktiven USB-Hub oder einer langen Leitung geht auch das.
- **prosit-a** mit Bildschirm, für L3 läuft dort die Stationsansicht im Browser.

## 4. Vor jedem Lauf

1. **Sicherung ziehen** (Verwaltung → Sicherung). Der Lauf schreibt echte Bestellungen, Zahlungen
   und Personen in die Datenbank.
2. **Verwaltungsperson ohne PIN** vorhanden, sonst `--admin NAME` und `LAST_ADMIN_PIN` für
   Generator und Handy-Skript.
3. **Mitschreib-Skript auf die Knoten.** Solange `feature/cluster` nicht gepusht ist, per scp:

   ```powershell
   scp infra/lasttest-mitschreiben.sh prosit@10.10.10.11:/tmp/
   ```

4. **Uhr:** `timedatectl` auf prosit-a muss „System clock synchronized: yes“ zeigen.

## 5. Läufe dieser Runde

Je Lauf drei Fenster auf dem Notebook. Die Notiz kommt in den Bericht.

**Fenster 1, Mitschreiben auf prosit-a** (Strg+C am Ende des Laufs):

```powershell
ssh -t prosit@10.10.10.11 "sudo sh /tmp/lasttest-mitschreiben.sh L1"
```

**Fenster 2, Generator** (aus `apps/server`):

```powershell
npm run lasttest -- --api https://prosit1.moehome.de/api --ja-testdaten --bedienungen 30 --profil normal --dauer 60 --notiz "L1 Grundlast, prosit-a mit A+B, 2 Handys"
```

**Fenster 3, Handys** (aus `apps/web`):

```powershell
npm run stress:android -- --url https://prosit1.moehome.de --ja-testdaten --dauer 60 --notiz "L1"
```

Die Steuerseite des Generators steht unter der Adresse, die Fenster 2 nennt (Port 4488).

| Lauf | Dauer | Generator | Handys | Ausfälle |
| --- | --- | --- | --- | --- |
| **L1** Grundlast | 60 min | `--profil normal` (~22 Bestellungen/min) | `--pause 20` | keine |
| **L2** Spitze | 15 min | `--profil spitze` (~110/min) | `--pause 10` | keine |
| **L3** Spitze mit Kiosk | 15 min | wie L2 | wie L2 | keine; auf prosit-a zeigt der Browser die Stationsansicht „Alle Stationen“ |
| **L2a** Spitze mit Ausfällen | 25 min | wie L2 | `--pause 10 --wlan-loch 4 --wlan-loch-sek 30` | siehe unten |
| **L8** Grenze | bis rot | `--profil ueberlast`, dann Bedienungen hochziehen | `--pause 10` | keine |

**Ausfälle in L2a**, von Hand auf prosit-a (zweites ssh-Fenster), Minuten ab Start:

| Minute | Was | Befehl |
| --- | --- | --- |
| 5 | Funkloch alle Handys 30 s | im Handy-Fenster `w 30` |
| 8 | Server A hart weg, nach 20 s wieder da | `sudo docker kill infra-server-a-1; sleep 20; sudo docker start infra-server-a-1` |
| 13 | Datenbank A hart weg, nach 20 s wieder da | `sudo docker kill infra-postgres-a-1; sleep 20; sudo docker start infra-postgres-a-1` |
| 18 | Access Point 30 s aus (Stecker) | – |

Erwartet: Bestellen läuft über die Outboxen weiter, Kassieren scheitert während der Ausfälle
sichtbar und geht danach wieder. B bleibt Replikat und verbindet sich nach dem Neustart von A
von selbst wieder (`repl.csv`, `rolle.log`). Der Abgleich am Ende ist sauber.

Für die Minuten mit Ausfällen feiner mitschreiben:

```powershell
ssh -t prosit@10.10.10.11 "sudo INTERVALL=2 sh /tmp/lasttest-mitschreiben.sh L2a"
```

## 6. Was gemessen und verglichen wird

Zielwerte aus `konzept-cluster.md`, Abschnitt 9. Die Spalte „Quelle“ sagt, wo die Zahl steht.

| Messgröße | Ziel | Quelle |
| --- | --- | --- |
| Bestellung senden, Antwort des Servers (p95 / p99) | < 300 ms / < 1 s | Generator-Bericht, `POST /orders` |
| Bestellung erscheint an der Station (p95) | < 2 s | Generator-Bericht |
| Senden bis Bon zu, Kassieren bis bestätigt, auf dem Handy (p95) | Senden < 1 s, Kassieren < 2 s (Vorschlag) | Handy-Bericht |
| Verlorene oder doppelte Bestellungen und Zahlungen | 0 | Abgleich im Generator-Bericht |
| Replikations-Rückstand unter Last | < 1 s | `repl.csv`, `zusammenfassung.txt` |
| Deadlocks, wartende Sperren | 0 Deadlocks | `db.csv`, `zusammenfassung.txt` |
| CPU Postgres und Node in L2 | Reserve für L3 | `docker.csv` |
| Kiosk-Ansicht auf prosit-a unter L3 | ohne sichtbares Ruckeln | Augenschein |
| Erholung nach Server- bzw. Datenbankausfall | Kassieren geht nach < 30 s wieder | Handy-Verlauf, Generator-Verlauf |

## 7. Nach jedem Lauf

1. Ordner vom Knoten holen:

   ```powershell
   scp -r "prosit@10.10.10.11:/tmp/lasttest-prosit-a-*" apps/server/load/ergebnisse/
   ```

2. Generator-Bericht `apps/server/load/ergebnisse/lasttest-*.md` und Handy-Bericht
   `apps/server/load/ergebnisse/handys-*.md` mit der `zusammenfassung.txt` des Knotens zu einem
   Protokoll nach `docs/lasttest/2026-12-<Tag>-<Lauf>.md` zusammenführen: Hardware,
   Softwarestand, Einstellungen, Messwerte, Auffälligkeiten.
3. Vor dem nächsten Lauf die Datenbank auf denselben Stand bringen (Sicherung einspielen), damit
   die Läufe vergleichbar bleiben.

## 8. Nächste Runde, mit dem Cluster

Sobald Patroni, etcd und vip-manager auf prosit-a, prosit-b und dem Reservegerät laufen:
L4 (Primary vom Strom), L5 (Primary vom Switch, nach 2 min zurück), L6 (alle aus und wieder an),
L7 (6 h Langlauf). Das Mitschreib-Skript läuft dann auf allen drei Knoten; es findet die
Postgres-Container selbst und schreibt jeden Rollenwechsel mit Uhrzeit nach `rolle.log`. Die
Handys zeigen, wie lange die echte App nach dem Wechsel der VIP braucht, bis Kassieren wieder
geht. Dazu kommt die etcd-Kennzahl `wal_fsync_duration_seconds` für die Platten.

## 9. Befunde

### B1: Nach einem Leaderwechsel bleibt ein Handy am alten Knoten hängen (2026-12-11)

**Gesehen:** Nach dem geplanten Switchover von prosit-c auf prosit-a (00:57) zeigte das Galaxy A5
dauerhaft „Dieser Server kann gerade nichts speichern“. Bestellungen blieben in der Outbox,
Kassieren ging nicht. Das OnePlus lief normal weiter.

**Ursache:** vip-manager auf prosit-c hat die VIP richtig abgegeben, prosit-a hat sie übernommen und
per arping angemeldet. Das Galaxy hat in seiner ARP-Tabelle aber weiter 10.10.10.10 → MAC von
prosit-c (`08:ed:02:20:0a:fc`, Zustand REACHABLE). `/api/health` aus dem Chrome des Galaxy antwortet
mit der Startzeit des Servers auf prosit-c und `lage: schreibgeschuetzt`. Neue Verbindungen
(`ping 10.10.10.10`) kommen dagegen nicht durch. Vermutung: Die schon bestehenden TCP-Verbindungen
des Handys laufen über den Verbindungs-Eintrag (conntrack, Docker-DNAT) weiter in den Caddy auf
prosit-c. Weil sie weiter Antworten bekommen, hält das Handy den ARP-Eintrag für gültig und
übernimmt die neue Zuordnung nie; Android verwirft unaufgeforderte ARP-Antworten (arping) oft.
Das OnePlus hatte kurz vorher ein Funkloch, dabei wurde seine ARP-Tabelle geleert.

**Bedeutung:** Fällt der alte Leader wirklich aus (Strom weg, L4), reißen die Verbindungen ab und
das Problem tritt nicht auf. Es trifft den geplanten Wechsel und jeden Fall, in dem der alte Leader
weiterläuft (L5: Kabel wieder angesteckt, Netz geteilt). Dann hängen Geräte an einem
schreibgeschützten Knoten fest, bis ihr WLAN neu verbindet.

**Abhilfe im Moment:** WLAN am betroffenen Gerät aus- und wieder einschalten.

**Behebung (lokal nachgewiesen, auf den Knoten noch offen):** vip-manager 5.1.0 hat keine Hooks für
Auf/Ab. Das vip-Image startet ihn deshalb über `infra/cluster/vip-waechter.sh`, das die Adresse
beobachtet:

- *A, alter Knoten:* Verschwindet die VIP, löscht er alle conntrack-Einträge zur VIP. Eine Kette
  `PROSIT-VIP` in FORWARD lehnt Pakete vom LAN an die VIP mit TCP-Reset ab. Beim Leader trifft sie
  nie, weil die VIP dort lokal ist bzw. per DNAT umgeschrieben wird.
- *C, neuer Leader:* Bekommt er die VIP, schickt er mit `arp-scan` an jede Adresse im Netz eine
  ARP-Anfrage mit der VIP als Absender, in drei Runden (0, 2, 5 s). Sie ist an die Adresse des
  Geräts gerichtet, kommt durch Androids Filter, und das Gerät übernimmt die neue MAC.
- Beim Stoppen des Containers (vip-manager entfernt die VIP dann selbst) bleiben die Verbindungen
  stehen. Die Regel wird bei jedem Containerstart neu gesetzt und übersteht so einen Neustart.

**Nachweis:** `infra/vip-drill.sh` mit `infra/docker-compose.vip-uebung.yml`. Zwei Knoten als eigene
Docker 29 mit DNAT auf 443 und FORWARD-Policy DROP wie auf den Knoten. Dazu ein Gerät mit offener
Keep-alive-Verbindung, das ARP wie Android filtert (nur Anfragen an die eigene Adresse). Der
Wechsel geschieht über den Leader-Schlüssel in etcd. Zeiten ab dem Setzen des Schlüssels (2026-12-11):

| Image | Wechsel | Gerät beim neuen Leader | conntrack zur VIP auf altem Knoten |
|---|---|---|---|
| vorher | 6 | nie (> 60–90 s, offene Verbindung bleibt am alten Server) | 17–21 |
| vorher, Gerät ohne ARP-Filter (Kontrolle) | 2 | 1,6–2,2 s | 20–58 |
| nur A | 4 | 27–44 s (Ablauf des ARP-Eintrags) | 0 |
| A + C | 8 | 0,9–3,4 s, ab Setzen der VIP 0,7–2,7 s | 0 |

Die Kontrolle zeigt: Ohne den ARP-Filter von Android reicht schon die bisherige Anmeldung. Daher
lief das OnePlus weiter und das Galaxy nicht. Zusatzprüfungen mit A + C: Neustart des vip-Containers
auf dem Leader ohne Fehler auf der offenen Verbindung. Nach einem Neustart des anderen Knotens wie
bei einem Reboot sind vip, Webserver und Regel von selbst wieder da, und der Wechsel dorthin dauert 1,4 s.

**Noch offen:** Image auf prosit-a/-b/-c bauen und den vip-Dienst neu starten (Nicht-Leader zuerst,
Leader zuletzt). Danach Switchover mit beiden Handys, dabei `conntrack -L -d 10.10.10.10` auf
dem alten Knoten und `/api/health` am Galaxy. Danach L5 wiederholen.

**Ergänzung 2026-12-17: alter Leader kommt zurück (Z3) und kurzer Aussetzer (Z4).** Die
VIP-Übung kann beides jetzt nachstellen (`Z3=1`, `Z4=1` in `infra/vip-drill.sh`). Getrennt wird mit
`ip link set eth0 down` wie ein gezogenes Kabel; das Gerät fragt gleich nach dem Anstecken
mehrmals neu nach der MAC der VIP (schlimmster Fall).

- vip-manager 5.1.0 gibt die VIP von selbst ab, wenn er etcd nicht mehr erreicht (4 bis 11 s
  nach dem Trennen). Nach dem Anstecken lag die VIP in keinem von 8 Läufen auf dem alten Knoten,
  das Gerät bekam nie eine Antwort von ihm, im ARP-Mitschnitt antwortet nur der neue Leader.
  Zwei Knoten mit derselben VIP gibt es in diesem Fall also nicht, mit und ohne Wächter.
- Nach langer Trennung liest vip-manager auf dem zurückgekehrten Knoten etcd erst nach 6 s bis
  2,5 min wieder (Wiederverbindung mit wachsendem Abstand). Schadet nur, wenn in dieser Zeit auch
  der neue Leader ausfällt und Patroni den Zurückgekehrten wählt.
- Z4 (Leader 3 s vom Netz, Schlüssel bleibt): VIP 2 bis 3 s nach dem Anstecken wieder da,
  Störungen nur in diesem Fenster, mit und ohne Wächter gleich.
- Offen: In 2 von 4 Z3-Läufen mit Wächter gab es nach dem Anstecken vereinzelte
  Zeitüberschreitungen (je 2 s, 2 bis 3 Stück, 40 bis 120 s danach) am richtigen Leader, ohne
  Wächter in 0 von 3. Es waren Zeitüberschreitungen, keine Resets; die Ablehnungsregel des
  Wächters erzeugte Resets, und Verbindungen löscht er nur auf dem Knoten, der die VIP verliert.
  Einen Weg, wie der Wächter das verursacht, habe ich nicht gefunden; die Stichprobe ist zu klein,
  um es auszuschließen. Am Cluster mit `npm run stress:vip` (L5) beobachten.
- Nachmessung mit Mitschrift (2026-12-17, drei Z3-Läufe mit Wächter): Das Notebook lief fast die
  ganze Zeit bei 100 % CPU (Mittel 84 bis 87 %; neben der Übung liefen weitere Docker-Stacks und die
  Mitschrift selbst). Nach dem Anstecken waren die Antworten in **allen** drei Läufen langsam
  (1,2 bis 1,6 s statt deutlich unter 0,5 s), auch in den beiden bestandenen; im dritten lagen
  einige über der 2-s-Grenze. Es ist also dieselbe Verlangsamung, nur unterschiedlich stark.
  In dieser Zeit war der „angesteckte“ Knoten in der Übung selbst noch gar nicht erreichbar: etcd
  fragte 2,5 min lang vergeblich per ARP nach seiner Adresse. Das ist eine Eigenheit der
  Nachstellung (Schnittstelle in docker:dind aus und wieder an), kein Verhalten echter Knoten.
  Ergebnis: Die Aussetzer gehen mit hoher Last und der unsauberen Nachstellung einher; einen Bezug
  zum Wächter zeigt die Mitschrift nicht. Feiner lässt es sich auf diesem Notebook nicht messen,
  die Prüfung gehört an den Cluster (L5 mit `npm run stress:vip`).
