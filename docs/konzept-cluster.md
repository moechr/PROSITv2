# Konzept: Stationen als Server-Knoten

**Stand:** Entwurf vom 2026-10-29. Umsetzung läuft seit 2026-12-10, Schritte 2 bis 4 erledigt, siehe Abschnitt 10. Wird es umgesetzt, ersetzt es das
Aktiv/Passiv-Paar aus `architecture.md`, Ebene 10 (keepalived + eigene Failover-Skripte).

**Anlass:** Es ist inzwischen genug Hardware da, dass jede Station zugleich Server sein kann. Damit
fällt die Einschränkung weg, wegen der Ebene 10 bewusst bei zwei Knoten geblieben ist.

## 1. Ziel und Nicht-Ziel

Was zwei Knoten grundsätzlich nicht können (alles in Ebene 10 beschrieben, teils real aufgelaufen):

- **Split-Brain sicher ausschließen.** Bei zwei Knoten kann keiner unterscheiden zwischen „der andere
  ist tot" und „ich sehe ihn gerade nicht". Router-Ping, Selbstprüfung beim Wiedereinstieg und
  Anlaufsperre decken den häufigen Fall ab. Offen bleibt der Fall, dass beide den Router sehen, aber
  einander nicht.
- **Reserve nach dem Failover.** Nach einem Ausfall läuft der Verbund ohne Netz, bis jemand
  `ha-rebuild-standby.sh` ausführt.
- **Wiederaufbau ohne Handgriff.** Der abgelöste Primary muss von Hand zum Standby gemacht werden.

**Ziel:** Mit mindestens drei Knoten entscheidet eine **Mehrheit**, wer Primary ist. Ein abgeschnittener
Knoten erkennt, dass er in der Minderheit ist, und hört auf zu schreiben. Ein ausgefallener Knoten
kommt nach der Rückkehr von selbst als Replikat wieder dazu. Für die Geräte ändert sich nichts: Sie
sprechen weiterhin eine einzige Adresse an.

**Nicht-Ziel: mehrere Schreiber.** Es bleibt bei genau einem Primary. Darauf baut der Code an
mehreren Stellen: Der SSE-Bus liegt im Prozess (`events/bus.ts`), Zahlungen sperren über
Advisory-Locks, der Bestand zählt in einer einzigen Datenbank herunter. Die Last eines Vereinsfests
(Annahme in `events/bus.ts`: 20–30 Bestellungen pro Minute, rund 20 Geräte) trägt ein einzelner
Primary bei weitem. Ob das auch für eine Station gilt, die nebenher den Kiosk-Browser betreibt, klärt
der Lasttest (Abschnitt 9).

## 2. Rollen

Alle Stationen werden **gleich installiert**. Welche Rolle eine spielt, ist nur Konfiguration. So
lässt sich eine ausgefallene Station durch jede andere ersetzen.

| Rolle | Anzahl | Was läuft | Geeignet sind |
| --- | --- | --- | --- |
| **Kandidat** | 3 | etcd, Postgres mit Patroni, Server, Web, Caddy, vip-manager, chrony; dazu die Stationsansicht | Stationen mit Kabel, SSD und USV, an denen wenig hantiert wird (nicht die Schank) |
| **Replikat** | 0–2 | Postgres mit Patroni als Replikat (`nofailover: true`), chrony; dazu die Stationsansicht | Weitere Stationen mit Kabel, als zusätzliche Datenkopie |
| **Nur Station** | Rest | Kiosk-Browser wie heute | Alles andere, auch Stationen im WLAN |

**Warum genau drei Kandidaten:** etcd braucht eine ungerade Zahl an Mitgliedern. Drei vertragen den
Ausfall von einem, fünf den von zweien. Mehr Mitglieder machen die Wahl nicht sicherer, nur langsamer.
Fünf lohnen sich erst, wenn Stationen erfahrungsgemäß häufiger ausfallen.

