/**
 * Zeitstempel für Dateinamen in der Ortszeit des Geräts, nicht UTC
 * (`toISOString()` lag im Winter eine Stunde daneben, gemeldet 2026-12-16).
 * Nur als Ersatz, wenn der Server keinen Dateinamen mitschickt.
 */
function zwei(n: number): string {
	return String(n).padStart(2, '0');
}

/** "2026-12-16" */
export function lokalesDatum(d: Date = new Date()): string {
	return `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
}

/** "2026-12-16_16-52-03" */
export function lokalerDateiStempel(d: Date = new Date()): string {
	return `${lokalesDatum(d)}_${zwei(d.getHours())}-${zwei(d.getMinutes())}-${zwei(d.getSeconds())}`;
}
