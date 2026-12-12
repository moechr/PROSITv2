import { t } from '$lib/i18n/index.svelte';
/**
 * Status einer einzelnen Bestellposition, wie ihn der Server führt.
 *
 * Bewusst auf Positionsebene, nicht pro Bestellung: Ein Tisch bestellt Bier und
 * Schnitzel gleichzeitig, das Bier steht nach zwei Minuten, das Schnitzel nach
 * zwanzig. Eine Bedienung, die einem wartenden Gast Auskunft geben soll, braucht
 * genau diese Auflösung.
 */
export type LineStatus = 'offen' | 'in_arbeit' | 'fertig' | 'serviert' | 'storniert';

export interface ServerLine {
	lineId: string;
	productId: string;
	name: string;
	qty: number;
	price: number;
	note?: string;
	stationId: string;
	status: LineStatus;
	/** Zeitpunkte für Wartezeit-Anzeige und Audit-Trail (Ebene 3). */
	orderedAt: number;
	startedAt?: number;
	finishedAt?: number;
	servedAt?: number;
	cancelledAt?: number;
	/**
	 * Ab wann die zuständige Station diese Position sehen kann (Ebene 1:
	 * Änderungsfenster). Vor diesem Zeitpunkt ist ein Storno für die Station
	 * unsichtbar (sie hat die Position nie gesehen); danach bleibt ein Storno
	 * dort mit Markierung sichtbar — vgl. OrderSprinter-Arbeitsablauf.
	 */
	releasedAt: number;
	/**
	 * null = es wurde nie ein Druckauftrag angelegt, 'queued' = wartet auf
	 * einen Druck-Client (kommt von selbst), 'printed' = bestätigt gedruckt,
	 * 'expired' = war zu alt zum Drucken (Server: printing/jobExpiry.ts) und
	 * kommt NIE mehr von selbst. Fehlt das Feld ganz (ältere gecachte
	 * Antwort), wird es wie `null` behandelt.
	 */
	printStatus?: 'queued' | 'printed' | 'expired' | null;
	/** Direktverkauf/Bon-Verkauf (Ebene 11) -- Gast wartet live vor Ort, anders als eine Tischbestellung. Fehlt das Feld ganz (ältere gecachte Antwort), wird es wie `false` behandelt. */
	isDirektverkauf?: boolean;
	/**
	 * Schon bezahlte Einheiten dieser Position und der Betrag dazu (Server:
	 * routes/orderStatus.ts). Wird eine bezahlte Position storniert, ist genau
	 * das der Betrag, den jemand zurückgeben muss -- ohne die Zahl fällt es
	 * niemandem auf (hands-on gewünscht, 2026-08-13). Fehlen die Felder
	 * (ältere gecachte Antwort), wird "nichts bezahlt" angenommen.
	 */
	/**
	 * Zusammenstellung eines gemischten Getränks (Migration 0037) -- fehlt bei
	 * jedem normalen Produkt. Gehört zur Identität der Position: Zwei
	 * unterschiedlich gemischte Cocktails desselben Produkts dürfen beim
	 * Gruppieren NICHT zusammenfallen (siehe `mixKey()` unten).
	 */
	components?: { id: string; name: string; qty: number }[];
	paidQty?: number;
	paidAmount?: number;
	/**
	 * Vorausschauende Wartezeit-Schätzung dieser konkreten Position (Server:
	 * menu/waitEstimate.ts) -- Warteschlangen-Position an ihrer Station ×
	 * deren aktuelles Tempo, reagiert also sofort auf einen wachsenden
	 * Rückstand statt erst nach dessen Auflösung wie der reine
	 * Produkt-Mittelwert. `null`/fehlend: Station (noch) ohne verlässliches
	 * aktuelles Tempo -- Aufrufer fallen dann auf den Produkt-Mittelwert
	 * (`avgPrepSeconds` aus dem Katalog) zurück.
	 */
	estimatedWaitSeconds?: number | null;
}

