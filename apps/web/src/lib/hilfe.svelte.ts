import type { Snippet } from 'svelte';

/**
 * Erklärtext der gerade offenen Verwaltungsseite für die rechte Spalte am
 * Desktop (Mockup "Verwaltung – Hilfetexte", 2026-12-16). Die Seite meldet
 * ihren Text über `Seitenkopf.svelte` an, das Layout zeigt ihn ab 1280 px
 * rechts neben dem Inhalt; darunter klappt ihn ein ⓘ an der Überschrift auf.
 */
class HilfeSpalte {
	inhalt = $state<Snippet | null>(null);
}

export const hilfeSpalte = new HilfeSpalte();
