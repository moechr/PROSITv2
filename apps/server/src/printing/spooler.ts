import net from 'node:net';
import type pg from 'pg';
import { buildEscPosBytes } from './escpos.js';
import { PRINT_JOB_COLUMNS, renderJob, type PrintJobRow } from './renderJob.js';
import { loadBonSettings } from './renderTicket.js';
import { startJobSignal, stopJobSignal, waitForJobSignal } from './jobSignal.js';
import { deliverableCondition, expireStaleJobs } from './jobExpiry.js';
import { istPrimary, rollenWaechter } from '../rolle.js';
import { commitAndPublish, discardPendingEvents } from '../events/bus.js';
import { nachDruckAbschliessen } from './druckAbschluss.js';

// Im Cluster wechselt die Rolle zur Laufzeit (konzept-cluster.md, Abschnitt 4).
const rolle = rollenWaechter('spooler', (msg) => console.log(msg));

/**
 * Serverseitiger Druck-Spooler für `print_instances.transport = 'network'`
 * (Ebene 8, Druckserver-Architektur, 2026-08-10).
 *
 * Ein Netzwerk-Bondrucker spricht ESC/POS über einen simplen TCP-Socket
 * (üblich Port 9100, "RAW"/JetDirect) -- der Server kann die ohnehin schon
 * fertig gerenderten Bytes also direkt hinschicken. Genau deshalb braucht
 * dieser Weg KEINE Zusatzsoftware an einer Station: kein Agent, keine
 * Installation, kein Ausspielen von Konfiguration. Für USB-Drucker geht das
 * nicht (der Prozess muss auf dem Rechner laufen, an dem das Kabel steckt) --
 * dafür ist `transport = 'agent'` und die bestehende Poll-Route gedacht.
 *
 * Bewusst ereignisgesteuert statt pollend: `notifySpooler()` wird nach dem
 * Einreihen eines Jobs aufgerufen, der Spooler läuft sofort los. Ein Poll-
 * Intervall wäre der mit Abstand größte Zeitanteil der ganzen Kette gewesen
 * (Sekunden, gegenüber 1-5 ms für den LAN-Hop zum Drucker) -- dort liegt der
 * Performance-Hebel, nicht im Standort des druckenden Prozesses.
 */

/**
 * Wartezeit vor dem n-ten Wiederholungsversuch (Index = bisherige `attempts`),
 * letzter Wert gilt ab da dauerhaft. Ein ausgeschalteter Drucker soll nicht
 * in einer Endlosschleife angerufen werden, der Job aber auch nie verloren
 * gehen -- er wird beliebig oft weiter versucht, nur immer seltener.
 */
const BACKOFF_SECONDS = [0, 2, 5, 15, 60];

/** Sicherheits-Tick: fängt ein verpasstes Signal, einen Serverneustart mit wartenden Jobs und Backoff-Wiederholungen ab. */
const SAFETY_TICK_MS = 15_000;

/** Verbindungsaufbau + Schreiben zusammen. Ein stummer, eingeschalteter Drucker darf den Spooler nicht blockieren. */
const SOCKET_TIMEOUT_MS = 5_000;

let running = false;
let rerunRequested = false;
let safetyTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Schickt die Bytes an host:port und wartet, bis sie wirklich rausgeschrieben
 * sind. Kein Retry hier drin -- das macht der Aufrufer über `attempts`, damit
 * ein Fehlversuch in der DB sichtbar wird statt nur im Log.
 */
