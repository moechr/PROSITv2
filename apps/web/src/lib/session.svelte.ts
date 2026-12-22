import { browser } from '$app/environment';
import type { Ansicht } from './admin/api';
import { istSprache, type Sprache } from './i18n/sprache';
import { entwuerfeLoeschen } from './warenkorbEntwurf';

const STORAGE_KEY = 'prosit-session-user';
const ID_KEY = 'prosit-session-staff-id';
const RECHTE_KEY = 'prosit-session-views';
const PIN_KEY = 'prosit-session-pin-set';
const TOKEN_KEY = 'prosit-session-token';
const FONT_SCALE_KEY = 'prosit-session-font-scale';
const CONFIRM_BEFORE_PAYMENT_KEY = 'prosit-session-confirm-before-payment';
const TABLE_ENTRY_MODE_KEY = 'prosit-session-table-entry-mode';
const PRODUCT_PICKER_MODE_KEY = 'prosit-session-product-picker-mode';
const KEYBOARD_LAYOUT_KEY = 'prosit-session-keyboard-layout';
const LANGUAGE_KEY = 'prosit-session-language';

export type FontScale = 'klein' | 'normal' | 'gross' | 'sehr-gross';
export type TableEntryMode = 'liste' | 'nummer';
export type ProductPickerMode = 'kacheln' | 'suche';
export type KeyboardLayout = 'alphabet' | 'qwertz';

function ladeFontScale(): FontScale {
	const wert = lade(FONT_SCALE_KEY);
	return wert === 'klein' || wert === 'gross' || wert === 'sehr-gross' ? wert : 'normal';
}

/** `null` bedeutet "kein persönliches Übersteuern" -- lokal als eigener String kodiert, `localStorage` kennt kein `null`. */
function ladeNullableBool(schluessel: string): boolean | null {
	const wert = lade(schluessel);
	if (wert === '1') return true;
	if (wert === '0') return false;
	return null;
}

function ladeTableEntryMode(): TableEntryMode | null {
	const wert = lade(TABLE_ENTRY_MODE_KEY);
	return wert === 'liste' || wert === 'nummer' ? wert : null;
}

function ladeProductPickerMode(): ProductPickerMode | null {
	const wert = lade(PRODUCT_PICKER_MODE_KEY);
	return wert === 'kacheln' || wert === 'suche' ? wert : null;
}

/**
 * Kein event-weites Gegenstück (wie fontScale), deshalb NOT NULL mit
 * Standardwert statt einer Übersteuerung. Standard ist "qwertz" (hands-on
 * gewünscht, 2026-09-03: "Quertz soll default sein", Migration 0047 zieht
 * denselben Standard serverseitig für neue/bisher unberührte Personen nach)
 * -- "alphabet" ist die abweichende Wahl und wird deshalb hier wie unten
 * (speichere) explizit gespeichert, nicht der Standard.
 */
/**
 * Persönliche Sprache (Migration 0049). `null` heißt "nicht gewählt" -- dann
 * gilt die Wahl des Geräts bzw. dessen Browsersprache (siehe lib/i18n).
 */
function ladeLanguage(): Sprache | null {
	const wert = lade(LANGUAGE_KEY);
	return istSprache(wert) ? wert : null;
}

function ladeKeyboardLayout(): KeyboardLayout {
	const wert = lade(KEYBOARD_LAYOUT_KEY);
	return wert === 'alphabet' ? wert : 'qwertz';
}

/**
 * `[data-font-scale]` an `<html>`, analog zu `[data-theme]` (theme.svelte.ts)
 * -- `tokens.css` skaliert darüber die Wurzel-Schriftgröße, an der alle
 * `rem`-Werte der App hängen (Abstände wie Typografie), nicht nur `body`s
 * eigene. 'normal' heißt bewusst KEIN Attribut, wie beim Theme: die Regel in
 * `:root` greift dann als Standard, ohne einen eigenen `[data-font-scale=
 * "normal"]`-Selektor zu brauchen.
 */
