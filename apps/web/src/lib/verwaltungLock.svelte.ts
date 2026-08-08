import { verifyVerwaltungPin } from './admin/api';

/**
 * PIN-Sperre fürs Verwaltungsmenü (Ebene 11, hands-on gemeldet, 2026-08-08:
 * "das verwaltungsmenü soll über eine pin gesperrt sein") -- rein
 * geräte-lokaler, In-Memory-Zustand (bewusst KEIN localStorage/sessionStorage):
 * ein frischer Seitenaufruf/Reload sperrt automatisch wieder, reines
 * Client-seitiges Navigieren innerhalb der Verwaltung (Tab-Wechsel) fragt
 * dagegen nicht bei jedem Klick erneut -- der richtige Mittelweg zwischen
 * "schützt ein liegen gelassenes Gerät" und "nervt bei normaler Nutzung
 * nicht". Kein echter Sicherheitsmechanismus (siehe admin.ts) -- die
 * Admin-Routen selbst bleiben ungeschützt erreichbar, das hier verhindert
 * nur den zufälligen/versehentlichen Zugriff über die UI.
 */
class VerwaltungLock {
	unlocked = $state(false);

	async tryUnlock(pin: string): Promise<boolean> {
		const ok = await verifyVerwaltungPin(pin);
		if (ok) this.unlocked = true;
		return ok;
	}

	/** Nach dem Entfernen des PIN in der Event-Seite (oder für einen neuen Test-Login) wieder auf "gesperrt" zurücksetzen. */
	lock() {
		this.unlocked = false;
	}
}

export const verwaltungLock = new VerwaltungLock();