export function sendToNetworkPrinter(
	host: string,
	port: number,
	bytes: Buffer,
	/** Nur für Tests kürzer gesetzt -- im Betrieb immer SOCKET_TIMEOUT_MS. */
	timeoutMs: number = SOCKET_TIMEOUT_MS
): Promise<void> {
	return new Promise((resolve, reject) => {
		const socket = new net.Socket();
		let settled = false;
		const done = (err?: Error) => {
			if (settled) return;
			settled = true;
			socket.destroy();
			err ? reject(err) : resolve();
		};

		// Sind die Bytes einmal rausgeschrieben, gilt der Druck als erfolgt --
		// auch wenn die Gegenstelle die Verbindung danach offen lässt. Das ist
		// hier die entscheidende Unterscheidung: ein Bondrucker antwortet auf
		// einen Druckauftrag nichts, und etliche Modelle schicken nach dem
		// Empfang kein zeitnahes FIN zurück. Würde erst 'close' als Erfolg
		// zählen, liefe so ein Drucker in die Zeitüberschreitung, der Job
		// würde als fehlgeschlagen gewertet und erneut zugestellt -- also
		// DOPPELT gedruckt. Ein Fehlschlag ist deshalb nur, was VOR dem
		// Rausschreiben passiert (Verbindung kommt nicht zustande, Drucker
		// aus, falscher Port) -- und genau das ist auch der Fall, den man vor
		// Ort wissen will.
		let flushed = false;

		socket.setTimeout(timeoutMs);
		socket.once('error', done);
		socket.once('timeout', () =>
			flushed ? done() : done(new Error(`Zeitüberschreitung nach ${timeoutMs} ms`))
		);
		socket.once('close', (hadError) => {
			// hadError -> der 'error'-Handler hat oben schon abgelehnt.
			if (!hadError) done();
		});
		socket.connect(port, host, () => {
			// Antwort des Geräts wegwerfen -- aber LESEN. Ohne das bleibt die
			// Leseseite angehalten, ungelesene Bytes stauen sich im Puffer, und
			// 'end'/'close' treten nie ein: der Socket läuft stattdessen in die
			// Zeitüberschreitung oben. Gemessen (2026-08-11): 5010 ms je Bon
			// gegen eine Gegenstelle, die etwas zurückschickt, gegenüber 1 ms
			// gegen eine stumme. Der Bon lag dabei längst im Drucker -- nur die
			// Bestätigung kam 5 Sekunden zu spät, und der nächste Job startete
			// erst danach.
			socket.resume();
			socket.end(bytes, () => {
				flushed = true;
			});
		});
	});
}

/** Wartende Jobs, deren Drucker per Netzwerk angebunden ist -- inkl. Backoff-Filter. */
interface PendingJob extends PrintJobRow {
	print_instance_id: string;
	event_id: string;
	host: string;
	port: number;
}

/**
 * Baut aus BACKOFF_SECONDS ein `case ... end`-Intervall. Reine Zahlen aus
 * einer Modulkonstante, keine Eingabedaten -- deshalb unbedenklich als
 * String eingesetzt (ein Bind-Parameter geht für ein `interval` an dieser
 * Stelle nicht ohne weiteres).
 */
function backoffCaseSql(): string {
	const last = BACKOFF_SECONDS.length - 1;
	const whens = BACKOFF_SECONDS.slice(0, last)
		.map((seconds, attempts) => `when j.attempts = ${attempts} then interval '${seconds} seconds'`)
		.join(' ');
	return `(case ${whens} else interval '${BACKOFF_SECONDS[last]} seconds' end)`;
}

async function loadPendingNetworkJobs(pool: pg.Pool): Promise<PendingJob[]> {
	const { rows } = await pool.query<PendingJob>(
		`select ${PRINT_JOB_COLUMNS.split(', ')
			.map((c) => `j.${c}`)
			.join(', ')},
			j.print_instance_id, i.event_id, i.host, i.port
		from print_jobs j
		join print_instances i on i.id = j.print_instance_id
		-- Dieselbe Altersgrenze wie beim Agent-Poll (jobExpiry.ts): sonst
		-- hinge es am Transport, ob ein Rückstau auf Papier landet.
		where ${deliverableCondition('j.')}
			and i.transport = 'network'
			and i.host is not null and i.port is not null
			-- Backoff, aus BACKOFF_SECONDS erzeugt statt hier fest verdrahtet --
			-- zwei Stellen mit denselben Zahlen driften garantiert auseinander.
			and (j.last_attempt_at is null or j.last_attempt_at < now() - ${backoffCaseSql()})
		order by j.created_at
		limit 50`
	);
	return rows;
}

