import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt) as (
	passwort: string,
	salt: Buffer,
	laenge: number
) => Promise<Buffer>;

/**
 * PINs für die Zugriffssperre (hands-on gewünscht, 2026-08-16: "einfache
 * passwörter/Pins sollen gesetzt und rückgesetzt werden können. oder wenn
 * nichts gesetzt ist, wird auch nix abgefragt").
 *
 * Gehasht, obwohl es "nur" ein vierstelliger PIN ist und die Sperre selbst
 * kein echter Schutzmechanismus ist (siehe routes/admin.ts): Ein Klartext-
 * Geheimnis in der Datenbank landet in jeder Sicherung und in jedem
 * Datenbank-Blick über die Schulter -- und Menschen benutzen denselben PIN
 * auch anderswo. Die Kosten dafür sind eine Handvoll Zeilen mit Bordmitteln.
 *
 * `scrypt` statt bcrypt/argon2, weil es in Node eingebaut ist. Eine
 * Abhängigkeit für vier Ziffern wäre unverhältnismäßig.
 *
 * Ehrlich bleiben muss man trotzdem: Ein vierstelliger PIN hat 10.000
 * Möglichkeiten. Gegen jemanden, der den Endpunkt gezielt durchprobiert,
 * hilft kein Hash -- dagegen hilft nur eine Sperre nach zu vielen Versuchen
 * (siehe `verifyPin`-Aufrufer) oder echte Sitzungen.
 */

const LAENGE = 32;

/** Erzeugt `scrypt$<salt-hex>$<hash-hex>`. */
export async function hashPin(pin: string): Promise<string> {
	const salt = randomBytes(16);
	const hash = await scryptAsync(pin, salt, LAENGE);
	return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

/**
 * Prüft einen PIN gegen den gespeicherten Wert.
 *
 * Vergleicht mit `timingSafeEqual`: Ein Vergleich, der beim ersten
 * abweichenden Zeichen abbricht, verrät über die Antwortzeit, wie viele
 * Stellen stimmen -- damit wären vier Ziffern in vierzig Versuchen statt in
 * zehntausend zu finden.
 */
export async function verifyPin(pin: string, gespeichert: string | null): Promise<boolean> {
	if (!gespeichert) return false;
	const teile = gespeichert.split('$');
	if (teile.length !== 3 || teile[0] !== 'scrypt') return false;

	const salt = Buffer.from(teile[1], 'hex');
	const erwartet = Buffer.from(teile[2], 'hex');
	if (salt.length === 0 || erwartet.length !== LAENGE) return false;

	const berechnet = await scryptAsync(pin, salt, LAENGE);
	return timingSafeEqual(berechnet, erwartet);
}
