# PROSIT

Robustes Bestellsystem für Vereinsfeste – Neuentwicklung als Ersatz für das bisherige OrderSprinter-System.

Kein Kassenmodul, keine TSE-Anbindung, kein NFC-Login. Der Fokus liegt ausschließlich auf einem verlässlichen Bestell-, Küchen- und Thekensystem, das WLAN-Aussetzer, Serverausfälle und gleichzeitige Bestellungen auf die letzte verfügbare Einheit ohne Datenverlust und ohne Duplikate übersteht.

## Status

Konzeptphase abgeschlossen. Umsetzung läuft schrittweise, siehe [docs/architecture.md](docs/architecture.md).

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
