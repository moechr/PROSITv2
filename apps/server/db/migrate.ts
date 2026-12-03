import { runMigrations } from '../src/migrations.js';

/**
 * `npm run migrate` — von Hand anstoßen. Seit 2026-12-04 migriert der Server
 * beim Start ohnehin selbst (siehe src/migrations.ts); dieser Aufruf bleibt
 * für Entwicklung, Tests und Einrichtungsskripte, die das Schema VOR dem
 * ersten Start brauchen (z. B. um gleich danach zu seeden).
 */
async function main() {
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) {
		throw new Error('DATABASE_URL ist nicht gesetzt.');
	}
	await runMigrations(databaseUrl);
}

main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
