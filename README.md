# PROSIT

Robustes Bestellsystem für Vereinsfeste – Neuentwicklung als Ersatz für das bisherige OrderSprinter-System.

Kein Kassenmodul, keine TSE-Anbindung, kein NFC-Login. Der Fokus liegt ausschließlich auf einem verlässlichen Bestell-, Küchen- und Thekensystem, das WLAN-Aussetzer, Serverausfälle und gleichzeitige Bestellungen auf die letzte verfügbare Einheit ohne Datenverlust und ohne Duplikate übersteht.

## Status

Konzeptphase abgeschlossen. `apps/web` hat ein funktionsfähiges UI/UX-Grundgerüst gegen eine simulierte Server-Schicht (`src/lib/orderstate/`, `src/lib/outbox/mockApi.ts`) — Bestellen, Warenkorb-Positionsbearbeitung, Bestellstatus je Tisch, Stationsansicht. `apps/server` existiert noch nicht. Details und offene Punkte: [docs/architecture.md](docs/architecture.md).

**Lokal starten:** `cd apps/web && npm install && npm run dev -- --host` (das `--host` ist nötig, um vom Handy im selben Netz zuzugreifen). Wichtig: `http://<lan-ip>:<port>` ist kein "secure context" — Service Worker bleiben dort aus (siehe Ebene 9 in der Architekturdoku), UUID-Erzeugung hat dafür einen Fallback (`src/lib/id.ts`).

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
