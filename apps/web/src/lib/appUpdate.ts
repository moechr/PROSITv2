import { browser } from '$app/environment';
import { ENTWURF_PRAEFIX, entwurfLaeuft } from './warenkorbEntwurf';

/**
 * Die App aktuell halten -- von selbst (hands-on gemeldet, 2026-08-13: "die
 * app ist nun so super persistent, dass ich diese komplett schließen und
 * öffnen musste"; 2026-08-14: "der button zum app neu laden und update
 * checken stört mich").
 *
 * Das Festhalten war nie ein Fehler, sondern die Kehrseite der
 * Offlinefähigkeit: der Service Worker liefert bewusst aus dem Gerät aus,
 * damit die App ohne Netz startet. Es braucht also einen Weg, ihn zu
 * übergehen -- nur eben keinen, den jemand drücken muss. Im Zelt drückt ihn
 * niemand, und ein Gerät auf altem Stand fällt erst auf, wenn es stört.
 *
 * Der Ablauf besteht aus drei Teilen:
 *
 * - `starteUpdateWache()` fragt nach -- bei zurückkehrender Verbindung, beim
 *   Aufwachen, im Intervall -- und lädt neu, sobald niemand mitten in einer
 *   Eingabe ist.
 * - `festgefahrenesUpdateHeilen()` fängt den Fall ab, dass der Service Worker
 *   den alten Stand trotzdem weiterreicht.
 * - `appAuffrischen()` ist der harte Weg dahinter: alles verwerfen und neu
 *   holen. Er wird nur noch automatisch benutzt, als letzte Stufe.
 *
 * Zwei Dinge werden dabei NIE angefasst:
 *
 * - **Die Outbox.** Dort liegen noch nicht zugestellte Bestellungen. Sie
 *   wegzuräumen hieße, echte Bestellungen zu vernichten, um eine Anzeige
 *   aufzufrischen.
 * - **Die Anmeldung und die Geräte-Kennung.** Nach einem Auffrischen soll
 *   dasselbe Gerät weiterarbeiten, nicht neu eingerichtet werden müssen.
 */

/** Kennung dieses Builds -- zur Bauzeit eingesetzt (siehe vite.config.ts). */
export const BUILD_KENNUNG: string = typeof __BUILD_KENNUNG__ === 'string' ? __BUILD_KENNUNG__ : 'dev';
export const BUILD_ZEIT: string = typeof __BUILD_ZEIT__ === 'string' ? __BUILD_ZEIT__ : '';

/** Zwischengespeicherte Daten, die beim Auffrischen wegdürfen -- reine Kopien vom Server. */
const VERWERFBARE_SCHLUESSEL = ['prosit-catalog-cache', 'prosit-staff-cache'];

/**
 * Holt alles neu: verwirft die Zwischenspeicher der App, lässt den Service
 * Worker seinen Bestand neu aufbauen und lädt die Seite anschließend hart neu.
 *
 * Reihenfolge ist wichtig -- erst aufräumen, dann neu laden; ein Reload vor
 * dem Aufräumen würde den alten Stand direkt wieder in den Cache ziehen.
 */
export async function appAuffrischen(neuLaden: () => void = () => location.reload()): Promise<void> {
	if (!browser) return;

	// 1. Eigene Zwischenspeicher (Speisekarte, Personal). Bewusst gezielt und
	//    nicht `localStorage.clear()`: dort liegen auch Anmeldung,
	//    Geräte-Kennung, Warenkorb-Entwürfe und der Merkzettel für offene
	//    Rückgaben.
	for (const schluessel of VERWERFBARE_SCHLUESSEL) {
		try {
			localStorage.removeItem(schluessel);
		} catch {
			// Gesperrter Speicher -- der Rest funktioniert trotzdem.
		}
	}

	// 2. Alles, was der Service Worker abgelegt hat. Danach ist das Gerät für
	//    die Dauer des Neuladens auf das Netz angewiesen -- deshalb ist dieser
	//    Weg bewusst eine bewusste Handlung und kein Automatismus.
	try {
		const namen = await caches.keys();
		await Promise.all(namen.map((name) => caches.delete(name)));
	} catch {
		// Kein Cache-Zugriff (unsicherer Kontext) -- dann bleibt es beim Reload.
	}

	// 3. Den Service Worker selbst abmelden, damit die nächste Registrierung
	//    den frischen Build installiert statt den vorhandenen weiterzuführen.
	try {
		const registrierungen = await navigator.serviceWorker.getRegistrations();
		await Promise.all(registrierungen.map((r) => r.unregister()));
	} catch {
		// Kein Service Worker (Dev-Server) -- dann reicht das Neuladen.
	}

	neuLaden();
}

