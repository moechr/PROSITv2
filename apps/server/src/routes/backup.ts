import type { FastifyInstance } from 'fastify';
import { PgDumpNotAvailableError, spawnDatabaseDump } from '../backup/databaseDump.js';
import {
	assertDatabaseEmpty,
	OrdersExistError,
	PsqlFailedError,
	PsqlNotAvailableError,
	restoreDatabaseDump
} from '../backup/databaseRestore.js';
import { exportEventConfig } from '../backup/exportEventConfig.js';
import { getBackupStatus, runBackupOnce } from '../backup/scheduledBackup.js';
import { importEventConfig, importEventConfigSchema, UnknownReferenceError } from '../backup/importEventConfig.js';
import { getPool } from '../db.js';
import { eventBus } from '../events/bus.js';
import { readCombinedActionLog } from '../logging/actionLog.js';
import { readCombinedServerLog } from '../logging/fileLog.js';

/** Obergrenze für eine hochgeladene Restore-Datei -- ein Fest-Datenbestand als reines SQL ist dafür großzügig bemessen, ohne dem Server unbegrenzten Speicherverbrauch zu erlauben. */
const DATABASE_RESTORE_BODY_LIMIT = 500 * 1024 * 1024;

/** Dieselbe "das aktuelle Event"-Konvention wie in menu.ts/orderStatus.ts/printing.ts/admin.ts -- siehe dortige Begründung. */
async function currentEventId(pool: ReturnType<typeof getPool>): Promise<string | null> {
	const { rows } = await pool.query<{ id: string }>('select id from events order by created_at desc limit 1');
	return rows[0]?.id ?? null;
}

/**
 * Portable Konfigurations-Momentaufnahme zum Übertragen zwischen Systemen
 * (Ebene 11, hands-on gemeldet, 2026-08-08: "der import/export von
 * speisekarten sollte auch möglich sein... generell ein datenformat für
 * backups definieren um... komplette stände von system zu system
 * umzuziehen"). Bewusst EIN einheitliches Format statt getrennter
 * Speisekarte-/Räume-Exporte (per Rückfrage bestätigt) -- deckt alles ab,
 * was in der Verwaltung konfigurierbar ist: Speisekarte inkl. Kategorien/
 * Komponenten/Zutaten-Zuordnung, Räume & Tische, Stationen, Personal,
 * Event-Profil, Bon-Layout.
 *
 * Bewusst NICHT enthalten: Bestellhistorie/Zahlungen/Logs (Betriebsdaten,
 * kein Konfigurationsstand -- dafür ist das separat vorgemerkte pg_dump-
 * Backup für Hardware-Totalausfall gedacht, 1:1-Wiederherstellung auf ein
 * identisches System), Drucker-Instanzen/-Zuordnung (Venue-spezifische
 * Hardware, ergibt an einem neuen Standort ohnehin keinen Sinn) und der
 * Verwaltungs-PIN (Ebene 11, `events.verwaltung_pin`) -- ein Zugriffs-Geheimnis
 * gehört nicht in eine Datei, die man an andere Systeme/Personen weiterreicht.
 *
 * Cross-Referenzen (Produkt->Kategorie/Station/Zutaten, Tisch->Raum) laufen
 * bewusst über NAMEN statt IDs -- IDs sind pro System neu vergebene UUIDs,
 * Namen sind das einzige, was über Systemgrenzen hinweg stabil bleibt.
 * Setzt voraus, dass Namen innerhalb ihrer Domäne eindeutig sind (Praxis-
 * Annahme, keine DB-Constraint) -- ein Import mit doppelten Namen würde die
 * spätere Referenz einfach auf den zuletzt angelegten Eintrag auflösen.
 *
 * Import ERSETZT den kompletten aktuellen Stand jeder abgedeckten Domäne
 * (statt mit vorhandenen Daten zusammenzuführen -- per Rückfrage bestätigt:
 * einfach und vorhersehbar, wie das bestehende db/seed.ts-Muster). Dafür
 * vorab ein harter Schutz: existiert auch nur EINE Bestellung für das
 * aktuelle Event, wird der komplette Import abgelehnt -- Import ist nur für
 * ein frisches/leeres Event vorgesehen, kein Import "über" ein schon
 * laufendes Fest mit echten Daten.
 *
 * Die eigentliche Export-/Import-Logik lebt testbar in backup/
 * exportEventConfig.ts / backup/importEventConfig.ts (gleiches Muster wie
 * orders/bookOrder.ts & Co: reine, von der Route unabhängige Funktionen,
 * die Route selbst löst nur `currentEventId()` auf und trägt die
 * Transaktion).
 */
