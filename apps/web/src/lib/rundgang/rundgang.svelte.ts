import { browser } from '$app/environment';
import {
	LEERER_SEITENZUSTAND,
	naechsterIndex,
	passenderIndex,
	SCHRITTE,
	seiteVonPfad,
	vorherigerIndex,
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
	 * Nach "Zurück" schaltet der Rundgang nicht mehr von allein weiter.
	 *
	 * Sonst wäre "Zurück" auf einem Schritt, dessen Aufgabe längst erledigt
	 * ist (der Warenkorb ist ja noch voll), wirkungslos: Die Bedingung wäre
	 * im selben Augenblick wieder erfüllt und würde einen sofort wieder nach
	 * vorn werfen. Wer zurückblättert, will lesen, nicht erneut bedienen --
	 * ab dann führt der "Weiter"-Knopf, bis man ihn das nächste Mal benutzt.
	 */
	private autoAus = $state(false);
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
		// Nach einem Neuladen ist nicht bekannt, was vorher erledigt wurde --
		// den laufenden Schritt deshalb von Hand weiterschalten lassen, statt
		// die Bedienung erneut etwas tun zu lassen, das sie schon getan hat.
		this.autoAus = true;
	}

	get schritt(): Schritt | null {
		return this.aktiv ? (SCHRITTE[this.index] ?? null) : null;
	}

	get anzahl(): number {
		return SCHRITTE.length;
	}

	/** Blättert dieser Schritt von Hand weiter -- entweder ohne Aufgabe oder weil "Zurück" gedrückt wurde? */
	get manuell(): boolean {
		return this.autoAus || !this.schritt?.erledigt;
	}

	get zustand(): RundgangZustand {
		// Der von der Tischseite gemeldete Teil gilt nur, solange eine
		// Tischseite offen ist: Nach dem Zurückgehen zur Liste bliebe sonst
		// "Warenkorb hat 3 Einheiten" stehen und würde Schritte erfüllen, die
		// gerade gar nicht stattfinden können.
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
		this.autoAus = false;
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
		this.autoAus = false;
		this.merken();
	}

	zurueck() {
		if (!this.aktiv) return;
		this.index = vorherigerIndex(this.index, this.zustand);
		this.autoAus = true;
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
	 * Ein Herzschlag: Ist die Aufgabe des laufenden Schritts erledigt, oder
	 * steht die Bedienung inzwischen auf einer anderen Seite? Wird vom Overlay
	 * aufgerufen, sobald sich irgendetwas am Zustand ändert.
	 */
	pruefe() {
		if (!this.aktiv) return;
		/**
		 * Bis zum Stillstand, nicht nur einen Schritt: Mehrere Bedingungen
		 * können gleichzeitig erfüllt sein -- wer einen Tisch öffnet, in dem
		 * noch ein nicht abgeschickter Warenkorb liegt (den hebt die
		 * Tischseite in localStorage auf), hat "Tisch wählen" UND "Artikel
		 * aufnehmen" in derselben Bewegung erledigt. Die Obergrenze ist die
		 * Länge der Folge: Jeder Durchlauf rückt um mindestens einen Schritt
		 * vor, damit kann hier nichts kreisen.
		 */
		for (let runden = 0; runden <= SCHRITTE.length; runden++) {
			const vorher = this.index;
			this.einSchritt();
			if (!this.aktiv || this.index === vorher) return;
		}
	}

	private einSchritt() {
		const schritt = SCHRITTE[this.index];
		if (!schritt) return;
		const zustand = this.zustand;
		if (!this.autoAus && schritt.erledigt?.(zustand)) {
			this.weiter();
			return;
		}
		const passend = passenderIndex(this.index, zustand);
		if (passend !== this.index) {
			this.index = passend;
			// Zurückgesetzt heißt zurückgeblättert: nicht sofort wieder
			// vorwärtsspringen, nur weil die Bedingung von vorhin noch gilt.
			this.autoAus = true;
			this.merken();
		}
	}

	private merken() {
		schreib(browser ? sessionStorage : null, SITZUNG_SCHLUESSEL, String(this.index));
	}
}

export const rundgang = new Rundgang();
