import cors from '@fastify/cors';
import Fastify from 'fastify';
import { registerAdminRoutes } from './routes/admin.js';
import { registerBackupRoutes } from './routes/backup.js';
import { registerBroadcastRoutes } from './routes/broadcasts.js';
import { registerDirektverkaufRoutes } from './routes/direktverkauf.js';
import { registerEventRoutes } from './routes/events.js';
import { registerMenuRoutes } from './routes/menu.js';
import { registerOrderRoutes } from './routes/orders.js';
import { registerOrderStatusRoutes } from './routes/orderStatus.js';
import { registerPrintingRoutes } from './routes/printing.js';
import { registerReportRoutes } from './routes/reports.js';

/** Getrennt von index.ts, damit Tests eine Instanz bauen können, ohne einen Port zu binden. */
export function buildApp() {
	const app = Fastify({ logger: true });

	// methods explizit, sonst leitet @fastify/cors die Preflight-Antwort aus dem
	// zuerst registrierten Match ab und lässt PATCH weg — der Browser blockt dann
	// den eigentlichen Request nach einem scheinbar erfolgreichen Preflight (204),
	// ganz ohne Fehler im Server-Log, weil er nie ankommt.
	// exposedHeaders ebenso explizit nötig: ohne das landet ein eigener
	// Response-Header (hier X-Finished-History-Hours/-Limit, siehe
	// orderStatus.ts) zwar in der Antwort, ist per Default-CORS-Verhalten
	// aber für `res.headers.get(...)` im Browser unsichtbar (nur eine kleine
	// Safelist ist ohne diese Angabe lesbar) — kein Fehler, einfach `null`.
	// Content-Disposition ebenfalls: ohne das lesen die Download-Buttons
	// (Sicherung/Auswertung) den vom Server vorgeschlagenen Dateinamen nie
	// wirklich aus (fallen auf ihren eigenen Fallback-Namen zurück, statt
	// zu scheitern -- aber eben nur mit generischem statt hilfreichem Namen).
	app.register(cors, {
		origin: true,
		methods: ['GET', 'POST', 'PATCH', 'DELETE'],
		exposedHeaders: ['X-Finished-History-Hours', 'X-Finished-History-Limit', 'Content-Disposition']
	});

	app.get('/health', async () => ({ ok: true }));

	registerOrderRoutes(app);
	registerOrderStatusRoutes(app);
	registerMenuRoutes(app);
	registerEventRoutes(app);
	registerPrintingRoutes(app);
	registerAdminRoutes(app);
	registerBroadcastRoutes(app);
	registerBackupRoutes(app);
	registerReportRoutes(app);
	registerDirektverkaufRoutes(app);

	return app;
}
