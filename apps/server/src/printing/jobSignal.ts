import type pg from 'pg';

/**
 * Ein gemeinsamer `LISTEN print_jobs`-Kanal für alles, was auf neue
 * Druckjobs warten will (Ebene 8).
 *
 * Zwei Abnehmer: der serverseitige Spooler (`spooler.ts`, transport='network')
 * und der Long-Poll der Agent-Route (`routes/printing.ts`). Beide brauchen
 * dasselbe Signal, und beide sollen sich NICHT je eine eigene
 * Datenbankverbindung dafür greifen -- eine reicht für den ganzen Prozess.
 *
 * Warum überhaupt NOTIFY statt einfach alle 500 ms nachzuschauen: der Weg vom
 * "fertig"-Tippen bis zum Bon am Drucker soll so kurz wie möglich sein
 * (hands-on 2026-08-10: "niedrige latenz vom fertigstellen bis zum bon druck
 * ist essenziell"). Eine feste Nachschau kostet im Mittel ihr halbes
 * Intervall; das Signal kommt in Millisekunden. Postgres stellt es zudem erst
 * beim Commit zu und bei einem Rollback gar nicht -- der Wartende wird also
 * nie für einen Job geweckt, den es am Ende nicht gibt.
 */

const CHANNEL = 'print_jobs';

let listenClient: pg.PoolClient | null = null;
let poolRef: pg.Pool | null = null;
const waiters = new Set<() => void>();

function wakeAll(): void {
	for (const wake of [...waiters]) wake();
}

async function connect(pool: pg.Pool): Promise<void> {
	const client = await pool.connect();
	listenClient = client;
	client.on('notification', () => wakeAll());
	client.on('error', (err) => {
		console.error('[jobSignal] LISTEN-Verbindung verloren, verbinde neu:', err);
		listenClient = null;
		client.release();
		// Alle Wartenden wecken: lieber einmal umsonst nachschauen, als bis zum
		// Ablauf ihrer Frist auf ein Signal zu warten, das nicht mehr kommt.
		wakeAll();
		setTimeout(() => {
			if (poolRef) void connect(poolRef).catch(() => {});
		}, 1_000).unref?.();
	});
	await client.query(`listen ${CHANNEL}`);
}

export function startJobSignal(pool: pg.Pool): void {
	poolRef = pool;
	if (listenClient) return;
	void connect(pool).catch((err) => console.error('[jobSignal] LISTEN fehlgeschlagen:', err));
}

export function stopJobSignal(): void {
	if (listenClient) {
		listenClient.release();
		listenClient = null;
	}
	poolRef = null;
	waiters.clear();
}

/**
 * Wartet auf das nächste Signal, höchstens `timeoutMs`. Liefert `true`, wenn
 * ein Signal kam, `false` bei Ablauf der Frist -- der Aufrufer schaut in
 * beiden Fällen nach, das Signal ist nur die Abkürzung.
 */
export function waitForJobSignal(timeoutMs: number): Promise<boolean> {
	return new Promise((resolve) => {
		let settled = false;
		const done = (signalled: boolean) => {
			if (settled) return;
			settled = true;
			waiters.delete(wake);
			clearTimeout(timer);
			resolve(signalled);
		};
		const wake = () => done(true);
		const timer = setTimeout(() => done(false), timeoutMs);
		timer.unref?.();
		waiters.add(wake);
	});
}

/** Nur für Tests/Diagnose: wie viele warten gerade. */
export function waitingCount(): number {
	return waiters.size;
}
