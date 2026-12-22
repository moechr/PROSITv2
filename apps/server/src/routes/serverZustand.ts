import { statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { getPool } from '../db.js';
import { haStatus } from '../haStatus.js';
import { zertifikatStand } from '../zertifikat.js';
import { getBackupStatus } from '../backup/scheduledBackup.js';
import { deviceRegistry } from '../devices/registry.js';

/**
 * Zustand dieses Servers für die Ampel in der Verwaltung (Merkliste "Server-
 * Infos", Stufe 1, entschieden 2026-12-16). Nur Rohdaten, die der Server
 * ohnehin kennt -- kein Eingriff am Host. Was davon gelb oder rot ist,
 * entscheidet eine einzige Stelle im Web (lib/serverZustand.ts), damit die
 * Regel nicht doppelt gepflegt wird.
 *
 * Nur für die Verwaltung (auth/requireAuth.ts): Plattenplatz, Gerätenamen und
 * Sicherungsstand sind Betriebsinterna, anders als /health.
 */

const here = dirname(fileURLToPath(import.meta.url));

async function platte(): Promise<{ belegtProzent: number; freiBytes: number } | null> {
	// Das Sicherungsverzeichnis liegt auf der Platte des Hosts (Bind-Mount) --
	// genau die, die volllaufen kann. Ohne Sicherung das Log-Volume.
	const pfad = process.env.BACKUP_DIR || process.env.PROSIT_LOG_DIR || join(here, '..', '..', 'logs');
	try {
		const s = await statfs(pfad);
		const gesamt = s.blocks * s.bsize;
		const frei = s.bavail * s.bsize;
		if (gesamt <= 0) return null;
		return { belegtProzent: Math.round(((gesamt - frei) / gesamt) * 100), freiBytes: frei };
	} catch {
		return null;
	}
}

/** Auch Teil des Diagnosepakets (routes/diagnose.ts) -- deshalb eigene Funktion. */
export async function sammleServerZustand() {
		const pool = getPool();
		const [ha, platz] = await Promise.all([haStatus(), platte()]);

		let dbBytes: number | null = null;
		let fehlend: string[] = [];
		try {
			const { rows } = await pool.query<{ groesse: string }>('select pg_database_size(current_database()) as groesse');
			dbBytes = Number(rows[0]?.groesse ?? 0) || null;
			const { rows: zuordnungen } = await pool.query<{ device_id: string; name: string | null }>(
				`select device_id, name from device_roles
				 where event_id = (select id from events order by created_at desc limit 1)`
			);
			const online = new Set(deviceRegistry.liste().filter((g) => g.online).map((g) => g.id));
			fehlend = zuordnungen.filter((z) => !online.has(z.device_id)).map((z) => z.name ?? z.device_id.slice(0, 8));
		} catch {
			// Datenbank gerade nicht befragbar -- das zeigt schon `ha.lage`.
		}

		const sicherung = getBackupStatus();
		return {
			knoten: process.env.KNOTEN_NAME || null,
			gitSha: process.env.GIT_SHA || null,
			jetzt: Date.now(),
			gestartetAm: Math.round(Date.now() - process.uptime() * 1000),
			ha,
			platte: platz,
			dbBytes,
			sicherung: {
				eingeschaltet: sicherung.enabled,
				intervallMinuten: sicherung.intervalMinutes,
				letzteAm: sicherung.lastSuccessAt,
				fehlerAm: sicherung.lastErrorAt,
				fehler: sicherung.lastError
			},
			geraete: {
				online: deviceRegistry.liste().filter((g) => g.online).length,
				fehlend
			},
			zertifikat: zertifikatStand()
		};
}

export function registerServerZustandRoutes(app: FastifyInstance) {
	app.get('/server-zustand', async (_request, reply) => reply.send(await sammleServerZustand()));
}
