# PROSIT — Installation und Ausrollen

Vom leeren Rechner bis zum laufenden Fest, und wie man es danach aktuell hält. Dieses Handbuch
beschreibt **was zu tun ist**. Warum es so gebaut ist, steht im
[Technischen Handbuch](handbuch-technik.md) und im [Architektur-Logbuch](architecture.md). Wie die
App bedient wird, steht im [Benutzerhandbuch](handbuch-benutzer.md).

## Inhalt

1. [Das Bild im Ganzen](#1-das-bild-im-ganzen)
2. [Hardware und Netz](#2-hardware-und-netz)
3. [Den Server einrichten](#3-den-server-einrichten)
4. [Zertifikat: welches?](#4-zertifikat-welches)
5. [Das Fest einspielen](#5-das-fest-einspielen)
6. [Kiosk-Geräte und Drucker](#6-kiosk-geräte-und-drucker)
7. [Handys der Bedienungen](#7-handys-der-bedienungen)
8. [Generalprobe: Checkliste vor dem Fest](#8-generalprobe-checkliste-vor-dem-fest)
9. [Am Festtag](#9-am-festtag)
10. [Aktualisieren](#10-aktualisieren)
11. [Nach dem Fest](#11-nach-dem-fest)
12. [Ausbaustufe: drei Server im Verbund](#12-ausbaustufe-drei-server-im-verbund)
13. [Versionen freigeben (für Entwickler)](#13-versionen-freigeben-für-entwickler)
14. [Kurzreferenz](#14-kurzreferenz)

---

## 1. Das Bild im Ganzen

```
     Einrichtungs-Notebook                     Festplatz (eigenes WLAN, kein Internet nötig)
  ┌──────────────────────────┐             ┌───────────────────────────────────────────────┐
  │ Werkbank (eigene PROSIT- │   Profil    │  Festserver  ── Postgres, Server, Web, Caddy  │
  │ Instanz): Fest vorbereiten│ ─────────► │      ▲   ▲                                    │
  │ Zentrale: Profile tragen, │  (Zentrale) │      │   └── Kiosk-Geräte (+ Druck-Agent) ──► USB-Drucker
  │ Systeme im Blick         │             │      └────── Handys der Bedienungen (PWA)     │
  └──────────────────────────┘             │      Netzwerkdrucker ◄── direkt vom Server    │
                                           └───────────────────────────────────────────────┘
```

| Teil | Wo | Wie es hinkommt |
|---|---|---|
| **Festserver** | ein Rechner im Fest-WLAN | `infra/server-setup.sh`, danach `infra/update.sh` |
| **Werkbank + Zentrale** | Einrichtungs-Notebook | `docker-compose.werkbank.yml`, `apps/zentrale` |
| **Kiosk-Geräte** | Displays an Theke, Küche, Kasse | ein Befehl, den der Server selbst ausliefert (`setup-station.sh`) |
| **Druck-Agent** | Kiosk-Gerät mit USB-Drucker | kommt mit `setup-station.sh`, oder von Hand |
| **Handys** | privat oder Vereinsgeräte | Adresse öffnen, zum Startbildschirm hinzufügen |

Das Notebook wird nur zum Vorbereiten gebraucht und darf am Festtag aus sein. Am Festtag hängt
nichts am Internet.

## 2. Hardware und Netz

**Server.** Ein kleiner x86-Rechner (NUC o. Ä.) mit Ubuntu 24.04 oder Debian 12, 4 GB RAM,
SSD. Wichtig ist eine **Uhr mit Pufferbatterie**: Die meisten NUCs haben eine, ein Raspberry Pi
ohne RTC-Modul nicht, und er startet ohne Internet mit falscher Zeit.

**Netz.** Ein eigener Router oder Access Point fürs Fest, bei großer Fläche mehrere mit gleicher
SSID. Ein zweiter Access Point (unter 150 €) löst Reichweitenprobleme besser als jede Software.

**Feste Adressen.** Im Router für diese Geräte eine feste IP vergeben (DHCP-Reservierung):

| Gerät | Beispiel |
|---|---|
| Festserver | 192.168.178.50 |
| Netzwerkdrucker | 192.168.178.60–69 |
| Kiosk-Geräte | per DHCP genügt, sie finden den Server über seine Adresse |

**Bondrucker.** ESC/POS-fähig (Epson TM-T20 o. Ä.). Netzwerkdrucker spricht der Server direkt an.
USB-Drucker brauchen ein Kiosk-Gerät mit Druck-Agent daneben.

## 3. Den Server einrichten

Einmal pro Rechner, mit Internet (nur für die Einrichtung):

```sh
sudo apt-get install -y git
sudo git clone https://github.com/moechr/PROSITv2.git /opt/prosit
sudo sh /opt/prosit/infra/server-setup.sh
```

Das Skript fragt drei Dinge:

1. **Adresse**, unter der alle Geräte den Server erreichen: die feste LAN-IP oder ein Name.
2. **Zertifikat**: das eigene oder ein echtes, siehe [Abschnitt 4](#4-zertifikat-welches).
3. **Startdaten**, nur solange die Datenbank leer ist, siehe [Abschnitt 5](#5-das-fest-einspielen):
   - **Demodaten**: ein komplettes kleines Fest zum Ausprobieren, Anmeldung als „Christoph“.
   - **neue Einrichtung**: ein leeres Fest mit einem Verwalter, dessen Namen man angibt. Alles
     Weitere richtet man in der Verwaltung des Servers ein oder spielt es per Zentrale ein.

Danach erledigt es den Rest selbst:

- Docker und chrony installieren
- die neueste freigegebene Version auschecken
- Geheimnisse erzeugen und in `infra/.env.fest` ablegen
- chrony als Zeitquelle fürs WLAN einrichten (Kiosk-Geräte ohne Pufferbatterie holen sich die Zeit von
  hier)
- bei einem Namen auf Wunsch dnsmasq einrichten, das ihn ohne Internet auflöst
- alles bauen und starten

Das Datenbankschema legt der Server beim ersten Start selbst an. Am Ende steht die Adresse da und
was als Nächstes kommt.

Das Skript darf jederzeit erneut laufen, etwa nach einem Abbruch. Eine schon vorhandene
`infra/.env.fest` bleibt dabei unangetastet.

**Bei einem Namen** statt einer IP muss der Router im Fest-WLAN den Server als DNS-Server verteilen
(FritzBox: Heimnetz → Netzwerk → Netzwerkeinstellungen → IPv4 → Lokaler DNS-Server). Hat der Router
Internet, verwirft sein **DNS-Rebind-Schutz** öffentliche Namen, die auf private IPs zeigen: Den
Namen dort als Ausnahme eintragen.

**Ohne Skript** (anderes System, oder um zu sehen, was passiert): `infra/.env.fest.example` nach
`infra/.env.fest` kopieren und ausfüllen, dann

```sh
docker compose -f infra/docker-compose.fest.yml --env-file infra/.env.fest up -d --build
```

**Sicherung auf ein anderes Medium.** `FEST_BACKUP_DIR` in `infra/.env.fest` auf einen USB-Stick
oder ein Netzlaufwerk zeigen lassen, dann `sudo sh infra/update.sh` (übernimmt die Änderung). Eine
Sicherung auf derselben Platte überlebt genau den Ausfall nicht, für den man sie anlegt. Ob sie
läuft, zeigt Verwaltung → Sicherung.

## 4. Zertifikat: welches?

Die App braucht HTTPS, sonst gibt es keinen Offline-Betrieb. Zwei Wege, eingestellt über `FEST_TLS`
in `infra/.env.fest`:

| | **Eigenes** (`internal`) | **Echtes** (`/certs/fullchain.pem /certs/privkey.pem`) |
|---|---|---|
| Braucht | nichts | eine Domain, deren DNS man verwaltet |
| Internet | nie | zum Holen und alle ~60 Tage zum Erneuern |
| Auf jedem Gerät | einmal eine Warnung bestätigen, oder die Stamm-CA installieren | nichts |
| Passt für | Probeaufbau, nur vereinseigene Geräte | **private Handys der Bedienungen** |

**Eigenes Zertifikat.** Die Stamm-CA liegt nach dem ersten Aufruf der Seite im Caddy-Container:

```sh
docker compose -f infra/docker-compose.fest.yml --env-file infra/.env.fest \
  exec caddy cat /data/caddy/pki/authorities/local/root.crt > prosit-root.crt
```

Auf Vereinsgeräten installieren (Linux: nach `/usr/local/share/ca-certificates/` und
`update-ca-certificates`; Chromium nutzt zusätzlich seine eigene NSS-Datenbank). iOS verlangt dafür
ein Profil und einen Schalter unter Einstellungen → Allgemein → Info → Zertifikatsvertrauen. Für
private Handys ist das keine Lösung.

**Echtes Zertifikat.** Der Name zeigt öffentlich auf die private LAN-IP. Das Zertifikat kommt per
DNS-Challenge, von außen muss der Server also nicht erreichbar sein. Zwei Wege:

- **auf dem Server holen:** `infra/ha-cert-setup.sh` (acme.sh + Hetzner-DNS). Es liest seine Werte
  aus `infra/.env.ha`, für den Einzelserver also `ENV_FILE` setzen und dort `HA_DOMAIN`,
  `HETZNER_API_TOKEN` und `HA_CERT_DIR` eintragen. Achtung: Der Token darf die ganze Zone ändern.
  Gerät weg heißt Domain in Gefahr.
- **woanders holen und herkopieren** (empfohlen): Ein ohnehin dauerhaft laufender Rechner (z. B.
  das NAS) pflegt das Zertifikat. Vor dem Fest `fullchain.pem` und `privkey.pem` nach
  `infra/certs/` kopieren und Caddy neu laden. So braucht der Festserver weder Token noch Internet.

Ablaufendes Zertifikat: Die Verwaltung warnt ab 30 Tagen Restlaufzeit. Details und Hintergründe:
[Technisches Handbuch, „Komplett offline"](handbuch-technik.md#komplett-offline-zertifikat-namensauflösung-uhrzeit).

## 5. Das Fest einspielen

Was nach der Einrichtung auf dem Server liegt, hängt von der Startdaten-Frage in `server-setup.sh` ab:

| Wahl | Was angelegt wird | Weiter |
|---|---|---|
| **1 = Demodaten** | Fest „Demo-Fest“ mit Speisekarte, Tischen, Theke, Küche, Grill und Personal | als „Christoph“ anmelden und ausprobieren. Der Seed-Befehl unten setzt genau dieses Fest zurück. |
| **2 = neue Einrichtung** | ein Fest mit dem gewählten Namen und ein Verwalter mit allen Rechten, noch ohne PIN | als Verwalter anmelden, unter Verwaltung → Personal **zuerst einen PIN setzen**, dann Speisekarte, Räume, Stationen und Drucker direkt auf dem Server anlegen. Oder ein Profil wie unten von der Werkbank ausrollen, mit dem Verwalter als Zugang. |

Läuft das Skript erneut und liegt schon ein Fest in der Datenbank, fragt es nicht und legt nichts an.
Ohne Rückfrage, etwa automatisiert: `PROSIT_START=demo`, `=neu` (dazu `FEST_NAME` und
`VERWALTER_NAME`) oder `=leer` (nichts anlegen) vor den Aufruf setzen, z. B.
`sudo PROSIT_START=neu FEST_NAME="Sommerfest" VERWALTER_NAME="Anna" sh infra/server-setup.sh`.

Für mehrere Feste im Jahr lohnt sich der Weg über die **Werkbank**, eine PROSIT-Instanz auf dem
Notebook: Dort wird ein Fest zusammengestellt und mit der **Zentrale** auf den Festserver übertragen.

**Auf dem Notebook, einmalig:**

```sh
docker compose -f infra/docker-compose.werkbank.yml up -d --build
# Verwaltung der Werkbank: http://localhost:5190
cd apps/zentrale && npm install && npm start
# Zentrale: http://127.0.0.1:7080
```

**Für jedes Fest:**

1. In der Werkbank das Fest zusammenstellen:
   - Speisekarte, Räume und Tische
   - Personal mit Rechten
   - Ausgabestellen
   - Drucker mit Adressen und Zuordnung
   - Bon-Layout
   - Geräteprofile der Kiosk-Geräte
2. In der Zentrale beide Systeme eintragen: die Werkbank (`http://localhost:3010`) und den
   Festserver (`http://<server-ip>:3000`), je mit einem Zugang mit Verwaltungsrecht.
3. Profil von der Werkbank **ziehen**, auf den Festserver **ausrollen**.

Ein Server ohne Personal (Startdaten `leer`) nimmt das erste Profil ohne Anmeldung an, weil es dort
noch niemanden gibt, mit dem man sich anmelden könnte. Bei „neue Einrichtung“ meldet sich die
Zentrale mit dem Verwalter an. Ein Server mit Bestellungen lehnt ab. Der Weg dahin
ist „Nächstes Fest vorbereiten", siehe [Abschnitt 11](#11-nach-dem-fest). Mehr:
[apps/zentrale/README.md](../apps/zentrale/README.md).

**Demodaten nachträglich oder zurücksetzen?** Auf dem Server (nur auf einem Probeaufbau: das jüngste
Fest ist das aktive, ein neu angelegtes „Demo-Fest“ verdrängt also ein echtes):

```sh
docker compose -f infra/docker-compose.fest.yml --env-file infra/.env.fest exec -e SEED_EVENT_NAME=Demo-Fest server npm run seed
```

## 6. Kiosk-Geräte und Drucker

### Linux-Kiosk-Gerät (Ubuntu 24.04, Raspberry Pi OS): ein Befehl

1. In der Werkbank (oder direkt auf dem Server) unter Verwaltung → Geräte ein **Geräteprofil** je
   Kiosk-Gerät anlegen. Schlüssel ist der **Hostname** der Maschine. Im Profil steht:
   - Ansicht und Ausgabestelle, bei einer Ausgabestelle auch die Anzeige beim Einschalten
     („Beides“ oder nur „Gesamt“)
   - ob ein Druck-Agent läuft und welche Drucker er bedient
   - optional eine Person fürs Auto-Login
2. Auf dem Server unter Verwaltung → Geräte das **Aufbaufenster öffnen**. Es läuft von selbst ab.
3. Auf jedem Kiosk-Gerät, frisch installiert und mit passendem Hostnamen:

   ```sh
   curl -fsSL http://<server-ip>:3000/setup-station.sh | sudo bash
   ```

   Das Skript richtet die ganze Maschine ein:
   - Kiosk-Browser ohne Desktop
   - Bildschirm bleibt an
   - Zeit vom Server
   - Drucker-Warteschlangen
   - Druck-Agent als Dienst

   Nach dem Neustart steht die Ausgabestelle da.
4. Aufbaufenster wieder schließen.

Bei einem USB-Drucker vergibt das Betriebssystem den Namen der Warteschlange erst auf dem Kiosk-Gerät.
Nach dem ersten Start des Agenten schlägt Verwaltung → Geräte ihn im Zielfeld vor. Danach das
Kiosk-Gerät einmal neu starten.

> **Eigenes Zertifikat und Kiosk:** Der Kiosk-Browser zeigt bei `FEST_TLS=internal` eine
> Zertifikatswarnung, bis die Stamm-CA auf dem Kiosk-Gerät installiert ist (siehe
> [Abschnitt 4](#4-zertifikat-welches)). `setup-station.sh` erledigt das noch nicht selbst.

### Windows-Kiosk-Gerät (Windows 10/11): Doppelklick

1. Geräteprofil anlegen wie oben. Der Hostname ist der Computername in Kleinbuchstaben
   (`hostname` in PowerShell); erlaubt sind nur Kleinbuchstaben, Ziffern und Bindestriche.
2. Aufbaufenster öffnen.
3. Den Ordner `infra\windows` auf den PC kopieren, z. B. per Stick, und als der Benutzer, unter dem
   der Kiosk laufen soll, `Station-einrichten.cmd` doppelklicken. Das Skript fragt nach der Adresse
   (dem **Namen**, nicht der VIP) und holt sich die Administratorrechte selbst. Mit Schaltern geht
   es ohne Rückfragen:

   ```
   Station-einrichten.cmd -Adresse prosit1.moehome.de -Vip 10.10.10.10 -AutoAnmeldung
   ```

   Das Skript erledigt:
   - hosts-Eintrag, falls kein DNS den Namen kennt (`-Vip`)
   - Stamm-CA, nur bei `FEST_TLS=internal` (`-RootCa prosit-root.crt`)
   - Profil vom Server holen und anzeigen
   - Kiosk: Edge im Vollbild mit eigenem Browserprofil, gestartet bei der Anmeldung über die
     Aufgabenplanung (`\PROSIT\Kiosk`); er wartet beim Kaltstart bis zu drei Minuten auf den Server
     und kommt nach dem Schließen wieder. Was er tut, steht in
     `%LOCALAPPDATA%\PROSIT\kiosk.log` des Kiosk-Benutzers.
   - Bildschirm und Standby nie aus, kein Neustart durch Windows Update bei angemeldetem Benutzer,
     Uhrzeit vom Cluster
   - Druck-Agent, wenn das Profil einen vorsieht. Dafür muss Node.js installiert sein, und
     `npm ci` braucht Internet.
   - mit `-AutoAnmeldung`: Windows meldet den Kiosk-Benutzer beim Einschalten selbst an (fragt
     einmal nach dem Passwort und legt es wie Sysinternals Autologon als LSA-Geheimnis ab)

   Am Ende startet es den Kiosk sofort, damit der erste Start noch ins Aufbaufenster fällt.
4. Steht die Ausgabestelle da, das Aufbaufenster schließen.

`-Probelauf` prüft nur und zeigt an, was geschehen würde. Ein zweiter Lauf überschreibt einfach.
Einen USB-Bondrucker vorher in Windows unter „Drucker & Scanner“ einrichten; der Agent meldet ihn
dem Server, zugeordnet wird er unter Verwaltung → Geräte.

### Netzwerkdrucker

Braucht kein Kiosk-Gerät. In der Verwaltung mit Anbindung „Netzwerkdrucker" und IP anlegen. Aus einem
Profil kommen Adressen als **ungeprüft** an: Vor Ort mit einem **Testdruck** bestätigen.

## 7. Handys der Bedienungen

1. Mit dem Fest-WLAN verbinden.
2. Die Adresse des Servers öffnen (am besten als QR-Code an der Kasse aushängen).
3. **Zum Startbildschirm hinzufügen**, dabei die Startseite geöffnet haben, keine Unterseite.
4. Vom neuen Symbol aus starten und anmelden.

Ausführlich, mit Bildern: [Benutzerhandbuch, Abschnitt 1](handbuch-benutzer.md#1-anmelden).
Aktualisieren müssen sich die Handys nie selbst, die App holt neue Stände von allein.

## 8. Generalprobe: Checkliste vor dem Fest

Ein paar Tage vorher, mit dem echten Aufbau:

- [ ] **Version**: Der Server läuft auf der freigegebenen Version. Zu sehen ist sie in der Zentrale
      (Stand) und im Menü der App (Stand dieser App).
- [ ] **Zertifikat**: kein Hinweis in der Verwaltung. Bei einem echten Zertifikat mindestens 30 Tage
      Restlaufzeit.
- [ ] **Ohne Internet**: Router vom Internet trennen.
  - [ ] Öffnet ein Handy die Seite noch?
  - [ ] Wird der Name aufgelöst?
  - [ ] Stimmt die Uhrzeit auf einem Kiosk-Gerät?
- [ ] **Jeder Drucker** druckt einen Testbon (Verwaltung → Drucker), alle Adressen bestätigt.
- [ ] **Jedes Kiosk-Gerät** startet nach Strom aus/an von selbst in seine Ausgabestelle.
- [ ] **Eine Bestellung pro Ausgabestelle** von einem Handy aus: kommt an, druckt, lässt sich fertig
      melden und kassieren.
- [ ] **Offline**: Ein Handy aus dem WLAN nehmen und bestellen. Die Bestellung wartet. Wieder ins
      WLAN, und sie kommt an.
- [ ] **Sicherung**: Verwaltung → Sicherung zeigt eine frische automatische Sicherung auf dem
      richtigen Medium.
- [ ] **Stromausfall**: Server hart ausschalten und wieder einschalten. Nach 2–3 Minuten läuft alles
      wieder, die Bestellungen von vorher sind noch da.
- [ ] **Personal**: Alle, die bedienen, können sich anmelden und haben die richtigen Ansichten.
- [ ] Danach: Testbestellungen weg mit Verwaltung → Sicherung → „Nächstes Fest vorbereiten". Das
      sichert zuerst und behält die Konfiguration.

## 9. Am Festtag

- Server und Router zuerst einschalten, Kiosk-Geräte danach. Starten die Kiosk-Geräte zu früh, finden sie
  sich trotzdem: Sie versuchen es weiter.
- **Nicht aktualisieren.** Was bei der Generalprobe lief, läuft.
- Überblick: Verwaltung → Geräte (wer ist da), Verwaltung → Drucker (Fehler, Warteschlange).
- Wenn etwas klemmt: [Technisches Handbuch, „Wenn etwas ausfällt"](handbuch-technik.md#15-wenn-etwas-ausfällt)
  und [Benutzerhandbuch, „Wenn etwas klemmt"](handbuch-benutzer.md#16-wenn-etwas-klemmt).
- Fällt der Server ganz aus: Die Handys bestellen in ihre Outbox weiter. Server neu starten, dann
  geht alles raus. Notfalls dient die Werkbank auf dem Notebook als Ersatzserver: letzte Sicherung
  dort einspielen (Verwaltung → Sicherung → Wiederherstellen).

## 10. Aktualisieren

Auf dem Server, mit Internet:

```sh
sudo sh /opt/prosit/infra/update.sh            # neueste freigegebene Version
sudo sh /opt/prosit/infra/update.sh v2027.1    # eine bestimmte Version, auch zurück
```

Das Skript wechselt auf die Version, baut neu, startet neu und wartet, bis der Server mit dem neuen
Stand antwortet. **Migrationen laufen beim Start des Servers von selbst**, dafür ist kein eigener
Schritt nötig. Die Unterbrechung dauert Sekunden bis wenige Minuten. Die Handys puffern Bestellungen
solange in der Outbox. Trotzdem nicht während des Betriebs.

Die Handys und Kiosk-Geräte ziehen nach, sobald dort niemand mitten in einer Eingabe ist.

**Geräte mit USB-Drucker** brauchen einen Schritt mehr: Der Druck-Agent dort aktualisiert sich nicht
selbst. Aufbaufenster öffnen, die Einrichtung aus [Abschnitt 6](#6-kiosk-geräte-und-drucker) noch einmal
ausführen, neu starten. Mit einem älteren Agenten wird weiter gedruckt, es fehlt nur Neues, etwa das
Leeren der Warteschlange aus der Verwaltung.

**Wann aktualisieren:** vor der Generalprobe, nicht danach.

## 11. Nach dem Fest

1. Verwaltung → **Auswertung**: Abrechnung, Umsätze, auch die Genauigkeit der Wartezeit-Schätzung.
2. Verwaltung → Sicherung → **Vollständige Sicherung herunterladen** und aufs Notebook legen. Die
   automatischen Sicherungen rotieren und sind irgendwann weg.
3. Verwaltung → Sicherung → **„Nächstes Fest vorbereiten"**: sichert, löscht Bestellungen und
   Historie, behält Speisekarte, Personal und Drucker.
4. Änderungen, die sich am Fest bewährt haben, in die **Werkbank** übernehmen, sonst bringt das
   nächste Profil den alten Stand zurück. Der einfachste Weg: in der Zentrale das Profil vom
   Festserver ziehen und auf die Werkbank ausrollen.

## 12. Ausbaustufe: drei Server im Verbund

Für Feste, bei denen ein Serverausfall nicht drin ist: drei Rechner, von denen einer führt und zwei
eine laufende Kopie halten. Fällt der führende aus, wählen die beiden anderen einen neuen, und die
gemeinsame Adresse zieht mit um. Das ist deutlich mehr Aufwand als ein Einzelserver. Vorher fragen, ob
ein zweiter, vorbereiteter Einzelserver (oder die Werkbank) als kalte Reserve nicht genügt.

![Drei Server im Verbund: Normalbetrieb, Ausfall, Rückkehr](bilder/verbund.svg)

**Warum drei:** Bei zweien kann keiner unterscheiden, ob der andere ausgefallen oder nur nicht
erreichbar ist. Bei dreien entscheidet die Mehrheit. Einer darf ausfallen. Fallen zwei aus, nimmt der
letzte nichts mehr an, siehe [Wenn etwas ausfällt](#wenn-etwas-ausfällt). Hintergründe:
[konzept-cluster.md](konzept-cluster.md).

### Was du brauchst

- **Drei Rechner** mit Ubuntu 24.04, SSD, Uhr mit Pufferbatterie und mindestens 4 GB RAM (besser
  8 GB, wenn sie zugleich als Kiosk-Gerät dienen). Keine SD-Karte, sie ist zu langsam.
- **Kabel** zu einem gemeinsamen Switch, kein WLAN. Der Switch gehört an die USV, die Rechner möglichst
  nicht alle an dieselbe Steckdosenleiste.
- **Vier feste Adressen** im selben Netz: eine je Rechner und eine gemeinsame, die keinem Gerät gehört
  und die der Router nicht vergibt.
- **Einen Namen mit echtem Zertifikat** ([Abschnitt 4](#4-zertifikat-welches)). Er zeigt auf die
  **gemeinsame** Adresse. Das eigene Zertifikat (`internal`) gibt es im Verbund nicht.

Die Beispiele unten nehmen diese Werte an:

| | Hostname | Adresse |
|---|---|---|
| Server | `server1`, `server2`, `server3` | 192.168.178.51 bis 53 |
| Gemeinsame Adresse | `fest.example.org` | 192.168.178.50 |

### Einrichten

`server-setup.sh` ist für den Einzelserver und passt hier **nicht**. Alles mit Internet:

1. **Auf jedem der drei Rechner** mit dem Benutzer `prosit` anmelden (so heißt er auch in den Skripten),
   Docker installieren und das Repo holen. Der Ordner muss `prosit` gehören, und auf allen dreien muss
   derselbe Stand liegen:

   ```sh
   sudo apt-get install -y git curl
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker prosit            # danach einmal ab- und wieder anmelden
   sudo install -d -o prosit -g prosit /opt/prosit
   git clone https://github.com/moechr/PROSITv2.git /opt/prosit
   git -C /opt/prosit log -1 --oneline       # muss auf allen dreien gleich sein
   ```

2. **Auf dem ersten Rechner** die gemeinsame Konfiguration anlegen. Die Namen müssen den Hostnamen
   entsprechen:

   ```sh
   cd /opt/prosit
   sudo KANDIDATEN="server1=192.168.178.51 server2=192.168.178.52 server3=192.168.178.53" \
        HA_VIP=192.168.178.50 HA_DOMAIN=fest.example.org \
        sh infra/knoten-setup.sh --cluster-anlegen
   ```

3. Die entstandene Datei `infra/.env.cluster` **unverändert auf die beiden anderen kopieren**. Sie
   enthält Passwörter und gehört nicht ins Git:

   ```sh
   scp infra/.env.cluster prosit@192.168.178.52:/opt/prosit/infra/
   scp infra/.env.cluster prosit@192.168.178.53:/opt/prosit/infra/
   ```

4. **Zertifikat** auf jedem Rechner nach `/opt/prosit/infra/certs/` legen, als `fullchain.pem` und
   `privkey.pem`. Alle drei brauchen dasselbe, sonst warnen die Geräte nach einem Wechsel. Später
   genügt es, das neue auf einem Rechner abzulegen und von dort zu verteilen (braucht einen
   SSH-Schlüssel zu den beiden anderen):

   ```sh
   sh infra/cert-verteilen.sh
   ```

5. **Auf jedem Rechner** einrichten und starten:

   ```sh
   cd /opt/prosit && sudo sh infra/knoten-setup.sh
   ```

   Das Skript richtet Uhrzeit und Watchdog ein und startet alle Dienste. Der Watchdog startet einen
   Rechner neu, dessen Datenbank hängt.

6. **Startdaten**, solange die Datenbank leer ist: Demodaten auf dem führenden Server mit
   `sh infra/knoten.sh exec -e SEED_EVENT_NAME=Demo-Fest server npm run seed`, oder ein Profil per
   Zentrale ausrollen ([Abschnitt 5](#5-das-fest-einspielen)).

Handys, Kiosk-Geräte und Zentrale bekommen immer die **gemeinsame** Adresse, nie die eines einzelnen
Servers. Die Schnittstelle liegt im Verbund unter `/api` statt auf Port 3000. In der Zentrale trägt
man also `https://fest.example.org/api` ein, und Kiosk-Geräte richtet man so ein:

```sh
curl -fsSL https://fest.example.org/api/setup-station.sh | sudo bash
```

### Prüfen

```sh
sh infra/knoten.sh exec patroni patronictl -c /tmp/patroni.yml list   # wer führt, wer ist Reserve
sh infra/knoten-zustand.sh                                            # dieser Rechner im Einzelnen
```

Richtig ist: ein `Leader` und zwei Reserven, alle laufend und ohne Rückstand. In der Verwaltung zeigt
die Server-Ampel in der Kopfzeile, ob die Reserve da ist.

**Vor dem ersten Fest einmal üben**, zusätzlich zur Checkliste in
[Abschnitt 8](#8-generalprobe-checkliste-vor-dem-fest):

- [ ] Den führenden Server ausschalten und dabei am Handy bestellen. Nach rund 20 Sekunden geht es von
      selbst weiter, die Bestellung kommt genau einmal an.
- [ ] Den Server wieder einschalten. Er erscheint nach wenigen Minuten als Reserve.
- [ ] Alle drei aus- und wieder einschalten. Der Verbund findet von selbst einen führenden Server.

### Wenn etwas ausfällt

| Lage | Was zu tun ist |
|---|---|
| **Ein Server weg** | Nichts, das Fest läuft weiter. Aber ab jetzt fehlt die Reserve: Rechner, Strom und Kabel prüfen und ihn bald wieder einschalten. |
| **Zwei Server weg** | Der letzte nimmt nichts mehr an, die Handys puffern. **Einen der beiden wieder einschalten**, dann läuft der Verbund von selbst an. |
| **Zwei lassen sich nicht mehr starten** | Letzte Sicherung auf einem Einzelserver oder der Werkbank einspielen (Verwaltung → Sicherung → Wiederherstellen). Was danach gebucht wurde, fehlt dort. |

Einen einzelnen Server aus dem Verbund allein weiterlaufen zu lassen ist technisch möglich, dafür gibt
es aber **noch keine erprobte Anleitung**. Am Festtag nicht damit experimentieren.

> **Die Datenbank nie mit `docker kill` beenden.** Der Watchdog hält das für einen Absturz und startet
> den ganzen Rechner neu, samt Kiosk. Zum Anhalten `sh infra/knoten.sh stop` verwenden.

**Sicherungen** schreibt nur der jeweils führende Server, und zwar auf seine eigene Platte
(`infra/backups`, stündlich). Nach einem Wechsel liegen sie also auf verschiedenen Rechnern. Der Verbund
ersetzt keine Sicherung: Was versehentlich gelöscht wird, ist auf allen dreien weg.

### Verbund aktualisieren

`infra/update.sh` unterstützt den Verbund **noch nicht**. Von Hand, zwischen zwei Festen, wenn gerade
keine Sicherung läuft:

1. Auf **allen dreien** denselben Stand holen und bauen. Dabei startet noch nichts neu:

   ```sh
   cd /opt/prosit
   git fetch --tags origin && git checkout <version>   # Tag oder Commit, überall derselbe
   sh infra/knoten.sh build server web
   ```

2. Neu starten, **den führenden Server zuerst**, dann die beiden anderen. Nur auf dem führenden laufen
   die Migrationen, die Reserven bekommen das neue Schema über die Replikation:

   ```sh
   sh infra/knoten.sh up -d --no-deps server web
   ```

Immer mit `--no-deps server web`: Ein bloßes `up -d` würde auch die Datenbank neu bauen und neu
starten.

### Das frühere Paar aus zwei Servern

Vor dem Verbund gab es ein Aktiv/Passiv-Paar mit keepalived (`infra/docker-compose.ha.yml` und die
`infra/ha-*.sh`-Skripte). Für neue Aufbauten nicht mehr verwenden: Beim Test mit gezogenen Kabeln
schrieben zweimal beide Server gleichzeitig. Wer es noch betreibt, findet Aufbau und Ausfallanleitung
im [Architektur-Logbuch, Ebene 10](architecture.md#ebene-10--redundanz). `infra/update.sh` aktualisiert
weiterhin den Knoten, auf dem es läuft.

## 13. Versionen freigeben (für Entwickler)

Ein Festserver läuft nie auf „irgendeinem master", sondern auf einer **freigegebenen Version**: einem
Git-Tag `vJJJJ.N`, z. B. `v2027.1`. `server-setup.sh` und `update.sh` nehmen ohne Angabe den
höchsten Tag.

Freigeben:

```sh
# Tests grün (Server, Web, e2e), auf master, dann:
cd apps/server && npm run test:rueckwaerts    # verträgt der alte Code das neue Schema?
git tag -a v2027.1 -m "Frühjahrsfest 2027"
git push origin v2027.1
```

`test:rueckwaerts` lässt die Server-Tests der **vorigen** Version zweimal laufen, einmal auf ihrem
eigenen Schema und einmal auf dem neuesten. Ohne Angabe gilt der höchste Tag als vorige Version,
sonst `master`. Eine andere Version: `npm run test:rueckwaerts -- v2026.3`.

Was nur auf dem neuesten Schema scheitert, verträgt der alte Code nicht. Dann ist eine Migration
nicht additiv, und weder das Update im HA-Paar noch das Zurückgehen auf die Vorversion wären sicher.
Was schon auf dem eigenen Schema scheitert, liegt an der Umgebung und zählt nicht. Der Lauf dauert
knapp zwei Minuten.

Den Stand zeigen die App (Menü → Stand dieser App), `/health` (`gitSha`) und die Zentrale an,
jeweils als `git describe`. Zum Beispiel `v2027.1`, oder `v2027.1-3-gabc1234` für drei Commits
danach.

**Migrationen müssen additiv sein**, damit der alte Code während eines Updates im HA-Paar und beim
Zurückgehen auf eine Vorversion mit dem neuen Schema weiterläuft:

- **Unbedenklich:** neue Tabellen, neue Spalten **mit** Vorgabewert oder optional, neue Indizes.
- **Bricht den alten Code:** eine neue Pflichtspalte ohne `DEFAULT`, eine strengere Prüfregel, eine
  umbenannte oder entfernte Spalte.

Umbenennen geht deshalb in zwei Versionen. In der ersten kommt die neue Spalte dazu, und der Code
befüllt beide. Erst eine spätere Version entfernt die alte Spalte.

Zurückgegangen wird ohne Rück-Migration. Was mit neuen Funktionen erfasst wurde, bleibt gespeichert.
Der alte Code sieht es nur nicht.

Die Demo-Instanzen bleiben davon unberührt und rollen weiter laufend `master` bzw. einen
Entwicklungszweig aus (`infra/demo-deploy.sh`).

## 14. Kurzreferenz

| Was | Befehl / Ort |
|---|---|
| Server einrichten | `sudo sh infra/server-setup.sh` |
| Aktualisieren | `sudo sh infra/update.sh [version]` |
| Status | `docker compose -f infra/docker-compose.fest.yml --env-file infra/.env.fest ps` |
| Log | `… logs --tail 100 server` (oder Verwaltung → Sicherung → Logs) |
| Neustart | `… restart` |
| Konfiguration | `infra/.env.fest` (Vorlage `infra/.env.fest.example`) |
| Kiosk-Gerät einrichten | `curl -fsSL http://<server-ip>:3000/setup-station.sh \| sudo bash` |
| Demodaten | `… exec server npm run seed` |
| Gesundheit | `http://<server-ip>:3000/health` |

`…` steht für `docker compose -f infra/docker-compose.fest.yml --env-file infra/.env.fest`.
