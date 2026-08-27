import compress from '@fastify/compress';
import cors from '@fastify/cors';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import pino from 'pino';
import { fileLogStream } from './logging/fileLog.js';
import { registerAuthHook } from './auth/requireAuth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerBackupRoutes } from './routes/backup.js';
import { registerBroadcastRoutes } from './routes/broadcasts.js';
import { registerDemoRoutes } from './routes/demo.js';
import { registerDirektverkaufRoutes } from './routes/direktverkauf.js';
import { registerEventRoutes } from './routes/events.js';
import { registerMenuRoutes } from './routes/menu.js';
import { registerProvisioningRoutes } from './routes/provisioning.js';
import { registerOrderRoutes } from './routes/orders.js';
import { registerOrderStatusRoutes } from './routes/orderStatus.js';
import { registerPrintingRoutes } from './routes/printing.js';
import { registerReportRoutes } from './routes/reports.js';

/**
 * Getrennt von index.ts, damit Tests eine Instanz bauen können, ohne einen
 * Port zu binden.
 *
 * `async`, weil die Plugins **vor** den Routen fertig registriert sein
 * müssen: `app.register()` stellt nur in eine Warteschlange ein, die erst
 * bei `ready()` abgearbeitet wird -- die direkt danach synchron angemeldeten
 * Routen bauen ihre Hook-Kette dann ohne die Plugin-Hooks auf. Bei
 * @fastify/compress fiel das konkret auf: registriert, aber wirkungslos, die
 * Antworten kamen unkomprimiert (2026-08-10 real durchgemessen).
 */
