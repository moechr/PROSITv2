import { t } from '$lib/i18n/index.svelte';
/**
 * Was "ohne Verbindung" in der gerade geöffneten Ansicht konkret bedeutet
 * (hands-on gewünscht, 2026-08-13: "dem bediener ohne internet deutlich an
 * allen stellen gezeigt werden, was das bedeutet. also keine aktuellen werte,
 * etc. aber er dennoch weitermachen kann. das soll an allen stellen erklärt
 * werden").
 *
 * Bewusst pro Ansicht verschieden, nicht ein Satz für alles: an der Theke
 * heißt "keine Verbindung" etwas anderes als in der Verwaltung. Ein
 * allgemeiner Hinweis ("Verbindung gestört") sagt nur, was kaputt ist -- die
 * eigentliche Frage ist aber, was jetzt trotzdem geht und worauf man sich
 * gerade nicht verlassen darf.
 *
 * Drei feste Rubriken, immer in dieser Reihenfolge:
 * 1. was weiterläuft -- zuerst, weil Weiterarbeiten der Normalfall ist
 *    (Ebene 1: die Outbox ist genau dafür gebaut), nicht die Ausnahme,
 * 2. was veraltet sein kann -- die Zahlen, denen man sonst blind glaubt,
 * 3. was wirklich wartet, bis das Netz wieder da ist.
 *
 * Eine Rubrik darf leer bleiben; leere Rubriken werden nicht angezeigt.
 */
export interface OfflineErklaerung {
	/** Kurzfassung für die Kopfzeile -- muss allein schon beruhigen. */
	kurz: string;
	laeuftWeiter: string[];
	evtlVeraltet: string[];
	brauchtVerbindung: string[];
}

export function erklaerungFuer(pfad: string): OfflineErklaerung {
	// Reihenfolge zählt: die spezielleren Pfade zuerst.
	if (pfad.startsWith('/station')) {
		return {
			kurz: t('offline.station.kurz'),
			laeuftWeiter: [t('offline.station.laeuft')],
			evtlVeraltet: [t('offline.station.alt1'), t('offline.station.alt2')],
			brauchtVerbindung: [t('offline.station.braucht')]
		};
	}

	if (pfad.startsWith('/kasse')) {
		return {
			kurz: t('offline.kasse.kurz'),
			laeuftWeiter: [t('offline.kasse.laeuft')],
			evtlVeraltet: [t('offline.kasse.alt')],
			brauchtVerbindung: [t('offline.kasse.braucht')]
		};
	}

	if (pfad.startsWith('/verwaltung')) {
		return {
			kurz: t('offline.verwaltung.kurz'),
			laeuftWeiter: [t('offline.verwaltung.laeuft')],
			evtlVeraltet: [t('offline.verwaltung.alt')],
			brauchtVerbindung: [t('offline.verwaltung.braucht')]
		};
	}

	if (pfad.startsWith('/my-orders')) {
		return {
			kurz: t('offline.meine.kurz'),
			laeuftWeiter: [t('offline.meine.laeuft')],
			evtlVeraltet: [t('offline.meine.alt')],
			brauchtVerbindung: []
		};
	}

	if (pfad.startsWith('/tables/')) {
		return {
			kurz: t('offline.bestellenGehtWeiter'),
			laeuftWeiter: [t('offline.bestellenLaeuft'), t('offline.tisch.laeuft')],
			evtlVeraltet: [t('offline.tisch.alt1'), t('offline.tisch.alt2')],
			brauchtVerbindung: [t('offline.tisch.braucht')]
		};
	}

	// Tischliste und alles Übrige.
	return {
		kurz: t('offline.bestellenGehtWeiter'),
		laeuftWeiter: [t('offline.bestellenLaeuft'), t('offline.liste.laeuft')],
		evtlVeraltet: [t('offline.liste.alt')],
		brauchtVerbindung: [t('offline.liste.braucht')]
	};
}
