/**
 * Sperrt das Scrollen der Seite dahinter, solange ein Sheet/Dialog offen ist
 * (Nutzerfeedback: der Kopfbereich mit dem Status-Umschalter ließ sich hinter
 * dem Zahldialog wegscrollen, obwohl der Dialog "im Vordergrund" sein sollte).
 * Referenzzählung statt eines einzelnen Flags, falls doch einmal zwei Sheets
 * gleichzeitig offen sind -- die zweite Sperre überschreibt dann nicht den
 * ursprünglichen `overflow`-Wert der ersten.
 *
 * Sperrt zwei Ziele gleichzeitig, weil je nach Ansicht ein anderes davon die
 * TATSÄCHLICH scrollende Box ist:
 * - `document.body` -- die klassische Seite scrollt (Verwaltung, Kasse,
 *   Station: dort bleibt die ganze Seite in normalem Dokumentfluss).
 * - jedes `.scroll-region`-Element -- (bedienung) hat seit 2026-08-29 (hands-on
 *   gemeldet: "bewegt sich im Hintergrund die Liste beim Scrollen mit ... geh
 *   das für alle überlagerte Fenster an") eine FESTE Seite (`.shell` in
 *   (bedienung)/+layout.svelte, `height: 100dvh; overflow: hidden`) mit einer
 *   eigenen, unabhängig scrollenden Box je Ansicht -- `document.body` hat dort
 *   gar nichts zu scrollen, eine Sperre auf body allein hätte also nichts
 *   bewirkt.
 * `querySelectorAll` statt `querySelector`: schadet nicht, falls doch einmal
 * mehr als eine `.scroll-region` gleichzeitig im DOM steht.
 */
let lockCount = 0;
let originalBodyOverflow = '';
let lockedRegions: { el: HTMLElement; original: string }[] = [];

export function scrollLock(_node: HTMLElement) {
	if (lockCount === 0) {
		originalBodyOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		lockedRegions = Array.from(document.querySelectorAll<HTMLElement>('.scroll-region')).map((el) => ({
			el,
			original: el.style.overflow
		}));
		for (const { el } of lockedRegions) el.style.overflow = 'hidden';
	}
	lockCount++;

	return {
		destroy() {
			lockCount--;
			if (lockCount === 0) {
				document.body.style.overflow = originalBodyOverflow;
				for (const { el, original } of lockedRegions) el.style.overflow = original;
				lockedRegions = [];
			}
		}
	};
}
