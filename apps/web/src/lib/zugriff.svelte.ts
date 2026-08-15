import { verifyStaffPin, type Ansicht } from './admin/api';
import { session } from './session.svelte';

/**
 * PIN-Sperre vor kritischen Ansichten (Migration 0031, hands-on gewünscht
 * 2026-08-16: "Kritische bereiche bedürfen einer pin").
 *
 * Löst den früheren globalen Verwaltungs-PIN ab (`verwaltungLock.svelte.ts`).
 * Der Unterschied: Gefragt wird nach dem PIN **der angemeldeten Person**, und
 * nur wenn dort einer hinterlegt ist. Ist keiner gesetzt, fragt nichts -- so
 * ausdrücklich gewünscht.
 *
 * Rein geräte-lokaler In-Memory-Zustand, bewusst KEIN localStorage: Ein
 * frischer Seitenaufruf sperrt wieder, das Wechseln zwischen
 * Verwaltungs-Reitern nicht. Der Mittelweg zwischen "schützt ein liegen
 * gelassenes Gerät" und "nervt bei normaler Arbeit".
 *
 * Kein echter Schutzmechanismus: Die API selbst bleibt offen erreichbar
 * (siehe routes/admin.ts). Das hier verhindert den zufälligen Zugriff über
 * die Oberfläche -- gegen jemanden, der die Schnittstelle direkt anspricht,
 * hilft es nicht, und das soll es auch nicht vorgeben.
 */
class Zugriff {
	/** Ansichten, für die in dieser Sitzung schon ein PIN eingegeben wurde. */
	private frei = $state(new Set<Ansicht>());

	/**
	 * Muss vor dem Öffnen dieser Ansicht ein PIN abgefragt werden?
	 *
	 * Nur wenn die Person überhaupt einen hinterlegt hat -- das entscheidet
	 * der Aufrufer anhand von `pinSet` aus der Personalliste, weil nur der
	 * Server das weiß.
	 */
	gesperrt(view: Ansicht, pinGesetzt: boolean): boolean {
		return pinGesetzt && !this.frei.has(view);
	}

	async freischalten(view: Ansicht, pin: string): Promise<boolean> {
		const id = session.staffId;
		if (!id) return false;
		const ok = await verifyStaffPin(id, pin);
		if (ok) {
			// Neues Set statt Mutation -- sonst merkt Svelte die Änderung nicht.
			this.frei = new Set([...this.frei, view]);
		}
		return ok;
	}

	/** Beim Abmelden und beim Personenwechsel: alles wieder zu. */
	alleSperren() {
		this.frei = new Set();
	}
}

export const zugriff = new Zugriff();
