/**
 * Fahrplan: wechselnde Last über einen langen Lauf, ohne dass jemand an der
 * Steuerseite sitzen muss. Eine JSON-Datei mit Schritten, je Schritt ein
 * Zeitpunkt (Minuten ab Start) und was dann passiert -- genau das, was man
 * sonst von Hand auf der Steuerseite einstellt. Beispiel: fahrplan-festabend.json.
 *
 * Die Steuerseite bleibt dabei bedienbar; ein Schritt überschreibt nur, was
 * er selbst nennt.
 */

import { readFile } from 'node:fs/promises';
import type { Einstellungen, Lauf } from './lauf.js';

export interface Schritt {
	nachMin: number;
	/** Steht im Verlauf und im Bericht, z. B. "Stoßzeit". */
	notiz?: string;
	einstellungen?: Partial<Einstellungen>;
	aktion?: 'pause' | 'weiter' | 'funkloch' | 'drucker-aus' | 'beenden';
	/** Dauer des Funklochs oder Druckerausfalls in Sekunden. */
	sek?: number;
}

export async function fahrplanLaden(datei: string): Promise<{ name: string; schritte: Schritt[] }> {
	const roh = JSON.parse(await readFile(datei, 'utf8')) as { name?: string; schritte?: Schritt[] };
	if (!Array.isArray(roh.schritte) || roh.schritte.length === 0) throw new Error(`${datei}: keine Schritte`);
	for (const s of roh.schritte) {
		if (typeof s.nachMin !== 'number' || s.nachMin < 0) throw new Error(`${datei}: Schritt ohne gültiges nachMin`);
		if (s.aktion && !['pause', 'weiter', 'funkloch', 'drucker-aus', 'beenden'].includes(s.aktion)) throw new Error(`${datei}: unbekannte Aktion ${s.aktion}`);
	}
	return { name: roh.name ?? datei, schritte: [...roh.schritte].sort((a, b) => a.nachMin - b.nachMin) };
}

/** Plant alle Schritte ab jetzt ein. `beenden` ruft den Abschluss des Laufs auf. */
export function fahrplanStarten(lauf: Lauf, schritte: Schritt[], beenden: () => void): void {
	for (const schritt of schritte) {
		setTimeout(async () => {
			if (lauf.zustand === 'auslauf' || lauf.zustand === 'fertig') return;
			if (schritt.notiz) lauf.notiere(`Fahrplan: ${schritt.notiz}`);
			// Ein Schritt, der scheitert (z. B. weil der überlastete Server eine
			// neue Bedienung nicht anlegen kann), darf den Lauf nicht beenden --
			// genau dann will man ja sehen, wie es weitergeht.
			try {
				if (schritt.einstellungen) await lauf.aendern(schritt.einstellungen);
			} catch (err) {
				lauf.notiere(`Fahrplan-Schritt nur teilweise ausgeführt: ${err instanceof Error ? err.message : String(err)}`);
			}
			if (schritt.aktion === 'pause') lauf.pausieren(true);
			if (schritt.aktion === 'weiter') lauf.pausieren(false);
			if (schritt.aktion === 'funkloch') lauf.funklochFuerAlle(schritt.sek ?? 20);
			if (schritt.aktion === 'drucker-aus') lauf.druckerAus(schritt.sek ?? 60);
			if (schritt.aktion === 'beenden') beenden();
		}, schritt.nachMin * 60_000);
	}
}
