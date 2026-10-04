import { browser } from '$app/environment';
import {
	folgeIndex,
	LEERER_SEITENZUSTAND,
	naechsterIndex,
	SCHRITTE,
	seiteVonPfad,
	wartetAufBedienung,
	type RundgangZustand,
	type Schritt
} from './schritte';

/**
 * Der laufende Rundgang (siehe schritte.ts für das Warum und die Folge
 * selbst). Diese Datei hält nur den Stand: welcher Schritt, was die
 * Tischseite gerade meldet, und ob überhaupt einer läuft.
 *
 * **Kein DOM, keine Navigation.** Der Scheinwerfer und das Umblättern auf
 * eine andere Seite stecken in RundgangOverlay.svelte -- hier bliebe beides
 * ungeprüft, weil ein Store in den Unit-Tests ohne Browser läuft.
 */

/** Überlebt einen Neuladen der Seite, aber nicht das Schließen des Tabs -- ein Rundgang ist nichts, was man in drei Tagen fortsetzt. */
const SITZUNG_SCHLUESSEL = 'prosit-rundgang';
/**
 * Dass das Angebot über der Tischliste schon einmal da war -- bewusst
 * dauerhaft (localStorage) und bewusst pro GERÄT: Es geht darum, dass der
 * Hinweis nicht jeden Tag aufs Neue im Weg steht, nicht um eine Statistik,
 * wer geschult ist. Über das Menü bleibt der Rundgang ohnehin immer
 * erreichbar.
 */
const ANGEBOT_SCHLUESSEL = 'prosit-rundgang-angeboten';

function lies(speicher: Storage | null, schluessel: string): string | null {
	try {
		return speicher?.getItem(schluessel) ?? null;
	} catch {
		// Gesperrter Speicher (privates Fenster, abgeschaltete Cookies) -- der
		// Rundgang funktioniert auch ohne, er fängt dann nach einem Neuladen
		// eben wieder von vorn an.
		return null;
	}
}

function schreib(speicher: Storage | null, schluessel: string, wert: string | null) {
	try {
		if (wert === null) speicher?.removeItem(schluessel);
		else speicher?.setItem(schluessel, wert);
	} catch {
		// s. o.
	}
}

class Rundgang {
	aktiv = $state(false);
	index = $state(0);
	/** Was die Tischseite meldet -- siehe `beobachte()`. */
	private seitenZustand = $state({ ...LEERER_SEITENZUSTAND });
	private pfad = $state('');
	/**
	 * War das einmalige Angebot über der Tischliste schon da? Als Zustand
	 * gehalten statt bei jedem Lesen aus dem localStorage geholt, sonst
	 * verschwindet das Angebot beim Wegtippen nicht von selbst (ein
	 * `getItem()` löst keine Neuberechnung aus). Vorbelegt mit "war schon" --
	 * beim Rendern auf dem Server gibt es keinen Speicher, und ein Angebot,
	 * das nach dem ersten Lesen wieder verschwindet, wäre schlimmer als eines,
	 * das einen Wimpernschlag später erscheint.
	 */
	angebotGezeigt = $state(true);

	init() {
		if (!browser) return;
		this.angebotGezeigt = lies(localStorage, ANGEBOT_SCHLUESSEL) === 'ja';
		const gespeichert = lies(sessionStorage, SITZUNG_SCHLUESSEL);
		if (gespeichert === null) return;
		const index = Number(gespeichert);
		if (!Number.isInteger(index) || index < 0 || index >= SCHRITTE.length) return;
		this.aktiv = true;
		this.index = index;
		// Kein Sonderfall nach dem Neuladen nötig: Der erste Herzschlag setzt
		// den Schritt ohnehin auf die Lage, in der die App gerade ist.
	}

	get schritt(): Schritt | null {
		return this.aktiv ? (SCHRITTE[this.index] ?? null) : null;
	}

	get anzahl(): number {
		return SCHRITTE.length;
	}

	/**
	 * Wartet der laufende Schritt darauf, dass die Bedienung etwas tut? Dann
	 * steht statt "Weiter" die Aufgabe da (und ein stilles "Überspringen").
	 */
	get wartet(): boolean {
		return this.aktiv && wartetAufBedienung(this.index, this.zustand);
	}