/**
 * Liefert EINEN Job aus -- und zwar unter einer Zeilensperre, die über den
 * TCP-Schreibvorgang zum Drucker hinweg gehalten wird.
 *
 * **Warum die Sperre (Ebene 10, Redundanz):** `loadPendingNetworkJobs()` oben
 * ist ein reiner Select ohne Sperre. Läuft ein zweiter Server-Prozess gegen
 * DIESELBE Datenbank (Aktiv/Passiv-Paar, ein versehentlich doppelt
 * gestarteter Stack, zwei sich beim Neustart überlappende Prozesse), sehen
 * beide denselben wartenden Job, und beide schicken die Bytes an den echten
 * Drucker -- der Bon kommt doppelt heraus. Das `update` danach würde das
 * nicht mehr verhindern: Papier ist zu dem Zeitpunkt längst bedruckt.
 *
 * `for update skip locked` löst genau das: Wer die Zeile zuerst sperrt, druckt;
 * jeder andere bekommt keine Zeile zurück und überspringt den Job
 * stillschweigend, statt zu warten (`skip locked`) -- ein zweiter Prozess soll
 * nicht 5 Sekunden an einem stummen Drucker hängen, nur um dann festzustellen,
 * dass der Job schon erledigt ist.
 *
 * Die Bedingung wird beim Sperren **erneut** geprüft (`deliverableCondition`):
 * zwischen dem Batch-Select und dem Claim kann der Job längst gedruckt oder
 * verfallen sein.
 *
 * Bewusst eine Transaktion **pro Job** statt einer über den ganzen 50er-Batch:
 * Ein stummer Drucker kostet bis zu `SOCKET_TIMEOUT_MS` (5s) pro Job -- über
 * einen vollen Batch gesperrt wären das bis zu 250 Sekunden, in denen der
 * zweite Knoten gar nichts täte.
 *
 * Bricht der Prozess mitten im Senden ab, rollt die Transaktion zurück und der
 * Job wird später erneut versucht -- "mindestens einmal", wie bisher schon
 * (siehe den Kommentar zu `sendToNetworkPrinter`s offener Verbindung).
 */
async function deliver(pool: pg.Pool, job: PendingJob): Promise<void> {
	const client = await pool.connect();
	try {
		await client.query('begin');

		const { rows: claimed } = await client.query<{ id: string }>(
			`select id from print_jobs
			where id = $1 and ${deliverableCondition('')}
			for update skip locked`,
			[job.id]
		);
		if (claimed.length === 0) {
			// Ein anderer Prozess hat den Job (oder er ist inzwischen gedruckt/
			// verfallen) -- nichts zu tun, und vor allem nichts zu drucken.
			await client.query('rollback');
			return;
		}

		const settings = await loadBonSettings(client, job.event_id);
		const ops = await renderJob(client, job, settings);
		if (!ops) {
			// Bestellung/Position gibt es nicht mehr -- Job stillschweigend
			// abhaken statt ihn ewig erneut zu versuchen.
			await client.query('update print_jobs set printed_at = now() where id = $1', [job.id]);
			await client.query('commit');
			return;
		}

		try {
			await sendToNetworkPrinter(job.host, job.port, buildEscPosBytes(ops, settings.asciiOnly));
		} catch (err) {
			await client.query(
				`update print_jobs set attempts = attempts + 1, last_attempt_at = now() where id = $1`,
				[job.id]
			);
			await client.query(`update print_instances set last_error = $2, last_error_at = now() where id = $1`, [
				job.print_instance_id,
				(err as Error).message
			]);
			// Der Fehlversuch selbst MUSS bestehen bleiben (attempts/last_error
			// steuern den Backoff und die Anzeige in der Verwaltung) -- deshalb
			// commit, nicht rollback.
			await client.query('commit');
			return;
		}

		await client.query('update print_jobs set printed_at = now(), last_attempt_at = now() where id = $1', [job.id]);
		// Erfolg löscht den letzten Fehler -- sonst bliebe in der Verwaltung ein
		// alter Fehlertext stehen, obwohl der Drucker längst wieder läuft.
		await client.query(
			'update print_instances set last_seen_at = now(), last_error = null, last_error_at = null where id = $1',
			[job.print_instance_id]
		);
		// Arbeitsbon schließt ab (Migration 0055). Hinter einem Savepoint: Das
		// Papier ist schon bedruckt. Scheiterte der Abschluss und risse die
		// Bestätigung mit, käme derselbe Bon beim nächsten Lauf noch einmal.
		await client.query('savepoint abschluss');
		try {
			await nachDruckAbschliessen(client, job.id);
		} catch (err) {
			await client.query('rollback to savepoint abschluss');
			discardPendingEvents(client);
			console.error('[spooler] Abschluss nach Druck fehlgeschlagen:', err);
		}
		await commitAndPublish(client);
	} catch (err) {
		await client.query('rollback').catch(() => {});
		discardPendingEvents(client);
		throw err;
	} finally {
		client.release();
	}
}

/**
 * Arbeitet alle gerade fälligen Netzwerk-Jobs ab. Läuft nie zweimal
 * gleichzeitig (`running`); trifft während eines Laufs ein neues Signal ein,
 * wird genau ein weiterer Durchlauf angehängt (`rerunRequested`) statt
 * Läufe zu stapeln.
 */
