import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

/**
 * Antwortzeiten, wie echte Geräte sie erleben (Lasttest, siehe
 * apps/server/load/README.md). Ein Gerät im Messmodus (`?messen=1`, siehe
 * apps/web/src/lib/messwerte.ts) schickt alle 30 Sekunden, was es seit dem
 * letzten Mal gemessen hat: je Anfrage Pfadmuster, Status und Dauer aus Sicht
 * des Geräts -- also mit WLAN, nicht nur die Zeit im Server.
 *
 * Bewusst nur im Speicher: Messwerte gehören zu einem Testlauf, nicht in die
 * Datenbank des Fests. Ein Neustart des Servers leert sie, im HA-Betrieb auch
 * ein Failover; die Geräte melden danach beim neuen Knoten weiter.
 */

const messwertSchema = z.object({
	pfad: z.string().min(1).max(120),
	methode: z.string().min(1).max(10),
	/** 0 = keine Antwort (Zeitüberschreitung, kein Netz). */
	status: z.number().int().min(0).max(999),
	ms: z.number().nonnegative().max(600_000)
});

const meldungSchema = z.object({
	deviceId: z.string().min(1).max(64),
	name: z.string().max(80).nullish(),
	rolle: z.string().max(40).nullish(),
	werte: z.array(messwertSchema).max(1000)
});

export type Messwert = z.infer<typeof messwertSchema>;
export type Meldung = z.infer<typeof meldungSchema>;

/**
 * Obergrenzen, damit ein vergessener Messmodus den Speicher nicht füllt --
 * Melden geht ohne Anmeldung (Kiosk-Stationen, siehe requireAuth.ts). Im
 * schlimmsten Fall 100 × 5000 kleine Objekte, einige zehn MB.
 */
const MAX_WERTE_JE_GERAET = 5000;
const MAX_GERAETE = 100;

interface Geraet {
	deviceId: string;
	name: string | null;
	rolle: string | null;
	werte: Messwert[];
	zuletzt: number;
}

const geraete = new Map<string, Geraet>();
let seit = Date.now();

export function messwerteLeeren(now = Date.now()): void {
	geraete.clear();
	seit = now;
}

export function messwerteMerken(meldung: Meldung, now = Date.now()): void {
	let geraet = geraete.get(meldung.deviceId);
	if (!geraet) {
		if (geraete.size >= MAX_GERAETE) return;
		geraet = { deviceId: meldung.deviceId, name: null, rolle: null, werte: [], zuletzt: now };
		geraete.set(meldung.deviceId, geraet);
	}
	geraet.name = meldung.name ?? geraet.name;
	geraet.rolle = meldung.rolle ?? geraet.rolle;
	geraet.zuletzt = now;
	geraet.werte.push(...meldung.werte);
	if (geraet.werte.length > MAX_WERTE_JE_GERAET) geraet.werte.splice(0, geraet.werte.length - MAX_WERTE_JE_GERAET);
}

export function perzentil(sortiert: number[], p: number): number {
	if (sortiert.length === 0) return 0;
	const index = Math.min(sortiert.length - 1, Math.ceil((p / 100) * sortiert.length) - 1);
	return sortiert[Math.max(0, index)];
}

export interface Kennzahlen {
	anzahl: number;
	/** Ohne Antwort oder mit 5xx -- ein 4xx ist eine Antwort des Servers, keine Störung. */
	fehler: number;
	p50: number;
	p95: number;
	p99: number;
	max: number;
}

function kennzahlen(werte: Messwert[]): Kennzahlen {
	const dauer = werte.map((w) => w.ms).sort((a, b) => a - b);
	const rund = (n: number) => Math.round(n);
	return {
		anzahl: werte.length,
		fehler: werte.filter((w) => w.status === 0 || w.status >= 500).length,
		p50: rund(perzentil(dauer, 50)),
		p95: rund(perzentil(dauer, 95)),
		p99: rund(perzentil(dauer, 99)),
		max: rund(dauer[dauer.length - 1] ?? 0)
	};
}

function jePfad(werte: Messwert[]): ({ pfad: string } & Kennzahlen)[] {
	const gruppen = new Map<string, Messwert[]>();
	for (const w of werte) {
		const schluessel = `${w.methode} ${w.pfad}`;
		const liste = gruppen.get(schluessel);
		if (liste) liste.push(w);
		else gruppen.set(schluessel, [w]);
	}
	return [...gruppen.entries()]
		.map(([pfad, liste]) => ({ pfad, ...kennzahlen(liste) }))
		.sort((a, b) => b.anzahl - a.anzahl);
}

export function auswertung() {
	const alle = [...geraete.values()];
	return {
		seit,
		gesamt: jePfad(alle.flatMap((g) => g.werte)),
		geraete: alle
			.map((g) => ({
				deviceId: g.deviceId,
				name: g.name,
				rolle: g.rolle,
				zuletzt: g.zuletzt,
				...kennzahlen(g.werte),
				jePfad: jePfad(g.werte)
			}))
			.sort((a, b) => (a.name ?? a.deviceId).localeCompare(b.name ?? b.deviceId))
	};
}

export function registerMesswerteRoutes(app: FastifyInstance) {
	app.post('/messwerte', async (request, reply) => {
		const body = meldungSchema.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });
		messwerteMerken(body.data);
		return reply.code(204).send();
	});

	app.get('/messwerte/auswertung', async (_request, reply) => reply.send(auswertung()));

	app.delete('/messwerte/auswertung', async (_request, reply) => {
		messwerteLeeren();
		return reply.code(204).send();
	});
}
