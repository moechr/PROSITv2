import type { Snippet } from 'svelte';

export interface HilfeEintrag {
	/** Überschrift des Abschnitts; fehlt beim Erklärtext der Seite selbst. */
	titel?: string;
	text?: string;
	inhalt?: Snippet;
	/** Stelle in der Seite, bestimmt die Reihenfolge in der Spalte. */
	stelle: Element;
}

/**
 * Erklärtexte der gerade offenen Verwaltungsseite für die rechte Spalte am
 * Desktop (Mockup "Verwaltung – Hilfetexte", 2026-12-16). Die Seite meldet
 * ihren Text über `Seitenkopf.svelte` an, einzelne Abschnitte über
 * `FeldKopf.svelte` mit `abschnitt`. Das Layout zeigt sie ab 1280 px rechts
 * neben dem Inhalt; darunter klappt sie ein ⓘ an der Überschrift auf.
 */
class HilfeSpalte {
	eintraege = $state.raw<HilfeEintrag[]>([]);

	/** Meldet einen Text an und gibt die Abmeldung zurück (für `$effect`). */
	anmelden(eintrag: HilfeEintrag): () => void {
		// Nach Lage in der Seite sortiert: Ein Abschnitt, der erst nach dem
		// Laden erscheint, stünde sonst immer am Ende.
		this.eintraege = [...this.eintraege, eintrag].sort((a, b) =>
			a.stelle.compareDocumentPosition(b.stelle) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
		);
		return () => {
			this.eintraege = this.eintraege.filter((e) => e !== eintrag);
		};
	}
}

export const hilfeSpalte = new HilfeSpalte();
