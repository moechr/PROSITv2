import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getPool } from '../db.js';
import { verifyToken } from './token.js';
import { meldung } from '../i18n/meldungen.js';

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
	},
	{
		method: 'POST',
		pfad: /^\/messwerte$/,
		grund:
			'Messmodus des Lasttests (routes/messwerte.ts): Kiosk-Stationen zeigen ihre Ansicht ohne Anmeldung und müssen ' +
			'trotzdem melden können. Nur Zahlen im Speicher, mit Obergrenze; in der öffentlichen Vorführung gesperrt.'
	},
	{
		method: 'POST',
		pfad: /^\/telemetrie$/,
		grund:
			'Telemetrie im Betrieb (telemetrie/annahme.ts): auch Kiosk-Stationen ohne Anmeldung melden. Nimmt nur an, ' +
			'gibt nichts heraus, mit Obergrenzen je Gerät und im Speicher; in der öffentlichen Vorführung gesperrt.'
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
 * Zusätzliche Sperre für eine ÖFFENTLICHE Vorführinstanz (`PUBLIC_DEMO=true`,
 * hands-on gewünscht 2026-08-31: "eine Demo für die Öffentlichkeit
 * deployen"). Greift VOR jeder anderen Prüfung -- auch vor einem gültigen
 * Verwaltungs-Token -- weil genau das der Unterschied zum bisherigen
 * Vertrauensmodell ist: Bislang war "im LAN/per VPN" gleichbedeutend mit
 * "vertrauenswürdig genug für die Verwaltung". Auf einer öffentlich
 * erreichbaren Instanz ist JEDER Besucher potenziell in der Verwaltung
 * angemeldet (die Personenliste ist bewusst ohne PIN erreichbar, siehe
 * `POST /login`), also darf kein einzelnes Personen-Token mehr genügen, um
 * an diese Routen zu kommen.
 *
 * Bewusst eine eigene Liste statt eine Verschärfung von `NUR_VERWALTUNG`:
 * Die Regeln dort beschreiben "wer darf das", diese hier beschreibt "das
 * darf auf einer öffentlichen Vorführung niemand" -- zwei verschiedene
 * Fragen, die sich nicht sauber in eine Regex-Liste pressen ließen, ohne
 * dass eine künftige Änderung an der einen versehentlich die andere mit
 * verändert.
 *
 * `method: null` heißt "jede Methode", nicht nur schreibende -- bei
 * `/devices` etwa ist schon das reine LESEN das Problem (Metadaten anderer
 * gerade verbundener Besucher).
 */
const GESPERRT_IM_OEFFENTLICHEN_DEMO: { method: string | null; pfad: RegExp; grund: string }[] = [
	{
		method: null,
		pfad: /^\/database-backup$/,
		grund: 'kompletter DB-Dump -- auf einer öffentlichen Instanz für niemanden bestimmt'
	},
	{
		method: null,
		pfad: /^\/database-restore$/,
		grund: 'führt hochgeladenes SQL über psql aus -- echtes RCE-Risiko, siehe databaseRestore.ts'
	},
	{ method: null, pfad: /^\/server-log$/, grund: 'technische Interna des Servers' },
	{ method: null, pfad: /^\/action-log$/, grund: 'Transaktionsprotokoll aller Besucher' },
	{ method: null, pfad: /^\/import$/, grund: 'überschreibt die komplette Konfiguration' },
	{ method: null, pfad: /^\/naechstes-fest$/, grund: 'löscht die Bestellhistorie' },
	{ method: null, pfad: /^\/device-profiles/, grund: 'Bauplan des Aufbaus, siehe GESCHUETZTE_LESEZUGRIFFE' },
	{ method: null, pfad: /^\/provisioning-window$/, grund: 'öffnet das Auto-Provisionierungsfenster für echte Hardware' },
	{
		method: null,
		pfad: /^\/provision\/[a-z0-9-]+\/agent$/,
		grund: 'für die öffentliche Demo ohnehin inert (kein offenes Fenster), zusätzlich hart zu, statt sich allein auf provisioning_until zu verlassen'
	},
	{
		method: null,
		pfad: /^\/devices/,
		grund: 'zeigt Geräte-IDs/Rollen aller gerade verbundenen Besucher -- deren Metadaten, nicht die eigenen'
	},
	{ method: 'POST', pfad: /^\/staff$/, grund: 'neues Personal anlegen, z. B. mit Verwaltungsrecht' },
	{ method: 'PATCH', pfad: /^\/staff\/[^/]+$/, grund: 'Rechte/PIN einer bestehenden Person ändern' },
	{ method: 'POST', pfad: /^\/staff\/[^/]+\/revoke-sessions$/, grund: 'Personal-Verwaltung, siehe oben' },
	// Drucker (hands-on ausdrücklich bestätigt, 2026-08-31: "drucker auf jeden
	// fall sperren"): `PATCH /print-instances/:id` nimmt Host/Port als freien
	// Text ohne Allowlist entgegen, `test-print` löst SOFORT eine echte
	// TCP-Verbindung zum eingetragenen Ziel aus -- ein Besucher könnte den
	// Server damit gegen eine beliebige Adresse (auch intern) verbinden
	// lassen (SSRF). GET bleibt offen: rein informativ, kein Seiteneffekt.
	{ method: 'PATCH', pfad: /^\/print-instances\/[^/]+$/, grund: 'Host/Port frei editierbar -- SSRF-Risiko' },
	{ method: 'POST', pfad: /^\/print-instances$/, grund: 'neue Druckerinstanz anlegen' },
	{ method: 'POST', pfad: /^\/print-instances\/[^/]+\/test-print$/, grund: 'löst sofort eine echte TCP-Verbindung aus' },
	{ method: 'DELETE', pfad: /^\/print-instances\/[^/]+$/, grund: 'Drucker-Verwaltung, siehe oben' },
	{ method: 'DELETE', pfad: /^\/print-instances\/[^/]+\/jobs$/, grund: 'löscht die Bons anderer Besucher' },
	{ method: 'POST', pfad: /^\/print-instances\/[^/]+\/geraet-leeren$/, grund: 'Drucker-Verwaltung, siehe oben' },
	{ method: 'POST', pfad: /^\/print-agents\/pairing-code$/, grund: 'stellt einen Kopplungscode für einen echten Agenten aus' },
	{ method: 'DELETE', pfad: /^\/print-agents\/[^/]+$/, grund: 'Agent-Verwaltung, siehe oben' },
	// `DELETE /print-jobs/:id` ist unabhängig von alldem schon heute OHNE
	// jedes Token erreichbar (bekannte, dokumentierte Restlücke, siehe
	// AGENT_ROUTEN oben) -- auf der öffentlichen Instanz zusätzlich hart zu,
	// statt sich darauf zu verlassen, dass sie niemand findet.
	{ method: 'DELETE', pfad: /^\/print-jobs\/[^/]+$/, grund: 'bislang komplett ungeschützte Route, siehe AGENT_ROUTEN' },
	{
		method: null,
		pfad: /^\/demo\//,
		grund:
			'manueller Reset-Knopf bleibt zu -- auf der öffentlichen Instanz löst ein Intervall im Serverprozess selbst ' +
			'aus (scheduledDemoReset.ts), ein von außen erreichbarer Reset-Knopf ließe sich sonst als Störung gegen ' +
			'andere gerade aktive Besucher missbrauchen'
	},
	{
		method: null,
		pfad: /^\/messwerte/,
		grund: 'Messmodus nimmt ohne Anmeldung an (siehe OEFFENTLICH) -- auf einer öffentlichen Instanz nur Speicherfutter'
	},
	{
		method: null,
		pfad: /^\/telemetrie$/,
		grund: 'nimmt ohne Anmeldung an (siehe OEFFENTLICH) -- Besucher einer Vorführung werden nicht gemessen'
	}
];

/** Ist diese Anfrage auf einer öffentlichen Vorführinstanz (`PUBLIC_DEMO=true`) hart gesperrt? */
export function istGesperrtImOeffentlichenDemo(method: string, pfad: string): boolean {
	return GESPERRT_IM_OEFFENTLICHEN_DEMO.some((r) => (r.method === null || r.method === method) && r.pfad.test(pfad));
}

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
	/^\/server-zustand$/,
	/^\/diagnosepaket$/,
	/^\/devices$/,
	// Zählt ggf. zehntausende Positionen (Rückfrage beim Einschalten von
	// "Gedruckter Bon gilt als erledigt"): teuer, und nur die Verwaltung braucht sie.
	/^\/stations\/[^/]+\/altbestand$/,
	// Die Geräteliste des ganzen Aufbaus: Hostnamen, Ausgabestellen,
	// Druckerzuordnung. Das ist der Bauplan des Fests, kein Betriebsdatum --
	// und anders als `/provision/:hostname` (das nur EIN Profil herausgibt und
	// nur im offenen Aufbaufenster) hat es keinen Grund, offen zu sein.
	// Mit Unterpfaden: auch der Stand von „Erkennen“ gehört zur Einrichtung.
	/^\/device-profiles(\/|$)/,
	// Antwortzeiten aller Geräte im Messmodus (routes/messwerte.ts) --
	// Testauswertung, kein Betriebsdatum. Das MELDEN (`POST /messwerte`)
	// geht ohne Anmeldung, siehe OEFFENTLICH.
	/^\/messwerte\/auswertung$/,
	// Umsatz, Kasseneingänge und Trinkgeld mit Namen. Als Präfix, damit eine
	// neue Auswertung nicht wieder offen steht.
	/^\/reports/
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
	/^\/server-zustand$/,
	/^\/diagnosepaket$/,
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
	/^\/demo\//,
	// Nur die Auswertung, nicht `/messwerte` selbst: Melden muss jedes Gerät
	// im Messmodus können, auch eine Kiosk-Station ohne Anmeldung.
	/^\/messwerte\/auswertung$/
];

/**
 * Ausnahmen von `NUR_VERWALTUNG` -- Routen, die zwar unter einem
 * Verwaltungs-Präfix liegen, aber keine Verwaltungshandlung sind.
 */
const TROTZDEM_OHNE_VERWALTUNG: RegExp[] = [
	// Den eigenen PIN prüfen, um eine Ansicht zu öffnen, für die man
	// freigegeben ist (z. B. eine Bedienung mit Kassen-Freigabe). Läge das
	// unter Verwaltungsrecht, käme genau diese Person nicht mehr an die Kasse.
	/^\/staff\/[^/]+\/verify-pin$/,
	// Die eigenen persönlichen Einstellungen (Schriftgröße, Bestätigung vor
	// dem Kassieren, Tischauswahl-Voreinstellung) -- `/me/`, nicht `/:id/`,
	// schließt fremde Personen schon am Pfad aus (siehe routes/auth.ts).
	// Läge das unter Verwaltungsrecht, könnte nur die Verwaltung die eigene
	// Schriftgröße einer Bedienung ändern.
	/^\/staff\/me\/preferences$/
];

/** Verlangt diese Route Verwaltungsrecht? */
export function brauchtVerwaltung(pfad: string): boolean {
	if (TROTZDEM_OHNE_VERWALTUNG.some((r) => r.test(pfad))) return false;
	return NUR_VERWALTUNG.some((r) => r.test(pfad));
}

/**
 * Der Pfad, gegen den die Regeln oben geprüft werden -- so, wie ihn der
 * Router gesehen hat, nicht so, wie er auf der Leitung stand.
 *
 * Der rohe `request.url` reicht dafür nicht: find-my-way dekodiert
 * `%xx`-Folgen VOR dem Routing. `GET /databas%65-backup` landete deshalb im
 * Handler von `/database-backup`, während `/^\/database-backup$/` am rohen
 * Text vorbeiging -- kompletter Datenbank-Dump ohne Anmeldung. Dasselbe
 * hebelte `NUR_VERWALTUNG` aus (`POST /st%61ff` mit einem Bedien-Token).
 *
 * Deshalb wird der Pfad aus dem Routen-Muster und den (vom Router schon
 * dekodierten) Parametern neu zusammengesetzt. Die Regeln bleiben dadurch in
 * der lesbaren Klartext-Form. Ein `/` innerhalb eines Parameterwerts (`%2F`)
 * bleibt kodiert, sonst würde aus `/staff/x%2Fverify-pin` ein Pfad, der wie
 * die Ausnahme `/staff/:id/verify-pin` aussieht.
 *
 * Ohne passende Route (404) gibt es kein Muster -- dann läuft ohnehin kein
 * Handler, der rohe Pfad genügt.
 */
export function gerouteterPfad(request: FastifyRequest): string {
	const muster = request.routeOptions.url;
	if (!muster) return request.url.split('?')[0];
	const params = (request.params ?? {}) as Record<string, string | undefined>;
	const wert = (name: string) => (params[name] ?? '').replace(/\//g, '%2F');
	return muster.replace(/:([A-Za-z0-9_]+)/g, (_, name: string) => wert(name)).replace(/\*$/, () => params['*'] ?? '');
}

/** Prüft das Token und hängt `request.staffAuth` an. Beendet die Anfrage bei jedem Fehlschlag selbst. */
export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
	const header = request.headers.authorization;
	const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
	if (!token) {
		reply.code(401).send({ error: 'auth_required', message: meldung(request, 'auth.erforderlich') });
		return;
	}

	const payload = verifyToken(token);
	if (!payload) {
		reply
			.code(401)
			.send({ error: 'auth_invalid', message: meldung(request, 'auth.ungueltig') });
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
			.send({ error: 'auth_revoked', message: meldung(request, 'auth.zurueckgezogen') });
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
 *
 * `publicDemo` wird EINMALIG beim Bau der App gelesen (Parameter statt
 * `process.env.PUBLIC_DEMO` direkt im Hook), genau wie `DEMO_MODE` schon bei
 * der Routenregistrierung in `app.ts` -- nicht bei jeder einzelnen Anfrage
 * neu. Der erste Entwurf las die Umgebungsvariable direkt im Hook, also bei
 * JEDER Anfrage neu; das brach real reproduzierbar im vollen Testlauf: Vitest
 * führt mehrere Testdateien im selben Prozess aus, und `process.env` ist
 * prozessweit geteilt -- ein Test, der `PUBLIC_DEMO` kurz auf `'true'` setzt,
 * beeinflusste dadurch für den Bruchteil einer Sekunde auch Anfragen einer
 * völlig anderen, gleichzeitig laufenden Testdatei (gefunden, weil der volle
 * Testlauf zwei sonst grüne Dateien riss, obwohl beide isoliert bestehen).
 * Ein einmaliger Schnappschuss beim Bau der jeweiligen App-Instanz macht das
 * strukturell unmöglich, statt nur unwahrscheinlich.
 */
export function registerAuthHook(app: FastifyInstance, options: { publicDemo: boolean } = { publicDemo: false }): void {
	const { publicDemo } = options;
	app.addHook('preHandler', async (request, reply) => {
		// Der Pfad, den der Router tatsächlich ausgewertet hat -- NICHT der rohe
		// `request.url`, siehe gerouteterPfad().
		const pfad = gerouteterPfad(request);

		// Greift VOR allem anderen -- auch vor einer sonst öffentlichen Route
		// (z. B. /provision/:hostname/agent) und vor einem gültigen Token,
		// siehe Begründung bei GESPERRT_IM_OEFFENTLICHEN_DEMO.
		if (publicDemo && istGesperrtImOeffentlichenDemo(request.method, pfad)) {
			reply.code(403).send({
				error: 'not_available_in_public_demo',
				message: meldung(request, 'auth.oeffentlicheDemo')
			});
			return;
		}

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
				message: meldung(request, 'auth.keineVerwaltung')
			});
		}
	});
}