export interface ServerOrder {
	id: string;
	tableId: string;
	tableLabel: string;
	waiterName: string | null;
	createdAt: number;
	lines: ServerLine[];
}

// Getter statt fester Texte: `statusLabel[status]` bleibt an allen
// Aufrufstellen unverändert, übersetzt aber bei jedem Zugriff in der gerade
// gültigen Sprache -- ein fertig gebautes Objekt zeigte nach einem
// Sprachwechsel weiter die alte.
export const statusLabel: Record<LineStatus, string> = {
	// "in der Warteschlange" war uneindeutig (Warteschlange wovon/wo?) — sagt jetzt direkt,
	// dass an dieser Position noch niemand dran war.
	get offen() {
		return t('status.offen');
	},
	get in_arbeit() {
		return t('status.inArbeit');
	},
	// Gekürzt von "fertig – bitte abholen" (hands-on gewünscht, 2026-09-03).
	get fertig() {
		return t('status.fertig');
	},
	get serviert() {
		return t('status.serviert');
	},
	get storniert() {
		return t('status.storniert');
	}
};

/**
 * Text des Status einer Position. Wie `statusLabel`, nur dass "fertig" an
 * einer Station, an der der gedruckte Bon als erledigt gilt (Migration 0055),
 * "Bon gedruckt" heißt -- dort ist die Position nicht abholbereit, sondern
 * erst in der Küche angekommen. `bonGiltAlsErledigt` kommt aus dem Katalog.
 */
export function lineStatusLabel(status: LineStatus, bonGiltAlsErledigt: boolean): string {
	return status === 'fertig' && bonGiltAlsErledigt ? t('status.bonGedruckt') : statusLabel[status];
}

export const statusVariant: Record<LineStatus, 'ok' | 'warn' | 'crit'> = {
	offen: 'warn',
	in_arbeit: 'warn',
	fertig: 'ok',
	serviert: 'ok',
	storniert: 'crit'
};

/** Sortierreihenfolge für "was ist am dringendsten" — offen vor fertig, storniert zuletzt (erledigt, keine Aktion mehr nötig). */
export const statusRank: Record<LineStatus, number> = {
	offen: 0,
	in_arbeit: 1,
	fertig: 2,
	serviert: 3,
	storniert: 4
};

export function compareByUrgency(a: ServerLine, b: ServerLine): number {
	const byStatus = statusRank[a.status] - statusRank[b.status];
	return byStatus !== 0 ? byStatus : a.orderedAt - b.orderedAt;
}

export function isOpen(line: ServerLine): boolean {
	return line.status === 'offen' || line.status === 'in_arbeit';
}

/** Noch innerhalb des Änderungsfensters — die Station hat die Position noch nicht gesehen. */
export function isBeforeRelease(line: ServerLine, now = Date.now()): boolean {
	return now < line.releasedAt;
}

export function waitMinutes(line: ServerLine, now = Date.now()): number {
	const until = line.finishedAt ?? now;
	return Math.max(0, Math.round((until - line.orderedAt) / 60000));
}

/** Unter einer Stunde in Minuten ("42 Min"), darüber als Stunden:Minuten ("1:05 h") — eine dreistellige Minutenzahl liest sich sonst schwerer ab. */
export function formatWaitTime(minutes: number): string {
	if (minutes < 60) return t('zeit.minuten', { minuten: minutes });
	// Ab drei Stunden ist die genaue Zahl nur noch Rauschen ("1087:17 h",
	// real gesehen 2026-11-19) -- wichtig ist allein: das hängt schon lange.
	if (minutes >= 180) return t('zeit.ueberStunden', { stunden: 3 });
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	return `${hours}:${String(rest).padStart(2, '0')} h`;
}

/**
 * Grobe Einfärbung nach Wartedauer (Backlog: "Wartezeit farblich einfärben"),
 * dieselbe Farblogik/-variante wie `statusVariant`. Schwellwerte sind ein
 * erster, plausibler Startwert (nicht final, wird laut Nutzer noch weiter
 * definiert) -- an einer Stelle zentral, damit eine spätere Anpassung nicht
 * an mehreren Orten synchron gehalten werden muss.
 */
