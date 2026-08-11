/**
 * Fenster-Zusammenstellung für den Demo-/Probierbetrieb.
 *
 * Abgrenzung zum Stresstest nebenan (`stress/`): dort steuern Automaten die
 * Fenster und erzeugen Last, hier bedient **ein Mensch** sie selbst. Es gibt
 * deshalb keine Aktionsschleifen, keine Chaos-Einstreuung und keine
 * Statistik -- nur fertig angemeldete Fenster, sauber auf dem Bildschirm
 * angeordnet (hands-on gewünscht, 2026-08-10: "eine testsuite ähnlich zum
 * stresstest. nur dass ich einzelne fenster zum selber bedienen/probieren/
 * vorführen habe").
 */

export type Role = 'bedienung' | 'station' | 'supervision' | 'kasse' | 'verwaltung' | 'agent' | 'emulator';

export interface WindowSpec {
	role: Role;
	/** Anzeigename im Fenstertitel und in der Übersicht am Ende. */
	label: string;
	/** Für `bedienung`/`kasse`: unter welchem Namen angemeldet wird. */
	staffName?: string;
	/** Für `station`: Name der Ausgabestelle, wie in der Verwaltung angelegt. */
	stationName?: string;
	/** Für `agent`: die Oberfläche des Druck-Agenten statt einer PROSIT-Ansicht. */
	url?: string;
	/** Für `emulator`: welcher Emulator (Name im Fenstertitel, TCP-Port). */
	emulator?: EmulatorSpec;
	/**
	 * Fenstergröße. Ausgabestellen bekommen deutlich mehr Breite: sie hängen
	 * im Betrieb an Monitoren oder Tablets im Querformat, nicht am Handy --
	 * und die Splitscreen-Ansicht (offene Bestellungen + "Insgesamt
	 * herzustellen" nebeneinander) braucht sie auch.
	 */
	width: number;
	height: number;
}

export interface EmulatorSpec {
	/** Landet im Fenstertitel des Emulators (`--name`). */
	name: string;
	/** TCP-Port, auf dem dieser Emulator lauscht (`--port`). */
	port: number;
}

/**
 * Ein Emulatorfenster je Bonsorte -- Essen und Getränke sollen getrennt
 * sichtbar sein (hands-on gewünscht, 2026-08-10: "es soll für essen getränke
 * einen eigenen drucker mit einem eigenen fenster geben").
 *
 * Zwei Fenster brauchen zwei Ports: der Emulator lauscht auf genau einem, ein
 * zweiter Start auf demselben Port beendet sich sofort wieder. Die Ports
 * müssen zu den Druckern am Server passen -- entweder am `host`/`port` der
 * Drucker-Instanz (Transport „Netzwerk") oder am Druckziel im Agenten
 * (`tcp:127.0.0.1:9101`).
 */
export const EMULATORS: EmulatorSpec[] = [
	{ name: 'Essen', port: 9100 },
	{ name: 'Getränke', port: 9101 }
];

/**
 * Wunschgrößen. Sie werden NICHT unverändert übernommen, sondern gemeinsam
 * so skaliert, dass alle Fenster nebeneinander auf den Bildschirm passen
 * (siehe `layout()` in run.ts). Maßgeblich ist deshalb ihr Verhältnis
 * zueinander: eine Ausgabestelle bekommt rund die dreifache Breite einer
 * Bestellansicht, weil sie Splitscreen zeigt.
 */
/** Hochkant wie am Handy -- die Bestellansicht ist mobile-first gebaut. */
export const PHONE_VIEWPORT = { width: 430, height: 860 };
/** Quer und breit -- so hängen Ausgabestellen tatsächlich im Zelt. */
export const STATION_VIEWPORT = { width: 1180, height: 820 };
/** Ein Bon ist schmal und lang -- das Emulatorfenster auch. */
export const EMULATOR_VIEWPORT = { width: 520, height: 800 };

/**
 * Was ohne Argumente geöffnet wird: der Ablauf, den man beim Vorführen
 * zeigen will -- jemand bestellt, die Ausgabe arbeitet ab, und daneben
 * liegen Kasse und Verwaltung. Die Ausgabestellen kommen nicht aus dieser
 * Liste, sondern werden beim Start vom Server geholt (jede echte Station
 * bekommt ihr eigenes Fenster).
 */
export const DEFAULT_ROLES: Role[] = ['bedienung', 'station', 'kasse', 'agent', 'emulator'];

export interface DemoOptions {
	baseUrl: string;
	apiBase: string;
	agentUrl: string;
	roles: Role[];
	/**
	 * Bildschirmbreite/-höhe für die Kachelung. **0 = selbst ermitteln** --
	 * eine geratene Größe war der Grund, warum sich Fenster überlappten (auf
	 * einem 3440x1392-Bildschirm wurde mit 1920x1080 gerechnet).
	 */
	screenWidth: number;
	screenHeight: number;
	/** Zweite Bedienung, um Gleichzeitigkeit vorführen zu können. */
	waiters: number;
	/** Programmdatei des ESC/POS-Emulators -- leer = nicht vorhanden/übersprungen. */
	emulatorPath: string;
	/**
	 * Fehlende Dienste (Postgres, API, Web, Agent) selbst starten. Standard an
	 * -- „npm run demo" soll aus dem Stand funktionieren. Mit `--ohne-dienste`
	 * abschaltbar, wenn der Stack schon in eigenen Terminals läuft und man ihn
	 * dort behalten will.
	 */
	startServices: boolean;
}

export function parseArgs(argv: string[]): DemoOptions {
	const flag = (name: string, fallback: string): string => {
		const hit = argv.find((a) => a.startsWith(`--${name}=`));
		return hit ? hit.slice(name.length + 3) : fallback;
	};

	const rolesRaw = flag('rollen', '');
	const roles = rolesRaw
		? (rolesRaw.split(',').map((r) => r.trim()) as Role[])
		: DEFAULT_ROLES;

	return {
		baseUrl: process.env.DEMO_BASE_URL ?? 'http://localhost:5183',
		apiBase: process.env.DEMO_API_BASE ?? 'http://localhost:3000',
		agentUrl: process.env.DEMO_AGENT_URL ?? 'http://127.0.0.1:7070',
		roles,
		// 0 = automatisch ermitteln; --breite/--hoehe übersteuern das.
		screenWidth: Number(flag('breite', process.env.DEMO_SCREEN_W ?? '0')),
		screenHeight: Number(flag('hoehe', process.env.DEMO_SCREEN_H ?? '0')),
		waiters: Number(flag('bedienungen', '1')),
		// Schrägstriche statt Backslashes: in einem TS-String wären "\t"/"\r"
		// Steuerzeichen statt Pfadtrennern. Windows kommt mit beidem zurecht.
		emulatorPath: process.env.DEMO_EMULATOR_PATH ?? 'D:/dev/escpos-emulator/target/release/escpos_emulator.exe',
		startServices: !argv.includes('--ohne-dienste')
	};
}
