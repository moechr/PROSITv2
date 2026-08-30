/**
 * Sperrt das Scrollen der Seite dahinter, solange ein Sheet/Dialog offen ist
 * (Nutzerfeedback: der Kopfbereich mit dem Status-Umschalter ließ sich hinter
 * dem Zahldialog wegscrollen, obwohl der Dialog "im Vordergrund" sein sollte).
 * Referenzzählung statt eines einzelnen Flags, falls doch einmal zwei Sheets
 * gleichzeitig offen sind -- die zweite Sperre überschreibt dann nicht den
 * ursprünglichen `overflow`-Wert der ersten.
 *
 * Sperrt zwei Ziele, weil je nach Startart etwas anderes die TATSÄCHLICH
 * scrollende Box ist (siehe (bedienung)/+layout.svelte):
 * - `document.body` -- im Browser-Tab und in allen übrigen Ansichten
 *   (Station, Kasse, Verwaltung) scrollt das Dokument.
 * - jedes `.scroll-region`-Element -- vom Startbildschirm gestartet steht die
 *   Seite fest, und gescrollt wird nur innerhalb der Ansicht. Eine Sperre auf
 *   `body` allein bewirkte dort gar nichts.
 *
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
