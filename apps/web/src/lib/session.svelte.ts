import { browser } from '$app/environment';

const STORAGE_KEY = 'prosit-session-user';

function loadInitial(): string | null {
	if (!browser) return null;
	try {
		return localStorage.getItem(STORAGE_KEY);
	} catch {
		return null;
	}
}

/**
 * Übersteht einen Reload (Absturz, versehentliches Neuladen, Handy neu
 * gestartet) — sonst würde ein Reload mitten in der Schicht den gewählten
 * Namen unbemerkt auf "kein Name" zurücksetzen, wodurch danach gesendete
 * Bestellungen ohne Kellner-Zuordnung ankämen, ohne dass irgendwo ein
 * Hinweis darauf sichtbar wäre. Bestellungen selbst bleiben davon unberührt
 * (die Outbox schreibt unabhängig von der Session lokal), betrifft nur das
 * Namensfeld `waiterName`.
 */
class Session {
	private _currentUser = $state<string | null>(loadInitial());

	get currentUser() {
		return this._currentUser;
	}

	set currentUser(name: string | null) {
		this._currentUser = name;
		if (!browser) return;
		try {
			if (name) localStorage.setItem(STORAGE_KEY, name);
			else localStorage.removeItem(STORAGE_KEY);
		} catch {
			// Speicher voll/gesperrt — Name bleibt für diese Sitzung trotzdem gesetzt.
		}
	}
}

export const session = new Session();
