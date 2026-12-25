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
import { fehlertext, meldung } from '../i18n/meldungen.js';
import { runMigrations } from '../migrations.js';
import { ortsZeitDateiname } from '../zeit.js';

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
 * **Seit Profil v2 (Migration 0039) sind Drucker enthalten** -- Instanzen,
 * Adressen, Stations- und POS-Zuordnung, gekoppelte Agenten und Geräte-Rollen.
 * Bis dahin waren sie ausgeschlossen, begründet mit "venue-spezifische
 * Hardware, ergibt an einem neuen Standort ohnehin keinen Sinn". Diese
 * Begründung kippt, sobald derselbe Hardware-Satz zwischen Festen wandert
 * (hands-on 2026-08-27) -- dann ist genau das der wertvollste Teil. Für das
 * eine, was sich dabei WIRKLICH ändert (die Adressen), gibt es stattdessen
 * einen Prüfschritt: Sie kommen als "ungeprüft" an und werden erst durch
 * einen erfolgreichen Testdruck bestätigt.
 *
 * Bewusst NICHT enthalten: Bestellhistorie/Zahlungen/Logs (Betriebsdaten,
 * kein Konfigurationsstand -- dafür ist die vollständige pg_dump-Sicherung
 * da) und der Verwaltungs-PIN sowie die Personal-PINs -- ein Zugriffs-
 * Geheimnis gehört nicht in eine Datei, die man weiterreicht und klont.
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
		/**
		 * Auf einem **fabrikfrischen** System gibt es noch gar kein Event --
		 * dann legt der Import selbst eines an, mit dem Namen aus dem Profil.
		 *
		 * Ohne das war genau der Fall unmöglich, für den das Festprofil
		 * überhaupt gebaut wurde: Server neu aufgesetzt, Profil drauf, fertig.
		 * Stattdessen antwortete jede Route "no_event", und ein Event ließ
		 * sich nirgends anlegen außer über die Demodaten -- man musste also
		 * erst eine Vorführinstallation erzeugen, um sie danach zu
		 * überschreiben. Aufgefallen beim ersten echten Ausrollen auf einen
		 * leeren Knoten (2026-08-27).
		 */
		const eventId =
			(await currentEventId(pool)) ??
			(await pool.query<{ id: string }>('insert into events (name) values ($1) returning id', [body.data.event.name]))
				.rows[0].id;

		const {
			rows: [{ count }]
		} = await pool.query<{ count: string }>('select count(*) from orders where event_id = $1', [eventId]);
		if (Number(count) > 0) {
			return reply.code(409).send({
				error: 'has_history',
				message: meldung(request, 'import.hatBestellungen')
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
				return reply.code(400).send({ error: 'invalid_reference', message: fehlertext(request, err) });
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
		if (!databaseUrl) return reply.code(500).send({ error: 'no_database_url', message: meldung(request, 'backup.keineDatenbankUrl') });

		let dump;
		try {
			dump = await spawnDatabaseDump(databaseUrl);
		} catch (err) {
			const message = err instanceof Error ? fehlertext(request, err) : meldung(request, 'backup.pgDumpStart');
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
		const timeStamp = ortsZeitDateiname();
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
		if (!databaseUrl) return reply.code(500).send({ error: 'no_database_url', message: meldung(request, 'backup.keineDatenbankUrl') });

		const sql = request.body;
		if (typeof sql !== 'string' || sql.trim().length === 0) {
			return reply.code(400).send({ error: 'invalid_request', message: meldung(request, 'backup.keineSqlDatei') });
		}

		const pool = getPool();
		try {
			await assertDatabaseEmpty(pool);
		} catch (err) {
			if (err instanceof OrdersExistError) return reply.code(409).send({ error: 'has_history', message: fehlertext(request, err) });
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		}

		try {
			await restoreDatabaseDump(databaseUrl, sql);
		} catch (err) {
			if (err instanceof PsqlNotAvailableError) return reply.code(500).send({ error: 'psql_unavailable', message: fehlertext(request, err) });
			if (err instanceof PsqlFailedError) {
				request.log.error(`psql restore fehlgeschlagen: ${err.stderr}`);
				return reply
					.code(500)
					.send({ error: 'restore_failed', message: meldung(request, 'backup.wiederherstellungFehlgeschlagen', { grund: err.stderr || err.message }) });
			}
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		}

		// Ein Dump aus einer älteren Version bringt das alte Schema mit zurück.
		// Migrationen laufen sonst nur beim Start -- bis zum nächsten Neustart
		// antworteten /menu, /stations u. a. mit 500 ("column does not exist").
		try {
			await runMigrations(databaseUrl, (msg) => request.log.info(`[migrate] ${msg}`));
		} catch (err) {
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
		const timeStamp = ortsZeitDateiname();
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
		const timeStamp = ortsZeitDateiname();
		reply.header('Content-Type', 'text/plain; charset=utf-8');
		reply.header('Content-Disposition', `attachment; filename="prosit-action-log-${timeStamp}.log"`);
		return reply.send(readCombinedActionLog());
	});

	/**
	 * Nächstes Fest vorbereiten: Bestellungen, Zahlungen und Mitteilungen des
	 * letzten Fests löschen, die komplette Einrichtung behalten.
	 *
	 * **Warum es das braucht:** Ein Festprofil (`POST /import`) lässt sich
	 * bewusst NICHT über ein Event mit Bestellungen legen -- der Schutz ist
	 * richtig, sonst risse ein Fehlgriff mitten im Fest die Historie weg. Damit
	 * gab es aber auch keinen Weg mehr, ein benutztes System für das nächste
	 * Fest herzurichten: Der Hardware-Satz wandert weiter, und die Bestellungen
	 * vom letzten Wochenende stehen im Weg. Genau diese Lücke schließt das
	 * hier (hands-on 2026-08-27, Szenario "gleiche Hardware, wechselnde Feste").
	 *
	 * **Sichert vorher automatisch**, sofern eine Sicherung eingerichtet ist.
	 * Das ist der Punkt: Diese Aktion vernichtet die Abrechnungsgrundlage eines
	 * ganzen Fests. Sie erst zu sichern und dann zu löschen kostet Sekunden --
	 * sie ungesichert zu löschen kann eine Vereinskasse kosten. Ist keine
	 * Sicherung eingerichtet, wird abgelehnt statt stillschweigend gelöscht.
	 *
	 * Bestand wird NICHT zurückgesetzt: Was noch im Regal steht, weiß nur der
	 * Verein -- eine erfundene Zahl wäre schlechter als die alte.
	 */
	app.post('/naechstes-fest', async (request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const status = getBackupStatus();
		if (!status.enabled) {
			return reply.code(409).send({
				error: 'kein_backup',
				message: meldung(request, 'backup.ohneSicherung')
			});
		}

		const databaseUrl = process.env.DATABASE_URL;
		if (!databaseUrl) return reply.code(500).send({ error: 'no_database_url' });

		await runBackupOnce(databaseUrl, {
			info: (msg) => request.log.info(msg),
			error: (msg) => request.log.error(msg)
		});
		const nachSicherung = getBackupStatus();
		if (nachSicherung.lastError) {
			// Die Sicherung ist der einzige Grund, warum das hier überhaupt
			// verantwortbar ist. Schlägt sie fehl, wird nicht gelöscht.
			return reply.code(500).send({
				error: 'sicherung_fehlgeschlagen',
				message: meldung(request, 'backup.sicherungVorLoeschen', { fehler: nachSicherung.lastError })
			});
		}

		const client = await pool.connect();
		try {
			await client.query('begin');
			// Zahlungen hängen an `tables`, nicht an `orders` -- ein reines
			// `delete from orders` ließe sie stehen (Migration 0006).
			const { rowCount: zahlungen } = await client.query(
				'delete from payments where table_id in (select id from tables where event_id = $1)',
				[eventId]
			);
			// Bestellungen cascaden auf order_lines -> order_line_components und print_jobs.
			const { rowCount: bestellungen } = await client.query('delete from orders where event_id = $1', [eventId]);
			const { rowCount: mitteilungen } = await client.query('delete from broadcasts where event_id = $1', [eventId]);
			await client.query('delete from telemetrie where event_id = $1', [eventId]);
			// Neuer Messlauf: Was Handys noch vom alten Fest im Puffer haben, wird verworfen.
			await client.query('update events set telemetrie_lauf = gen_random_uuid() where id = $1', [eventId]);
			await client.query('commit');

			request.log.warn(
				`[naechstes-fest] geleert: ${bestellungen} Bestellungen, ${zahlungen} Zahlungen, ${mitteilungen} Mitteilungen (Sicherung: ${nachSicherung.lastFile})`
			);
			eventBus.publish({ type: 'orders' });
			// Die Geräte holen sich mit den Event-Einstellungen den neuen Messlauf.
			eventBus.publish({ type: 'menu' });
			return reply.send({
				ok: true,
				gesichertAls: nachSicherung.lastFile,
				geloescht: { bestellungen, zahlungen, mitteilungen }
			});
		} catch (err) {
			await client.query('rollback');
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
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
				.send({ error: 'backup_disabled', message: meldung(request, 'backup.nichtEingeschaltet') });
		}
		const databaseUrl = process.env.DATABASE_URL;
		if (!databaseUrl) return reply.code(500).send({ error: 'no_database_url', message: meldung(request, 'backup.keineDatenbankUrl') });

		await runBackupOnce(databaseUrl, {
			info: (msg) => request.log.info(msg),
			error: (msg) => request.log.error(msg)
		});
		return reply.send(getBackupStatus());
	});
}