export function registerBackupRoutes(app: FastifyInstance) {
	// Nur für /database-restore gebraucht (siehe dort) -- eine hochgeladene
	// .sql-Datei ist weder JSON noch Formulardaten, Fastify kennt den
	// Content-Type ohne diesen Parser nicht und lehnt die Anfrage mit 415 ab.
	// Global registriert (kein anderer Endpunkt sendet je `application/sql`),
	// aber inhaltlich nur für diese eine Route relevant.
	app.addContentTypeParser('application/sql', { parseAs: 'string' }, (_request, body, done) => {
		done(null, body);
	});

	app.get('/export', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const payload = await exportEventConfig(pool, eventId);
		if (!payload) return reply.code(404).send({ error: 'no_event' });
		return reply.send(payload);
	});

	app.post('/import', async (request, reply) => {
		const body = importEventConfigSchema.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request', details: body.error.flatten() });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const {
			rows: [{ count }]
		} = await pool.query<{ count: string }>('select count(*) from orders where event_id = $1', [eventId]);
		if (Number(count) > 0) {
			return reply.code(409).send({
				error: 'has_history',
				message:
					'Dieses Event hat bereits Bestellungen -- ein Import würde diese unwiderruflich löschen. Import ist nur für ein frisches, leeres Event vorgesehen.'
			});
		}

		const client = await pool.connect();
		try {
			await client.query('begin');
			const summary = await importEventConfig(client, eventId, body.data);
			await client.query('commit');
			eventBus.publish({ type: 'menu' });
			return reply.send({ ok: true, summary });
		} catch (err) {
			await client.query('rollback');
			if (err instanceof UnknownReferenceError) {
				return reply.code(400).send({ error: 'invalid_reference', message: err.message });
			}
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	/**
	 * Vollständige DB-Sicherung per `pg_dump` (siehe backup/databaseDump.ts
	 * für die ausführliche Abgrenzung zum Event-Konfiguration-Export oben) --
	 * exakter "so wie es gerade ist"-Schnappschuss inkl. Bestellhistorie,
	 * für Disaster Recovery auf einem identischen System, kein
	 * Übertragen-zwischen-Systemen-Format.
	 */
	app.get('/database-backup', async (request, reply) => {
		const databaseUrl = process.env.DATABASE_URL;
		if (!databaseUrl) return reply.code(500).send({ error: 'no_database_url', message: 'DATABASE_URL ist nicht gesetzt.' });

		let dump;
		try {
			dump = await spawnDatabaseDump(databaseUrl);
		} catch (err) {
			const message = err instanceof Error ? err.message : 'pg_dump konnte nicht gestartet werden.';
			if (!(err instanceof PgDumpNotAvailableError)) request.log.error(err);
			return reply.code(500).send({ error: 'pg_dump_unavailable', message });
		}

		let stderr = '';
		dump.child.stderr.on('data', (chunk) => (stderr += chunk));
		dump.child.on('close', (code) => {
			if (code !== 0) request.log.error(`pg_dump beendete sich mit Code ${code}: ${stderr.trim()}`);
		});

		// Mit Uhrzeit (nicht nur Datum) -- bei mehreren Sicherungen am selben
		// Tag (z. B. manuell vor UND nach dem nächtlichen Redeploy) sonst
		// gleicher Dateiname, eine würde die andere beim Speichern kommentarlos
		// überschreiben. Doppelpunkte sind unter Windows in Dateinamen
		// verboten, deshalb "-" statt ":".
		const timeStamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
		reply.header('Content-Type', 'application/sql');
		reply.header('Content-Disposition', `attachment; filename="prosit-db-backup-${timeStamp}.sql"`);
		return reply.send(dump.child.stdout);
	});

	/**
	 * Kehrseite von /database-backup, über die Verwaltung erreichbar (Ebene
	 * 11, hands-on gewünscht 2026-08-18) -- siehe backup/databaseRestore.ts
	 * für die ausführliche Sicherheitsabwägung. `assertDatabaseEmpty()` läuft
	 * VOR dem eigentlichen `psql`-Aufruf, damit ein Fehltreffer auf einem
	 * laufenden Fest gar nicht erst an die Datenbank kommt.
	 */
	app.post('/database-restore', { bodyLimit: DATABASE_RESTORE_BODY_LIMIT }, async (request, reply) => {
		const databaseUrl = process.env.DATABASE_URL;
		if (!databaseUrl) return reply.code(500).send({ error: 'no_database_url', message: 'DATABASE_URL ist nicht gesetzt.' });

		const sql = request.body;
		if (typeof sql !== 'string' || sql.trim().length === 0) {
			return reply.code(400).send({ error: 'invalid_request', message: 'Keine SQL-Datei erhalten.' });
		}

		const pool = getPool();
		try {
			await assertDatabaseEmpty(pool);
		} catch (err) {
			if (err instanceof OrdersExistError) return reply.code(409).send({ error: 'has_history', message: err.message });
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		}

		try {
			await restoreDatabaseDump(databaseUrl, sql);
		} catch (err) {
			if (err instanceof PsqlNotAvailableError) return reply.code(500).send({ error: 'psql_unavailable', message: err.message });
			if (err instanceof PsqlFailedError) {
				request.log.error(`psql restore fehlgeschlagen: ${err.stderr}`);
				return reply
					.code(500)
					.send({ error: 'restore_failed', message: `Wiederherstellung fehlgeschlagen: ${err.stderr || err.message}` });
			}
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		}

		// Grobkörnig beide Events auslösen -- nach einem Restore hat sich
		// potenziell wirklich ALLES geändert (anderes Event, andere Speisekarte,
		// andere Bestellungen), kein gezielteres Ereignis wäre hier ehrlicher.
		eventBus.publish({ type: 'menu' });
		eventBus.publish({ type: 'orders' });
		return reply.send({ ok: true });
	});

	/**
	 * Debug-Log für den Feldbetrieb herunterladen (hands-on vorgemerkt,
	 * 2026-08-17) -- siehe logging/fileLog.ts für die Begründung (rotierendes
	 * Logfile neben stdout, zwei Generationen). Liefert beide Generationen
	 * zusammen, ältere zuerst, damit ein Vorfall kurz nach einer Rotation
	 * nicht in der Mitte abgeschnitten wird.
	 */
	app.get('/server-log', async (_request, reply) => {
		const timeStamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
		reply.header('Content-Type', 'text/plain; charset=utf-8');
		reply.header('Content-Disposition', `attachment; filename="prosit-server-log-${timeStamp}.log"`);
		return reply.send(readCombinedServerLog());
	});

	/**
	 * Transaktionsprotokoll herunterladen (siehe logging/actionLog.ts) --
	 * gleiches Muster wie /server-log, eigener Endpunkt statt eines
	 * gemeinsamen mit Filter-Parameter: zwei unabhängige Dateien, zwei
	 * unabhängige Downloads, kein Grund für einen gemeinsamen Endpunkt.
	 */
	app.get('/action-log', async (_request, reply) => {
		const timeStamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
		reply.header('Content-Type', 'text/plain; charset=utf-8');
		reply.header('Content-Disposition', `attachment; filename="prosit-action-log-${timeStamp}.log"`);
		return reply.send(readCombinedActionLog());
	});

	/**
	 * Zustand der automatischen Sicherung (siehe backup/scheduledBackup.ts).
	 *
	 * Der Endpunkt ist kein Beiwerk, sondern der Kern der Sache: Eine
	 * Sicherung, die still im Hintergrund fehlschlägt, ist schlimmer als
	 * gar keine -- sie wiegt in Sicherheit, und man merkt es genau dann,
	 * wenn man sie braucht. Deshalb steht Erfolg UND Fehler sichtbar in der
	 * Verwaltung, nicht nur im Serverlog.
	 */
	app.get('/backup-status', async (_request, reply) => {
		return reply.send(getBackupStatus());
	});

	/**
	 * Sicherung sofort auslösen -- für "funktioniert das überhaupt?" ohne bis
	 * zum nächsten Intervall zu warten. Genau der Handgriff, den man beim
	 * Aufbau EINMAL macht, statt am Festtag zu hoffen.
	 */
	app.post('/backup-now', async (request, reply) => {
		const status = getBackupStatus();
		if (!status.enabled) {
			return reply
				.code(400)
				.send({ error: 'backup_disabled', message: 'Automatische Sicherung ist nicht eingeschaltet (BACKUP_DIR fehlt).' });
		}
		const databaseUrl = process.env.DATABASE_URL;
		if (!databaseUrl) return reply.code(500).send({ error: 'no_database_url', message: 'DATABASE_URL ist nicht gesetzt.' });

		await runBackupOnce(databaseUrl, {
			info: (msg) => request.log.info(msg),
			error: (msg) => request.log.error(msg)
		});
		return reply.send(getBackupStatus());
	});
}