**Warum nicht jede Station die volle Server-Rolle:** Ab drei Kandidaten bringt jeder weitere kaum
Ausfallsicherheit, kostet aber auf jedem Rechner Speicher und Rechenzeit neben dem Kiosk-Browser. Er
kostet auch einen weiteren Replikationsstrom am Primary. Zugriffe gehen ohnehin alle über den Primary,
weitere Replikate entlasten ihn also nicht. Ein Replikat ist nur als **zusätzliche Datenkopie** sinnvoll
und um die Sicherung vom Primary fernzuhalten.

## 3. Bausteine

| Baustein | Aufgabe | Ersetzt |
| --- | --- | --- |
| **Patroni** | Verwaltet Postgres auf jedem Knoten: Replikation, Beförderung, Rückstufung, Wiederaufbau per `pg_rewind` | `primary-init.sh`, `standby-entrypoint.sh`, `role-entrypoint.sh`, `ha-failover.sh`, `ha-rebuild-standby.sh` |
| **etcd** (3 Mitglieder) | Hält die Leader-Sperre mit Ablaufzeit. Wer sie hat, ist Primary. | Die VRRP-Wahl als Entscheider |
| **vip-manager** | Setzt die virtuelle IP auf den Rechner, der laut etcd die Leader-Sperre hält | keepalived, `vrrp-check.sh`, `vrrp-notify.sh`, `ha-vrrp-setup.sh` |
| **Watchdog** (Linux `softdog`) | Startet einen hängenden Primary neu, bevor seine Sperre abläuft | Nichts; bisher gab es dafür keinen Schutz |

**vip-manager statt keepalived:** Am 2026-09-05 hielt ein Knoten die VIP, während seine Datenbank noch
Standby war. Die Schreibschutz-Aufsicht in `vrrp-check.sh` ist die Reparatur dafür. Bei vip-manager
kann das nicht entstehen, weil die VIP genau dem Leader-Schlüssel folgt und es keine zweite Wahl gibt.
keepalived mit einer Prüfung gegen Patronis `GET /primary` ginge auch, hätte aber wieder zwei Entscheider.

**Patroni-Einstellungen, die zählen:**

```yaml
bootstrap:
  dcs:
    ttl: 20                 # Leader-Sperre läuft nach 20 s ab (Vorgabe 30)
    loop_wait: 3            # beide klein, damit der Leader bei Netzverlust vor dem Watchdog abgibt
    retry_timeout: 3
    synchronous_mode: true  # mindestens ein Replikat bestätigt jeden Commit
    synchronous_mode_strict: false  # ohne Replikat allein weiterschreiben statt stehen
    failsafe_mode: true     # bei etcd-Ausfall Primary bleiben, solange alle Mitglieder erreichbar sind
    postgresql:
      use_pg_rewind: true
      parameters:
        wal_log_hints: on   # Voraussetzung für pg_rewind
        wal_sender_timeout: 6s  # Leader ohne Netz beendet sich, bevor der Watchdog greift
watchdog:
  mode: automatic
```

**Synchrone Replikation** ist die wichtigste Änderung gegenüber heute. Heute repliziert Postgres
asynchron. Stirbt der Primary, kurz nachdem er eine Bestellung bestätigt hat, kann sie auf dem Standby
fehlen. Die Outbox hilft dann nicht mehr, weil das Gerät die Bestellung nach der Bestätigung verwirft.
Mit `synchronous_mode` gilt ein Commit erst, wenn ein Replikat ihn hat. Der Preis ist eine
Netzwerk-Rundreise pro Commit, im kabelgebundenen LAN unter einer Millisekunde. `strict: false` heißt:
Ist kein Replikat mehr da, schreibt der Primary allein weiter, statt den Betrieb anzuhalten. Der Streifen
„ohne Reserve" zeigt das an.

**Image:** eigenes Image auf Basis von `postgres:17` (Debian, nicht Alpine) mit Patroni aus dem
PGDG-Paketarchiv. Zalandos Spilo-Image wäre fertig, bringt aber viel mit, das hier niemand braucht.

