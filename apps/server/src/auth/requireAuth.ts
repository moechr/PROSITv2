import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getPool } from '../db.js';
import { verifyToken } from './token.js';

/**
 * Echte Anmeldung, **standardmäßig gesperrt** (Ebene 11, hands-on gewünscht
 * 2026-08-27: "baue zunächst die Authentifizierung ein, dass die Lücke weg
 * ist"). Herleitung siehe Session-Memory `project_prosit_auth_plan.md`.
 *
 * Der Vorläufer auf `experiment/token-auth` hing diesen Prüfer je Route an und
 * gate'te bewusst nur `POST /orders` als Stichprobe. Für den echten Rollout
 * ist das die falsche Richtung: Es gibt **54 schreibende Routen**, und eine
 * künftig vergessene wäre offen. Deshalb jetzt umgekehrt -- ein globaler Hook
 * sperrt alles, und was offen bleibt, steht unten ausdrücklich mit Begründung.
 * Eine neu hinzugefügte Route ist damit automatisch geschützt.
 *
 * Zwei Prüfstufen:
 * 1. Signatur + Ablauf -- rein rechnerisch, keine DB (siehe token.ts). Das ist
 *    der Kern der Offline-Tauglichkeit.
 * 2. `token_version` gegen die Datenbank -- die Widerrufsprüfung. Läuft nur,
 *    wenn ohnehin eine DB-Verbindung da ist; der Request kommt ja gerade an,
 *    das Gerät ist in diesem Moment also online.
 *
 * `request.staffAuth` trägt die **aktuellen** Rechte aus der Datenbank, nicht
 * die im Token eingefrorenen -- ändert die Verwaltung die Rechte einer Person,
 * wirkt das sofort beim nächsten Request.
 */
export interface StaffAuth {
	staffId: string;
	name: string;
	role: 'kellner' | 'station' | 'admin';
	allowedViews: string[];
}

declare module 'fastify' {
	interface FastifyRequest {
		staffAuth?: StaffAuth;
	}
}

/**
 * Was ohne Anmeldung erreichbar bleibt. Jede Zeile ist eine bewusste Ausnahme,
 * keine Bequemlichkeit -- wer hier etwas ergänzt, öffnet eine Tür.
 */
const OEFFENTLICH: { method: string; pfad: RegExp; grund: string }[] = [
	{ method: 'GET', pfad: /^\/health$/, grund: 'Erreichbarkeitsprüfung, gibt nichts preis' },
	{ method: 'POST', pfad: /^\/login$/, grund: 'sonst käme niemand hinein' },
	{
		method: 'GET',
		pfad: /^\/staff$/,
		grund: 'die Anmeldeseite baut daraus ihre Namensliste -- ohne sie kein Login'
	},
	{
		method: 'POST',
		pfad: /^\/print-agents\/pair$/,
		grund: 'Kopplung per Einmalcode; der Agent hat zu diesem Zeitpunkt noch kein Token'
	},
	{
		method: 'POST',
		pfad: /^\/provision\/[a-z0-9-]+\/agent$/,
		grund:
			'Auto-Provisionierung: Eine frisch aufgesetzte Maschine hat noch nichts, womit sie sich ausweisen könnte -- ' +
			'und genau dieser Aufruf verschafft ihr den Agent-Zugang. Statt einer Dauerlücke schützt das ausdrücklich ' +
			'eingeschaltete, ablaufende Aufbaufenster (events.provisioning_until, geprüft in routes/provisioning.ts).'
	}
];

