/**
 * Kurze Bestätigung auf der Tischliste, nachdem die Tischseite nach dem
 * Abschicken bzw. Abkassieren dorthin zurückgesprungen ist (Feedback
 * Weihnachtsfeier 2026-12-19, Event-Einstellung `returnToTablesAfterOrder`).
 *
 * Auf der Tischseite stand bisher "Gerade abgeschickt" als Bestätigung --
 * die ist nach dem Rücksprung nicht mehr zu sehen. Ohne Ersatz wüsste die
 * Bedienung nicht, ob die Bestellung raus ist und an welchen Tisch. Ob sie
 * wirklich ankam, zeigt weiter der Marker an "Meine Bestellungen" (und ein
 * Ausverkauft-Hinweis erscheint ohnehin überall, SoldOutAlert im Layout).
 *
 * Reiner Speicherzustand, kein localStorage: nach einem Neuladen ist die
 * Bestätigung ohnehin veraltet.
 */

export type AbschlussArt = 'gesendet' | 'bezahlt';

export interface Abschluss {
	art: AbschlussArt;
	tischName: string;
	at: number;
}

/** So lange steht die Bestätigung auf der Tischliste. */
export const ABSCHLUSS_ANZEIGE_MS = 4000;

class NachAbschluss {
	letzter = $state<Abschluss | null>(null);

	melden(art: AbschlussArt, tischName: string, jetzt = Date.now()) {
		this.letzter = { art, tischName, at: jetzt };
	}

	/** Die anzuzeigende Bestätigung, oder `null`, wenn keine (mehr) ansteht. */
	aktuell(jetzt = Date.now()): Abschluss | null {
		const l = this.letzter;
		if (!l || jetzt - l.at > ABSCHLUSS_ANZEIGE_MS) return null;
		return l;
	}

	verwerfen() {
		this.letzter = null;
	}
}

export const nachAbschluss = new NachAbschluss();
