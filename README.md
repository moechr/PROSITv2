# PROSIT

Robustes Bestellsystem für Vereinsfeste – Neuentwicklung als Ersatz für das bisherige OrderSprinter-System.

Kein Kassenmodul, keine TSE-Anbindung, kein NFC-Login. Der Fokus liegt ausschließlich auf einem verlässlichen Bestell-, Küchen- und Thekensystem, das WLAN-Aussetzer, Serverausfälle und gleichzeitige Bestellungen auf die letzte verfügbare Einheit ohne Datenverlust und ohne Duplikate übersteht.

## Handbücher

- **[Benutzerhandbuch](docs/handbuch-benutzer.md)** — Bedienung für Bedienung, Ausgabe, Kasse und Verwaltung, mit Bildern.
- **[Technisches Handbuch](docs/handbuch-technik.md)** — wie das System funktioniert: Abläufe, Datenwege, Betrieb.
- **[Architektur](docs/architecture.md)** — das Entscheidungs-Logbuch: *warum* es so gebaut ist.

## Status

**Das System ist betriebsfähig** — alle Abläufe laufen durch, vom Aufnehmen der Bestellung bis zum gedruckten Bon. Fertig und getestet:

- **Bestellen** über die Outbox — jede Bestellung wird auf dem Gerät festgeschrieben, bevor sie das Netz sieht; idempotent, mit atomarem Bestands-Check (siehe [apps/server/README.md](apps/server/README.md)).
- **Offline** — die PWA startet ohne Netz auf jeder Unterseite, erklärt an jeder Stelle, was der Zustand bedeutet, und sendet von allein nach.
- **Ausverkauft** — Einzelstorno, Ersatzartikel in derselben Bestellung, Anzeige des Rückerstattungsbetrags.
- **Echtzeit per SSE** — kein Polling mehr.
- **Bezahlen** — Zahldialog samt Teilzahlung, Sofortabrechnung, Trinkgeld-Option; POS-Kasse und Direktverkauf.
- **Ausgabestellen** — tischweise und gruppierte Ansicht, auf dem Handy umschaltbar.
- **Drucken** — Warteschlange in der Datenbank, Server-Spooler für Netzwerkdrucker, Print-Agent für USB, Verfallsgrenze, Nachdruck, Storno-Bon, sichtbarer Druckerzustand.
- **Bon-Baukasten** — Layout aus Bausteinen mit allen gängigen ESC/POS-Auszeichnungen samt QR- und Strichcode, mit Vorschau aus demselben Renderer wie der echte Druck.
- **Verwaltung** — Speisekarte, Zuordnung, Räume/Tische, Stationen, Personal, Event-Schalter, PIN, Auswertung, Geräteübersicht, Sicherung.
- **Zweisprachig** — Deutsch und Englisch, wählbar pro Person; die Sprache der gedruckten Bons gilt fürs ganze Event.

Testabdeckung: 188 Server-Tests, 185 Web-Unit-Tests, 78 e2e gegen den Dev-Stack, 13 e2e gegen den Produktionsbau (PWA/Offline).

**Noch offen:** Server-Redundanz (Ebene 10: Replikation, virtuelle IP, Umschalten) — bisher nur geplant, im Code nicht vorhanden. Sicherungen laufen noch nicht automatisch von der Maschine herunter. Keine echte Authentifizierung (bewusster, dokumentierter Fork — die Verwaltung ist per PIN geschützt, mehr nicht). Details und die vollständige Liste: [docs/architecture.md](docs/architecture.md).

**Lokal starten:**

```
docker compose up -d                                  # Postgres, siehe docker-compose.yml
cd apps/server && cp .env.example .env && npm install && npm run migrate && npm run seed && npm run dev
cd apps/web && cp .env.example .env && npm install && npm run dev -- --host
```

Für alles, was mit **Offline** zu tun hat, reicht `npm run dev` nicht: Den Service Worker gibt es
nur im gebauten Stand.

```
cd apps/web && npm run build && node tools/start-prod.mts    # eigener Port, Vorgabe 4180
```

`--host` ist nötig, um vom Handy im selben Netz zuzugreifen — dafür in `apps/web/.env` die LAN-IP dieses Rechners statt `localhost` in `VITE_API_BASE_URL` eintragen (vom Handy aus meint `localhost` sonst das Handy selbst, nicht diesen Rechner). Wichtig: `http://<lan-ip>:<port>` ist kein "secure context" — Service Worker bleiben dort aus (siehe Ebene 9 in der Architekturdoku), UUID-Erzeugung hat dafür einen Fallback (`src/lib/id.ts`).

## Kernprinzip

Jede Bestellung wird auf dem Gerät festgeschrieben, bevor sie das Netz überhaupt sieht. Der Server bestätigt, das Gerät räumt erst danach auf. Details: [docs/architecture.md](docs/architecture.md).

## Tech-Stack

- **Frontend**: SvelteKit 5 (Runes) + Vite, Workbox + IndexedDB (`idb`) für die Offline-Outbox
- **Backend**: Node.js + TypeScript + Fastify 5 + Zod
- **Datenbank**: Postgres, Migrationen als nummerierte SQL-Dateien
- **Druck**: eigener ESC/POS-Renderer; Prüfung gegen einen ESC/POS-Emulator statt gegen Hardware
- **Geplant, noch nicht gebaut**: Streaming-Replikation und `keepalived` für Server-Redundanz (Ebene 10)

## Struktur

```
apps/
  web/          SvelteKit-Frontend (Bedien-PWA, Stationsansichten, POS-Kasse, Verwaltung)
  server/       Fastify-Backend (API, SSE, Idempotenz, Bestand, Druckwarteschlange)
  print-agent/  Node-Prozess am Rechner mit dem Drucker (USB/lokal)
docs/           Handbücher, Architektur, Entscheidungen
docs/bilder/    Bilder des Benutzerhandbuchs (erzeugt, siehe apps/web/handbuch/)
```

Die drei Projekte unter `apps/` haben bewusst **keine** npm-Workspaces — jedes hat eigene
Abhängigkeiten und wird für sich gebaut.

## Scope

Siehe [docs/architecture.md](docs/architecture.md#bewusst-weggelassen) für die bewusst ausgeschlossenen Bereiche.
