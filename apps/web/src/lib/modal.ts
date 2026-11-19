/**
 * Gemeinsames Verhalten aller überlagerten Fenster (Sheets, Dialoge,
 * Rückfragen) -- hands-on gewünscht, 2026-11-19: "sämtliche überlagerte
 * fenster angehen, dass die bedienung stimmig ist und auch nichts im
 * hintergrund getippt wird, wenn was überlagertes offen ist".
 *
 * Bis dahin hielt jedes Fenster den Hintergrund nur über seinen eigenen
 * Backdrop und einen passend gewählten z-index fern. Das ließ Lücken: alles,
 * was über dem Backdrop lag (die Tisch-Kopfzeile liegt bewusst über dem
 * Warenkorb-Backdrop), blieb antippbar, und per Tastatur oder VoiceOver war
 * der Hintergrund ohnehin vollständig erreichbar.
 *
 * `use:modal` auf einem Wurzel-Element (`.modal-root`, `display: contents`,
 * siehe tokens.css), das Backdrop UND Fenster umschließt:
 *  - Alles außerhalb wird `inert` -- nicht antippbar, nicht fokussierbar,
 *    für Screenreader unsichtbar. Dafür wird vom Wurzel-Element bis hoch zu
 *    `body` jedes Geschwister gesperrt, das nicht auf diesem Pfad liegt. Ein
 *    inertes Element zählt beim Treffertest als nicht vorhanden: ein Tipp auf
 *    die gesperrte Kopfzeile landet deshalb auf dem Backdrop darunter und
 *    schließt das Fenster, statt im Hintergrund etwas auszulösen.
 *  - Verschachtelt (Rückfrage im Zahldialog) sperrt das innere Fenster das
 *    äußere mit; beim Schließen gibt jedes nur frei, was es selbst gesperrt hat.
 *  - Escape schließt nur das oberste Fenster.
 *  - Der Fokus wandert ins Fenster (auf das Fenster selbst, NICHT auf ein
 *    Eingabefeld -- sonst klappte auf dem Handy ungefragt die Systemtastatur
 *    auf) und beim Schließen dorthin zurück, wo er vorher war.
 *
 * Ausgenommen sind Elemente mit `data-modal-ausnahme`: die globale
 * Bildschirmtastatur (sie bedient Eingabefelder IN den Fenstern), der
 * geführte Rundgang (zeigt auch auf Ziele in Fenstern und muss abbrechbar
 * bleiben) und reine Hinweis-Einblendungen.
 */

type Optionen = {
	/** Schließt das Fenster (Escape). Fehlt es, bleibt Escape wirkungslos. */
	onClose?: () => void;
};

type Eintrag = { node: HTMLElement; optionen: Optionen; gesperrt: HTMLElement[] };

const stapel: Eintrag[] = [];

function sperreHintergrund(node: HTMLElement): HTMLElement[] {
	const gesperrt: HTMLElement[] = [];
	let pfad: HTMLElement | null = node;
	while (pfad && pfad !== document.body && pfad.parentElement) {
		for (const geschwister of Array.from(pfad.parentElement.children)) {
			if (geschwister === pfad || !(geschwister instanceof HTMLElement)) continue;
			if (geschwister.hasAttribute('inert') || geschwister.hasAttribute('data-modal-ausnahme')) continue;
			if (geschwister.tagName === 'SCRIPT' || geschwister.tagName === 'STYLE') continue;
			// Als Attribut statt über die `inert`-Eigenschaft: gleiche Wirkung im
			// Browser, aber auch in jsdom (Unit-Test) und per `[inert]` abfragbar.
			geschwister.setAttribute('inert', '');
			gesperrt.push(geschwister);
		}
		pfad = pfad.parentElement;
	}
	return gesperrt;
}

/** Das eigentliche Fenster: ausdrücklich als Dialog markiert, sonst das
 *  erste Kind, das kein Backdrop ist. */
function fenster(node: HTMLElement): HTMLElement | null {
	const ausdruecklich = node.querySelector<HTMLElement>(':scope > [role="dialog"], :scope > [role="alertdialog"]');
	if (ausdruecklich) return ausdruecklich;
	return (
		Array.from(node.children).find(
			(el): el is HTMLElement => el instanceof HTMLElement && !/backdrop/.test(el.className)
		) ?? null
	);
}

function beiTaste(e: KeyboardEvent) {
	if (e.key !== 'Escape') return;
	const oben = stapel[stapel.length - 1];
	if (!oben?.optionen.onClose) return;
	e.preventDefault();
	oben.optionen.onClose();
}

export function modal(node: HTMLElement, optionen: Optionen = {}) {
	const vorherFokus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
	const eintrag: Eintrag = { node, optionen, gesperrt: sperreHintergrund(node) };
	if (stapel.length === 0) document.addEventListener('keydown', beiTaste);
	stapel.push(eintrag);

	const ziel = fenster(node);
	if (ziel) {
		// Ein <section> mit eigenem Namen bleibt Landmark ("region") --
		// Ersatz- und Restmengen-Sheet werden darüber gefunden.
		if (!ziel.hasAttribute('role') && ziel.tagName !== 'SECTION') ziel.setAttribute('role', 'dialog');
		ziel.setAttribute('aria-modal', 'true');
		if (!ziel.hasAttribute('aria-label') && !ziel.hasAttribute('aria-labelledby')) {
			const titel = ziel.querySelector('h1, h2, h3')?.textContent?.trim();
			if (titel) ziel.setAttribute('aria-label', titel);
		}
		if (!ziel.hasAttribute('tabindex')) ziel.setAttribute('tabindex', '-1');
		ziel.focus({ preventScroll: true });
	}

	return {
		update(neu: Optionen = {}) {
			eintrag.optionen = neu;
		},
		destroy() {
			for (const el of eintrag.gesperrt) el.removeAttribute('inert');
			const i = stapel.indexOf(eintrag);
			if (i >= 0) stapel.splice(i, 1);
			if (stapel.length === 0) document.removeEventListener('keydown', beiTaste);
			if (vorherFokus?.isConnected && !vorherFokus.closest('[inert]')) vorherFokus.focus({ preventScroll: true });
		}
	};
}

/** Nur für Tests: wie viele Fenster gerade offen sind. */
export function offeneFenster(): number {
	return stapel.length;
}
