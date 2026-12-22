import { execSync } from 'node:child_process';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';
import { SvelteKitPWA } from '@vite-pwa/sveltekit';

/**
 * Kennung des Shell-Precache-Eintrags. Die Shell ("/") hat als einziger
 * Eintrag keinen Inhalts-Hash im Namen -- ohne wechselnde Revision hielte ein
 * Gerät die Shell des ersten Builds für immer fest und lüde nach einem Update
 * Asset-Adressen, die es nicht mehr gibt.
 *
 * Bewusst UNABHÄNGIG von der sichtbaren Build-Kennung unten (auch wenn beide
 * früher denselben Wert teilten): diese hier ist reine Workbox-Interna zum
 * Cache-Busting, die Anzeige unten ist für Menschen. Zwei verschiedene
 * Zwecke, die zufällig denselben Rohwert nutzten -- getrennt seit 2026-08-24,
 * damit ein künftiger Eingriff an der Anzeige nicht versehentlich das
 * Precaching mit ändert.
 */
const shellRevision = Date.now().toString(36);

/**
 * Git-Commit dieses Builds, wenn ermittelbar -- sonst lässt sich am Gerät nie
 * beantworten, welcher tatsächliche Code-Stand läuft, nur wie alt der Build
 * ungefähr ist (hands-on hinterfragt, 2026-08-24: "warum wird beim stand der
 * app nicht der verwendete release/commit mit angezeigt?"). Zwei Wege, weil
 * ein Docker-Build-Kontext (`apps/web/Dockerfile`) das Repo-`.git`-Verzeichnis
 * grundsätzlich nicht sieht, egal was in `.dockerignore` steht -- der SHA
 * kommt dort stattdessen von AUSSEN rein (`infra/demo-deploy.sh` ermittelt
 * ihn, reicht ihn als `--build-arg GIT_SHA` durch). Für einen lokalen/
 * nativen Build (kein Docker) bleibt der direkte `git rev-parse`-Aufruf hier
 * als Fallback -- schlägt nur fehl, wenn gar kein Git-Repo vorhanden ist
 * (z. B. ein exportiertes Quell-Archiv ohne `.git`), dann bleibt nur noch die
 * Zeitangabe.
 */
function gitSha(): string | null {
	if (process.env.GIT_SHA) return process.env.GIT_SHA;
	try {
		return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
	} catch {
		return null;
	}
}

/**
 * Sichtbare Kennung dieses Builds (hands-on gewünscht, 2026-08-13: "ggfs.
 * auch irgendwo eine Build/Versionsnummer anzeigen lassen"). Ohne sie lässt
 * sich am Gerät nicht beantworten, ob der neue Stand überhaupt angekommen ist
 * -- man sieht nur, dass etwas anders aussieht oder eben nicht.
 *
 * Zeitpunkt zusätzlich zum Commit: er sagt, WIE alt der Stand ist, ohne dass
 * man den SHA erst nachschlagen müsste. Fällt der Commit mangels Git-Repo
 * aus, bleibt wenigstens die bisherige `shellRevision` als grobe Kennung --
 * besser als gar keine zweite Angabe.
 */
const buildZeit = new Date();
/**
 * Uhrzeit in der Zeitzone der Feste, nicht UTC (gemeldet 2026-12-16: Die
 * Login-Maske zeigte eine Stunde zu wenig, gebaut wird im Container ohne TZ).
 * Gleiche Zeitzone wie die Bons, siehe Commit 6a0ece1.
 */
function ortszeit(d: Date): string {
	const teile = Object.fromEntries(
		new Intl.DateTimeFormat('de-DE', {
			timeZone: 'Europe/Berlin',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23'
		})
			.formatToParts(d)
			.map((t) => [t.type, t.value])
	);
	return `${teile.year}-${teile.month}-${teile.day} ${teile.hour}:${teile.minute}`;
}
const buildKennung = `${ortszeit(buildZeit)} · ${gitSha() ?? shellRevision}`;

/**
 * Als eigene Konstante, weil es an ZWEI Stellen gebraucht wird: vom
 * SvelteKitPWA-Plugin für den echten Build und vom Dev-Server-Plugin darunter.
 */
/**
 * Übungs-/Demo-Bau (Feedback Weihnachtsfeier 2026-12-19, siehe
 * src/lib/instanz.svelte.ts): Wer die Übungsinstanz als App installiert,
 * soll sie auf dem Startbildschirm nicht für die echte halten. Die
 * eigentliche Markierung kommt zur Laufzeit vom Server (`/health`) -- das
 * hier ist nur der Name und die Farbe der installierten App und deshalb
 * eine Bau-Angabe (`PROSIT_INSTANZ`, wie beim Server; Dockerfile reicht sie
 * als Build-Arg durch). Ohne Angabe: unverändert "PROSIT".
 */