/**
 * Routen des Druck-Agenten. Sie dürfen nicht am Personal-Token scheitern --
 * ein Agent ist keine Person und hat keines.
 *
 * `/status` weist sich selbst über den Agenten-Token aus (`identifyAgent`,
 * printing/agents.ts). `/next-jobs` ist ein GET und fiele ohnehin nicht unter
 * die Sperre.
 *
 * **Bekannte Restlücke, bewusst benannt:** `DELETE /print-jobs/:id` (der Agent
 * bestätigt damit einen gedruckten Bon) prüft heute GAR KEIN Token -- weder
 * Agent noch Personal -- und bleibt hier offen, damit der Druck weiter
 * funktioniert. Wer im LAN ist, kann damit einen Job als gedruckt markieren.
 * Der saubere Weg wäre, die Route beide Token-Typen akzeptieren zu lassen;
 * das ist ein eigener, kleiner Folgeschritt und kein Grund, den Rollout
 * aufzuhalten.
 */
const AGENT_ROUTEN: RegExp[] = [
	/^\/print-instances\/[^/]+\/next-jobs$/,
	/^\/print-instances\/[^/]+\/status$/,
	/^\/print-jobs\/[^/]+$/,
	// Der Agent holt seine Druckerzuordnung und meldet seine lokalen
	// Warteschlangen -- beides weist er mit seinem eigenen Token aus
	// (identifyAgent), nicht mit einem Personal-Token.
	/^\/print-agents\/me\//
];

/**
 * Lesezugriffe, die trotz `GET` eine Anmeldung brauchen -- alles, was über den
 * reinen Betrieb hinaus Auskunft gibt oder Daten aus dem Haus trägt.
 */
const GESCHUETZTE_LESEZUGRIFFE: RegExp[] = [
	/^\/export$/,
	/^\/database-backup$/,
	/^\/server-log$/,
	/^\/action-log$/,
	/^\/backup-status$/,
	/^\/devices$/,
	// Die Geräteliste des ganzen Aufbaus: Hostnamen, Ausgabestellen,
	// Druckerzuordnung. Das ist der Bauplan des Fests, kein Betriebsdatum --
	// und anders als `/provision/:hostname` (das nur EIN Profil herausgibt und
	// nur im offenen Aufbaufenster) hat es keinen Grund, offen zu sein.
	/^\/device-profiles$/
];

/**
 * Braucht diese Anfrage eine Anmeldung?
 *
 * Grundregel: **jede schreibende Anfrage** (alles außer `GET`) plus die
 * ausdrücklich geschützten Lesezugriffe oben.
 *
 * Die übrigen Lesezugriffe (Speisekarte, Sitzplan, Stationen, Bestellstatus,
 * SSE) bleiben vorerst offen. Das ist eine bewusste Zwischenstufe, keine
 * Nachlässigkeit: Sie geben nichts preis, was im Zelt nicht ohnehin an der
 * Wand hängt, und sie im selben Schritt zu schließen würde den Offline-Start
 * gefährden (ein Gerät ohne gültiges Token käme nicht einmal mehr an die
 * Speisekarte), ohne viel zu gewinnen. Nachziehbar, sobald das hier im
 * Betrieb steht.
 */
export function brauchtAnmeldung(method: string, pfad: string): boolean {
	if (OEFFENTLICH.some((a) => a.method === method && a.pfad.test(pfad))) return false;
	if (AGENT_ROUTEN.some((r) => r.test(pfad))) return false;
	if (method === 'GET') return GESCHUETZTE_LESEZUGRIFFE.some((r) => r.test(pfad));
	return true;
}

/**
 * Routen, die Verwaltungsrecht verlangen -- nicht nur "irgendwie angemeldet".
 *
 * Anmeldung allein reicht nicht: Ohne diese Stufe könnte JEDE angemeldete
 * Person die Speisekarte umbauen, Personal anlegen, die Datenbank
 * überschreiben oder den kompletten Datenbestand herunterladen. Eine Bedienung
 * hat dafür keinen Anlass, und ein verlorenes Tablet wäre damit deutlich mehr
 * als ein verlorenes Bestellgerät.
 *
 * Bewusst grob geschnitten (Konfiguration/Daten = Verwaltung, alles andere =
 * angemeldet genügt) statt einer feingliedrigen Matrix je Route: Am Fest hilft
 * jede Person überall aus, und eine zu enge Regel würde im Betrieb mehr
 * kaputtmachen als sie schützt. Die Ansichts-Freigaben (`allowedViews`) sind
 * ohnehin schon das Werkzeug, mit dem die Verwaltung das steuert.
 */
