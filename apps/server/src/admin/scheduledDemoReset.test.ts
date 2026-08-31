import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { DEMO_EVENT_NAME } from './seedDemo.js';
import { getDemoResetStatus, runDemoResetOnce, startScheduledDemoReset } from './scheduledDemoReset.js';

/**
 * Deckt den automatischen Reset für eine öffentliche Vorführinstanz ab
 * (Ebene 12, siehe scheduledDemoReset.ts). Schwerpunkt wie bei
 * scheduledBackup.test.ts auf den Fällen, die sonst niemand bemerkt:
 * standardmäßig AUS, und ein Reset, der eine gerade aktive Bestellung
 * verschont statt sie unter der Hand wegzureißen.
 *
 * `runDemoResetOnce()` selbst liest `PUBLIC_DEMO` NICHT -- nur
 * `startScheduledDemoReset()` (das Ein-/Ausschalten des Intervalls) tut das,
 * und zwar einmalig synchron beim Aufruf. Wo dieser Test also nur
 * `runDemoResetOnce()` direkt aufruft, wird `PUBLIC_DEMO` gar nicht erst
 * gesetzt; wo `startScheduledDemoReset()` selbst geprüft wird, wird die
 * Umgebungsvariable nur für die Dauer genau dieses einen synchronen Aufrufs
 * gesetzt und sofort danach wieder entfernt -- aus demselben Grund wie bei
 * `publicDemo.test.ts` (`process.env` ist prozessweit geteilt, ein
 * `describe`-weit gesetzter Wert könnte sonst eine parallel laufende
 * Testdatei stören, siehe die ausführliche Begründung dort).
 */
describe.skipIf(!process.env.DATABASE_URL)('automatischer Demo-Reset', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	const stillesLog = { info: () => {}, error: () => {} };

	afterEach(async () => {
		await pool.query('delete from orders where event_id in (select id from events where name = $1)', [DEMO_EVENT_NAME]);
		await pool.query('delete from events where name = $1', [DEMO_EVENT_NAME]);
	});

	it('bleibt ohne PUBLIC_DEMO aus, auch wenn ein Pool übergeben wird', () => {
		const stop = startScheduledDemoReset(pool, stillesLog);
		expect(getDemoResetStatus().enabled).toBe(false);
		stop();
	});

	it('legt einen Reset-Durchlauf frisch an', async () => {
		await runDemoResetOnce(pool, stillesLog);

		const { rowCount } = await pool.query('select id from events where name = $1', [DEMO_EVENT_NAME]);
		expect(rowCount).toBe(1);
		expect(getDemoResetStatus().lastRunAt).not.toBeNull();
	});

	/**
	 * Der eigentliche Verhaltens-Kern (siehe Kommentar in scheduledDemoReset.ts
	 * zum Vorfall vom 2026-08-24): Eine gerade erst eingegangene Bestellung
	 * darf den Reset nicht einfach unter sich wegreißen lassen.
	 */
	it('überspringt den Reset, solange es eine kürzliche Bestellung gibt', async () => {
		// Ersten Durchlauf machen, damit ein Event mit Tisch/Produkt existiert,
		// gegen das eine Bestellung gebucht werden kann.
		await runDemoResetOnce(pool, stillesLog);
		const vorherigerLauf = getDemoResetStatus().lastRunAt;

		const { rows: eventRows } = await pool.query<{ id: string }>('select id from events where name = $1', [DEMO_EVENT_NAME]);
		const eventId = eventRows[0].id;
		const { rows: tableRows } = await pool.query<{ id: string }>('select id from tables where event_id = $1 limit 1', [eventId]);
		await pool.query('insert into orders (id, event_id, table_id, waiter_name) values ($1, $2, $3, $4)', [
			randomUUID(),
			eventId,
			tableRows[0].id,
			'Testperson'
		]);

		await runDemoResetOnce(pool, stillesLog);

		expect(getDemoResetStatus().lastRunAt, 'Reset lief trotz kürzlicher Bestellung durch').toBe(vorherigerLauf);
		expect(getDemoResetStatus().lastSkippedAt).not.toBeNull();

		// Und derselbe Datensatz (insb. die Bestellung) muss deshalb noch stehen.
		const { rowCount } = await pool.query('select 1 from orders where event_id = $1', [eventId]);
		expect(rowCount).toBe(1);
	});

	it('meldet PUBLIC_DEMO_RESET_INTERVAL_MINUTES im Status', async () => {
		// Vorab seeden: startScheduledDemoReset() löst bei fehlendem
		// Demo-Event jetzt selbst einen Reset aus (siehe Test weiter unten) --
		// ohne das würde dieser Test einen eigenen, hier unerwünschten
		// Hintergrund-Reset lostreten, der über das Ende des Tests hinaus
		// nachläuft.
		await runDemoResetOnce(pool, stillesLog);

		process.env.PUBLIC_DEMO = 'true';
		process.env.PUBLIC_DEMO_RESET_INTERVAL_MINUTES = '30';
		// Beide Variablen werden ausschließlich synchron innerhalb dieses einen
		// Aufrufs gelesen -- deshalb direkt danach wieder entfernt, kein
		// `await` dazwischen.
		const stop = startScheduledDemoReset(pool, stillesLog);
		delete process.env.PUBLIC_DEMO;
		delete process.env.PUBLIC_DEMO_RESET_INTERVAL_MINUTES;

		expect(getDemoResetStatus().intervalMinutes).toBe(30);
		stop();
	});

	/**
	 * Der reale Vorfall, der diese Ausnahme ausgelöst hat (hands-on gemeldet
	 * 2026-09-01, direkt nach dem allerersten Start einer frischen
	 * Cloud-Instanz): "es gibt kein personal" -- GET /staff lieferte 404
	 * "no_event", weil der automatische Reset ohne diese Ausnahme bis zu
	 * PUBLIC_DEMO_RESET_INTERVAL_MINUTES (Standard 4 Stunden) gewartet hätte,
	 * und der manuelle "Demodaten füllen"-Knopf unter PUBLIC_DEMO absichtlich
	 * nicht existiert.
	 */
	it('legt den Demo-Datensatz beim Erststart sofort an, statt bis zum ersten Intervall zu warten', async () => {
		const { rowCount: vorher } = await pool.query('select 1 from events where name = $1', [DEMO_EVENT_NAME]);
		expect(vorher, 'Vorbedingung: noch kein Demo-Event').toBe(0);

		process.env.PUBLIC_DEMO = 'true';
		const stop = startScheduledDemoReset(pool, stillesLog);
		delete process.env.PUBLIC_DEMO;
		// Intervall sofort wieder stoppen -- geprüft wird ausschließlich der
		// Erststart-Zweig, nicht das eigentliche Intervall (das deckt der
		// Test oben ab). Die bereits angestoßene Erststart-Prüfung läuft
		// unabhängig vom Timer weiter.
		stop();

		await expect
			.poll(
				async () => {
					const { rowCount } = await pool.query('select 1 from events where name = $1', [DEMO_EVENT_NAME]);
					return rowCount;
				},
				{ timeout: 5000 }
			)
			.toBe(1);
	});
});