export async function buildApp() {
	// Zweiter Pino-Stream neben stdout: schreibt dieselben Log-Zeilen
	// zusätzlich in eine rotierende Datei (siehe logging/fileLog.ts) --
	// jede bestehende `request.log.info/warn/error(...)`-Stelle im Projekt
	// landet damit automatisch mit im exportierbaren Logfile, ohne
	// Aufrufstellen einzeln anzufassen (hands-on vorgemerkt, 2026-08-17:
	// Debug-Log für den Feldbetrieb, herunterladbar über die Verwaltung).
	// Cast begründet: Fastifys Typen für `loggerInstance` und Pinos eigener
	// `Logger`-Typ sind strukturell dasselbe (Fastify nutzt Pino intern
	// genauso), driften aber generisch auseinander (fehlendes `msgPrefix`
	// u. ä.) -- ein bekanntes Typen-Reibungsthema zwischen den beiden
	// Paketen, zur Laufzeit ohne Wirkung.
	const loggerInstance = pino(
		{ level: 'info' },
		pino.multistream([{ stream: process.stdout }, { stream: fileLogStream }])
	) as unknown as FastifyBaseLogger;
	const app = Fastify({ loggerInstance });

	// methods explizit, sonst leitet @fastify/cors die Preflight-Antwort aus dem
	// zuerst registrierten Match ab und lässt PATCH weg — der Browser blockt dann
	// den eigentlichen Request nach einem scheinbar erfolgreichen Preflight (204),
	// ganz ohne Fehler im Server-Log, weil er nie ankommt.
	// **Diese Liste muss mit JEDEM neuen Verb wachsen.** Genau das ist beim
	// ersten PUT der Anwendung (Geräte-Zuordnung, events.ts) wieder passiert:
	// Server und Test über `app.inject()` waren grün, im Browser scheiterte
	// die Anfrage vor dem Absenden -- gefunden erst im e2e-Test.
	// exposedHeaders ebenso explizit nötig: ohne das landet ein eigener
	// Response-Header (hier X-Finished-History-Hours/-Limit, siehe
	// orderStatus.ts) zwar in der Antwort, ist per Default-CORS-Verhalten
	// aber für `res.headers.get(...)` im Browser unsichtbar (nur eine kleine
	// Safelist ist ohne diese Angabe lesbar) — kein Fehler, einfach `null`.
	// Content-Disposition ebenfalls: ohne das lesen die Download-Buttons
	// (Sicherung/Auswertung) den vom Server vorgeschlagenen Dateinamen nie
	// wirklich aus (fallen auf ihren eigenen Fallback-Namen zurück, statt
	// zu scheitern -- aber eben nur mit generischem statt hilfreichem Namen).
	await app.register(cors, {
		origin: true,
		methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
		exposedHeaders: ['X-Finished-History-Hours', 'X-Finished-History-Limit', 'Content-Disposition']
	});

	// Antwortkompression (hands-on gefragt, 2026-08-10: "mit gzip sollte es ja
	// dann auch schneller laufen?" -- ja, deutlich). Gemessen am realen
	// Stations-Schnappschuss (`/stations/:id/open-lines`, der mit Abstand
	// größten Antwort dieser App): 269 KB roh -> 33 KB gzip, also ~88 % weniger
	// bei 4 ms Rechenzeit. Das wiegt schwerer als jede Kürzung am Inhalt, weil
	// dieselbe Antwort bei JEDER Fertigmeldung an JEDES verbundene Gerät geht
	// (grobkörniges SSE-"orders"-Event, siehe events/bus.ts).
	//
	// Bewusst NUR gzip/deflate, kein Brotli: Browser senden "br" im
	// Accept-Encoding und bekämen es sonst bevorzugt -- am selben Schnappschuss
	// gemessen 26 KB (nur 7 KB besser als gzip), dafür 385 ms statt 4 ms. Auf
	// der hier vorgesehenen Mini-Hardware (Ebene 9: NUC/Raspberry) wäre das pro
	// Anfrage und Gerät völlig unverhältnismäßig.
	//
	// SSE (`/events`) ist davon unberührt: die Route ruft `reply.hijack()` auf
	// und umgeht damit Fastifys gesamte Response-Pipeline, also auch diesen
	// Hook -- wichtig, weil ein gepufferter Ereignisstrom die Live-Updates
	// genau um das kaputtmachen würde, wofür es ihn gibt.
	await app.register(compress, { global: true, encodings: ['gzip', 'deflate'] });

	/**
	 * Erreichbarkeitsprüfung -- und die einzige Stelle, an der ein Server von
	 * außen sagt, WER er ist.
	 *
	 * Bewusst mehr als `{ok:true}` (Ebene 11, Zentrale auf dem Notebook): Bei
	 * mehreren Systemen nebeneinander (aktiv, Standby, Werkbank, Demo) ist
	 * "erreichbar" die uninteressanteste Hälfte der Auskunft. Die
	 * interessante ist, ob man gerade mit dem Standby spricht und welcher
	 * Stand dort läuft -- genau die Verwechslung, die sonst erst auffällt,
	 * wenn eine Änderung "nicht wirkt".
	 *
	 * Gibt weiterhin nichts preis, was Schutz bräuchte: keine Namen, keine
	 * Zahlen, keine Konfiguration. Deshalb bleibt die Route ohne Anmeldung.
	 */
	const gestartetAm = Date.now();
	app.get('/health', async () => ({
		ok: true,
		standby: process.env.PROSIT_STANDBY === 'true',
		gestartetAm,
		gitSha: process.env.GIT_SHA || null
	}));

	// VOR allen Routen: sperrt standardmäßig alles Schreibende, Ausnahmen
	// stehen ausdrücklich in auth/requireAuth.ts. Damit ist eine künftig
	// hinzugefügte Route automatisch geschützt, statt versehentlich offen.
	registerAuthHook(app);

	registerAuthRoutes(app);
	registerOrderRoutes(app);
	registerOrderStatusRoutes(app);
	registerMenuRoutes(app);
	registerEventRoutes(app);
	registerPrintingRoutes(app);
	registerAdminRoutes(app);
	registerBroadcastRoutes(app);
	registerBackupRoutes(app);
	registerProvisioningRoutes(app);
	registerReportRoutes(app);
	registerDirektverkaufRoutes(app);

	// Nur auf einer Demo-/Vorführinstanz registriert (siehe routes/demo.ts) --
	// auf einer echten Festival-Instanz existiert /demo/reset strukturell
	// gar nicht, statt nur zur Laufzeit verboten zu sein.
	if (process.env.DEMO_MODE === 'true') registerDemoRoutes(app);

	return app;
}
