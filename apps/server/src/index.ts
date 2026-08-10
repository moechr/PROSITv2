import { buildApp } from './app.js';
import { getPool } from './db.js';
import { startSpooler } from './printing/spooler.js';

const app = await buildApp();
const port = Number(process.env.PORT ?? 3000);

// Bewusst hier und nicht in `buildApp()`: der Spooler öffnet TCP-Verbindungen
// zu echten Druckern und läuft auf einem Timer -- `buildApp()` soll
// nebenwirkungsfrei bleiben, damit Tests eine App-Instanz bauen können, ohne
// dass im Hintergrund gedruckt wird (siehe Kommentar dort). Holt beim Start
// auch die Jobs nach, die vor einem Neustart liegen geblieben sind.
startSpooler(getPool());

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
