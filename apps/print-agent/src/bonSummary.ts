/**
 * Macht aus der Klartext-Vorschau eines Bons eine Zeile fürs Protokoll
 * (hands-on gewünscht, 2026-08-10: "bei den gedruckten jobs gerne noch die
 * details ergänzen").
 *
 * Bisher stand im Protokoll nur eine abgeschnittene Job-ID -- damit ließ sich
 * hinterher nicht sagen, WAS gedruckt wurde. Die Vorschau liefert der Server
 * ohnehin zu jedem Job mit (`preview`), sie muss nur ausgewertet werden.
 *
 * Bewusst nachsichtig geschrieben: die Vorschau ist eine Anzeige für
 * Menschen, kein Datenformat. Ändert sich das Bon-Layout (Kopfzeile,
 * Zusatzfelder), soll hier nichts kaputtgehen -- im Zweifel bleibt eben ein
 * Teil der Zusammenfassung leer, statt dass eine Ausnahme den Druck stört.
 */

/** `renderPreviewText` markiert Fettdruck mit `**...**` (siehe escposPreview.ts im Server). */
const BOLD = /\*\*(.+?)\*\*/g;

export interface BonSummary {
	/** Tisch bzw. Bon-Nummer -- die erste hervorgehobene Zeile. */
	ticket: string | null;
	/** Produktname (Arbeitsbon) bzw. erste Position (Abholschein). */
	product: string | null;
	/** Kurzkennung der Position, z. B. "A3F2". */
	shortId: string | null;
	/** Bedienung, falls auf dem Bon steht. */
	waiter: string | null;
}

export function parseBon(preview: string): BonSummary {
	const bold = [...preview.matchAll(BOLD)].map((m) => m[1].trim()).filter(Boolean);
	// "#A3F2 · Christoph" -- Kennung und Bedienung stehen in einer Zeile.
	const idLine = /#([0-9A-Za-z]{3,8})(?:\s*·\s*(.+?))?\s*$/m.exec(preview);
	return {
		ticket: bold[0] ?? null,
		product: bold[1] ?? null,
		shortId: idLine?.[1] ?? null,
		waiter: idLine?.[2]?.trim() || null
	};
}

/**
 * Eine Zeile fürs Protokoll. Fällt die Auswertung aus (unbekanntes Layout),
 * bleibt die Job-Kennung als Rückfallebene -- lieber knapp als gar nichts.
 */
export function summarizeBon(preview: string, jobId: string): string {
	const { ticket, product, shortId, waiter } = parseBon(preview);
	const parts = [ticket, product, shortId ? `#${shortId}` : null, waiter].filter(Boolean);
	return parts.length > 0 ? parts.join(' · ') : `Job ${jobId.slice(0, 8)}`;
}
