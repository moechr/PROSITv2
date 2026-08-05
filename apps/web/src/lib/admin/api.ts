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
