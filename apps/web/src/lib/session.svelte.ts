import { browser } from '$app/environment';
import type { Ansicht } from './admin/api';

const STORAGE_KEY = 'prosit-session-user';
const ID_KEY = 'prosit-session-staff-id';
const RECHTE_KEY = 'prosit-session-views';
const PIN_KEY = 'prosit-session-pin-set';
const TOKEN_KEY = 'prosit-session-token';

function lade(schluessel: string): string | null {
	if (!browser) return null;
	try {
		return localStorage.getItem(schluessel);
	} catch {
		return null;
	}
}

function speichere(schluessel: string, wert: string | null) {
	if (!browser) return;
	try {
		if (wert) localStorage.setItem(schluessel, wert);
		else localStorage.removeItem(schluessel);
	} catch {
		// Speicher voll/gesperrt — der Wert gilt für diese Sitzung trotzdem.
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
 *
 * Seit Migration 0031 gehören zwei Angaben dazu: die `staffId` (für die
 * PIN-Prüfung vor kritischen Ansichten) und die erlaubten Ansichten.
 *
 * Die Rechte liegen bewusst MIT im Gerät statt bei jedem Seitenaufruf neu
 * geholt zu werden: Die App muss auch ohne Netz wissen, was sie anzeigen
 * darf -- sonst stünde eine Bedienung nach einem Neustart im Funkloch vor
 * einem leeren Menü. Sie sind damit eine Kopie und kein Riegel; der Riegel
 * ist die PIN-Abfrage davor (siehe zugriff.svelte.ts).
 *
 * `token` (Trial-Branch "experiment/token-auth", hands-on gewünscht
 * 2026-08-18 -- siehe Auth-Plan-Artefakt "Auth ohne Netzzwang") ist der
 * erste Schritt in Richtung ECHTER Anmeldung: ein vom Server signiertes,
 * offline gültiges Token statt nur einer lokal gewählten Person. Bewusst im
 * selben `localStorage` wie `currentUser`/`allowedViews` -- kein IndexedDB
 * nötig, ein einzelner String braucht keinen asynchronen Speicher, und das
 * bestehende Muster hier ist schon durchgehend synchron/persistiert.
 */
class Session {
	private _currentUser = $state<string | null>(lade(STORAGE_KEY));
	private _staffId = $state<string | null>(lade(ID_KEY));
	private _allowedViews = $state<Ansicht[]>(leseRechte());
	/** Ob für diese Person ein PIN hinterlegt ist -- kein Geheimnis, nur die Frage "wird gefragt?". */
	private _pinSet = $state<boolean>(lade(PIN_KEY) === '1');
	private _token = $state<string | null>(lade(TOKEN_KEY));

	get currentUser() {
		return this._currentUser;
	}

	set currentUser(name: string | null) {
		this._currentUser = name;
		speichere(STORAGE_KEY, name);
	}

	get staffId() {
		return this._staffId;
	}

	set staffId(id: string | null) {
		this._staffId = id;
		speichere(ID_KEY, id);
	}

	get allowedViews() {
		return this._allowedViews;
	}

	set allowedViews(views: Ansicht[]) {
		this._allowedViews = views;
		speichere(RECHTE_KEY, views.length > 0 ? JSON.stringify(views) : null);
	}

	get pinSet() {
		return this._pinSet;
	}

	set pinSet(gesetzt: boolean) {
		this._pinSet = gesetzt;
		speichere(PIN_KEY, gesetzt ? '1' : null);
	}

	get token() {
		return this._token;
	}

	set token(wert: string | null) {
		this._token = wert;
		speichere(TOKEN_KEY, wert);
	}

	/**
	 * Darf diese Person die Ansicht öffnen?
	 *
	 * Ohne hinterlegte Rechte (frisches Gerät, Anmeldung über das
	 * Freitext-Namensfeld ohne Personalliste) gilt alles als erlaubt -- sonst
	 * sperrte eine Einrichtung ohne gepflegtes Personal jeden aus, und das
	 * wäre schlimmer als keine Sperre.
	 */
	darf(view: Ansicht): boolean {
		return this._allowedViews.length === 0 || this._allowedViews.includes(view);
	}

	abmelden() {
		this.currentUser = null;
		this.staffId = null;
		this.allowedViews = [];
		this.pinSet = false;
		this.token = null;
	}
}

function leseRechte(): Ansicht[] {
	const roh = lade(RECHTE_KEY);
	if (!roh) return [];
	try {
		const gelesen = JSON.parse(roh);
		return Array.isArray(gelesen) ? (gelesen as Ansicht[]) : [];
	} catch {
		return [];
	}
}

export const session = new Session();