export function waitVariant(minutes: number): 'ok' | 'warn' | 'crit' {
	if (minutes >= 15) return 'crit';
	if (minutes >= 5) return 'warn';
	return 'ok';
}

/**
 * Kurze, für Menschen unterscheidbare Kennung einer Position (hands-on
 * gemeldet, 2026-08-04): mehrere gleiche Positionen an einem Tisch sehen
 * sonst identisch aus, ein gedruckter Bon lässt sich dann nicht eindeutig
 * einer bestimmten Position zuordnen. Bewusst die letzten 4 Zeichen der
 * ohnehin vorhandenen `lineId` statt einer neuen fortlaufenden Nummer
 * (Nutzer-Entscheidung) — keine Migration nötig, sofort verfügbar. Kein
 * Anspruch auf Kollisionsfreiheit über das ganze Event hinweg, nur "auf den
 * ersten Blick unterscheidbar", was für den Zweck (Zuordnung am selben
 * Tisch/derselben Station) ausreicht.
 */
export function shortLineId(lineId: string): string {
	return lineId.slice(-4).toUpperCase();
}

/**
 * Gesamtstatus einer Bestellung für die Kurzanzeige: der "schwächste" Status
 * aller noch relevanten Positionen. Alles fertig heißt fertig, sonst zählt
 * die langsamste Position. `storniert`-Positionen zählen dabei nicht mit —
 * sie sind erledigt, nicht "am wenigsten dringend" — außer wirklich ALLE
 * Positionen sind storniert, dann wäre "serviert" als Default falsch
 * (es wurde ja nie etwas serviert).
 */
export function overallStatus(lines: ServerLine[]): LineStatus {
	if (lines.length === 0) return 'serviert';
	const relevant = lines.filter((l) => l.status !== 'storniert');
	if (relevant.length === 0) return 'storniert';
	return relevant.reduce<LineStatus>(
		(worst, line) => (statusRank[line.status] < statusRank[worst] ? line.status : worst),
		'serviert'
	);
}

/**
 * Für die Kellner-Statusansicht: die zuletzt aufgegebene Bestellung ganz
 * oben, darunter chronologisch absteigend weiter. Ersetzt die frühere
 * Dringlichkeits-Sortierung (unerledigt vor abgeschlossen) — die wirkte im
 * hands-on-Betrieb "wirr" (Bestellungen sprangen abhängig vom Stationsstatus
 * in der Liste umher, statt an einem vorhersagbaren Platz zu bleiben).
 */
export function compareOrdersByNewest(a: ServerOrder, b: ServerOrder): number {
	return b.createdAt - a.createdAt;
}


/**
 * Vergleichbare Kurzform der Zusammenstellung (Migration 0037) -- nach Zutat
 * sortiert, damit dieselbe Auswahl in anderer Reihenfolge als gleich gilt.
 * Wird überall dort in den Gruppierungsschlüssel gehängt, wo Positionen
 * zusammengefasst werden (Bestellstatus, Stationsansicht): Ohne das würden
 * zwei verschieden gemischte Cocktails zu einer Zeile verschmelzen, und der
 * Ausschank sähe nur noch eine der beiden Zusammenstellungen.
 */
export function mixKey(components?: { id: string; qty: number }[]): string {
	if (!components || components.length === 0) return '';
	return [...components]
		.map((c) => `${c.id}:${c.qty}`)
		.sort()
		.join('+');
}

/** "2x Wodka, Maracuja" -- eine Zeile Klartext für Anzeige und Bon. */
export function formatComponents(components?: { name: string; qty: number }[]): string {
	if (!components || components.length === 0) return '';
	return components.map((c) => (c.qty > 1 ? `${c.qty}× ${c.name}` : c.name)).join(', ');
}
