import type { FastifyInstance } from 'fastify';
import { seedDemoEvent } from '../admin/seedDemo.js';
import { getPool } from '../db.js';
import { eventBus } from '../events/bus.js';

/** Vom nächtlichen Deploy übernommen (`infra/demo-deploy.sh`, bis 2026-08-24) -- selbes Event, jetzt nur noch manuell ausgelöst. */
const DEMO_EVENT_NAME = 'Demo-Fest';

/**
 * Manueller Demo-Reset über die Verwaltung (Ebene 12, hands-on gewünscht
 * 2026-08-24, ausgelöst durch einen echten Vorfall: der bisherige
 * nächtliche `infra/demo-deploy.sh`-Lauf setzte den Datensatz automatisch
 * um 03:00 UTC zurück -- eine zu diesem Zeitpunkt noch lokal in der Outbox
 * wartende Bestellung zeigte danach dauerhaft auf einen Tisch, den es nicht
 * mehr gab (404 "unknown_table", siehe Analyse derselben Session). Das
 * Deploy-Skript rollt jetzt nur noch Code aus, fasst die Daten nicht mehr
 * an -- der Reset ist von "passiert nachts automatisch, egal wer gerade auf
 * dem Fest ist" zu "wer vor Ort ist, entscheidet bewusst" geworden.
 *
 * Nur registriert, wenn `DEMO_MODE=true` gesetzt ist (siehe app.ts) -- auf
 * einer echten Festival-Instanz (kein DEMO_MODE) existiert die Route
 * strukturell GAR NICHT, nicht nur "verboten, aber erreichbar". Anders als
 * beim DB-Restore (backup.ts, `assertDatabaseEmpty()`) reicht ein
 * Laufzeit-Check hier nicht: ein Demo-Reset MUSS auf nicht-leeren Daten
 * wiederholt funktionieren (das ist der ganze Zweck), ein Restore darf das
 * nie. Die Sicherheitsgrenze muss also VOR der Route liegen, nicht in ihr.
 */
export function registerDemoRoutes(app: FastifyInstance) {
	app.post('/demo/reset', async (request, reply) => {
		const pool = getPool();
		try {
			const { summary } = await seedDemoEvent(pool, DEMO_EVENT_NAME);
			eventBus.publish({ type: 'menu' });
			eventBus.publish({ type: 'orders' });
			return reply.send({ ok: true, summary });
		} catch (err) {
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		}
	});
}
