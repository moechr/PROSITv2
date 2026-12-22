import { tick } from 'svelte';
import { verschiebe, zielIndex } from './ziehSortierung';

const RAND = 70;

/**
 * Umsortieren am Anfasser, für Maus, Finger und Tastatur (hands-on gewünscht,
 * 2026-12-22). Die frühere Entscheidung gegen Ziehen galt dem Ziehen der
 * ganzen Zeile, das am Handy mit dem Scrollen kollidiert. Hier reagiert nur
 * der Anfasser (`touch-action: none`), die Zeile scrollt wie gewohnt.
 *
 * Während des Ziehens wird nur mit `transform` verschoben, nichts im DOM
 * umgehängt: Ein umgehängtes Element verliert mitten im Zug seinen Finger.
 * Zeilen brauchen `data-zieh-id` und `style={liste.stil(id)}`.
 */
export class ZiehListe {
	aktiv = $state<string | null>(null);
	#versatz = $state(0);
	#ziel = $state(0);
	#ids = $state.raw<string[]>([]);
	#hoehe = 0;
	#neu: (ids: string[]) => void;
	#abbrechen: (() => void) | null = null;

	constructor(neu: (ids: string[]) => void) {
		this.#neu = neu;
	}

	stil(id: string): string | undefined {
		if (this.aktiv === null) return undefined;
		if (id === this.aktiv) return `transform: translateY(${this.#versatz}px); position: relative; z-index: 3;`;
		const von = this.#ids.indexOf(this.aktiv);
		const i = this.#ids.indexOf(id);
		let y = 0;
		if (i > von && i <= this.#ziel) y = -this.#hoehe;
		else if (i !== -1 && i < von && i >= this.#ziel) y = this.#hoehe;
		return `transform: translateY(${y}px); transition: transform 0.15s;`;
	}

	start(e: PointerEvent, id: string) {
		if (e.button !== 0 || this.aktiv !== null) return;
		const zeile = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-zieh-id]');
		const eltern = zeile?.parentElement;
		if (!zeile || !eltern) return;
		e.preventDefault();

		const zeilen = [...eltern.querySelectorAll<HTMLElement>(':scope > [data-zieh-id]')];
		const rechtecke = zeilen.map((z) => z.getBoundingClientRect());
		const mitten = rechtecke.map((r) => r.top + r.height / 2);
		const von = zeilen.indexOf(zeile);
		const abstand = rechtecke.length > 1 ? rechtecke[1].top - rechtecke[0].bottom : 0;
		const pointerId = e.pointerId;
		const startY = e.clientY;
		const startScroll = window.scrollY;
		let y = startY;
		let bild = 0;

		this.#ids = zeilen.map((z) => z.dataset.ziehId!);
		this.#hoehe = rechtecke[von].height + abstand;
		this.#versatz = 0;
		this.#ziel = von;
		this.aktiv = id;

		const rechnen = () => {
			this.#versatz = y - startY + window.scrollY - startScroll;
			this.#ziel = zielIndex(mitten, von, this.#versatz);
		};
		// Am Bildschirmrand weiterscrollen, sonst käme man in einer langen
		// Liste nicht über den sichtbaren Ausschnitt hinaus.
		const mitscrollen = () => {
			// Nur in Zugrichtung: Wer eine Zeile ganz unten greift, will sie
			// meist nach oben ziehen, da darf die Seite nicht loslaufen.
			const unten = window.innerHeight - RAND;
			const tempo = y < RAND && y < startY ? y - RAND : y > unten && y > startY ? y - unten : 0;
			if (tempo !== 0) {
				window.scrollBy(0, tempo / 5);
				rechnen();
			}
			bild = requestAnimationFrame(mitscrollen);
		};
		const bewegt = (ev: PointerEvent) => {
			if (ev.pointerId !== pointerId) return;
			y = ev.clientY;
			rechnen();
		};
		const ende = (uebernehmen: boolean) => {
			cancelAnimationFrame(bild);
			window.removeEventListener('pointermove', bewegt);
			window.removeEventListener('pointerup', los);
			window.removeEventListener('pointercancel', abbruch);
			window.removeEventListener('keydown', taste);
			this.#abbrechen = null;
			const ziel = this.#ziel;
			this.aktiv = null;
			if (uebernehmen && ziel !== von) this.#neu(verschiebe(this.#ids, von, ziel));
		};
		const los = (ev: PointerEvent) => ev.pointerId === pointerId && ende(true);
		const abbruch = (ev: PointerEvent) => ev.pointerId === pointerId && ende(false);
		const taste = (ev: KeyboardEvent) => ev.key === 'Escape' && ende(false);
		window.addEventListener('pointermove', bewegt);
		window.addEventListener('pointerup', los);
		window.addEventListener('pointercancel', abbruch);
		window.addEventListener('keydown', taste);
		this.#abbrechen = () => ende(false);
		bild = requestAnimationFrame(mitscrollen);
	}

	/** Pfeil hoch/runter auf dem Anfasser; der Fokus wandert mit. */
	async taste(e: KeyboardEvent, id: string, ids: string[]) {
		const schritt = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
		if (!schritt || this.aktiv !== null) return;
		e.preventDefault();
		const von = ids.indexOf(id);
		const nach = von + schritt;
		if (von < 0 || nach < 0 || nach >= ids.length) return;
		const knopf = e.currentTarget as HTMLElement;
		this.#neu(verschiebe(ids, von, nach));
		await tick();
		knopf.focus();
	}

	/** Beim Verlassen der Seite: Fensterereignisse nicht hängen lassen. */
	aufraeumen() {
		this.#abbrechen?.();
	}
}
