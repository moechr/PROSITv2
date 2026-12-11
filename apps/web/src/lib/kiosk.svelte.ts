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

/**
 * Wie lange ein Mauszeiger nach der letzten Bewegung sichtbar bleibt.
 *
 * Kein Kiosk ist sicher ohne Maus (hands-on gemeldet, 2026-12-11, Küchen-PC
 * mit Windows: "die maus verschwunden ... das ist schlecht, sollte doch mal
 * eine maus dran sein"). Deshalb blendet nicht das Gerät den Zeiger aus,
 * sondern die Art der Eingabe: Bewegt sich eine echte Maus, erscheint er;
 * nach einer Fingerberührung oder dieser Ruhezeit verschwindet er wieder.
 * Ein Touch-Display ohne Maus sieht damit nie einen Zeiger, wie bisher.
 */
export const MAUS_RUHE_MS = 10_000;

class Kiosk {
	aktiv = $state(false);
	/** Gerade mit einer echten Maus bewegt (siehe MAUS_RUHE_MS). */
	maus = $state(false);
	private zeitgeber: ReturnType<typeof setTimeout> | undefined;
	private hoertZu = false;

	/**
	 * Eine Zeigereingabe auswerten. `pointerType` statt mousemove: Ein Finger
	 * auf dem Touchscreen erzeugt zusätzlich nachgebildete Mausereignisse,
	 * aber Zeigerereignisse nur vom Typ "touch".
	 */
	zeiger(art: string) {
		clearTimeout(this.zeitgeber);
		if (art !== 'mouse') {
			this.setzeMaus(false);
			return;
		}
		this.setzeMaus(true);
		this.zeitgeber = setTimeout(() => this.setzeMaus(false), MAUS_RUHE_MS);
	}

	private setzeMaus(sichtbar: boolean) {
		if (this.maus === sichtbar) return;
		this.maus = sichtbar;
		if (!browser) return;
		if (sichtbar) document.documentElement.dataset.maus = '';
		else delete document.documentElement.dataset.maus;
	}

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

		if (this.aktiv && !this.hoertZu) {
			this.hoertZu = true;
			const auswerten = (e: PointerEvent) => this.zeiger(e.pointerType);
			window.addEventListener('pointermove', auswerten, { capture: true, passive: true });
			window.addEventListener('pointerdown', auswerten, { capture: true, passive: true });
		}
	}
}

export const kiosk = new Kiosk();
