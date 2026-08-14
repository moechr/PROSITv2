# PROSIT

Robustes Bestellsystem für Vereinsfeste – Neuentwicklung als Ersatz für das bisherige OrderSprinter-System.

Kein Kassenmodul, keine TSE-Anbindung, kein NFC-Login. Der Fokus liegt ausschließlich auf einem verlässlichen Bestell-, Küchen- und Thekensystem, das WLAN-Aussetzer, Serverausfälle und gleichzeitige Bestellungen auf die letzte verfügbare Einheit ohne Datenverlust und ohne Duplikate übersteht.

## Handbücher

- **[Benutzerhandbuch](docs/handbuch-benutzer.md)** — Bedienung für Bedienung, Ausgabe, Kasse und Verwaltung, mit Bildern.
- **[Technisches Handbuch](docs/handbuch-technik.md)** — wie das System funktioniert: Abläufe, Datenwege, Betrieb.
- **[Architektur](docs/architecture.md)** — das Entscheidungs-Logbuch: *warum* es so gebaut ist.

## Status

`apps/web` (SvelteKit) und `apps/server` (Fastify + Postgres) sind verdrahtet: Bestellen, Warenkorb-Positionsbearbeitung, Bestellstatus je Tisch und Stationsansicht laufen gegen die echte, idempotente Bestell-API samt atomarem Bestands-Check (siehe [apps/server/README.md](apps/server/README.md)). Noch offen: SSE (Ebene 4) — Status/Stationsansichten pollen aktuell alle 4s statt live per Push; der Zahldialog ist bewusst nur Konzept (Ebene 1), noch nicht gebaut. Details: [docs/architecture.md](docs/architecture.md).

**Lokal starten:**

```
docker compose up -d                                  # Postgres, siehe docker-compose.yml
cd apps/server && cp .env.example .env && npm install && npm run migrate && npm run seed && npm run dev
cd apps/web && cp .env.example .env && npm install && npm run dev -- --host
```

`--host` ist nötig, um vom Handy im selben Netz zuzugreifen — dafür in `apps/web/.env` die LAN-IP dieses Rechners statt `localhost` in `VITE_API_BASE_URL` eintragen (vom Handy aus meint `localhost` sonst das Handy selbst, nicht diesen Rechner). Wichtig: `http://<lan-ip>:<port>` ist kein "secure context" — Service Worker bleiben dort aus (siehe Ebene 9 in der Architekturdoku), UUID-Erzeugung hat dafür einen Fallback (`src/lib/id.ts`).

## Kernprinzip

Jede Bestellung wird auf dem Gerät festgeschrieben, bevor sie das Netz überhaupt sieht. Der Server bestätigt, das Gerät räumt erst danach auf. Details: [docs/architecture.md](docs/architecture.md).

## Tech-Stack

- **Frontend**: SvelteKit + Vite, Workbox + IndexedDB (`idb`) für die Offline-Outbox
- **Backend**: Node.js + TypeScript + Fastify
- **Datenbank**: Postgres (Streaming-Replikation für Server-Redundanz)
- **Deployment**: Docker Compose pro Server-Knoten, `keepalived` für die virtuelle IP

## Struktur

```
apps/
  web/      SvelteKit-Frontend (Kellner-PWA, Stations-Displays, Verwaltung)
  server/   Fastify-Backend (API, SSE, Idempotenz, Bestandsverwaltung)
docs/       Architektur, Entscheidungen
```

## Scope

Siehe [docs/architecture.md](docs/architecture.md#bewusst-weggelassen) für die bewusst ausgeschlossenen Bereiche.