export async function runSpoolerOnce(pool: pg.Pool): Promise<void> {
	if (running) {
		rerunRequested = true;
		return;
	}
	running = true;
	try {
		do {
			rerunRequested = false;
			// Nur auf dem Primary drucken. Auf einem Replikat gelänge das Lesen
			// der Jobs, das Senden an den Drucker auch, erst das abschließende
			// Update scheiterte: Der Bon käme doppelt, alle 15 s aufs Neue.
			// Früher verhinderte das `PROSIT_STANDBY` beim Start; unter Patroni
			// wechselt die Rolle aber, ohne dass der Prozess neu startet.
			if (!rolle(await istPrimary(pool))) return;
			// Vor dem Ausliefern aussortieren, damit die Warteschlangen-Anzeige
			// in der Verwaltung ehrlich bleibt: was dort als wartend steht, wird
			// auch wirklich gedruckt.
			await expireStaleJobs(pool);
			const jobs = await loadPendingNetworkJobs(pool);
			for (const job of jobs) {
				// Ein kaputter Drucker darf die Jobs der anderen nicht aufhalten;
				// `deliver` fängt Zustellfehler selbst ab, dieses catch ist der
				// Fallschirm für alles Unerwartete (z.B. DB-Fehler beim Rendern).
				try {
					await deliver(pool, job);
				} catch (err) {
					console.error(`[spooler] Job ${job.id} fehlgeschlagen:`, err);
				}
			}
		} while (rerunRequested);
	} finally {
		running = false;
	}
}

let poolRef: pg.Pool | null = null;

/**
 * Anstoßen. Bewusst "fire and forget": ein Druckproblem darf niemals eine
 * Bestellung oder eine Zahlung scheitern lassen -- dasselbe Prinzip, nach dem
 * schon `enqueuePrintJob()` eine Station ohne Drucker stillschweigend
 * überspringt.
 */
export function notifySpooler(): void {
	if (!poolRef) return;
	void runSpoolerOnce(poolRef).catch((err) => console.error('[spooler] Lauf fehlgeschlagen:', err));
}

/**
 * Wartet in einer eigenen Schleife auf das gemeinsame `print_jobs`-Signal
 * (siehe jobSignal.ts) und stößt bei jedem Signal einen Lauf an.
 *
 * Das Signal setzen `enqueuePrintJob()`/`enqueueReceiptJobs()` per
 * `pg_notify` in DERSELBEN Transaktion ab, in der sie den Job einfügen:
 * Postgres stellt es **erst beim Commit** zu und bei einem Rollback gar
 * nicht. Genau das braucht es, denn beide Einreih-Funktionen laufen
 * innerhalb einer noch offenen Transaktion -- ein direkter Aufruf würde den
 * Spooler zu früh wecken (er sähe die Zeile noch nicht) und müsste sonst an
 * jeder Commit-Stelle einzeln nachgezogen werden, über inzwischen acht
 * hinweg, von denen die nächste neue garantiert vergessen würde. Der
 * bestehende `eventBus` taugt aus demselben Grund nicht als Aufhänger:
 * `printLine.ts`/`payTable.ts` publizieren ihr 'orders'-Ereignis ebenfalls
 * noch vor dem Commit.
 */
async function signalLoop(): Promise<void> {
	while (poolRef) {
		await waitForJobSignal(SAFETY_TICK_MS);
		if (!poolRef) return;
		notifySpooler();
	}
}

/** Beim Serverstart aufrufen: Signal-Schleife + erster Lauf (wartende Jobs von vor dem Neustart) + Sicherheits-Tick. */
export function startSpooler(pool: pg.Pool): void {
	poolRef = pool;
	if (safetyTimer) return;
	// Der Sicherheits-Tick fängt ein verpasstes Signal, einen Neustart mit
	// wartenden Jobs und die Backoff-Wiederholungen ab.
	safetyTimer = setInterval(() => notifySpooler(), SAFETY_TICK_MS);
	// Der Tick darf den Prozess nicht am Beenden hindern (Tests, SIGTERM).
	safetyTimer.unref?.();
	startJobSignal(pool);
	void signalLoop();
	notifySpooler();
}

export function stopSpooler(): void {
	if (safetyTimer) {
		clearInterval(safetyTimer);
		safetyTimer = null;
	}
	poolRef = null;
	stopJobSignal();
}
