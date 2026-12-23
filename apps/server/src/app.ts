import compress from '@fastify/compress';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import pino from 'pino';
import { fileLogStream } from './logging/fileLog.js';
import { haStatus } from './haStatus.js';
import { zertifikatStand } from './zertifikat.js';
import { registerAuthHook } from './auth/requireAuth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerBackupRoutes } from './routes/backup.js';
import { registerBroadcastRoutes } from './routes/broadcasts.js';
import { registerDemoRoutes } from './routes/demo.js';
import { registerDirektverkaufRoutes } from './routes/direktverkauf.js';
import { registerEventRoutes } from './routes/events.js';
import { registerMenuRoutes } from './routes/menu.js';
import { registerMesswerteRoutes } from './routes/messwerte.js';
import { registerTelemetrieRoutes } from './routes/telemetrie.js';
import { registerServerZustandRoutes } from './routes/serverZustand.js';
import { registerDiagnoseRoutes } from './routes/diagnose.js';
import { registerProvisioningRoutes } from './routes/provisioning.js';
import { registerOrderRoutes } from './routes/orders.js';
import { registerOrderStatusRoutes } from './routes/orderStatus.js';
import { registerPrintingRoutes } from './routes/printing.js';
import { registerReportRoutes } from './routes/reports.js';
import { instanzArt } from './instanz.js';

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
	// `trustProxy: true` -- ohne das ist `request.ip` in JEDEM Deployment
	// dieses Projekts falsch, nicht nur in einem Randfall: Der Server ist nie
	// direkt erreichbar, immer nur über Caddy davor (siehe
	// infra/docker-compose.*.yml -- `server` hat dort bewusst KEINEN `ports:`-
	// Eintrag, ist also selbst innerhalb des Docker-Netzes nur für Caddy/Web
	// erreichbar). Ohne `trustProxy` sieht Fastify als Absender jeder Anfrage
	// immer nur Caddys eigene Container-IP -- das Rate-Limit (siehe unten)
	// zählt dadurch NICHT pro Besucher, sondern in einen einzigen, von ALLEN
	// gleichzeitigen Besuchern GEMEINSAM geteilten Topf. Real aufgefallen
	// 2026-09-01 auf der öffentlichen Cloud-Demo: zwei Personen, die
	// gemeinsam durchklickten, lösten dadurch für ALLE gerade anwesenden
	// Besucher einen scheinbaren Ausfall aus (429), weit unterhalb dessen,
	// was ein einzelner Besucher je auslösen würde. Sicher, weil der Server
	// nie direkt erreichbar ist: Niemand kann Caddy umgehen und sich per
	// gefälschtem `X-Forwarded-For` eine andere IP unterschieben.
	const app = Fastify({ loggerInstance, trustProxy: true });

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
	// `origin: true` (jeder Origin erlaubt) ist der langjährige Standard hier
	// und bleibt es für alle bisherigen Betriebsarten (Fest-WLAN, VPN-Demo) --
	// die Anmeldung dieser App trägt ihr Token per `Authorization`-Header aus
	// dem `localStorage`, nicht per Cookie, ein fremder Origin kommt an dieses
	// Token also ohnehin nicht heran, CORS ist hier also eher Absicherung
	// gegen unbeabsichtigten Missbrauch offener Lesezugriffe als die
	// tragende Schranke. Für eine ÖFFENTLICHE Vorführung (Ebene 12,
	// `CORS_ORIGIN`, kommagetrennt) trotzdem einschränkbar: Auf einer
	// Instanz, die buchstäblich jeder im Internet erreicht, soll wenigstens
	// nicht jede beliebige fremde Seite per Skript unbemerkt gegen die API
	// reden können. Ohne gesetztes `CORS_ORIGIN` unverändert `origin: true`.
	const corsOrigin = process.env.CORS_ORIGIN
		? process.env.CORS_ORIGIN.split(',')
				.map((o) => o.trim())
				.filter(Boolean)
		: true;
	await app.register(cors, {
		origin: corsOrigin,
		methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
		// `Date` für den Uhrabgleich der Geräte (web: clockSync.svelte.ts). Hinter
		// Caddy ist alles ein Origin, dort ging es schon immer; bei getrennten
		// Ports (Entwicklung) blieb der Abgleich sonst still wirkungslos.
		exposedHeaders: ['Date', 'X-Finished-History-Hours', 'X-Finished-History-Limit', 'Content-Disposition']
	});

	// Rate-Limit (Ebene 12, öffentliche Vorführung): Ohne das könnte jemand
	// `POST /login` gegen die -- absichtlich ohne PIN erreichbare -- Namens-
	// liste durchprobieren, oder die Instanz einfach mit Anfragen fluten. Ein
	// einziges globales Limit statt einer Route-für-Route-Konfiguration, aus
	// demselben Grund wie der globale Auth-Hook: eine künftig neue Route ist
	// automatisch mitgeschützt, statt vergessen werden zu können.
	//
	// Bewusst NUR unter `PUBLIC_DEMO` registriert, NICHT immer aktiv -- ein
	// erster Entwurf hatte das global gemacht ("kostet auf dem Festserver
	// nichts"), das stimmt fürs Fest-WLAN, aber nicht für diesen Entwicklungs-
	// server: Der volle e2e-Testlauf dieses Projekts (`npx playwright test`)
	// feuert routinemäßig weit mehr als 240 Anfragen/Minute gegen genau diese
	// `buildApp()`-Instanz -- reale Regression, beim Verifizieren dieser
	// Änderung selbst aufgefallen (`429` auf `GET /staff`, mehrere e2e-Specs
	// dadurch rot). Auf dem echten Festserver bliebe es unauffällig, aber
	// "unauffällig in Produktion" ist kein Ersatz dafür, den eigenen
	// Entwicklungs-/Testbetrieb tatsächlich laufen zu lassen.
	if (process.env.PUBLIC_DEMO === 'true') {
		await app.register(rateLimit, {
			max: 240,
			timeWindow: '1 minute',
			// SSE (`/events`) ist ein absichtlich langlebiger Dauerstream -- ein
			// einzelner Verbindungsaufbau, kein wiederholter Aufruf, zählt hier
			// deshalb nicht wie ein normaler Request.
			allowList: (request) => request.url.split('?')[0] === '/events'
		});
	}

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
	app.get('/health', async () => {
		// `lage` kommt aus dem, was die Datenbank gerade TUT (siehe
		// haStatus.ts) -- `standby` weiter aus der Umgebungsvariable, weil
		// beide Auskünfte bewusst unterschiedliche Fragen beantworten:
		// "wofür ist dieser Knoten vorgesehen" gegen "was ist er gerade
		// wirklich". Gehen die auseinander, ist genau das die Störung, die
		// am 2026-09-05 stundenlang unbemerkt blieb.
		const { lage, standbys, synchron } = await haStatus();
		return {
			ok: true,
			standby: process.env.PROSIT_STANDBY === 'true',
			lage,
			standbys,
			synchron,
			// Ablauf des TLS-Zertifikats (siehe zertifikat.ts) -- öffentlich
			// ohnehin: Jeder, der die Seite aufruft, bekommt es mitgeliefert.
			zertifikat: zertifikatStand(),
			gestartetAm,
			gitSha: process.env.GIT_SHA || null,
			// Übung/Demo/Entwicklung statt Festbetrieb (siehe instanz.ts) --
			// `null` = Festbetrieb. Die Web-App markiert danach jede Ansicht.
			instanz: instanzArt()
		};
	});

	// VOR allen Routen: sperrt standardmäßig alles Schreibende, Ausnahmen
	// stehen ausdrücklich in auth/requireAuth.ts. Damit ist eine künftig
	// hinzugefügte Route automatisch geschützt, statt versehentlich offen.
	registerAuthHook(app, { publicDemo: process.env.PUBLIC_DEMO === 'true' });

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
	registerMesswerteRoutes(app);
	registerTelemetrieRoutes(app);
	registerServerZustandRoutes(app);
	registerDiagnoseRoutes(app);

	// Nur auf einer Demo-/Vorführinstanz registriert (siehe routes/demo.ts) --
	// auf einer echten Festival-Instanz existiert /demo/reset strukturell
	// gar nicht, statt nur zur Laufzeit verboten zu sein.
	//
	// Zusätzlich NIE bei `PUBLIC_DEMO=true`, selbst wenn `DEMO_MODE` (aus
	// welchem Grund auch immer, z. B. falsch koordinierter .env-Datei) dort
	// ebenfalls gesetzt ist: Ein von außen erreichbarer manueller Reset-Knopf
	// ließe sich sonst gegen andere gerade aktive Besucher als Störung
	// missbrauchen (siehe scheduledDemoReset.ts). Bewusst hier als
	// strukturelle Bedingung statt sich darauf zu verlassen, dass
	// `infra/docker-compose.demo.yml` die beiden Variablen immer richtig
	// zueinander setzt -- dieselbe Linie wie bei
	// `GESPERRT_IM_OEFFENTLICHEN_DEMO`: die Sicherheitsgrenze muss vor der
	// Route liegen, nicht in ihr.
	if (process.env.DEMO_MODE === 'true' && process.env.PUBLIC_DEMO !== 'true') registerDemoRoutes(app);

	return app;
}
