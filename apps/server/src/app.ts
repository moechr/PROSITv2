import cors from '@fastify/cors';
import Fastify from 'fastify';
import { registerEventRoutes } from './routes/events.js';
import { registerMenuRoutes } from './routes/menu.js';
import { registerOrderRoutes } from './routes/orders.js';
import { registerOrderStatusRoutes } from './routes/orderStatus.js';
import { registerPrintingRoutes } from './routes/printing.js';

/** Getrennt von index.ts, damit Tests eine Instanz bauen können, ohne einen Port zu binden. */
export function buildApp() {
	const app = Fastify({ logger: true });

	// methods explizit, sonst leitet @fastify/cors die Preflight-Antwort aus dem
	// zuerst registrierten Match ab und lässt PATCH weg — der Browser blockt dann
	// den eigentlichen Request nach einem scheinbar erfolgreichen Preflight (204),
	// ganz ohne Fehler im Server-Log, weil er nie ankommt.
	app.register(cors, { origin: true, methods: ['GET', 'POST', 'PATCH', 'DELETE'] });

	app.get('/health', async () => ({ ok: true }));

	registerOrderRoutes(app);
	registerOrderStatusRoutes(app);
	registerMenuRoutes(app);
	registerEventRoutes(app);
	registerPrintingRoutes(app);

	return app;
}
