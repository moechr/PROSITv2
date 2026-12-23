import { betrag, t } from './i18n/index.svelte';
import { MINUTE } from './verlauf';

/** Ganze Euro für Achsen und Säulen, wo Cent nur stören. */
export function betragRund(euro: number): string {
	return betrag(Math.round(euro)).replace(/\.00/, '');
}

/** "13 Min" oder "1 Std. 24 Min". */
export function dauerText(ms: number): string {
	const minuten = Math.round(ms / MINUTE);
	if (minuten < 60) return t('zeit.minuten', { minuten });
	return t('zeit.stundenMinuten', { stunden: Math.floor(minuten / 60), minuten: minuten % 60 });
}

/** Nur die Stunde ("19"), für schmale Achsen. */
export function stundeKurz(zeitpunkt: number): string {
	return String(new Date(zeitpunkt).getHours()).padStart(2, '0');
}
