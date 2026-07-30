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
		adapter: adapter(),
		// SvelteKits eigener, dateibasierter Service-Worker-Mechanismus
		// (src/service-worker.js) ist nicht in Benutzung -- @vite-pwa/sveltekit
		// registriert stattdessen den generierten Workbox-Service-Worker manuell
		// (root +layout.svelte), keine zwei konkurrierenden Registrierungen.
		serviceWorker: { register: false }
	}
};

export default config;
