import type { APIRequestContext } from '@playwright/test';

/**
 * Legt Voraussetzungen an, auf die einzelne Specs sich verlassen -- Tische und
 * Personen, die es im Demo-Seed (`apps/server/src/admin/seedDemo.ts`) bewusst
 * NICHT gibt.
 *
 * **Warum es diese Datei gibt (2026-08-31).** Mehrere Specs haben sich
 * absichtlich Tischnummern außerhalb des Seed-Bereichs gesucht, "um keiner
 * anderen Zahl-/Status-Spec ins Gehege zu kommen" -- sie haben diese Tische
 * aber nie angelegt. Auf der geteilten Entwicklungsdatenbank fiel das jahrelang
 * nicht auf, weil frühere Läufe (unter anderem `raeume-bulk-tables.spec.ts`)
 * genug Tische hinterlassen hatten. Beim ersten Lauf gegen eine frisch
 * aufgebaute Datenbank fielen dadurch sechs Specs um, und die Fehlermeldung
 * lautete "Tisch 7 nicht gefunden" -- nicht "diese Spec baut ihren
 * Ausgangszustand nicht selbst auf". Dieselbe Geschichte bei der Testperson
 * "Heino", auf die drei Ansichts-Specs bauen.
 *
 * Der Seed bleibt deshalb bewusst schlank: Demodaten sollen aussehen wie ein
 * Fest, nicht wie ein Testaufbau. Was nur der Test braucht, legt der Test an.
 *
 * Alle Funktionen sind **idempotent** -- ein zweiter Aufruf ist ein
 * No-op, kein Fehler. Die Suite läuft parallel, und mehrere Specs dürfen
 * dieselbe Voraussetzung anfordern.
 */

const API_BASE = 'http://localhost:3000';

/**
 * Stellt sicher, dass es einen Tisch mit dieser Nummer gibt.
 *
 * Ein `409 table_number_taken` gilt ausdrücklich als Erfolg: Dann hat ihn ein
 * parallel laufender Worker gerade angelegt. Nur so bleibt der Helfer
 * nebenläufig benutzbar.
 */
export async function stelleTischSicher(
	request: APIRequestContext,
	tableNumber: number,
	raumLabel = 'Festzelt'
): Promise<void> {
	const { rooms } = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	const raum = rooms.find((r: { label: string }) => r.label === raumLabel);
	if (!raum) throw new Error(`Raum "${raumLabel}" fehlt -- Seed prüfen (npm run seed in apps/server).`);

	const vorhanden = rooms.some((r: { tables: { tableNumber: number }[] }) =>
		r.tables.some((t) => t.tableNumber === tableNumber)
	);
	if (vorhanden) return;

	const res = await request.post(`${API_BASE}/tables`, {
		data: { roomId: raum.id, tableNumber, alias: null }
	});
	if (res.status() === 409) return;
	if (!res.ok()) throw new Error(`Tisch ${tableNumber} konnte nicht angelegt werden (${res.status()}).`);
}

/** Wie `stelleTischSicher`, nur für mehrere Nummern auf einmal. */
export async function stelleTischeSicher(
	request: APIRequestContext,
	tableNumbers: number[],
	raumLabel = 'Festzelt'
): Promise<void> {
	for (const nummer of tableNumbers) {
		await stelleTischSicher(request, nummer, raumLabel);
	}
}

/**
 * Stellt sicher, dass es diese Person gibt -- mit den angegebenen Ansichten.
 *
 * Existiert sie schon, werden ihre Ansichten NICHT überschrieben: Eine Spec
 * soll den Zustand einer anderen nicht unter den Füßen wegziehen. Fehlt eine
 * benötigte Ansicht, ist das ein Fehler und keine stille Korrektur -- sonst
 * wäre wieder unklar, wer den Ausgangszustand eigentlich setzt.
 */
export async function stellePersonSicher(
	request: APIRequestContext,
	name: string,
	allowedViews: string[],
	role: 'kellner' | 'station' | 'admin' = 'kellner'
): Promise<void> {
	const { staff } = await request.get(`${API_BASE}/staff`).then((r) => r.json());
	const vorhanden = staff.find((s: { name: string }) => s.name === name) as
		| { allowedViews: string[] }
		| undefined;

	if (vorhanden) {
		const fehlend = allowedViews.filter((v) => !vorhanden.allowedViews.includes(v));
		if (fehlend.length > 0) {
			throw new Error(
				`Testperson "${name}" gibt es, ihr fehlen aber die Ansichten: ${fehlend.join(', ')}. ` +
					`In Verwaltung → Personal ergänzen oder die Person entfernen und den Test neu laufen lassen.`
			);
		}
		return;
	}

	const res = await request.post(`${API_BASE}/staff`, { data: { name, role, allowedViews } });
	// 409/400 = ein paralleler Worker war schneller; erneut nachsehen statt zu scheitern.
	if (!res.ok()) {
		const { staff: nochmal } = await request.get(`${API_BASE}/staff`).then((r) => r.json());
		if (nochmal.some((s: { name: string }) => s.name === name)) return;
		throw new Error(`Testperson "${name}" konnte nicht angelegt werden (${res.status()}).`);
	}
}
