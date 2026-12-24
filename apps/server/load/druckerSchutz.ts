/**
 * Der Lasttest hält echte Drucker heraus (Merkliste "Drucker", Befund vom
 * 2026-12-19).
 *
 * Damals lief der Lasttest mit `--drucker aus`, und trotzdem kamen Test-Bons
 * aus den echten Druckern der Ausgabestellen (109 davon steckten danach in der
 * CUPS-Warteschlange eines Knotens). Ursache: `--drucker aus` hieß nur "keine
 * VIRTUELLEN Drucker anlegen" -- die Ausgabestellen behielten ihre echte
 * Zuordnung, und jede Fertigmeldung erzeugte einen echten Bon. Dasselbe galt
 * in jeder Druckerart für Ausgabestellen ohne virtuellen Drucker und für den
 * Kassenbon-Drucker der POS-Kasse (Direktverkauf kassiert der Lasttest mit).
 *
 * Jetzt, in jeder Druckerart:
 * 1. Vor dem Lauf jede echte Zuordnung lösen (Ausgabestellen und
 *    POS-Kassendrucker) und den alten Stand merken.
 * 2. Nach dem Einrichten prüfen, dass nur noch virtuelle Drucker zugeordnet
 *    sind. Sonst bricht der Lauf ab, bevor eine Bestellung entsteht.
 * 3. Am Ende den alten Stand wiederherstellen.
 */

export type Api = <T>(methode: string, pfad: string, body?: unknown) => Promise<{ status: number; daten: T }>;

interface StationKurz {
	id: string;
	name: string;
	printInstanceId?: string | null;
}

export interface AlteZuordnung {
	/** Ausgabestelle → Drucker vor dem Lauf (`null` = vorher keiner). */
	stationen: Map<string, string | null>;
	/** POS-Kassendrucker vor dem Lauf, `undefined` = nicht angefasst. */
	kasse: string | null | undefined;
}

async function stationen(api: Api): Promise<StationKurz[]> {
	const a = await api<{ stations: StationKurz[] }>('GET', '/stations');
	if (a.status !== 200) throw new Error(`Ausgabestellen nicht lesbar (${a.status}).`);
	return a.daten.stations ?? [];
}

/** Schritt 1: echte Zuordnungen lösen. Schreibt jede gelöste Zuordnung in `alt`, auch wenn mittendrin etwas scheitert. */
export async function echteDruckerAbklemmen(api: Api, alt: AlteZuordnung, notiere: (text: string) => void): Promise<void> {
	const geloest: string[] = [];
	for (const s of await stationen(api)) {
		if (!s.printInstanceId) continue;
		if (!alt.stationen.has(s.id)) alt.stationen.set(s.id, s.printInstanceId);
		const a = await api('PATCH', `/stations/${s.id}/print-instance`, { printInstanceId: null });
		if (a.status >= 300) throw new Error(`Drucker von ${s.name} nicht abgeklemmt (${a.status}).`);
		geloest.push(s.name);
	}

	const event = await api<Record<string, unknown> & { posKassePrintInstanceId?: string | null }>('GET', '/event');
	if (event.status !== 200) throw new Error(`Event-Einstellungen nicht lesbar (${event.status}).`);
	const kasse = event.daten.posKassePrintInstanceId ?? null;
	if (kasse) {
		alt.kasse = kasse;
		const a = await api('PATCH', '/event', { ...event.daten, posKassePrintInstanceId: null });
		if (a.status >= 300) throw new Error(`POS-Kassendrucker nicht abgeklemmt (${a.status}).`);
		geloest.push('POS-Kasse');
	}
	if (geloest.length > 0) notiere(`Echte Drucker für den Lauf abgeklemmt: ${geloest.join(', ')} (werden am Ende zurückgestellt)`);
}

/** Schritt 2: Steht irgendwo noch ein Drucker, der nicht vom Lasttest ist? */
export async function echteDruckerUebrig(api: Api, virtuelle: Set<string>): Promise<string[]> {
	const uebrig = (await stationen(api)).filter((s) => s.printInstanceId && !virtuelle.has(s.printInstanceId)).map((s) => s.name);
	const event = await api<{ posKassePrintInstanceId?: string | null }>('GET', '/event');
	const kasse = event.daten.posKassePrintInstanceId ?? null;
	if (kasse && !virtuelle.has(kasse)) uebrig.push('POS-Kasse');
	return uebrig;
}

/** Schritt 3: alten Stand zurück. Macht weiter, wenn eine Zuordnung scheitert, und meldet, was nicht ging. */
export async function zuordnungWiederherstellen(api: Api, alt: AlteZuordnung): Promise<string[]> {
	const gescheitert: string[] = [];
	for (const [stationId, vorher] of alt.stationen) {
		const a = await api('PATCH', `/stations/${stationId}/print-instance`, { printInstanceId: vorher }).catch(() => ({ status: 0 }));
		if (a.status === 0 || a.status >= 300) gescheitert.push(`Ausgabestelle ${stationId}`);
	}
	if (alt.kasse !== undefined) {
		const event = await api<Record<string, unknown>>('GET', '/event').catch(() => null);
		const a = event?.status === 200 ? await api('PATCH', '/event', { ...event.daten, posKassePrintInstanceId: alt.kasse }).catch(() => null) : null;
		if (!a || a.status >= 300) gescheitert.push('POS-Kassendrucker');
	}
	return gescheitert;
}