	/**
	 * Gibt es einen Schritt zurück, der zu DERSELBEN Lage gehört?
	 *
	 * Nur dann gibt es "Zurück". Ein Schritt weiter zurück gehörte zu einer
	 * anderen Lage -- sein Scheinwerfer zeigte auf etwas, das gerade gar
	 * nicht auf dem Bildschirm ist, und der nächste Herzschlag schöbe einen
	 * sofort wieder nach vorn. Zurückblättern heißt hier also: dieselbe
	 * Stelle der App noch einmal erklärt bekommen.
	 */
	get kannZurueck(): boolean {
		const schritt = SCHRITTE[this.index];
		return Boolean(this.aktiv && schritt && this.index > 0 && SCHRITTE[this.index - 1].lage === schritt.lage);
	}

	get zustand(): RundgangZustand {
		// Der von der Tischseite gemeldete Teil gilt nur, solange eine
		// Tischseite offen ist: Nach dem Zurückgehen zur Liste bliebe sonst
		// "Warenkorb hat 3 Einheiten" stehen und würde eine Lage vortäuschen,
		// die es gerade gar nicht gibt.
		const aufTisch = seiteVonPfad(this.pfad) === 'tisch';
		return { pfad: this.pfad, ...(aufTisch ? this.seitenZustand : LEERER_SEITENZUSTAND) };
	}

	angebotAbhaken() {
		this.angebotGezeigt = true;
		schreib(browser ? localStorage : null, ANGEBOT_SCHLUESSEL, 'ja');
	}

	starten() {
		this.aktiv = true;
		this.index = 0;
		this.angebotAbhaken();
		this.merken();
	}

	beenden() {
		this.aktiv = false;
		this.index = 0;
		schreib(browser ? sessionStorage : null, SITZUNG_SCHLUESSEL, null);
	}

	weiter() {
		if (!this.aktiv) return;
		const naechster = naechsterIndex(this.index, this.zustand);
		if (naechster >= SCHRITTE.length) {
			this.beenden();
			return;
		}
		this.index = naechster;
		this.merken();
	}

	zurueck() {
		if (!this.kannZurueck) return;
		this.index -= 1;
		this.merken();
	}

	/**
	 * Wo die Bedienung gerade ist. Kommt aus dem Overlay (`$page`), nicht aus
	 * `location` -- bei einem Seitenwechsel innerhalb der App ändert sich
	 * `location.pathname` zwar auch, aber nichts löst dadurch eine Neuberechnung
	 * aus.
	 */
	setzePfad(pfad: string) {
		this.pfad = pfad;
	}

	/**
	 * Die Tischseite meldet ihren lokalen Stand (Warenkorb, Status-Klappe,
	 * Sendungen, offener Betrag). Von außen ist davon nichts lesbar, siehe
	 * `RundgangZustand`.
	 */
	beobachte(teil: Omit<RundgangZustand, 'pfad'>) {
		this.seitenZustand = { ...teil };
	}

	/** Beim Verlassen der Tischseite -- sonst bliebe ihr letzter Stand stehen. */
	beobachtungEnde() {
		this.seitenZustand = { ...LEERER_SEITENZUSTAND };
	}

	/**
	 * Der Herzschlag: Welcher Schritt gehört zu dem, was gerade auf dem
	 * Bildschirm ist (`folgeIndex()`)? Wird vom Overlay aufgerufen, sobald
	 * sich irgendetwas am Zustand ändert.
	 */
	pruefe() {
		if (!this.aktiv) return;
		// Zwei Durchläufe reichen rechnerisch immer (jeder Treffer ist ein
		// Festpunkt, siehe folgeIndex) -- die Schleife ist nur die Zusicherung,
		// dass auch zwei Änderungen zwischen zwei Herzschlägen ankommen, etwa
		// wenn jemand einen Artikel antippt und den Warenkorb öffnet, bevor
		// Svelte den Effekt wieder laufen lässt.
		for (let runden = 0; runden <= SCHRITTE.length; runden++) {
			const vorher = this.index;
			const folge = folgeIndex(this.index, this.zustand);
			if (folge === vorher) return;
			this.index = folge;
			this.merken();
		}
	}

	private merken() {
		schreib(browser ? sessionStorage : null, SITZUNG_SCHLUESSEL, String(this.index));
	}
}

export const rundgang = new Rundgang();