/* ------------------------------------------------------------------ *
 * Von selbst aktuell bleiben
 *
 * Hands-on gewünscht (2026-08-14): "der button zum app neu laden und update
 * checken stört mich. kann die app nicht bei verbindung mit dem server selber
 * abprüfen, ob eine neue version vorliegt und diese dann laden?"
 *
 * Sie prüfte schon vorher von selbst (Intervall + beim Aufwachen). Was
 * fehlte, waren drei Dinge:
 *
 * 1. **Prüfen, wenn die Verbindung zurückkommt.** Genau dann ist ein Gerät
 *    wieder erreichbar, und genau dann fällt auf, dass es alt ist.
 * 2. **Ein passender Moment zum Neuladen.** Ein Neustart mitten in einer
 *    Eingabe ist im Zelt schlimmer als ein alter Stand: der halb getippte
 *    Warenkorb wäre weg. Deshalb wird gewartet, bis niemand mittendrin ist.
 * 3. **Merken, ob es geklappt hat.** Bleibt das Gerät nach einem Versuch auf
 *    derselben Kennung, ist der Service Worker festgefahren -- dann hilft nur
 *    der harte Weg. Vorher war das der Knopf, den jemand drücken musste.
 * ------------------------------------------------------------------ */


/** Kennung, mit der zuletzt ein Update angestoßen wurde -- überlebt genau einen Neustart. */
const VERSUCH_SCHLUESSEL = 'prosit-update-versuch';
/** Merker, dass schon hart aufgefrischt wurde -- verhindert eine Schleife. */
const HART_SCHLUESSEL = 'prosit-update-hart';

/**
 * Tippt gerade jemand eine Bestellung? Dann ist kein guter Moment zum
 * Neuladen. Geprüft wird der gespiegelte Warenkorb, nicht der Bildschirm:
 * er liegt ohnehin in localStorage und ist die einzige Eingabe, deren Verlust
 * wirklich weh täte.
 */
export function eingabeLaeuft(): boolean {
	if (!browser) return false;
	try {
		for (let i = 0; i < localStorage.length; i++) {
			const schluessel = localStorage.key(i);
			if (!schluessel?.startsWith(ENTWURF_PRAEFIX)) continue;
			// Nur ein frischer Entwurf zählt (warenkorbEntwurf.ts): ein
			// liegengebliebener alter ist keine laufende Eingabe und hielt das
			// Update sonst auf ewig auf.
			if (entwurfLaeuft(localStorage.getItem(schluessel), Date.now())) return true;
		}
	} catch {
		// Kaputter oder gesperrter Speicher -- dann lieber annehmen, dass nichts
		// läuft, statt das Update ewig zu blockieren.
	}
	return false;
}

/** Vor dem Anwenden festhalten, von welchem Stand aus es losging. */
export function updateVersuchMerken(kennung: string = BUILD_KENNUNG): void {
	if (!browser) return;
	try {
		sessionStorage.setItem(VERSUCH_SCHLUESSEL, kennung);
	} catch {
		// Ohne Merker fehlt nur die Selbstheilung unten, nicht das Update selbst.
	}
}

/**
 * Beim Start prüfen, ob ein zuvor angestoßenes Update tatsächlich angekommen
 * ist. Läuft dieselbe Kennung wie vor dem Versuch, hat der Service Worker den
 * alten Stand weitergereicht -- dann einmalig hart auffrischen.
 *
 * Das `HART_SCHLUESSEL`-Flag ist die Bremse: Bliebe die Kennung auch danach
 * gleich (etwa weil der Server wirklich noch den alten Build ausliefert),
 * liefe das Gerät sonst in eine Neulade-Schleife -- und wäre unbenutzbar.
 */