const INSTANZ_NAMEN: Record<string, string> = {
	uebung: 'Übung',
	demo: 'Demo',
	entwicklung: 'Entwicklung',
	test: 'Test'
};
const instanzBau = (process.env.PROSIT_INSTANZ ?? '').trim().toLowerCase();
const instanzName = ['', 'fest', 'produktiv'].includes(instanzBau) ? null : (INSTANZ_NAMEN[instanzBau] ?? 'Test');
const appFarbe = instanzName ? '#8a6400' : '#0f5c4f';

const manifest = {
	name: instanzName ? `PROSIT ${instanzName.toUpperCase()}` : 'PROSIT',
	short_name: instanzName ? `PROSIT ${instanzName}` : 'PROSIT',
	description: instanzName
		? `${instanzName} – Bestellungen gehen nicht an die Küche`
		: 'Robustes Bestellsystem für Vereinsfeste',
	theme_color: appFarbe,
	background_color: appFarbe,
	display: 'fullscreen' as const,
	orientation: 'portrait' as const,
	start_url: '/',
	/**
	 * Ausdrücklich gesetzt, obwohl der Standardwert (Verzeichnis von
	 * `start_url`, also "/") derselbe wäre -- das ist der Bereich, den eine
	 * vom Startbildschirm gestartete App noch SELBST anzeigt. Alles außerhalb
	 * reicht iOS an Safari weiter (hands-on gemeldet, 2026-08-29: "beim tippen
	 * auf bestellungen geht nun die safari navigation auf"), und ohne
	 * Manifest -- der bisherige Zustand im Dev-Server, siehe Plugin unten --
	 * rät iOS den Bereich aus der Seite, von der aus hinzugefügt wurde: Wer
	 * das auf `/tables` tat, bekam `/tables/` als Bereich, und `/my-orders`
	 * fiel prompt heraus. Ein geratener Bereich ist genau die Art stiller
	 * Annahme, die man einmal debuggt und danach lieber festschreibt.
	 */
	scope: '/',
	lang: 'de',
	// Erzeugt von tools/generate-icons.mts. Die beiden hier verwiesenen
	// Dateien gab es schlicht nicht (404) -- und ohne ein Icon ab
	// 192 px bietet Chrome "Zum Startbildschirm hinzufügen" gar nicht
	// erst an, also den vorgesehenen Weg auf die Geräte (Ebene 9).
	icons: [
		{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
		{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
		// Android beschneidet Icons frei (Kreis/Squircle) -- ohne eigenes
		// maskierbares Icon legt es das quadratische in einen weißen Kreis.
		{ src: '/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
	]
};

/**
 * Liefert das Manifest AUCH im Dev-Server aus.
 *
 * Vorher tat das nur der Build, `/manifest.webmanifest` war unter `npm run
 * dev` ein 404. Damit verhielt sich ausgerechnet die Umgebung, in der man am
 * Handy ausprobiert, in einem entscheidenden Punkt anders als der echte
 * Betrieb -- und der Unterschied fiel erst auf, als eine vom Startbildschirm
 * gestartete Dev-Instanz beim Wechsel auf "Bestellungen" nach Safari
 * heraussprang (hands-on gemeldet, 2026-08-29). Ein Fehler, den man am
 * Schreibtisch nicht sehen kann, weil er nur auf einem iPhone auftritt.
 *
 * Bewusst NUR das Manifest und nicht `devOptions` des PWA-Plugins: das würde
 * zusätzlich den Service Worker im Dev-Betrieb aktivieren und dessen Caching
 * gegen den HMR-Betrieb laufen lassen. Gebraucht wird hier nur die eine
 * Datei, die iOS für den Geltungsbereich liest.
 */
function manifestImDev(): Plugin {
	return {
		name: 'prosit-manifest-dev',
		apply: 'serve',
		configureServer(server) {
			server.middlewares.use('/manifest.webmanifest', (_req, res) => {
				res.setHeader('Content-Type', 'application/manifest+json');
				res.end(JSON.stringify(manifest));
			});
		}
	};
}

export default defineConfig({
	define: {
		__BUILD_KENNUNG__: JSON.stringify(buildKennung),
		__BUILD_ZEIT__: JSON.stringify(buildZeit.toISOString())
	},
	server: {
		// 5183 ist projektweit die Dev-Adresse: Playwright (playwright.config.ts),
		// der Demo-Betrieb (demo/config.ts) und Caddy (infra/Caddyfile) erwarten
		// sie alle. Ohne diese Zeile nahm `npm run dev` Vites Standard 5173 --
		// alles andere lief dann ins Leere, ohne dass irgendwo etwas Falsches
		// stand (2026-08-11 selbst hineingelaufen).
		port: 5183,
		// Kein stilles Ausweichen auf den nächsten freien Port: die anderen
		// Werkzeuge suchen unter 5183 und fänden sonst entweder nichts oder --
		// schlimmer -- eine zweite, alte Instanz.
		strictPort: true,
		// Die Build-Ausgaben liegen im selben Ordner, gehören aber nicht zum
		// Quellcode. Ohne diese Ausnahme hält der Dateibeobachter des
		// Dev-Servers Verzeichnishandles darauf offen -- unter Windows lässt
		// sich das Verzeichnis dann nicht mehr löschen ("Zugriff verweigert",
		// auch für icacls), und der nächste Build scheitert, obwohl kein
		// Prozess mehr darin läuft. Real hineingelaufen (2026-08-13), erst
		// nach längerem Suchen als Watcher-Handle erkannt.
		watch: { ignored: ['**/build/**', '**/build-e2e/**'] },
		// Caddy (infra/Caddyfile) reicht Requests mit dem ursprünglichen Host-
		// Header durch (prosit.moehome.de), nicht mit localhost:5183 — Vites
		// Host-Header-Schutz (gegen DNS-Rebinding) lehnt sonst alles ab, was
		// nicht explizit erlaubt ist.
		allowedHosts: ['prosit.moehome.de']
	},
	plugins: [
		manifestImDev(),
		sveltekit(),
		SvelteKitPWA({
			/**
			 * 'prompt' statt 'autoUpdate' -- nicht, um zu fragen, sondern um den
			 * Zeitpunkt selbst zu bestimmen (hands-on gewünscht, 2026-08-14:
			 * "kann die app nicht bei verbindung mit dem server selber abprüfen,
			 * ob eine neue version vorliegt und diese dann laden?").
			 *
			 * 'autoUpdate' lädt die Seite neu, sobald der neue Stand da ist --
			 * auch mitten in einer Eingabe. Im Zelt wäre das ein halb getippter
			 * Warenkorb, der ohne Vorwarnung verschwindet. Mit 'prompt' bleibt der
			 * neue Service Worker wartend, und `starteUpdateWache()` (appUpdate.ts)
			 * übernimmt ihn beim nächsten Moment, in dem niemand mittendrin ist.
			 *
			 * Gefragt wird trotzdem nichts.
			 */
			registerType: 'prompt',
			// Definiert oben, weil der Dev-Server dasselbe Manifest ausliefert
			// (siehe `manifestImDev`) -- zwei Kopien wären genau die Art
			// Dopplung, die hier schon einmal auseinandergelaufen ist.
			manifest,
			workbox: {
				/**
				 * Muss hier stehen, seit `registerType` auf 'prompt' liegt:
				 * 'autoUpdate' hatte `clientsClaim` still mitgesetzt. Ohne das
				 * installiert sich der Service Worker zwar, übernimmt die bereits
				 * offene Seite aber erst beim nächsten Aufruf -- die App wäre nach
				 * dem allerersten Laden noch nicht offlinefähig. Beim Umstellen
				 * fielen daraus prompt sieben Build-Tests (Kaltstart, Outbox nach
				 * Neustart, Anmeldung ohne Netz).
				 *
				 * `skipWaiting` bleibt bewusst aus: Wann der neue Stand übernimmt,
				 * entscheidet appUpdate.ts -- nicht mitten in einer Eingabe.
				 */
				clientsClaim: true,
				globPatterns: ['**/*.{js,css,ico,png,svg,webp}'],
				// Kein statisches HTML im Build (ssr=false, siehe routes/+layout.ts
				// -- die Shell kommt dynamisch aus dem Node-Server, keine Datei, die
				// globPatterns fänden könnte). Deshalb die Shell hier ausdrücklich
				// als Precache-Eintrag anmelden: der Service Worker holt "/" beim
				// Installieren einmal vom Server und legt es dazu. Erst damit ist
				// überhaupt etwas da, worauf navigateFallback zeigen kann.
				//
				// Vorher stand hier eine NetworkFirst-Regel für Navigationen statt
				// des Fallbacks. Die füllte ihren Cache aber nie: die allererste
				// Navigation läuft zwangsläufig, BEVOR der Service Worker die Seite
				// kontrolliert, und danach routet die App rein clientseitig -- eine
				// zweite Navigationsanfrage kommt im Normalbetrieb nie. Der Cache
				// blieb leer, und ein Neuladen ohne Netz landete auf der
				// Browser-Fehlerseite (im echten Build nachgestellt, 2026-08-12).
				additionalManifestEntries: [{ url: '/', revision: shellRevision }],
				navigateFallback: '/',
				// Im Festbetrieb liegt der Server same-origin unter /api (Caddy,
				// infra/Caddyfile) -- ohne diese Ausnahme bekäme eine API-Anfrage
				// die HTML-Shell zurück statt einer Antwort oder eines ehrlichen
				// Netzfehlers. Die Outbox braucht den Fehler.
				navigateFallbackDenylist: [/^\/api\//]
			}
		})
	]
});
