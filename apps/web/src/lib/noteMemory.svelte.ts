import { browser } from '$app/environment';

const STORAGE_KEY = 'prosit-note-memory';

/**
 * Wie viele zuletzt für GENAU DIESES Produkt verwendete Sonderwünsche
 * vorgeschlagen werden (hands-on gemeldet, 2026-08-28: "ein paar
 * Gedächtniseinträge vom Produkt, danach noch ein paar andere von letzten
 * Artikeln, je 3 Stück oder so"). Löst die frühere, bewusst produktlose
 * globale Liste ab (s. docs/architecture.md, Eintrag 2026-08-03) -- bei
 * vielen unterschiedlichen Produkten verwässerte eine einzige globale Liste
 * zu schnell mit produktfremden Vorschlägen.
 */
export const MAX_PRODUCT_ENTRIES = 3;

/** Wie viele zusätzliche, produktfremde ("aus letzten Artikeln") Vorschläge danach folgen. */
export const MAX_OTHER_ENTRIES = 3;

/**
 * Obergrenze für insgesamt gespeicherte Einträge über alle Produkte hinweg --
 * verhindert unbegrenztes Wachstum von localStorage über eine lange Saison
 * mit vielen verschiedenen Produkten. Großzügig über
 * MAX_PRODUCT_ENTRIES/MAX_OTHER_ENTRIES hinaus, sonst würde ein einzelnes
 * vielbenutztes Produkt die Historie anderer Produkte verdrängen.
 */
const MAX_STORED_ENTRIES = 60;

interface Entry {
	note: string;
	/**
	 * null = ohne Produktbezug erfasst. Kommt bei den drei heutigen Aufrufern
	 * (LineEditor/ServerLineEditor/MixSheet) praktisch nicht vor -- Absicherung
	 * für künftige Aufrufer ohne Produktkontext, und Zielformat für die
	 * Migration des alten, produktlosen Speicherformats (s. loadInitial).
	 */
	productId: string | null;
}

function loadInitial(): Entry[] {
	if (!browser) return [];
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.map((entry): Entry | null => {
				// Altformat (vor der Produkt-Aufteilung, bis 2026-08-28): reine
				// Liste von Strings -- als produktlose ("allgemeine") Einträge
				// übernehmen statt die vorhandene Merkliste beim Umstieg zu verwerfen.
				if (typeof entry === 'string') {
					const trimmed = entry.trim();
					return trimmed === '' ? null : { note: trimmed, productId: null };
				}
				if (
					entry !== null &&
					typeof entry === 'object' &&
					typeof (entry as Entry).note === 'string' &&
					((entry as Entry).productId === null || typeof (entry as Entry).productId === 'string')
				) {
					return entry as Entry;
				}
				return null;
			})
			.filter((entry): entry is Entry => entry !== null)
			.slice(0, MAX_STORED_ENTRIES);
	} catch {
		return [];
	}
}

/**
 * Merkt sich zuletzt verwendete Sonderwünsche aus dem Sonderwunsch-Feld in
 * `LineEditor`/`ServerLineEditor`/`MixSheet` und macht sie als anklickbare
 * Chips unter dem Feld schnell wieder auswählbar (Tap füllt das Feld), statt
 * jedes Mal neu tippen zu müssen. Je Produkt zwei Töpfe: bis zu
 * `MAX_PRODUCT_ENTRIES` Vorschläge, die schon einmal genau für DIESES Produkt
 * verwendet wurden, danach bis zu `MAX_OTHER_ENTRIES` weitere aus anderen
 * Produkten -- "wenig Eis" bei einem Cocktail soll nicht "extra Senf" bei der
 * Wurst verdrängen, aber produktübergreifend Wiederkehrendes wie "ohne
 * Zwiebeln" bleibt trotzdem auffindbar. Gleiches Persistenz-Muster wie
 * `session.svelte.ts`: localStorage, try/catch, browser-Guard, übersteht also
 * auch einen Reload. Rein lokal je Gerät, kein Sync (Backlog-Entscheidung).
 *
 * Als Klasse (nicht nur ein Singleton) exportiert, damit Tests eigene,
 * voneinander isolierte Instanzen anlegen können.
 */
export class NoteMemory {
	private _entries = $state<Entry[]>(loadInitial());

	/**
	 * Vorschläge für `productId`: zuerst die produktspezifischen (neueste
	 * zuerst), danach die allgemeinen aus anderen Produkten -- nach Text
	 * dedupliziert, damit derselbe Sonderwunsch nicht doppelt als Chip
	 * auftaucht. `productId === null` liefert nur die allgemeinen (z. B. wenn
	 * noch kein Produkt feststeht).
	 */
	recentFor(productId: string | null): string[] {
		const own: string[] = [];
		for (const entry of this._entries) {
			if (entry.productId !== productId) continue;
			if (own.includes(entry.note)) continue;
			own.push(entry.note);
			if (own.length >= MAX_PRODUCT_ENTRIES) break;
		}

		const others: string[] = [];
		for (const entry of this._entries) {
			if (entry.productId === productId) continue;
			if (own.includes(entry.note) || others.includes(entry.note)) continue;
			others.push(entry.note);
			if (others.length >= MAX_OTHER_ENTRIES) break;
		}

		return [...own, ...others];
	}

	/**
	 * Verschiebt `note` für `productId` an den Anfang (ein bereits vorhandener
	 * exakt gleicher Eintrag -- Text UND Produkt -- fliegt vorher raus, damit
	 * er nicht doppelt erscheint). Derselbe Text unter einer ANDEREN
	 * productId bleibt bewusst als eigener Eintrag erhalten -- sonst würde
	 * das Produkt-Gedächtnis eines Produkts seinen Eintrag verlieren, sobald
	 * derselbe Wortlaut für ein anderes Produkt verwendet wird. Leere/reine
	 * Leerzeichen-Eingaben werden ignoriert -- kein Sinn, "nichts" vorzuschlagen.
	 */
	remember(note: string, productId: string | null) {
		const trimmed = note.trim();
		if (trimmed === '') return;
		this._entries = [
			{ note: trimmed, productId },
			...this._entries.filter((entry) => !(entry.note === trimmed && entry.productId === productId))
		].slice(0, MAX_STORED_ENTRIES);
		this.persist();
	}

	private persist() {
		if (!browser) return;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(this._entries));
		} catch {
			// Speicher voll/gesperrt -- Merkliste bleibt für diese Sitzung trotzdem gesetzt.
		}
	}
}

export const noteMemory = new NoteMemory();
