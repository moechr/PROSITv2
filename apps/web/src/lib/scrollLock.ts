/**
 * Sperrt das Scrollen der Seite dahinter, solange ein Sheet/Dialog offen ist
 * (Nutzerfeedback: der Kopfbereich mit dem Status-Umschalter ließ sich hinter
 * dem Zahldialog wegscrollen, obwohl der Dialog "im Vordergrund" sein sollte).
 * Referenzzählung statt eines einzelnen Flags, falls doch einmal zwei Sheets
 * gleichzeitig offen sind -- die zweite Sperre überschreibt dann nicht den
 * ursprünglichen `overflow`-Wert der ersten.
 */
let lockCount = 0;
let originalOverflow = '';

export function scrollLock(_node: HTMLElement) {
	if (lockCount === 0) {
		originalOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
	}
	lockCount++;

	return {
		destroy() {
			lockCount--;
			if (lockCount === 0) {
				document.body.style.overflow = originalOverflow;
			}
		}
	};
}
