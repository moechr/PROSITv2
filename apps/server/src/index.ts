import { buildApp } from './app.js';
import { startScheduledDemoReset } from './admin/scheduledDemoReset.js';
import { startScheduledBackup } from './backup/scheduledBackup.js';
import { getPool } from './db.js';
import { runMigrations } from './migrations.js';
import { startSpooler } from './printing/spooler.js';

// Schema zuerst, dann die App (siehe src/migrations.ts: der vergessene
// Migrationsschritt bei 0048). Scheitert eine Migration, startet der Server
// bewusst NICHT: Neuer Code gegen ein halbes Schema sähe von außen aus wie ein
// laufendes System und scheiterte erst beim ersten Buchen -- ein Absturz mit
// klarer Meldung im Log ist ehrlicher. Abschaltbar mit MIGRATE_ON_START=false.
//
// Nur eine NICHT erreichbare Datenbank wird abgewartet (bis zu 2 Minuten):
// Nach einem Stromausfall fahren Server und Postgres gleichzeitig hoch, und
// Postgres braucht beim Wiederanlauf länger. Eine fehlgeschlagene Migration
// dagegen wird nicht wiederholt -- sie scheitert beim zweiten Mal genauso.
if (process.env.MIGRATE_ON_START !== 'false' && process.env.DATABASE_URL) {
	const bis = Date.now() + 120_000;
	for (;;) {
		try {
			await runMigrations(process.env.DATABASE_URL, (msg) => console.log(`[migrate] ${msg}`));
			break;
		} catch (err) {
			const migrationsFehler = (err as Error).message.startsWith('Migration ');
			if (migrationsFehler || Date.now() > bis) {
				console.error('[migrate] Server startet nicht:', err);
				process.exit(1);
			}
			console.log(`[migrate] Datenbank noch nicht erreichbar (${(err as Error).message}), neuer Versuch in 2 s`);
			await new Promise((r) => setTimeout(r, 2000));
		}
	}
}

const app = await buildApp();
const port = Number(process.env.PORT ?? 3000);

// Bewusst hier und nicht in `buildApp()`: der Spooler öffnet TCP-Verbindungen
// zu echten Druckern und läuft auf einem Timer -- `buildApp()` soll
// nebenwirkungsfrei bleiben, damit Tests eine App-Instanz bauen können, ohne
// dass im Hintergrund gedruckt wird (siehe Kommentar dort). Holt beim Start
// auch die Jobs nach, die vor einem Neustart liegen geblieben sind.
//
// Auf dem Standby-Knoten (Ebene 10, Aktiv/Passiv-Paar) bleibt er aus. Sonst
// passiert Folgendes: Die Postgres-Replik ist zwar schreibgeschützt, aber der
// Spooler LIEST seine Jobs nur (das gelingt) und schickt die Bytes dann an den
// echten Drucker (das gelingt auch -- ein TCP-Socket weiß nichts von
// Read-only) -- erst das abschließende `update print_jobs` scheitert. Der Bon
// wäre also längst doppelt gedruckt, alle 15 Sekunden aufs Neue.
//
// Der Claim per `for update skip locked` in spooler.ts deckt denselben Fall
// zusätzlich ab, sobald beide Knoten auf DERSELBEN (beschreibbaren) Datenbank
// arbeiten; gegen eine Read-only-Replik greift er nicht, weil dort schon das
// Sperren scheitert -- deshalb beide Schutzmaßnahmen, nicht nur eine.
//
// `infra/ha-failover.sh` entfernt diese Variable beim Befördern und startet
// den Dienst neu. Gleiches Muster wie DEMO_MODE (siehe app.ts/routes/demo.ts).
if (process.env.PROSIT_STANDBY === 'true') {
	app.log.info('PROSIT_STANDBY=true -- Druck-Spooler bleibt aus (Standby-Knoten, siehe Ebene 10).');
} else {
	startSpooler(getPool());
	// Automatische Datensicherung (siehe backup/scheduledBackup.ts) -- aus
	// denselben zwei Gründen hier statt in `buildApp()`: eigener Timer und
	// echte Schreibvorgänge auf der Platte.
	//
	// Ebenfalls nur auf dem aktiven Knoten. Ein `pg_dump` gegen eine
	// Read-only-Replik funktioniert zwar, aber zwei Knoten, die in dasselbe
	// Verzeichnis sichern, erzeugen doppelte Stände und rotieren sich
	// gegenseitig weg. Nach einem Failover übernimmt der neue aktive Knoten
	// die Sicherung automatisch mit -- `ha-failover.sh` entfernt
	// PROSIT_STANDBY und startet den Dienst neu.
	startScheduledBackup(process.env.DATABASE_URL, {
		info: (msg) => app.log.info(msg),
		error: (msg) => app.log.error(msg)
	});

	// Automatischer Datenreset auf einer öffentlichen Vorführinstanz (siehe
	// admin/scheduledDemoReset.ts) -- aus denselben zwei Gründen hier statt in
	// `buildApp()`: eigener Timer und echte Schreibvorgänge in der Datenbank.
	// Ebenfalls nur auf dem aktiven Knoten, gleiche Begründung wie beim
	// Backup-Tick oben (eine öffentliche Demo läuft zwar in der Praxis kaum
	// im HA-Betrieb, aber die Guard-Klausel kostet hier nichts).
	startScheduledDemoReset(getPool(), {
		info: (msg) => app.log.info(msg),
		error: (msg) => app.log.error(msg)
	});
}

// '::' statt '0.0.0.0' -- Dual-Stack (Node/libuv löscht IPV6_V6ONLY beim Binden
// auf '::' auch unter Windows, sofern nicht explizit `ipv6Only: true` gesetzt
// ist), erreichbar sowohl über die LAN-IPv4-Adresse (Ebene 9, Handys im
// Fest-WLAN) als auch über IPv6-Loopback. Gefunden per HAR-Analyse,
// 2026-08-09: mit reinem '0.0.0.0' (IPv4-only) versuchte jede Anfrage über
// den Hostnamen "localhost" auf diesem Windows-Rechner zuerst ::1
// (Happy-Eyeballs-artiges Verhalten), scheiterte dort und fiel erst nach
// ~200ms auf 127.0.0.1 zurück -- pro Request, auf jedem Endpunkt gleichermaßen,
// unabhängig von dessen eigener Bearbeitungszeit. `apiBase` in apps/web
// (`$lib/api.ts`) leitet die Server-Adresse bewusst von `window.location.hostname`
// ab (nicht hart "localhost"), genau damit ein Handy im WLAN über die
// LAN-IP funktioniert -- betrifft also auch den Fall, dass jemand lokal
// tatsächlich per "localhost" statt "127.0.0.1" auf den Dev-Server zugreift.
app
	.listen({ port, host: '::' })
	.catch((err) => {
		app.log.error(err);
		process.exit(1);
	});
