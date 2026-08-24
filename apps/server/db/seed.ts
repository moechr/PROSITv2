import pg from 'pg';
import { seedDemoEvent } from '../src/admin/seedDemo.js';

/**
 * CLI-Wrapper für lokale Entwicklung/manuelles Durchklicken gegen einen
 * echten Server — kein Ersatz für die spätere Event-Profil-GUI aus Ebene
 * 11. Die eigentliche Logik lebt in src/admin/seedDemo.ts, seit 2026-08-24
 * auch vom HTTP-Endpunkt routes/demo.ts genutzt (Verwaltung → Sicherung,
 * "Demodaten füllen") -- eine Quelle der Wahrheit statt zweier Kopien.
 *
 * Event-Name per `SEED_EVENT_NAME` überschreibbar (Standard weiterhin
 * "Dev-Fest") -- genutzt vom manuellen Demo-Reset über die Verwaltung
 * (Ebene 12, `routes/demo.ts`), der bewusst ein eigenes "Demo-Fest"-Event
 * nutzt, getrennt vom lokalen Dev-/Produktivbetrieb (docs/architecture.md).
 */
const EVENT_NAME = process.env.SEED_EVENT_NAME ?? 'Dev-Fest';

async function main() {
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) throw new Error('DATABASE_URL ist nicht gesetzt.');

	const pool = new pg.Pool({ connectionString: databaseUrl });
	try {
		const { summary } = await seedDemoEvent(pool, EVENT_NAME);
		console.log(summary);
		console.log('Küche/Pizza-Ofen: release_delay_seconds=30 (Änderungsfenster). Theke: 0 (sofort sichtbar, wie OrderSprinter "Nur Arbeitsbons").');
	} finally {
		await pool.end();
	}
}

main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
