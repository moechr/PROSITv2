/**
 * Begrenzt falsche PIN-Eingaben je Person -- in JEDER Betriebsart, nicht nur
 * auf der öffentlichen Vorführung.
 *
 * Anlass (Code-Review 2026-10-29): Das Rate-Limit in app.ts greift nur unter
 * `PUBLIC_DEMO`. Im Fest-WLAN ließ sich ein vierstelliger PIN deshalb
 * ungebremst durchprobieren -- 10.000 Versuche sind trotz scrypt eine Sache
 * von Minuten, und `GET /staff` nennt die Personen mit Verwaltungsrecht
 * gleich mit. Wer im selben WLAN ist (im Zelt oft auch Gäste), war damit
 * in kurzer Zeit in der Verwaltung.
 *
 * Bewusst je PERSON statt je IP: Der Server vertraut `X-Forwarded-For`
 * (`trustProxy` in app.ts), und Port 3000 ist im LAN direkt erreichbar --
 * eine IP-Sperre ließe sich mit einem erfundenen Header umgehen. Und der
 * Angriff gilt ohnehin einer bestimmten Person. Kehrseite: Wer es darauf
 * anlegt, kann eine Person für ein paar Minuten aussperren. Das ist der
 * kleinere Schaden als ein erratener Verwaltungs-PIN.
 *
 * Gezählt werden nur FALSCHE Eingaben. Anmelden ohne PIN, richtige PINs und
 * der e2e-Testlauf mit seinen hunderten Anmeldungen bleiben unberührt (genau
 * daran war das globale Limit gescheitert, siehe app.ts).
 *
 * Im Speicher, nicht in der Datenbank: Nach einem Neustart oder Failover
 * beginnt die Zählung neu. Das kostet einen Angreifer ein paar Minuten
 * Wartezeit weniger, ist aber kein Weg an der Bremse vorbei.
 */

export const MAX_FEHLVERSUCHE = 5;
export const FENSTER_MS = 5 * 60 * 1000;

const fehlversuche = new Map<string, number[]>();

function frische(staffId: string, now: number): number[] {
	const liste = (fehlversuche.get(staffId) ?? []).filter((t) => now - t < FENSTER_MS);
	if (liste.length === 0) fehlversuche.delete(staffId);
	else fehlversuche.set(staffId, liste);
	return liste;
}

/** Ist diese Person gerade gesperrt? Liefert dann die Wartezeit in Minuten (aufgerundet), sonst null. */
export function gesperrtFuer(staffId: string, now = Date.now()): number | null {
	const liste = frische(staffId, now);
	if (liste.length < MAX_FEHLVERSUCHE) return null;
	const frei = liste[0] + FENSTER_MS;
	return Math.max(1, Math.ceil((frei - now) / 60_000));
}

export function fehlversuchMerken(staffId: string, now = Date.now()): void {
	const liste = frische(staffId, now);
	liste.push(now);
	fehlversuche.set(staffId, liste);
}

/** Ein richtiger PIN setzt die Zählung zurück -- vertippen soll sich nicht aufsummieren. */
export function fehlversucheVergessen(staffId: string): void {
	fehlversuche.delete(staffId);
}

/** Nur für Tests. */
export function pinSperreLeeren(): void {
	fehlversuche.clear();
}
