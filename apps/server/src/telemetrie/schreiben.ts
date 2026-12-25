import type pg from 'pg';
import type { TelemetrieAnnahme, WartendesPaket } from './annahme.js';

/**
 * Schreibt die gesammelten Telemetrie-Pakete alle 5 Minuten in einer einzigen
 * Anweisung. Wartet gerade jemand auf eine Datenbankverbindung, wird das
 * Schreiben ausgelassen: Bestellungen gehen vor.
 */

const ABSTAND_MS = 5 * 60 * 1000;
const FRIST_MS = 2000;
const MAX_FEHLVERSUCHE = 3;

async function einfuegen(pool: pg.Pool, pakete: WartendesPaket[]): Promise<void> {
	const client = await pool.connect();
	let kaputt = false;
	try {
		await client.query('begin');
		await client.query(`set local statement_timeout = ${FRIST_MS}`);
		// Der Verbund mit `events` verwirft Pakete eines fremden Messlaufs (altes
		// Fest) und alles, was nach dem Ausschalten noch eintrudelt.
		await client.query(
			`insert into telemetrie (id, event_id, lauf, art, von, bis, eingetroffen, knoten,
			                         device_id, geraet_name, rolle, person, daten)
			 select p.id, e.id, p.lauf, p.art, to_timestamp(p.von / 1000.0), to_timestamp(p.bis / 1000.0),
			        to_timestamp(p.eingetroffen / 1000.0), $2, p."deviceId", p.name, p.rolle, p.person, p.daten
			 from jsonb_to_recordset($1::jsonb) as p(id uuid, lauf uuid, art text, von bigint, bis bigint,
			        eingetroffen bigint, "deviceId" text, name text, rolle text, person text, daten jsonb)
			 join events e on e.telemetrie_lauf = p.lauf and e.telemetrie_enabled
			 on conflict (id) do nothing`,
			[JSON.stringify(pakete), process.env.KNOTEN_NAME || null]
		);
		await client.query('commit');
	} catch (err) {
		await client.query('rollback').catch(() => (kaputt = true));
		throw err;
	} finally {
		client.release(kaputt);
	}
}

export class TelemetrieSchreiber {
	private fehlversuche = 0;
	private laeuft = false;

	constructor(
		private pool: pg.Pool,
		private annahme: TelemetrieAnnahme,
		private log: (msg: string) => void,
		private primary: () => Promise<boolean> = async () => true
	) {}

	async schreiben(): Promise<void> {
		if (this.laeuft || this.annahme.anzahlWartend === 0) return;
		this.laeuft = true;
		const pakete = this.annahme.buendel();
		const ids = pakete.map((p) => p.id);
		try {
			const { waitingCount, idleCount, totalCount, options } = this.pool;
			if (waitingCount > 0 || (idleCount === 0 && totalCount >= (options.max ?? 10))) throw new Error('Datenbank ausgelastet');
			if (!(await this.primary())) throw new Error('Datenbank nicht beschreibbar');
			await einfuegen(this.pool, pakete);
			this.annahme.fertig(ids);
			this.fehlversuche = 0;
		} catch (err) {
			this.fehlversuche += 1;
			if (this.fehlversuche >= MAX_FEHLVERSUCHE) {
				this.annahme.verwerfen(ids);
				this.fehlversuche = 0;
				this.log(`[telemetrie] ${ids.length} Pakete nicht geschrieben: ${err instanceof Error ? err.message : String(err)}`);
			}
		} finally {
			this.laeuft = false;
		}
	}
}

export function startTelemetrie(
	pool: pg.Pool,
	annahme: TelemetrieAnnahme,
	log: (msg: string) => void,
	primary: () => Promise<boolean>
): () => void {
	const schreiber = new TelemetrieSchreiber(pool, annahme, log, primary);
	const timer = setInterval(() => void schreiber.schreiben(), ABSTAND_MS);
	timer.unref();
	return () => clearInterval(timer);
}
