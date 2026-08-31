# Produktions-Image für den Fastify-Server (Ebene 12 / Demo-Deployment,
# siehe docs/architecture.md und infra/docker-compose.demo.yml). Zweistufig:
# Build-Stage mit devDependencies für `tsc`, Runtime-Stage nur mit den
# tatsächlich gebrauchten Produktions-Abhängigkeiten -- kleineres Image,
# kein TypeScript/Vitest/etc. im laufenden Container.
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
# postgresql17-client liefert `pg_dump` für die vollständige DB-Sicherung
# (Ebene 11, GET /database-backup, siehe backup/databaseDump.ts) -- Fallback
# auf den generischen Paketnamen, falls eine künftige Alpine-Basis das
# versionierte Paket mal umbenennt.
RUN apk add --no-cache postgresql17-client || apk add --no-cache postgresql-client
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY db ./db
# `db/seed.ts` importiert `../src/admin/seedDemo.js` -- bewusst dieselbe
# Implementierung wie `routes/demo.ts` (manueller "Demodaten füllen"-Knopf)
# und `admin/scheduledDemoReset.ts` (automatischer Reset auf einer
# öffentlichen Vorführung, Ebene 12), eine Quelle der Wahrheit statt
# mehrerer Kopien -- siehe Kommentar in seed.ts. Ohne diese Zeile fehlt
# `src/` im Runtime-Image komplett (nur `dist/` und `db/` waren bislang
# hier), `npm run seed` scheitert dann mit `ERR_MODULE_NOT_FOUND` --
# real aufgefallen 2026-09-01 beim ersten Einsatz auf einer frischen
# Cloud-Instanz (Ebene 12), wo `npm run migrate` (liest nur eigene
# `*.sql`-Dateien, importiert nichts aus `src/`) klaglos durchlief, aber
# `npm run seed` genau hieran scheiterte. tsx (siehe unten) löst den
# `.js`-Importpfad zur Laufzeit auf die passende `.ts`-Quelldatei auf,
# ganz ohne eigenen Build-Schritt für dieses Verzeichnis -- dieselbe
# Mechanik, mit der auch migrate.ts/seed.ts selbst laufen.
COPY src ./src
# migrate.ts/seed.ts laufen per `tsx` (siehe package.json) -- eine
# devDependency, die `npm ci --omit=dev` oben bewusst ausgelassen hat.
# `npm install tsx` HIER als Nachbesserung schlug fehl (real getestet, per
# Docker-Build verifiziert): mit gesetztem `NODE_ENV=production` überspringt
# npm ein bereits in package.json als devDependency gelistetes Paket
# stillschweigend ("up to date"), auch bei explizitem Install -- kein
# Fehler, aber auch kein `tsx`-Binary in node_modules/.bin. Stattdessen aus
# der Build-Stage kopiert, die tsx über den normalen `npm ci` (ohne
# `--omit=dev`, siehe oben) bereits vollständig samt Abhängigkeiten hat --
# genau die Version, die auch package-lock.json vorschreibt.
#
# node_modules/.bin/tsx ist selbst nur ein Symlink auf
# ../tsx/dist/cli.mjs -- `COPY --from=... .bin/tsx` dereferenziert diesen
# Symlink stillschweigend (kopiert den Dateiinhalt statt des Links, real
# per Docker-Build verifiziert). cli.mjs importiert relativ zu seinem
# EIGENEN Pfad weitere generierte Helper-Dateien (z. B.
# `package-<hash>.mjs`) -- als dereferenzierte Kopie direkt in .bin/ liegt
# cli.mjs am falschen Ort, die relativen Imports zeigen ins Leere
# (`ERR_MODULE_NOT_FOUND`). Fix: .bin/tsx NICHT kopieren, sondern den
# Symlink hier frisch anlegen, nachdem node_modules/tsx an seinem
# korrekten Pfad liegt.
COPY --from=build /app/node_modules/tsx ./node_modules/tsx
RUN ln -s ../tsx/dist/cli.mjs ./node_modules/.bin/tsx
COPY --from=build /app/node_modules/esbuild ./node_modules/esbuild
COPY --from=build /app/node_modules/@esbuild ./node_modules/@esbuild
EXPOSE 3000
CMD ["node", "dist/index.js"]
