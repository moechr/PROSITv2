import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: vitePreprocess(),
	kit: {
		// adapter-auto konnte keine Zielplattform erkennen (kein Vercel/Netlify/
		// etc.) und fiel deshalb auf einen reinen Static-Client-Fallback zurück
		// -- `vite preview` lieferte zwar eine Seite aus, aber ohne echtes SSR
		// (kein <svelte:head>-Rendering, also auch kein injiziertes
		// Manifest-Link-Tag). adapter-node erzeugt stattdessen einen echten,
		// eigenständigen Node-Server (`build/index.js`) für Self-Hosting hinter
		// Caddy -- ohnehin schon als Ebene-12-Entscheidung vorgesehen, jetzt nur
		// vorgezogen, weil echtes SSR die Voraussetzung fürs
		// Service-Worker-Manifest ist.
		// Zielverzeichnis überschreibbar, damit der Testbau (`npm run
		// build:e2e`, landet in `build-e2e/`) nicht den ausgelieferten Build in
		// `build/` überschreibt. Genau das ist passiert: ein Testlauf hat
		// mitten im Handy-Test den laufenden Produktionsserver ausgeknipst und
		// durch einen Build mit anderer API-Adresse ersetzt (2026-08-12).
		adapter: adapter({ out: process.env.BUILD_OUT || 'build' }),
		// Absolute Asset-Adressen (/_app/...) statt SvelteKits Standard, den
		// relativen (./_app/...). Der Service Worker liefert bei fehlendem Netz
		// für JEDE Route dieselbe eine Shell aus (navigateFallback, siehe
		// vite.config.ts) -- mit relativen Pfaden rechnet die Shell ihre Basis
		// aber aus der gerade aufgerufenen Adresse aus: unter
		// "/tables/<id>" suchte sie ihren eigenen Code dann unter
		// "/tables/_app/...". Ergebnis war eine komplett leere Seite, sobald man
		// offline auf einer Unterseite neu lud -- also genau in der Lage, für
		// die die Offlinefähigkeit da ist (im echten Build nachgestellt,
		// 2026-08-12).
		paths: { relative: false },
		// SvelteKits eigener, dateibasierter Service-Worker-Mechanismus
		// (src/service-worker.js) ist nicht in Benutzung -- @vite-pwa/sveltekit
		// registriert stattdessen den generierten Workbox-Service-Worker manuell
		// (root +layout.svelte), keine zwei konkurrierenden Registrierungen.
		serviceWorker: { register: false }
	}
};

export default config;
