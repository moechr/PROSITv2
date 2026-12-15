import type { Pool } from 'pg';
import { eventBus } from '../events/bus.js';
import { DEMO_EVENT_NAME, seedDemoEvent } from './seedDemo.js';

/**
 * Automatischer Reset für die ÖFFENTLICHE Vorführinstanz (Ebene 12, hands-on
 * gewünscht 2026-08-31: "eine Demo für die Öffentlichkeit deployen ... und
 * sich auch gelegentlich von selbst die Testdaten zurücksetzt").
 *
 * Bewusst **kein** von außen erreichbarer Knopf mehr, wie ihn `routes/demo.ts`
 * für die vertrauenswürdige VPN-Demo bietet: Ein Reset, der sich per HTTP
 * auslösen lässt, wäre auf einer öffentlichen Instanz ein Werkzeug, um andere
 * gerade aktive Besucher zu stören (siehe `GESPERRT_IM_OEFFENTLICHEN_DEMO` in
 * `auth/requireAuth.ts`, dort ist `/demo/` deshalb zusätzlich hart gesperrt).
 * Dieses Modul läuft stattdessen rein im Serverprozess, exakt nach demselben
 * Muster wie die automatische Datensicherung (`backup/scheduledBackup.ts`):
 * ein `setInterval`, kein externer Cronjob, kein zweiter Ort zum Einrichten.
 *
 * **Standardmäßig AUS.** Ohne gesetztes `PUBLIC_DEMO=true` passiert nichts --
 * ein Reset, der auf dem echten Produktivsystem oder der bisherigen
 * VPN-Demo ungefragt die Bestellhistorie löscht, wäre ein Datenverlust-Bug,
 * kein Feature.
 *
 * **Der reale Vorfall vom 2026-08-24, hier bewusst entschärft, nicht ignoriert:**
 * Ein nächtlicher Reset hatte damals eine noch lokal wartende Bestellung auf
 * einen inzwischen gelöschten Tisch zeigen lassen -- Auslöser dafür, den
 * automatischen Reset überhaupt erst durch den manuellen Knopf zu ersetzen
 * (siehe seedDemo.ts). Für die öffentliche Instanz ist "kein automatischer
 * Reset" aber keine Option (niemand steht daneben, der von Hand zurücksetzt).
 * Also mildert dieses Modul das Risiko, statt es zu ignorieren: Ein fälliger
 * Reset wird übersprungen, solange es eine Bestellung der letzten
 * `RUECKSICHT_MINUTEN` gibt -- ein Besucher, der gerade aktiv bestellt, soll
 * nicht mitten im Vorgang den Boden unter den Füßen verlieren. Der nächste
 * Tick prüft erneut; ein Zeitraum ganz ohne Aktivität findet sich normalerweise
 * innerhalb weniger Intervalle. Vollständig verhindern lässt sich der
 * Grenzfall (Bestellung kommt exakt während des Resets rein) damit nicht --
 * dafür fängt die bestehende Fehlerseite (`+error.svelte`) den Fall ab, in
 * dem ein Gerät danach auf eine nicht mehr existierende ID trifft, mit
 * "Erneut versuchen" statt einer kaputten Ansicht.
 */

/** Wie oft zurückgesetzt wird, wenn `PUBLIC_DEMO_RESET_INTERVAL_MINUTES` nicht gesetzt ist. 4 Stunden. */
const DEFAULT_INTERVAL_MINUTES = 240;

/** Reset überspringen, solange eine Bestellung jünger als das ist (Minuten). */
const RUECKSICHT_MINUTEN = 10;

export interface DemoResetStatus {
	enabled: boolean;
	intervalMinutes: number;
	lastRunAt: number | null;
	lastSkippedAt: number | null;
	lastErrorAt: number | null;
	lastError: string | null;
}

const status: DemoResetStatus = {
	enabled: false,
	intervalMinutes: DEFAULT_INTERVAL_MINUTES,
	lastRunAt: null,
	lastSkippedAt: null,
	lastErrorAt: null,
	lastError: null
};

export function getDemoResetStatus(): DemoResetStatus {
	return { ...status };
}

function minutenAusUmgebung(name: string, standard: number): number {
	const roh = process.env[name];
	if (!roh) return standard;
	const wert = Number(roh);
	return Number.isFinite(wert) && wert > 0 ? wert : standard;
}

export interface Logger {
	info: (msg: string) => void;
	error: (msg: string) => void;
}

/**
 * Gibt es eine Bestellung der letzten `RUECKSICHT_MINUTEN` **im Demo-Event
 * selbst**? Dann läuft gerade jemand aktiv durch die Demo.
 *
 * Bewusst auf `DEMO_EVENT_NAME` eingeschränkt, nicht über die gesamte
 * `orders`-Tabelle: Ein ungefiltertes `exists(select 1 from orders where
 * created_at >= ...)` sähe auf einer Datenbank, die mehr als nur das eine
 * Demo-Event kennt, JEDE fremde Aktivität als Grund zum Aussetzen an --
 * praktisch dauerhaft "aktiv", der Reset liefe faktisch nie. Genau dieser
 * Fehler ist beim Testen gegen die geteilte Entwicklungsdatenbank real
 * aufgefallen (viele andere Tests legen dort laufend Bestellungen an).
 */