const NUR_VERWALTUNG: RegExp[] = [
	/^\/products/,
	/^\/categories/,
	/^\/rooms/,
	/^\/tables$/,
	/^\/tables\/bulk$/,
	/^\/stations/,
	/^\/staff/,
	/^\/print-instances/,
	/^\/print-agents/,
	/^\/bon-settings/,
	/^\/event$/,
	/^\/export$/,
	/^\/import$/,
	/^\/database-backup$/,
	/^\/database-restore$/,
	/^\/server-log$/,
	/^\/action-log$/,
	/^\/backup-status$/,
	/^\/backup-now$/,
	/^\/naechstes-fest$/,
	// Geräteprofile sind reine Einrichtung -- Anlegen, Ändern, Löschen und das
	// Öffnen des Aufbaufensters gehören unter Verwaltungsrecht. Das ABHOLEN
	// eines Profils durch die Maschine selbst (`/provision/...`) ist eine
	// eigene Route und läuft über das Aufbaufenster, nicht über ein Token --
	// eine frisch aufgesetzte Kiste hat noch keines (siehe provisioning.ts).
	/^\/device-profiles/,
	/^\/provisioning-window$/,
	// Präfix, nicht nur `/devices`: Auch das Zuweisen einer Ausgabestelle an
	// ein Gerät (`PUT /devices/:id/role`) ist Einrichtung, keine Bedienung.
	// Das LESEN der eigenen Zuweisung bleibt davon unberührt -- es ist gar
	// nicht erst anmeldepflichtig (siehe GESCHUETZTE_LESEZUGRIFFE).
	/^\/devices/,
	/^\/reports/,
	/^\/demo\//
];

/**
 * Ausnahmen von `NUR_VERWALTUNG` -- Routen, die zwar unter einem
 * Verwaltungs-Präfix liegen, aber keine Verwaltungshandlung sind.
 */
const TROTZDEM_OHNE_VERWALTUNG: RegExp[] = [
	// Den eigenen PIN prüfen, um eine Ansicht zu öffnen, für die man
	// freigegeben ist (z. B. eine Bedienung mit Kassen-Freigabe). Läge das
	// unter Verwaltungsrecht, käme genau diese Person nicht mehr an die Kasse.
	/^\/staff\/[^/]+\/verify-pin$/
];

/** Verlangt diese Route Verwaltungsrecht? */
export function brauchtVerwaltung(pfad: string): boolean {
	if (TROTZDEM_OHNE_VERWALTUNG.some((r) => r.test(pfad))) return false;
	return NUR_VERWALTUNG.some((r) => r.test(pfad));
}

/** Prüft das Token und hängt `request.staffAuth` an. Beendet die Anfrage bei jedem Fehlschlag selbst. */
export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
	const header = request.headers.authorization;
	const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
	if (!token) {
		reply.code(401).send({ error: 'auth_required', message: 'Anmeldung erforderlich.' });
		return;
	}

	const payload = verifyToken(token);
	if (!payload) {
		reply
			.code(401)
			.send({ error: 'auth_invalid', message: 'Anmeldung abgelaufen oder ungültig -- bitte erneut anmelden.' });
		return;
	}

	const pool = getPool();
	const { rows } = await pool.query<{ token_version: number; allowed_views: string[]; name: string; role: string }>(
		'select token_version, allowed_views, name, role from staff where id = $1',
		[payload.staffId]
	);
	const staff = rows[0];
	if (!staff || staff.token_version !== payload.tokenVersion) {
		reply
			.code(401)
			.send({ error: 'auth_revoked', message: 'Anmeldung wurde zurückgezogen -- bitte erneut anmelden.' });
		return;
	}

	request.staffAuth = {
		staffId: payload.staffId,
		name: staff.name,
		role: staff.role as StaffAuth['role'],
		allowedViews: staff.allowed_views
	};
}

