import { browser } from '$app/environment';
import { outbox } from './outbox/outbox.svelte';

/**
 * Stand der App sichtbar machen und erneuern (hands-on gemeldet, 2026-08-13:
 * "die app ist nun so super persistent, dass ich diese komplett schließen und
 * öffnen musste").
 *
 * Das war kein Fehler, sondern die Kehrseite der Offlinefähigkeit: der
 * Service Worker liefert bewusst aus dem Gerät aus, damit die App ohne Netz
 * startet. Genau deshalb braucht es einen Weg, ihn absichtlich zu übergehen
 * -- sonst hängt ein Gerät auf einem alten Stand fest, und niemand kann von
 * außen sehen, auf welchem.
 *
 * Zwei Dinge, die dabei NICHT angefasst werden:
 *
 * - **Die Outbox.** Dort liegen noch nicht zugestellte Bestellungen. Sie
 *   wegzuräumen hieße, echte Bestellungen zu vernichten, um eine Anzeige
 *   aufzufrischen. Deshalb wird vorher gezählt und gewarnt, statt zu löschen.
 * - **Die Anmeldung und die Geräte-Kennung.** Nach einem Auffrischen soll
 *   dasselbe Gerät weiterarbeiten, nicht neu eingerichtet werden müssen.
 */

/** Kennung dieses Builds -- zur Bauzeit eingesetzt (siehe vite.config.ts). */
export const BUILD_KENNUNG: string = typeof __BUILD_KENNUNG__ === 'string' ? __BUILD_KENNUNG__ : 'dev';
export const BUILD_ZEIT: string = typeof __BUILD_ZEIT__ === 'string' ? __BUILD_ZEIT__ : '';

/** Zwischengespeicherte Daten, die beim Auffrischen wegdürfen -- reine Kopien vom Server. */
const VERWERFBARE_SCHLUESSEL = ['prosit-catalog-cache', 'prosit-staff-cache'];

export interface AuffrischErgebnis {
	/** Wie viele Bestellungen noch nicht zugestellt sind -- sie überleben das Auffrischen. */
	offeneBestellungen: number;
}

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

/** Wie viele Bestellungen ein Auffrischen gerade überstehen müssten. */
export function offeneBestellungen(): number {
	return outbox.orders.filter((o) => o.state !== 'bestaetigt').length;
}

/**
 * Fragt beim Server nach, ob es einen neueren Build gibt, und installiert ihn
 * gegebenenfalls. Anders als das Auffrischen oben wirft das nichts weg -- es
 * ist der normale, unauffällige Weg, den ein Gerät ohnehin von selbst geht;
 * hier nur angestoßen, ohne auf den nächsten Start zu warten.
 */
export async function aufUpdatePruefen(): Promise<boolean> {
	if (!browser) return false;
	try {
		const registrierung = await navigator.serviceWorker.getRegistration();
		if (!registrierung) return false;
		await registrierung.update();
		return registrierung.installing !== null || registrierung.waiting !== null;
	} catch {
		return false;
	}
}