async function kuerzlicheAktivitaet(pool: Pool): Promise<boolean> {
	const { rows } = await pool.query<{ exists: boolean }>(
		`select exists(
			select 1 from orders o
			join events e on e.id = o.event_id
			where e.name = $1
			  and o.created_at >= now() - interval '${RUECKSICHT_MINUTEN} minutes'
		) as exists`,
		[DEMO_EVENT_NAME]
	);
	return rows[0].exists;
}

/** Führt genau einen Reset-Versuch aus. Wirft nicht -- ein fehlgeschlagener Reset darf den Serverbetrieb nicht stören. */
export async function runDemoResetOnce(pool: Pool, log: Logger): Promise<void> {
	try {
		if (await kuerzlicheAktivitaet(pool)) {
			status.lastSkippedAt = Date.now();
			log.info('[demo-reset] übersprungen -- es gibt noch Bestellungen der letzten ' + RUECKSICHT_MINUTEN + ' Minuten.');
			return;
		}

		const { summary } = await seedDemoEvent(pool, DEMO_EVENT_NAME);
		// Gleiches Muster wie der manuelle Reset (routes/demo.ts): verbundene
		// Geräte laden Speisekarte/Bestellungen neu, statt auf einem
		// verwaisten Stand sitzen zu bleiben.
		eventBus.publish({ type: 'menu' });
		eventBus.publish({ type: 'orders' });

		status.lastRunAt = Date.now();
		status.lastErrorAt = null;
		status.lastError = null;
		log.info(`[demo-reset] ${summary}`);
	} catch (err) {
		status.lastErrorAt = Date.now();
		status.lastError = err instanceof Error ? err.message : String(err);
		log.error(`[demo-reset] FEHLGESCHLAGEN: ${status.lastError}`);
	}
}

/**
 * Startet den automatischen Reset, sofern `PUBLIC_DEMO=true` gesetzt ist.
 * Gibt eine Funktion zum Stoppen zurück (für Tests).
 */
export function startScheduledDemoReset(
	pool: Pool | undefined,
	log: Logger,
	darfLaufen: () => Promise<boolean> = async () => true
): () => void {
	status.enabled = false;

	if (process.env.PUBLIC_DEMO !== 'true') {
		return () => {};
	}
	if (!pool) {
		log.error('[demo-reset] kein Datenbank-Pool -- automatischer Reset kann nicht laufen.');
		return () => {};
	}

	status.enabled = true;
	status.intervalMinutes = minutenAusUmgebung('PUBLIC_DEMO_RESET_INTERVAL_MINUTES', DEFAULT_INTERVAL_MINUTES);

	log.info(`[demo-reset] öffentliche Vorführung: automatischer Reset alle ${status.intervalMinutes} min.`);

	// Erststart-Ausnahme (hands-on real aufgefallen, 2026-09-01, direkt nach
	// dem allerersten erfolgreichen Start einer frischen Cloud-Instanz:
	// "es gibt kein personal", GET /staff lieferte 404 "no_event"): Existiert
	// das Demo-Event noch GAR NICHT, wäre eine frisch aufgesetzte Instanz
	// sonst bis zu `PUBLIC_DEMO_RESET_INTERVAL_MINUTES` (Standard 4 Stunden)
	// lang komplett leer -- der manuelle "Demodaten füllen"-Knopf existiert
	// unter PUBLIC_DEMO absichtlich nicht (siehe app.ts), also gibt es sonst
	// keinen Weg, das schneller zu füllen als abzuwarten.
	//
	// Die "nicht sofort"-Regel unten gilt weiterhin für den NORMALEN Fall
	// (ein Neustart einer schon laufenden, schon befüllten Demo -- dort
	// wäre ein ungefragter Reset unerwünscht). Diese Ausnahme trifft
	// ausschließlich den einen Fall, in dem es namentlich noch gar nichts
	// zu verlieren gibt.
	pool
		.query<{ exists: boolean }>('select exists(select 1 from events where name = $1) as exists', [DEMO_EVENT_NAME])
		.then(({ rows }) => {
			if (!rows[0].exists) {
				log.info('[demo-reset] noch kein Demo-Datensatz vorhanden -- lege ihn beim Erststart sofort an, statt bis zum ersten Intervall zu warten.');
				void nurAufPrimary();
			}
		})
		.catch((err) =>
			log.error(`[demo-reset] Erststart-Prüfung fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`)
		);

	// Für den allgemeinen Fall bewusst NICHT sofort (anders als der
	// Backup-Tick): Ein Serverneustart mitten im Betrieb (z. B. ein Deploy)
	// soll nicht selbst schon einen Reset auslösen, nur weil der Prozess
	// gerade neu hochgekommen ist. Die Erststart-Ausnahme oben deckt den
	// einzigen Fall ab, in dem das anders sein soll.
	// Im Cluster setzt nur der Knoten zurück, dessen Datenbank gerade Primary
	// ist (konzept-cluster.md, Abschnitt 4). Auf einem Replikat scheitert das
	// Schreiben ohnehin, das spart nur die Fehlermeldung.
	async function nurAufPrimary(): Promise<void> {
		if (await darfLaufen()) await runDemoResetOnce(pool!, log);
	}

	const timer = setInterval(() => void nurAufPrimary(), status.intervalMinutes * 60_000);
	timer.unref?.();
	return () => clearInterval(timer);
}