function wendeFontScaleAn(wert: FontScale) {
	if (!browser) return;
	if (wert === 'normal') document.documentElement.removeAttribute('data-font-scale');
	else document.documentElement.setAttribute('data-font-scale', wert);
}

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
 * `token` (Ebene 11, hands-on gewünscht 2026-08-27) trägt die ECHTE
 * Anmeldung: ein vom Server signiertes,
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
	/**
	 * Persönliche Einstellungen (Ebene 11, hands-on gewünscht 2026-09-01) --
	 * kommen vom Server (Personal-Konto, `staff.font_scale`/etc., siehe
	 * `POST /login` und `GET /provision/:hostname`), hier nur wie die übrigen
	 * Felder als Kopie gespiegelt, damit ein Reload/eine Offline-Phase nicht
	 * auf die Standardwerte zurückfällt. `confirmBeforePayment`/
	 * `tableEntryMode` bleiben `null`, solange die Person keine persönliche
	 * Übersteuerung gesetzt hat -- dann gilt weiter `catalog.eventSettings`.
	 */
	private _fontScale = $state<FontScale>(ladeFontScale());
	private _confirmBeforePayment = $state<boolean | null>(ladeNullableBool(CONFIRM_BEFORE_PAYMENT_KEY));
	private _tableEntryMode = $state<TableEntryMode | null>(ladeTableEntryMode());
	private _productPickerMode = $state<ProductPickerMode | null>(ladeProductPickerMode());
	private _keyboardLayout = $state<KeyboardLayout>(ladeKeyboardLayout());
	private _language = $state<Sprache | null>(ladeLanguage());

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

	get fontScale() {
		return this._fontScale;
	}

	set fontScale(wert: FontScale) {
		this._fontScale = wert;
		speichere(FONT_SCALE_KEY, wert === 'normal' ? null : wert);
		wendeFontScaleAn(wert);
	}

	/**
	 * Bereits geladene Schriftgröße auf das DOM anwenden -- ein separater
	 * Aufruf statt automatisch im Konstruktor, aus demselben Grund wie
	 * `theme.init()`: Er muss VOR dem ersten Rendern in `+layout.svelte`
	 * passieren, kein versteckter Modul-Nebeneffekt.
	 */
	wendeFontScaleAn() {
		wendeFontScaleAn(this._fontScale);
	}

	get confirmBeforePayment() {
		return this._confirmBeforePayment;
	}

	set confirmBeforePayment(wert: boolean | null) {
		this._confirmBeforePayment = wert;
		speichere(CONFIRM_BEFORE_PAYMENT_KEY, wert === null ? null : wert ? '1' : '0');
	}

	get tableEntryMode() {
		return this._tableEntryMode;
	}

	set tableEntryMode(wert: TableEntryMode | null) {
		this._tableEntryMode = wert;
		speichere(TABLE_ENTRY_MODE_KEY, wert);
	}

	get productPickerMode() {
		return this._productPickerMode;
	}

	set productPickerMode(wert: ProductPickerMode | null) {
		this._productPickerMode = wert;
		speichere(PRODUCT_PICKER_MODE_KEY, wert);
	}

	get keyboardLayout() {
		return this._keyboardLayout;
	}

	set keyboardLayout(wert: KeyboardLayout) {
		this._keyboardLayout = wert;
		speichere(KEYBOARD_LAYOUT_KEY, wert === 'qwertz' ? null : wert);
	}

	get language() {
		return this._language;
	}

	set language(wert: Sprache | null) {
		this._language = wert;
		speichere(LANGUAGE_KEY, wert);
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

	/**
	 * Wem ein angefangener Warenkorb gehört (warenkorbEntwurf.ts): die
	 * `staffId`, bei einer Anmeldung ohne Personalliste der eingegebene Name.
	 */
	get entwurfPerson(): string | null {
		return this._staffId ?? this._currentUser;
	}

	abmelden() {
		// Angefangene Warenkörbe gehören der abgemeldeten Person -- die nächste
		// soll sie nicht vorfinden (Befund Weihnachtsfeier 2026-12-19).
		if (browser) entwuerfeLoeschen();
		this.currentUser = null;
		this.staffId = null;
		this.allowedViews = [];
		this.pinSet = false;
		this.token = null;
		// Sonst bliebe kurzzeitig die Schriftgröße/Übersteuerung der VORIGEN
		// Person stehen, bis die nächste Anmeldung sie überschreibt.
		this.fontScale = 'normal';
		this.confirmBeforePayment = null;
		this.tableEntryMode = null;
		this.productPickerMode = null;
		this.keyboardLayout = 'qwertz';
		// Zurück auf die Sprache des Geräts: Die englische Oberfläche der
		// vorigen Person soll nicht an der nächsten hängen bleiben.
		this.language = null;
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