## 4. Was sich im Code ändert

Unter Patroni wechselt ein Knoten seine Rolle, **ohne dass der Server-Container neu startet**. Alles,
was heute an `PROSIT_STANDBY` hängt, muss die Rolle deshalb laufend selbst feststellen.

- **`index.ts`: Spooler, Sicherung und Demo-Reset** starten immer und prüfen vor jedem Durchlauf
  `pg_is_in_recovery()`. Auf einem Replikat tun sie nichts. `PROSIT_STANDBY` entfällt, und damit auch der
  Neustart des Dienstes beim Befördern. Die Sperre per `for update skip locked` im Spooler bleibt.
- **`printing/jobSignal.ts`:** `LISTEN` scheitert auf einem Replikat („cannot execute LISTEN during
  recovery"). Die vorhandene Wiederverbindung muss das als normalen Zustand behandeln, nicht als Fehler,
  und nach einer Beförderung von selbst greifen.
- **`haStatus.ts`:** `lage` bleibt aus der Datenbank abgeleitet. Zusätzlich zählt, ob ein **synchrones**
  Replikat dabei ist (`sync_state = 'sync'` in `pg_stat_replication`). Für die Geräte-Übersicht in der
  Verwaltung kommt die Mitgliederliste aus Patronis REST-Schnittstelle (`GET /cluster`): Rolle, Rückstand
  und Erreichbarkeit je Knoten.
- **Migrationen** laufen beim Start des Servers, aber nur auf dem Primary. Heute stößt sie
  `ha-setup.sh` von Hand an.
- **`DATABASE_URL` bleibt lokal.** Die VIP liegt immer auf dem Rechner mit der Leader-Sperre. Nur der
  Server dort bekommt Anfragen, und seine lokale Datenbank ist der Primary. Server auf den anderen
  Knoten laufen mit, bekommen aber keinen Verkehr.

**Compose:** statt eines Files mit `-a`/`-b`-Paaren eines für **einen** Knoten
(`infra/docker-compose.knoten.yml`, Knoten-Name und Rolle aus `.env`). Für die Übung auf einem Rechner
kommt ein zweites File mit drei Knoten dazu, das den neuen Ausfall-Drill trägt (Ersatz für
`ha-drill.sh`). Der Einstieg auf echter Hardware ist ein Skript `infra/knoten-setup.sh`, analog zu
`setup-station.sh`.

## 5. Zertifikat

Jeder Kandidat braucht **dasselbe** Zertifikat, sonst sehen die Geräte nach dem Failover eine Warnung.

- **Erneuert wird an genau einer Stelle,** am besten auf der Synology, die ohnehin dauerhaft online ist
  und `*.moehome.de` pflegt. Dann braucht kein Festrechner einen Hetzner-Token.
- **Verteilt wird es per Skript** (`infra/cert-verteilen.sh`) auf alle Kandidaten, jeweils mit
  `caddy reload --force`. Das gehört in die Checkliste vor jedem Fest.
- **Geprüft wird es auf allen Kandidaten, nicht nur auf dem Primary.** Heute warnt `/health` nur für den
  Knoten, über den die Geräte gerade laufen. Ein veraltetes Zertifikat auf einem Kandidaten fiele erst
  auf, wenn er Primary wird. `zertifikat.ts` kann bereits gezielt einen Rechner prüfen
  (`CERT_CHECK_CONNECT`); der Primary prüft künftig alle Mitglieder aus `GET /cluster` und meldet den
  kürzesten Ablauf.

## 6. Uhrzeit

- **chrony auf allen Knoten.** Die Kandidaten tragen sich gegenseitig als `peer` ein und nutzen
  `local stratum 10 orphan`. Den Orphan-Modus hat chrony für genau diesen Fall: Mehrere Server ohne
  Internet einigen sich auf eine gemeinsame Zeit, statt dass jeder seiner eigenen Uhr folgt. Mit
  Internet folgen alle zusätzlich dem Pool.
- **Stationen ohne Server-Rolle** fragen die VIP und als Rückfall den Pool. Dazu muss
  `setup-station.sh` korrigiert werden: Heute setzt es nur `NTP=<server>`. `systemd-timesyncd` nutzt
  `FallbackNTP` aber nur, wenn gar kein Server eingetragen ist. Richtig ist
  `NTP=<server> pool.ntp.org`.
- **etcd und Patroni** rechnen Ablaufzeiten mit der monotonen Uhr. Ein Sprung der Wanduhr löst also
  keine Wahl aus.

## 7. Netz und Hardware

- **Kandidaten nur am Kabel** und am selben Switch. Der Switch ist dann die einzige Stelle, die alles
  mitnimmt. Er gehört an die USV, die Kandidaten nicht alle an dieselbe Steckdosenleiste.
- **SSD statt SD-Karte für Kandidaten.** etcd schreibt jede Änderung synchron auf die Platte. Auf einer
  SD-Karte dauert das so lange, dass die Wahl ins Schwanken kommt: Die Leader-Sperre läuft ab, obwohl
  niemand ausgefallen ist. Ein Pi taugt also nur mit SSD als Kandidat, und mit RTC-Modul (Abschnitt 6).
- **Speicher, grobe Schätzung pro Kandidat**, bis der Lasttest echte Zahlen liefert: Postgres 0,5 GB,
  Server 0,2 GB, etcd 0,1 GB, Caddy und Web 0,1 GB, Chromium im Kiosk 0,5–1 GB. Also mindestens 4 GB,
  besser 8 GB.

## 8. Was im Fehlerfall passiert

Zeiten mit den Einstellungen aus Abschnitt 3, auf echter Hardware noch zu messen (Abschnitt 9).

| Ereignis | Was passiert | Unterbrechung | Datenverlust |
| --- | --- | --- | --- |
| Primary verliert den Strom | Sperre läuft ab, das Replikat mit dem kleinsten Rückstand wird befördert, die VIP zieht um | ca. 20–30 s; Bestellen läuft über die Outbox weiter | Keiner (synchrone Replikation) |
| Primary verliert das Netzkabel | Er erreicht etcd nicht mehr, kann die Sperre nicht verlängern und stuft sich selbst zurück. Die anderen wählen neu. Beim Wiederkommen holt er per `pg_rewind` auf und läuft als Replikat weiter. | wie oben | Keiner |
| Netz zerfällt in zwei Hälften | Die Hälfte mit der Mehrheit schreibt weiter. Die andere Hälfte ist schreibgeschützt, ihre Geräte puffern in der Outbox. | Nur für Geräte auf der Minderheitsseite | Keiner |
| Ein Kandidat fällt aus, der nicht Primary ist | Niemand merkt etwas, die Reserve wird kleiner | Keine | Keiner |
| Zwei von drei Kandidaten fallen aus | Keine Mehrheit mehr. Der verbliebene schreibt nicht (Ausnahme: `failsafe_mode`, solange er alle übrigen Mitglieder erreicht, was hier nicht der Fall ist). | Bis jemand eingreift | Keiner |
| Primary hängt, ohne abzustürzen | Der Watchdog startet ihn neu, bevor die Sperre abläuft | wie beim Stromausfall | Keiner |

**Neu nötig ist ein Runbook „Notbetrieb mit einem Knoten":** Fallen zwei Kandidaten aus, entscheidet ein
Mensch, den verbliebenen allein weiterlaufen zu lassen. Dazu wird etcd mit
`--force-new-cluster` neu aufgesetzt. Das ist der bewusste Preis der Mehrheit: Lieber kurz stehen als
zwei Schreiber.

## 9. Lasttest auf echter Hardware

**Erst messen, dann bauen.** Der erste Lauf geht gegen den heutigen Einzelserver auf genau der
Hardware, die als Kandidat vorgesehen ist, mit laufendem Kiosk-Browser. Er beantwortet die Grundfrage,
ob eine Station überhaupt Primary sein kann. Die Ausfall-Szenarien folgen, sobald der Cluster steht.

**Werkzeuge:**

- **Lastgenerator `apps/server/load/`** (gebaut 2026-10-29, Anleitung dort im README): virtuelle
  Bedienungen und Stationen, die sich wie die App verhalten, je Gerät eigenes WLAN-Profil, Steuerseite
  zum Zusehen und Nachregeln im Lauf, Abgleich mit dem Server und Bericht am Ende. Statt k6, weil
  k6 den Live-Kanal nicht ohne Erweiterung kann und gerade das Neuladen aller Geräte auf jedes
  Ereignis die Last ausmacht.
- **Messmodus der App** (`?messen=1`): echte Handys und Stationen melden ihre eigenen Antwortzeiten,
  mit dem echten WLAN dazwischen.
- **`apps/web/stress`** (vorhanden) für das sichtbare Verhalten mit echten Browserfenstern.
- **Mitschreiben:** `docker stats` und `vmstat` auf jedem Kandidaten, `pg_stat_statements` für die
  teuersten Abfragen, `pg_stat_replication` für den Rückstand, die etcd-Kennzahl
  `wal_fsync_duration_seconds` für die Platte.

**Last:** 30 Bedienungen in einem großen Zelt zur Stoßzeit, teils mit instabilem WLAN (festgelegt
2026-10-29). Das Profil `normal` des Generators ergibt damit rund 22 Bestellungen pro Minute,
`spitze` rund 110, `ueberlast` rund 340.

**Erste Läufe auf dem Entwicklungsrechner (2026-10-29)** haben zwei Fehler gefunden, die den Server
unter Last stilllegten (erschöpfter Verbindungspool, Deadlocks beim Bestellen), und einen Engpass:
Jede Bestellung ließ alle Geräte Speisekarte und Tischübersicht neu laden. Alle drei sind behoben
bzw. entschärft; bei rund 110 Bestellungen pro Minute erscheint eine Bestellung jetzt im p95 nach
4 s an der Station statt nach 74 s. Zwei Langläufe à 60 Minuten mit wechselnder Last, virtuellen
Druckern und Ausfällen von außen fanden vier weitere: Der Server starb mit einem kurzen
Datenbankausfall und kam nicht wieder, die Drucker-Weckleitung blieb danach tot, Abschließen und
Bestellen liefen über Kreuz (Deadlocks), und die geteilten Antworten liefen unter Dauerfeuer wieder
parallel. Alle behoben. Für L4 („DB-Knoten weg“) heißt das: Der Server muss einen
Datenbankwechsel überleben, nicht nur die Datenbank. Details in `apps/server/load/README.md`.
Damit ist der Weg frei für L1–L7 auf echter Hardware.

**Erster Knoten auf echter Hardware (2026-10-29):** prosit-a (i5-7300U, 4 Threads, 16 GB) mit dem
Docker-HA-Stack, ohne Partner, Generator über das echte WLAN. Nach zwei Läufen und den
Optimierungen dazwischen (Drosselung der Ereignisse, Freigabe-Ereignis, Indizes) trägt ein Knoten
560 Bestellungen pro Minute ohne Stau, das Fünffache der geplanten Stoßzeit, bei p95 0,8 s je
Bestellung. Server- und Datenbankausfall übersteht er; keepalived gibt die VIP dabei für etwa
10 s ab und nimmt sie zurück. Engpass ist jetzt Postgres, nicht mehr Node. Zwei Befunde betreffen
das Konzept direkt: Der Knoten hat ohne Internet keine Zeitquelle (38 s Abweichung, Abschnitt 6), und die Geräte brauchen WLAN-Profile, die sich selbst neu verbinden. Ergebnisse in
`apps/server/load/README.md`, Berichte in `docs/lasttest/`. Offen für die 3er-Redundanz: L2 bis L6
mit allen Knoten, sobald die Hardware da ist.

| Nr. | Szenario | Dauer | Last |
| --- | --- | --- | --- |
| L1 | Grundlast | 60 min | 30 Bestellungen/min, 20 SSE-Verbindungen |
| L2 | Spitze | 15 min | 150 Bestellungen/min, 60 SSE-Verbindungen |
| L3 | Spitze, Primary zeigt die volle Stationsansicht im Kiosk | 15 min | wie L2 |
| L4 | Primary mitten in L2 vom Strom trennen | bis Erholung | wie L2 |
| L5 | Primary mitten in L2 vom Switch trennen, nach 2 min wieder anstecken | bis Erholung | wie L2 |
| L6 | Alle Knoten gleichzeitig ausschalten und wieder einschalten | bis Erholung | ohne Last |
| L7 | Langlauf | 6 h | wie L1, stündlich 10 min wie L2 |

**Zielwerte** (Vorschlag, gemeinsam festzulegen):

| Messgröße | Ziel |
| --- | --- |
| Bestellung absenden, Antwort des Servers (p95 / p99) | < 300 ms / < 1 s |
| Bestellung erscheint an der Station (p95) | < 2 s |
| Unterbrechung beim Failover bis zur ersten erfolgreichen Zahlung | < 30 s |
| Verlorene oder doppelte Bestellungen und Zahlungen | 0 (Abgleich über die Client-IDs; Bestellungen und Zahlungen sind idempotent) |
| Replikations-Rückstand unter Last | < 1 s |
| Kiosk-Ansicht auf dem Primary unter L3 | ohne sichtbares Ruckeln (Augenschein, Chrome-Performance-Aufzeichnung) |
| Speicher im Langlauf | kein stetiges Wachstum |

Zu jedem Lauf gehört ein kurzes Protokoll: Hardware, Softwarestand, Einstellungen, Messwerte,
Auffälligkeiten. Es kommt nach `docs/lasttest/`.

## 10. Umsetzung in Schritten

1. **Lasttest-Werkzeug bauen und L1–L3 gegen den heutigen Einzelserver** auf Kandidaten-Hardware laufen
   lassen. Liegt das Ergebnis weit unter den Zielen, ist die Frage „Station als Server" damit beantwortet,
   bevor etwas umgebaut ist.
2. **Code für wechselnde Rollen** (Abschnitt 4): `PROSIT_STANDBY` ersetzen, `jobSignal` auf Replikaten,
   `haStatus` mit synchronem Replikat. Das funktioniert auch mit dem heutigen Paar.
   **Erledigt 2026-12-10** (Branch `feature/cluster`): `rolle.ts` fragt `pg_is_in_recovery()` ab,
   Spooler, Sicherung und Demo-Reset prüfen das vor jedem Durchlauf, Migrationen laufen nur auf dem
   Primary, `jobSignal` wartet auf einem Replikat ohne Fehlermeldung, `/health` meldet `synchron`.
   Offen aus diesem Abschnitt: die Mitgliederliste aus Patronis `GET /cluster` (kommt mit Schritt 3).
   Bekannte Lücke: Wird ein Replikat mit neuerem Code befördert, laufen dessen Migrationen erst beim
   nächsten Neustart des Servers. Bei einem Update deshalb alle Knoten auf denselben Stand bringen.
3. **Patroni-Image und Drei-Knoten-Übung auf einem Rechner**, mit neuem Drill: Primary hart beenden,
   Netz eines Containers kappen, gemeinsamer Neustart. Jeder Schritt einzeln belegt, wie heute bei
   `ha-drill.sh`.
   **Erledigt 2026-12-11** auf prosit-b: `infra/cluster/Dockerfile.patroni` (postgres:17 mit Patroni 4.1
   aus PGDG), `infra/docker-compose.cluster-uebung.yml`, `infra/cluster-drill.sh`. Ergebnis: Primary
   hart beendet, neuer Leader nach 16 s; Netz des Primary gekappt, Mehrheit wählt nach 20 s neu, der
   abgeschnittene stuft sich selbst zurück und kommt per `pg_rewind` wieder; gemeinsamer Neustart
   findet von selbst einen Leader. In keinem Schritt fehlte eine bestätigte Zeile, der Server des
   neuen Leaders schrieb jeweils ohne Neustart. Gefunden dabei: `python3-etcd` muss ausdrücklich ins
   Image, die Basissicherung braucht `checkpoint: fast`, und die Anwendungsrolle braucht
   `pg_monitor`, sonst sieht `/health` die Replikate nicht.
4. **Echte Knoten:** `knoten-setup.sh`, vip-manager, Watchdog, chrony, Verteilen des Zertifikats.
   **Erledigt 2026-12-11** auf prosit-a, -b, -c (alle drei Kandidaten): `infra/docker-compose.knoten.yml`,
   `infra/knoten-setup.sh`, `infra/knoten.sh`, `infra/cert-verteilen.sh` (acme.sh auf prosit-a ruft es
   nach jeder Erneuerung auf). Die Daten kamen per `pg_dump` aus dem alten Stack, der gestoppt, aber
   nicht gelöscht ist (Rückweg: `docker compose -f infra/docker-compose.ha.yml --env-file
   infra/.env.ha start` auf prosit-a, nachdem der Knoten-Stack dort gestoppt ist). Erster echter
   Failover: Patroni auf dem Leader prosit-b hart beendet. Der Watchdog startete prosit-b nach 15 s
   neu, prosit-c übernahm Leader und VIP, prosit-b kam per `pg_rewind` als Replikat zurück.
   **Wichtig für den Betrieb:** Ein hart beendeter Patroni-Container (`docker kill`, Absturz,
   Speichermangel) startet den ganzen Rechner neu, samt Kiosk. Patroni nur mit `knoten.sh stop`
   oder `restart` anfassen, nie mit `docker kill`. Gefunden bei der Umstellung: vip-manager braucht
   `iproute2` im Image, chrony fehlte im PXE-Spiegel, und eine VIP im netplan-Kommentar hielt
   `knoten-setup.sh` für eine echte Adresse.
   **Netzwerkübung 2026-12-25:** Verlor der Leader das Netz, startete er neu. Postgres wartete beim
   Beenden auf die unerreichbaren Replikate, bis der Watchdog griff. Mit `wal_sender_timeout: 6s`
   (Standard 60 s) stuft er sich ohne Neustart zurück. Die Übernahme dauert weiter 20 bis 30 s. In einem
   bestehenden Cluster einmal setzen: `patronictl edit-config --pg wal_sender_timeout=6s`.
   **Das reichte nicht immer:** Am selben Abend startete der Leader beim echten Umstecken wieder neu. Kommt
   das Netz kurz zurück, wartet Patroni bei etcd mehrmals nacheinander je `retry_timeout`. Vom letzten
   Lebenszeichen bis zur Rückstufung vergingen mit 5/5 13 bis über 15 s (Watchdog: 15 s), mit
   `loop_wait` und `retry_timeout` 3 noch 7 bis 11 s. Dasselbe Wackelmuster führte vorher in 2 von 3
   Läufen zum Neustart, danach in 0 von 3. Bestehender Cluster:
   `patronictl edit-config -s loop_wait=3 -s retry_timeout=3`.
5. **L4–L7 auf echter Hardware.**
6. **Alten Stack abbauen:** keepalived-Skripte, `ha-failover.sh`, `ha-rebuild-standby.sh`. Ebene 10 und
   das Handbuch neu schreiben.

## 11. Offene Fragen

- Wie viele Stationen gibt es, und wie viele Kellner-Geräte sind gleichzeitig im Einsatz?
- Wie viele Bestellungen pro Minute kommen in der Spitze, und wie viele Positionen hat eine Bestellung?
- Welche Hardware ist es genau (Modell, RAM, SSD oder SD-Karte, Batterie-Uhr)?
- Welche Stationen hängen am Kabel, welche im WLAN?
- Gibt es eine USV, und für welche Geräte reicht sie?
- Hat das Festgelände Internet, zumindest zeitweise?
