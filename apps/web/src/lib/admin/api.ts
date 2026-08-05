import { apiBase } from '../api';

export interface PrintInstance {
	id: string;
	name: string;
}

export interface BonSettings {
	headerText: string;
	footerText: string;
	showPrices: boolean;
	showWaiter: boolean;
}

async function ok(res: Response, fallback: string): Promise<Response> {
	if (!res.ok) throw new Error(`${fallback} (${res.status})`);
	return res;
}

export async function fetchPrintInstances(): Promise<PrintInstance[]> {
	const res = await ok(await fetch(`${apiBase}/print-instances`), 'Drucker konnten nicht geladen werden');
	const data = (await res.json()) as { printInstances: PrintInstance[] };
	return data.printInstances;
}

export async function createPrintInstance(name: string): Promise<PrintInstance> {
	const res = await ok(
		await fetch(`${apiBase}/print-instances`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name })
		}),
		'Drucker konnte nicht angelegt werden'
	);
	return res.json();
}

export async function deletePrintInstance(id: string): Promise<void> {
	await ok(await fetch(`${apiBase}/print-instances/${id}`, { method: 'DELETE' }), 'Drucker konnte nicht gelöscht werden');
}

export async function assignStationPrinter(stationId: string, printInstanceId: string | null): Promise<void> {
	await ok(
		await fetch(`${apiBase}/stations/${stationId}/print-instance`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ printInstanceId })
		}),
		'Zuordnung konnte nicht gespeichert werden'
	);
}

export async function fetchBonSettings(): Promise<BonSettings> {
	const res = await ok(await fetch(`${apiBase}/bon-settings`), 'Bon-Einstellungen konnten nicht geladen werden');
	return res.json();
}

export async function saveBonSettings(settings: BonSettings): Promise<void> {
	await ok(
		await fetch(`${apiBase}/bon-settings`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(settings)
		}),
		'Bon-Einstellungen konnten nicht gespeichert werden'
	);
}

/** Rendert eine Beispiel-Vorschau mit den (ggf. noch nicht gespeicherten) Einstellungen -- der Software-Simulator aus Ebene 8. */
export async function previewBonSettings(settings: Partial<BonSettings>): Promise<string> {
	const res = await ok(
		await fetch(`${apiBase}/bon-settings/preview`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(settings)
		}),
		'Vorschau konnte nicht geladen werden'
	);
	const data = (await res.json()) as { preview: string };
	return data.preview;
}

export interface QueuedPrintJob {
	id: string;
	createdAt: number;
	preview: string;
}

/**
 * Die echte Warteschlange eines Druckers -- dieselbe Route, die auch ein
 * lokaler Druck-Client abfragen würde (siehe printing.ts auf dem Server),
 * hier aber nur gelesen, um dem Betreiber zu zeigen, was gerade ansteht
 * (hands-on gemeldet, 2026-08-05: "wie sehe ich die Vorschau der Bons?").
 * `escposBase64` wird hier bewusst ignoriert -- für die Admin-Ansicht zählt
 * nur die Klartext-Vorschau.
 */
export async function fetchNextPrintJobs(printInstanceId: string): Promise<QueuedPrintJob[]> {
	const res = await ok(
		await fetch(`${apiBase}/print-instances/${printInstanceId}/next-jobs`),
		'Warteschlange konnte nicht geladen werden'
	);
	const data = (await res.json()) as { jobs: (QueuedPrintJob & { escposBase64: string })[] };
	return data.jobs.map(({ id, createdAt, preview }) => ({ id, createdAt, preview }));
}

/**
 * Bestätigt einen Druck-Job manuell als erledigt -- solange es noch keinen
 * echten lokalen Druck-Client gibt (siehe docs/architecture.md), ist das
 * hier der einzige Weg, die Warteschlange abzuarbeiten/zu leeren.
 */
export async function ackPrintJob(jobId: string): Promise<void> {
	await ok(await fetch(`${apiBase}/print-jobs/${jobId}`, { method: 'DELETE' }), 'Druck-Job konnte nicht bestätigt werden');
}
