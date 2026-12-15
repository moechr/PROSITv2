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
	let verloren = false;
	client.on('notification', () => wakeAll());
	client.on('error', (err) => {
		if (verloren) return;
		verloren = true;
		console.error('[jobSignal] LISTEN-Verbindung verloren, verbinde neu:', err.message);
		if (listenClient === client) listenClient = null;
		// Mit Fehler zurückgeben: Der Pool verwirft die Verbindung, statt sie
		// kaputt an die nächste Anfrage weiterzureichen.
		client.release(err);
		// Alle Wartenden wecken: lieber einmal umsonst nachschauen, als bis zum
		// Ablauf ihrer Frist auf ein Signal zu warten, das nicht mehr kommt.
		wakeAll();
		void verbinden();
	});
	try {
		await client.query(`listen ${CHANNEL}`);
	} catch (err) {
		if (!verloren) {
			verloren = true;
			client.release(err as Error);
		}
		throw err;
	}
	listenClient = client;
}

let verbindetGerade = false;

/**
 * Baut die LISTEN-Verbindung auf und versucht es weiter, bis es klappt.
 *
 * Früher gab es genau einen neuen Versuch nach einer Sekunde. War die
 * Datenbank dann noch nicht zurück (Lasttest 2026-10-29: 20 s Ausfall), blieb
 * das Signal für immer weg: Bons kamen nur noch über die Sicherheitsabfrage
 * des Spoolers (15 s) und das Ende des Long-Polls der Agenten (25 s).
 */
async function verbinden(): Promise<void> {
	if (verbindetGerade) return;
	verbindetGerade = true;
	try {
		let warReplikat = false;
		for (let versuch = 0; poolRef && !listenClient; versuch++) {
			try {
				await connect(poolRef);
				if (warReplikat) console.log('[jobSignal] Datenbank ist jetzt Primary, LISTEN steht.');
				else if (versuch > 0) console.error('[jobSignal] LISTEN-Verbindung wieder da.');
				wakeAll();
			} catch (err) {
				// Auf einem Replikat ist LISTEN verboten ("cannot execute LISTEN
				// during recovery"). Im Cluster ist das der Normalzustand, kein
				// Fehler (konzept-cluster.md, Abschnitt 4). Alle 2 s nachsehen, damit
				// das Signal nach einer Beförderung schnell wieder steht. Gedruckt
				// wird auf einem Replikat ohnehin nicht (rolle.ts).
				if (istReplikatFehler(err)) {
					if (!warReplikat) console.log('[jobSignal] Datenbank ist Replikat, LISTEN wartet auf die Beförderung.');
					warReplikat = true;
					await new Promise((r) => setTimeout(r, 2000).unref?.());
					continue;
				}
				if (versuch === 0) console.error('[jobSignal] LISTEN fehlgeschlagen, versuche weiter:', (err as Error).message);
				await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** versuch, 15_000)).unref?.());
			}
		}
	} finally {
		verbindetGerade = false;
	}
}

/** 25006 = read_only_sql_transaction, so meldet Postgres LISTEN im Recovery-Modus. */
export function istReplikatFehler(err: unknown): boolean {
	const e = err as { code?: string; message?: string };
	return e?.code === '25006' || /during recovery/i.test(e?.message ?? '');
}

export function startJobSignal(pool: pg.Pool): void {
	poolRef = pool;
	if (listenClient) return;
	void verbinden();
}

/** Nur für Tests/Diagnose: die Backend-PID der LISTEN-Verbindung, `null` ohne Verbindung. */
export async function listenBackendPid(): Promise<number | null> {
	if (!listenClient) return null;
	const { rows } = await listenClient.query<{ pid: number }>('select pg_backend_pid() as pid');
	return rows[0]?.pid ?? null;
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
