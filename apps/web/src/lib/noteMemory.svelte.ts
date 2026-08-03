import { browser } from '$app/environment';

const STORAGE_KEY = 'prosit-note-memory';

/** Wie viele zuletzt verwendete Sonderwünsche vorgeschlagen werden (Backlog-Entscheidung, s. docs/architecture.md). */
export const MAX_ENTRIES = 5;

function loadInitial(): string[] {
	if (!browser) return [];
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((entry): entry is string => typeof entry === 'string').slice(0, MAX_ENTRIES);
	} catch {
		return [];
	}
}

/**
 * Merkt sich zuletzt verwendete Sonderwünsche aus dem Sonderwunsch-Feld in
 * `LineEditor`/`ServerLineEditor` — global über alle Produkte hinweg, nicht
 * pro Produkt (Backlog-Entscheidung, s. docs/architecture.md), als
 * anklickbare Chips unter dem Feld, damit Wiederkehrendes ("ohne Zwiebeln",
 * "extra scharf") nicht jedes Mal neu getippt werden muss. Gleiches
 * Persistenz-Muster wie `session.svelte.ts`: localStorage, try/catch,
 * browser-Guard, übersteht also auch einen Reload.
 *
 * Als Klasse (nicht nur ein Singleton) exportiert, damit Tests eigene,
 * voneinander isolierte Instanzen anlegen können.
 */
export class NoteMemory {
	private _recent = $state<string[]>(loadInitial());

	get recent(): string[] {
		return this._recent;
	}

	/**
	 * Verschiebt `note` an den Anfang der Liste (bereits vorhandene Duplikate
	 * fliegen raus statt doppelt zu erscheinen), kappt bei MAX_ENTRIES. Leere/
	 * reine Leerzeichen-Eingaben werden ignoriert -- kein Sinn, "nichts" vorzuschlagen.
	 */
	remember(note: string) {
		const trimmed = note.trim();
		if (trimmed === '') return;
		this._recent = [trimmed, ...this._recent.filter((n) => n !== trimmed)].slice(0, MAX_ENTRIES);
		this.persist();
	}

	private persist() {
		if (!browser) return;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(this._recent));
		} catch {
			// Speicher voll/gesperrt -- Merkliste bleibt für diese Sitzung trotzdem gesetzt.
		}
	}
}

export const noteMemory = new NoteMemory();
