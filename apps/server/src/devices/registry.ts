import type { FastifyReply } from 'fastify';

/**
 * Wer ist gerade mit dem Server verbunden -- Geräte-Übersicht aus Ebene 11
 * ("aus dem SSE-Signal abgeleitete Live-Liste aller gekoppelten Geräte
 * (Rolle, Online-Status)").
 *
 * Bewusst rein im Arbeitsspeicher und aus der SSE-Verbindung abgeleitet,
 * ohne eigene Tabelle:
 *
 * - Die Frage ist "wer ist JETZT da", nicht "wer war jemals da". Genau das
 *   beantwortet eine offene Verbindung, und zwar ohne dass ein Gerät sich an-
 *   und abmelden müsste (Abmelden passiert im Zelt nie -- Geräte gehen aus,
 *   fallen um oder verlieren WLAN).
 * - Nach einem Serverneustart ist die Liste kurz leer und füllt sich von
 *   selbst wieder, weil jeder Client ohnehin neu verbindet. Eine Tabelle
 *   würde stattdessen Leichen anzeigen.
 *
 * Ein Gerät kann mehrere Verbindungen haben (zwei Tabs). Gezählt wird
 * deshalb pro Verbindung; verschwunden ist ein Gerät erst, wenn die letzte
 * geschlossen ist. Kurz nach dem Verschwinden bleibt es mit Zeitstempel in
 * der Liste -- "vor 2 Minuten weg" ist die eigentliche Information, wenn ein
 * Tablet ausgefallen ist.
 */

export type GeraeteRolle = 'bedienung' | 'station' | 'kasse' | 'verwaltung' | 'unbekannt';

export interface Geraet {
	id: string;
	/** Angemeldetes Personal, soweit bekannt -- Freitext, es gibt kein echtes Login. */
	name: string | null;
	/** Aus dem User-Agent abgeleitet ("iPhone · Safari") -- macht Geräte ohne eigenen Namen unterscheidbar. */
	plattform: string | null;
	rolle: GeraeteRolle;
	/** Seit wann ununterbrochen verbunden (ms seit Epoch), null wenn gerade offline. */
	verbundenSeit: number | null;
	/** Letztes Lebenszeichen -- bei offenen Verbindungen "jetzt". */
	zuletztGesehen: number;
	online: boolean;
	/** Zusätzliche Verbindungen desselben Geräts (weitere Tabs/Fenster). */
	verbindungen: number;
}

/** Wie lange ein verschwundenes Gerät noch angezeigt wird. */
export const NACHLEUCHTEN_MS = 10 * 60 * 1000;

interface Eintrag extends Geraet {}

class DeviceRegistry {
	private geraete = new Map<string, Eintrag>();
	private verbindungen = new Map<FastifyReply, string>();

	verbinde(
		reply: FastifyReply,
		info: { id: string; name: string | null; rolle: GeraeteRolle; plattform?: string | null }
	): void {
		this.verbindungen.set(reply, info.id);
		const jetzt = Date.now();
		const vorhanden = this.geraete.get(info.id);
		this.geraete.set(info.id, {
			id: info.id,
			name: info.name,
			plattform: info.plattform ?? null,
			rolle: info.rolle,
			// Bei einer zweiten Verbindung bleibt der ursprüngliche Beginn stehen.
			verbundenSeit: vorhanden?.online ? vorhanden.verbundenSeit : jetzt,
			zuletztGesehen: jetzt,
			online: true,
			verbindungen: (vorhanden?.online ? vorhanden.verbindungen : 0) + 1
		});
	}

	trenne(reply: FastifyReply): void {
		const id = this.verbindungen.get(reply);
		if (!id) return;
		this.verbindungen.delete(reply);
		const eintrag = this.geraete.get(id);
		if (!eintrag) return;
		const uebrig = eintrag.verbindungen - 1;
		this.geraete.set(id, {
			...eintrag,
			verbindungen: Math.max(uebrig, 0),
			online: uebrig > 0,
			verbundenSeit: uebrig > 0 ? eintrag.verbundenSeit : null,
			zuletztGesehen: Date.now()
		});
	}

	/** Online zuerst, darin die zuletzt Gesehenen zuoberst. */
	liste(jetzt = Date.now()): Geraet[] {
		for (const [id, eintrag] of this.geraete) {
			if (!eintrag.online && jetzt - eintrag.zuletztGesehen > NACHLEUCHTEN_MS) this.geraete.delete(id);
		}
		return [...this.geraete.values()].sort(
			(a, b) => Number(b.online) - Number(a.online) || b.zuletztGesehen - a.zuletztGesehen
		);
	}

	/** Nur für Tests -- der laufende Server hat genau ein Register. */
	leeren(): void {
		this.geraete.clear();
		this.verbindungen.clear();
	}
}

export const deviceRegistry = new DeviceRegistry();

/**
 * Kurzbeschreibung des Geräts aus dem User-Agent (hands-on gewünscht,
 * 2026-08-13: "ggfs. die zuordnung/ausfindig machen des namens über den
 * angemeldeten namen und die metadaten vom browser machen?").
 *
 * Der User-Agent kommt ohnehin mit jeder Verbindung -- keine zusätzliche
 * Abfrage, kein Fingerprinting. Absichtlich grob: "iPhone · Safari" reicht,
 * um zwei Geräte im Zelt auseinanderzuhalten, ohne eine Gerätekartei
 * anzulegen. Unbekanntes bleibt unbekannt, statt geraten zu werden.
 */
export function beschreibePlattform(userAgent: string | undefined): string | null {
	if (!userAgent) return null;

	const system =
		/iPhone/i.test(userAgent) ? 'iPhone'
		: /iPad/i.test(userAgent) ? 'iPad'
		: /Android/i.test(userAgent) ? 'Android'
		: /Windows/i.test(userAgent) ? 'Windows'
		: /Macintosh|Mac OS X/i.test(userAgent) ? 'Mac'
		: /Linux/i.test(userAgent) ? 'Linux'
		: null;

	// Reihenfolge zählt: Edge und Chrome tragen beide "Chrome" im Namen, und
	// jeder Browser auf iOS trägt "Safari".
	const browser =
		/Edg\//i.test(userAgent) ? 'Edge'
		: /OPR\//i.test(userAgent) ? 'Opera'
		: /Firefox\//i.test(userAgent) ? 'Firefox'
		: /Chrome\//i.test(userAgent) ? 'Chrome'
		: /Safari\//i.test(userAgent) ? 'Safari'
		: null;

	const teile = [system, browser].filter(Boolean);
	return teile.length > 0 ? teile.join(' · ') : null;
}

/** Nimmt nur bekannte Rollen an -- der Wert kommt aus einer Query-Angabe des Clients. */
export function parseRolle(wert: unknown): GeraeteRolle {
	return wert === 'bedienung' || wert === 'station' || wert === 'kasse' || wert === 'verwaltung'
		? wert
		: 'unbekannt';
}
