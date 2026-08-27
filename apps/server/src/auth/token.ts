import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signierte, offline gültige Sitzungs-Tokens (Ebene 11, hands-on gewünscht
 * 2026-08-27: "baue zunächst die Authentifizierung ein, dass die Lücke weg
 * ist" -- Herleitung siehe Session-Memory project_prosit_auth_plan.md).
 * Revidiert bewusst die frühere Projekt-Entscheidung "kein Login": Sie war an
 * das reine LAN-Vertrauensmodell gebunden, und das trägt nicht mehr, sobald
 * ein Notebook Konfiguration in laufende Server schreibt.
 *
 * Handgebautes HS256-JWT statt der `jsonwebtoken`-Bibliothek: dieselbe
 * Haltung wie bei `auth/pin.ts` ("eine Abhängigkeit für vier Ziffern wäre
 * unverhältnismäßig") -- `node:crypto` reicht für Header.Payload.Signatur
 * komplett aus, und das Format ist trotzdem ein echtes, interoperables JWT
 * (jeder JWT-Debugger kann ein ausgestelltes Token lesen).
 *
 * Der Kern der Offline-Tauglichkeit: `verifyToken()` prüft NUR Signatur und
 * Ablauf, braucht dafür keine Datenbank -- ein Gerät ohne Netz kann sein
 * eigenes Token also jederzeit als "noch gültig" erkennen. Die
 * Widerrufsprüfung (`token_version` gegen die DB) passiert bewusst getrennt,
 * nur dort, wo ohnehin schon eine DB-Verbindung da ist (siehe
 * `auth/requireAuth.ts`).
 */

const SECRET = process.env.AUTH_TOKEN_SECRET ?? 'insecure-dev-secret-do-not-use-in-production';

if (!process.env.AUTH_TOKEN_SECRET && process.env.NODE_ENV === 'production') {
	// Harter Abbruch, nicht nur eine Warnung. Im Trial war das bewusst eine
	// Warnung ("soll sich lokal ausprobieren lassen"); für den echten Rollout
	// wäre sie das Gegenteil von hilfreich: Ein Produktivserver mit dem
	// öffentlich im Quelltext stehenden Standardgeheimnis nimmt jedes selbst
	// gebaute Token an -- die Anmeldung wäre eine Attrappe, und niemand würde
	// es merken, weil alles funktioniert.
	throw new Error(
		'[auth] AUTH_TOKEN_SECRET ist nicht gesetzt. Ohne eigenes Geheimnis wäre jede Anmeldung wertlos -- Start abgebrochen.'
	);
}

/** 36h -- an eine typische Festdauer angepasst statt an Web-App-Konventionen von 15 Minuten (siehe Auth-Plan). */
const DEFAULT_TTL_SECONDS = 36 * 60 * 60;

export interface TokenPayload {
	staffId: string;
	name: string;
	role: 'kellner' | 'station' | 'admin';
	allowedViews: string[];
	tokenVersion: number;
	iat: number;
	exp: number;
}

function base64url(input: Buffer | string): string {
	return Buffer.from(input).toString('base64url');
}

function sign(headerAndPayload: string): string {
	return base64url(createHmac('sha256', SECRET).update(headerAndPayload).digest());
}

export function issueToken(claims: Omit<TokenPayload, 'iat' | 'exp'>, ttlSeconds = DEFAULT_TTL_SECONDS): string {
	const nowSeconds = Math.floor(Date.now() / 1000);
	const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
	const payload: TokenPayload = { ...claims, iat: nowSeconds, exp: nowSeconds + ttlSeconds };
	const payloadEncoded = base64url(JSON.stringify(payload));
	const signature = sign(`${header}.${payloadEncoded}`);
	return `${header}.${payloadEncoded}.${signature}`;
}

/**
 * Nur Signatur + Ablauf -- keine Datenbankabfrage, funktioniert also auch
 * offline (siehe Modul-Kommentar oben). `timingSafeEqual` verlangt gleich
 * lange Buffer, deshalb der Längenvergleich davor statt eines Absturzes.
 */
export function verifyToken(token: string): TokenPayload | null {
	const parts = token.split('.');
	if (parts.length !== 3) return null;
	const [header, payloadEncoded, signature] = parts;

	const expectedSignature = sign(`${header}.${payloadEncoded}`);
	const given = Buffer.from(signature);
	const expected = Buffer.from(expectedSignature);
	if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

	let payload: TokenPayload;
	try {
		payload = JSON.parse(Buffer.from(payloadEncoded, 'base64url').toString('utf8')) as TokenPayload;
	} catch {
		return null;
	}

	if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null;
	if (typeof payload.staffId !== 'string' || typeof payload.tokenVersion !== 'number') return null;

	return payload;
}