export async function festgefahrenesUpdateHeilen(
	hartAuffrischen: () => Promise<void> = appAuffrischen,
	kennung: string = BUILD_KENNUNG
): Promise<boolean> {
	if (!browser) return false;
	let versuch: string | null = null;
	try {
		versuch = sessionStorage.getItem(VERSUCH_SCHLUESSEL);
	} catch {
		return false;
	}
	if (!versuch) return false;

	if (versuch !== kennung) {
		// Angekommen -- Merker weg, damit der nächste Versuch sauber anfängt.
		sessionStorage.removeItem(VERSUCH_SCHLUESSEL);
		sessionStorage.removeItem(HART_SCHLUESSEL);
		return false;
	}

	if (sessionStorage.getItem(HART_SCHLUESSEL)) {
		// Schon einmal hart versucht und immer noch derselbe Stand: dann liegt es
		// nicht am Gerät. Aufgeben statt endlos neu laden.
		sessionStorage.removeItem(VERSUCH_SCHLUESSEL);
		return false;
	}

	sessionStorage.setItem(HART_SCHLUESSEL, '1');
	await hartAuffrischen();
	return true;
}

export interface UpdateWacheOptionen {
	/** Beim Server nachfragen (Service Worker aktualisieren). */
	pruefen: () => void;
	/** Den bereitstehenden Stand übernehmen und neu laden. */
	anwenden: () => void;
	/** Testbar gehalten -- im Betrieb die echten Fenster-Ereignisse. */
	fenster?: Pick<Window, 'addEventListener'>;
	dokument?: Pick<Document, 'addEventListener' | 'visibilityState'>;
	intervall?: (fn: () => void, ms: number) => unknown;
	laeuftEingabe?: () => boolean;
}

/** Wie oft von sich aus nachgefragt wird, auch wenn nichts passiert. */
const PRUEF_INTERVALL_MS = 15 * 60 * 1000;

/**
 * Hält die App aktuell, ohne dass jemand etwas drücken muss.
 *
 * Gibt eine Funktion zurück, die aufgerufen wird, sobald ein neuer Stand
 * bereitliegt: Sie lädt neu, sofern gerade niemand mitten in einer Eingabe
 * ist -- sonst merkt sie es vor und versucht es beim nächsten Anlass wieder
 * (Verbindung zurück, Gerät aufgeweckt, Intervall).
 */
export function starteUpdateWache(optionen: UpdateWacheOptionen): () => void {
	const fenster = optionen.fenster ?? (browser ? window : undefined);
	const dokument = optionen.dokument ?? (browser ? document : undefined);
	const intervall = optionen.intervall ?? ((fn, ms) => setInterval(fn, ms));
	const laeuftEingabe = optionen.laeuftEingabe ?? eingabeLaeuft;

	let bereit = false;

	function versuchen() {
		if (!bereit) return;
		// Der einzige Grund zu warten: jemand tippt gerade. Alles andere
		// (Verbindung, Uhrzeit, Rolle) spielt keine Rolle -- der neue Stand liegt
		// bereits auf dem Gerät, das Neuladen braucht kein Netz mehr.
		if (laeuftEingabe()) return;
		optionen.anwenden();
	}

	function anlass() {
		// Erst schauen, ob es überhaupt etwas Neues gibt, dann einen ggf. schon
		// wartenden Stand anwenden.
		optionen.pruefen();
		versuchen();
	}

	intervall(anlass, PRUEF_INTERVALL_MS);
	// Verbindung zurück: der eigentlich gewünschte Auslöser.
	fenster?.addEventListener('online', anlass);
	dokument?.addEventListener('visibilitychange', () => {
		if (dokument.visibilityState === 'visible') anlass();
	});

	return () => {
		bereit = true;
		versuchen();
	};
}
