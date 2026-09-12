import { browser } from '$app/environment';

/**
 * Läuft diese App auf einem Stationsdisplay (Kiosk) statt auf einem Handy oder
 * Tablet? (Ebene 11, hands-on gewünscht 2026-09-06: "bei den stationsdisplays
 * ist der mauszeiger noch sichtbar ... auch eine tastatur die ausklappt sollte
 * es geben.")
 *
 * Ein Kiosk braucht zwei Dinge, die auf jedem anderen Gerät falsch wären:
 * - **kein Mauszeiger** -- bedient wird per Finger, ein Pfeil mitten im Bild
 *   stört nur. Auf einem Notebook an der Kasse wäre ein fehlender Zeiger
 *   dagegen ein Defekt.
 * - **eine eigene Bildschirmtastatur** -- der Kiosk-Compositor (cage) lässt
 *   nachweislich keine System-Tastatur zu (`layer_shell not available`,
 *   gemessen 2026-09-06). Ein Tablet dagegen bringt seine eigene mit; dort
 *   stünden sonst zwei Tastaturen übereinander.
 *
 * Erkannt wird ein Kiosk an `?geraet=<hostname>` in der Startadresse -- die
 * trägt ausschließlich die Adresse, die das Einrichtungsskript in den
 * Kiosk-Dienst schreibt (apps/server/src/provisioning/setupScript.ts), sonst
 * nirgends. Die Adresse verschwindet nach der Anmeldung (die App springt zur
 * Station), deshalb wird die Erkennung gemerkt.
 *
 * `?kiosk=0` schaltet ab -- der Notausgang, falls ein normales Gerät doch
 * einmal eine Kiosk-Adresse geöffnet hat und sich seitdem so verhält.
 */

const SPEICHER_SCHLUESSEL = 'prosit-kiosk';

/**
 * Die reine Entscheidung, getrennt vom Browser-Zustand -- damit sie ohne
 * `window` prüfbar ist. `null` heißt "die Adresse sagt nichts dazu", dann
 * gilt der gemerkte Stand.
 */
export function kioskAusAdresse(suche: string): boolean | null {
	const parameter = new URLSearchParams(suche);
	if (parameter.get('kiosk') === '0') return false;
	if (parameter.get('kiosk') === '1') return true;
	if (parameter.get('geraet')) return true;
	return null;
}

class Kiosk {
	aktiv = $state(false);

	init() {
		if (!browser) return;
		let gemerkt = false;
		try {
			gemerkt = localStorage.getItem(SPEICHER_SCHLUESSEL) === '1';
		} catch {
			// localStorage kann gesperrt sein -- dann eben nur für diese Sitzung.
		}
		const ausAdresse = kioskAusAdresse(window.location.search);
		this.aktiv = ausAdresse ?? gemerkt;
		try {
			if (ausAdresse !== null) localStorage.setItem(SPEICHER_SCHLUESSEL, ausAdresse ? '1' : '0');
		} catch {
			// siehe oben
		}
		// Als Attribut an <html>, wie `data-font-scale`: Das Zeigerverbot in
		// tokens.css greift damit überall, auch in Dialogen außerhalb des
		// Layouts, ohne dass jede Komponente davon wissen muss.
		if (this.aktiv) document.documentElement.dataset.kiosk = '';
		else delete document.documentElement.dataset.kiosk;
	}
}

export const kiosk = new Kiosk();
