import pg from 'pg';
import { buildApp } from './app.js';
import { startScheduledDemoReset } from './admin/scheduledDemoReset.js';
import { startScheduledBackup } from './backup/scheduledBackup.js';
import { getPool } from './db.js';
import { runMigrations } from './migrations.js';
import { startSpooler } from './printing/spooler.js';
import { istPrimary } from './rolle.js';
import { telemetrieAnnahme } from './telemetrie/annahme.js';
import { startTelemetrie } from './telemetrie/schreiben.js';

/** Ist die Datenbank ein Replikat? Eigene Verbindung, der Pool entsteht erst mit der App. */
async function replikat(url: string): Promise<boolean> {
	const client = new pg.Client({ connectionString: url });
	await client.connect();
	try {
		const { rows } = await client.query<{ r: boolean }>('select pg_is_in_recovery() as r');
		return rows[0]?.r === true;
	} finally {
		await client.end().catch(() => {});
	}
}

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
			// Auf einem Replikat (Cluster, konzept-cluster.md Abschnitt 4) nicht
			// migrieren: Es ist schreibgeschützt, die Migration scheiterte, und der
			// Server startete nie. Das Schema kommt per Replikation vom Primary.
			if (await replikat(process.env.DATABASE_URL)) {
				console.log('[migrate] Datenbank ist Replikat, Migrationen laufen nur auf dem Primary.');
				break;
			}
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
// Spooler, Sicherung und Demo-Reset starten auf JEDEM Knoten und prüfen vor
// jedem Durchlauf selbst, ob ihre Datenbank gerade Primary ist (rolle.ts).
// Früher blieben sie per `PROSIT_STANDBY=true` auf dem Standby ganz aus, und
// `ha-failover.sh` musste den Dienst beim Befördern neu starten. Unter Patroni
// (konzept-cluster.md, Abschnitt 4) wechselt die Rolle aber ohne Neustart.
// Auf einem Replikat würde der Spooler sonst Bons drucken, deren
// abschließendes Update dann scheitert: doppelte Bons alle 15 Sekunden.
//
// Der Claim per `for update skip locked` in spooler.ts schützt zusätzlich,
// wenn zwei Prozesse auf DERSELBEN beschreibbaren Datenbank arbeiten.
const primary = () => istPrimary(getPool());
startSpooler(getPool());
// Schreibt gesammelte Telemetrie gebündelt weg (telemetrie/schreiben.ts).
startTelemetrie(getPool(), telemetrieAnnahme, (msg) => app.log.warn(msg), primary);
// Automatische Datensicherung (siehe backup/scheduledBackup.ts), aus
// denselben zwei Gründen hier statt in `buildApp()`: eigener Timer und
// echte Schreibvorgänge auf der Platte.
startScheduledBackup(
	process.env.DATABASE_URL,
	{
		info: (msg) => app.log.info(msg),
		error: (msg) => app.log.error(msg)
	},
	primary
);
// Automatischer Datenreset auf einer öffentlichen Vorführinstanz (siehe
// admin/scheduledDemoReset.ts), aus denselben Gründen hier.
startScheduledDemoReset(
	getPool(),
	{
		info: (msg) => app.log.info(msg),
		error: (msg) => app.log.error(msg)
	},
	primary
);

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
	// Damit sich später sagen lässt, mit welchem Stand ein Fest lief.
	.then(() => app.log.info(`PROSIT ${process.env.GIT_SHA || 'unbekannt'} gestartet`))
	.catch((err) => {
		app.log.error(err);
		process.exit(1);
	});
