# apps/server

Fastify-Backend: idempotente Bestell-API, Bestandsverwaltung, Audit-Trail. SSE (Ebene 4) und die Zutaten-übergreifende Stationsansicht sind noch offen — siehe [docs/architecture.md](../../docs/architecture.md).

## Lokal starten

```
# einmalig, aus dem Repo-Root:
docker compose up -d          # startet nur Postgres, siehe ../../docker-compose.yml
cp apps/server/.env.example apps/server/.env
cd apps/server
npm install
npm run migrate               # wendet db/migrations/*.sql an, liest .env automatisch (--env-file-if-exists)
npm run seed                  # legt ein Dev-Event mit Beispieldaten an (optional)
npm run dev                   # Fastify auf Port 3000, Hot-Reload über tsx
```

`npm test` liest `.env` **nicht** automatisch (Vitest lädt keine Node-`--env-file`-Flags) — Integrationstests laufen nur mit explizit exportiertem `DATABASE_URL` in der Shell, sonst übersprungen statt rot:

```
export DATABASE_URL=postgres://prosit:prosit@localhost:5432/prosit   # PowerShell: $env:DATABASE_URL = "..."
npm test
```

`db/migrations/0001_init.sql` enthält das Postgres-Schema. `npm run migrate` wendet offene Migrationen an (Tracking über `schema_migrations`, siehe `db/migrate.ts`).

## Endpunkte (Stand jetzt)

- `GET /health`
- `POST /orders` — Ebene 1-3: nimmt `{id, tableId, staffId?, lines: [...]}`, `id`/`lines[].id` sind vom Client erzeugte UUIDs. Atomarer Check-and-Decrement pro Zeile über alle Blatt-Zutaten (`src/orders/bookOrder.ts`), Ergebnis pro Zeile (`gebucht`/`ausverkauft`), idempotent über den `orders.id`-Primary-Key.
- `GET /tables/:tableId/orders` — Bestellstatus eines Tisches, deckungsgleich mit `apps/web`'s `ServerOrder[]`.
- `GET /stations/:stationId/open-lines` — offene Positionen einer Station, sortiert nach Dringlichkeit.
- `PATCH /order-lines/:lineId` — Status einer Position setzen (`offen`/`in_arbeit`/`fertig`/`serviert`).

Noch nicht gebaut: SSE-Kanal (`apps/web` pollt aktuell alle 4s, siehe `src/lib/orderstate/api.ts` dort).