/**
 * Merker für den Erstinstallations-Zustand. Sobald einmal Personal existiert,
 * ist die Frage endgültig beantwortet -- danach wird nie wieder gefragt.
 */
let personalGesehen = false;

/**
 * Ist dieses System noch **fabrikfrisch**, also ohne jedes Personal?
 *
 * Der Anlass ist ein Henne-Ei-Problem, das beim ersten echten Ausrollen auf
 * einen leeren Knoten aufgeschlagen ist (2026-08-27): Ein frisch aufgesetzter
 * Server hat kein Event und damit auch kein Personal. Also kann sich niemand
 * anmelden. Also kommt kein Token zustande. Also wird `POST /import`
 * abgewiesen -- und genau dieser Import wäre der Vorgang, der das Personal
 * überhaupt erst anlegt. Ohne Ausnahme ließe sich ein neuer Server nur über
 * die Demodaten in Gang bringen: erst eine Vorführinstallation erzeugen, um
 * sie danach zu überschreiben.
 *
 * Die Ausnahme ist eng und **schließt sich von selbst**: Sie gilt nur, solange
 * die Personaltabelle leer ist. Der erste Import legt Personal an, damit ist
 * sie ab der nächsten Anfrage zu. Preisgegeben wird dabei nichts, was es noch
 * nicht gibt -- ein System ohne Personal hat keine Speisekarte, keine
 * Bestellungen und keine Zahlen.
 */
export async function frischeInstallation(): Promise<boolean> {
	if (personalGesehen) return false;
	const { rows } = await getPool().query('select 1 from staff limit 1');
	if (rows.length > 0) {
		personalGesehen = true;
		return false;
	}
	return true;
}

/** Nur für Tests: den Merker zurücksetzen. */
export function resetPersonalMerker(): void {
	personalGesehen = false;
}

/**
 * Hängt den Prüfer global ein. Wird aus `buildApp()` aufgerufen, damit auch
 * Tests über `app.inject()` durch dieselbe Sperre gehen wie der echte Betrieb
 * -- eine Auth, die im Test umgangen wird, prüft nichts.
 */
export function registerAuthHook(app: FastifyInstance): void {
	app.addHook('preHandler', async (request, reply) => {
		// `routerPath` wäre die Musterform ("/tables/:id"); hier bewusst der
		// echte Pfad, damit die Regeln oben lesbar bleiben und nicht von
		// Fastify-Interna abhängen. Query-Teil abschneiden.
		const pfad = request.url.split('?')[0];
		if (!brauchtAnmeldung(request.method, pfad)) return;

		if (await frischeInstallation()) {
			request.log.warn(
				`Erstinstallation: ${request.method} ${pfad} ohne Anmeldung zugelassen, weil noch kein Personal angelegt ist.`
			);
			return;
		}

		await requireAuth(request, reply);
		if (reply.sent) return;

		// Angemeldet ist nicht dasselbe wie berechtigt.
		//
		// Ausnahme für Personen OHNE hinterlegte Freigaben: Eine frische
		// Installation hat noch kein gepflegtes Personal, und wer sich dort
		// über das Freitext-Namensfeld anmeldet, muss die Verwaltung öffnen
		// können -- sonst käme niemand hinein, um überhaupt Rechte zu
		// vergeben. Dieselbe Logik wie clientseitig in `session.darf()`.
		const auth = request.staffAuth;
		if (auth && auth.allowedViews.length > 0 && brauchtVerwaltung(pfad) && !auth.allowedViews.includes('verwaltung')) {
			reply.code(403).send({
				error: 'forbidden',
				message: 'Dafür fehlt dir die Freigabe für die Verwaltung.'
			});
		}
	});
}
