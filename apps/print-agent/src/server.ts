/** Alles, was der Agent vom PROSIT-Server braucht -- an einer Stelle, damit die Poll-Schleife frei von Fetch-Details bleibt. */

export interface QueuedJob {
	id: string;
	createdAt: number;
	preview: string;
	escposBase64: string;
}

export interface RemotePrinter {
	id: string;
	name: string;
	transport: 'manual' | 'network' | 'agent';
}

export class ServerError extends Error {}

async function request(serverUrl: string, path: string, init: RequestInit & { token?: string } = {}): Promise<Response> {
	const { token, ...rest } = init;
	const res = await fetch(`${serverUrl}${path}`, {
		...rest,
		headers: {
			...(rest.headers ?? {}),
			...(token ? { Authorization: `Bearer ${token}` } : {})
		}
	});
	if (!res.ok) {
		const message = await res
			.json()
			.then((body) => (body as { message?: string }).message)
			.catch(() => undefined);
		throw new ServerError(message ?? `${path} fehlgeschlagen (${res.status})`);
	}
	return res;
}

/** Löst den Kopplungscode aus der Verwaltung gegen ein dauerhaftes Token ein. */
export async function pair(serverUrl: string, code: string, name: string): Promise<{ agentId: string; token: string }> {
	const res = await request(serverUrl, '/print-agents/pair', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ code, name })
	});
	return res.json() as Promise<{ agentId: string; token: string }>;
}

export async function listRemotePrinters(serverUrl: string): Promise<RemotePrinter[]> {
	const res = await request(serverUrl, '/print-instances');
	const data = (await res.json()) as { printInstances: RemotePrinter[] };
	return data.printInstances;
}

/**
 * Holt wartende Jobs. `waitMs` hält die Anfrage serverseitig offen, bis
 * etwas da ist (Long-Poll) -- damit steht der Bon praktisch sofort am
 * Drucker, statt bis zum nächsten Abfrageintervall zu warten.
 */
export async function fetchJobs(
	serverUrl: string,
	token: string,
	printInstanceId: string,
	waitMs: number,
	/**
	 * Bricht den laufenden Long-Poll ab. Gebraucht für den simulierten
	 * Abriss: ohne das liefe die schon offene Anfrage noch bis zu 25 Sekunden
	 * weiter und lieferte Aufträge aus, obwohl "Abriss" längst gesetzt ist.
	 */
	signal?: AbortSignal
): Promise<QueuedJob[]> {
	const res = await request(serverUrl, `/print-instances/${printInstanceId}/next-jobs?wait=${waitMs}`, { token, signal });
	const data = (await res.json()) as { jobs: QueuedJob[] };
	return data.jobs;
}

/** Bestätigt einen gedruckten Job -- erst danach verschwindet er aus der Warteschlange. */
export async function ackJob(serverUrl: string, token: string, jobId: string): Promise<void> {
	await request(serverUrl, `/print-jobs/${jobId}`, { method: 'DELETE', token });
}

/**
 * Meldet dem Server den Zustand des lokalen Drucksystems (Ebene 8). Der
 * Server merkt sich daraus den Beginn des Problems -- daran hängt an der
 * Station die Warnung und die Menge der nachzudruckenden Bons.
 */
export async function reportPrinterState(
	serverUrl: string,
	token: string,
	printInstanceId: string,
	state: 'ok' | 'error',
	detail: string | null
): Promise<void> {
	await request(serverUrl, `/print-instances/${printInstanceId}/status`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		token,
		body: JSON.stringify({ state, detail })
	});
}
