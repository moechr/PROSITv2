import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { SvelteKitPWA } from '@vite-pwa/sveltekit';

export default defineConfig({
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
		// Caddy (infra/Caddyfile) reicht Requests mit dem ursprünglichen Host-
		// Header durch (prosit.moehome.de), nicht mit localhost:5183 — Vites
		// Host-Header-Schutz (gegen DNS-Rebinding) lehnt sonst alles ab, was
		// nicht explizit erlaubt ist.
		allowedHosts: ['prosit.moehome.de']
	},
	plugins: [
		sveltekit(),
		SvelteKitPWA({
			registerType: 'autoUpdate',
			manifest: {
				name: 'PROSIT',
				short_name: 'PROSIT',
				description: 'Robustes Bestellsystem für Vereinsfeste',
				theme_color: '#0f5c4f',
				background_color: '#0f5c4f',
				display: 'fullscreen',
				orientation: 'portrait',
				start_url: '/',
				icons: [
					{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
					{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }
				]
			},
			workbox: {
				// Kein statisches HTML im Build (ssr=false, siehe routes/+layout.ts
				// -- die Shell kommt dynamisch aus dem Node-Server, keine Datei, die
				// globPatterns fänden könnte). Die naheliegende Lösung
				// (`navigateFallback: '/'`) griff real getestet NICHT: sie
				// registriert selbst eine NavigationRoute, gebunden an einen
				// *precached* Eintrag für "/" -- den es mangels statischem HTML nie
				// gibt. Diese NavigationRoute fängt aber trotzdem JEDE
				// Navigationsanfrage zuerst ab (zuerst registrierte Route gewinnt
				// bei Workbox), bevor die eigentlich gewünschte runtimeCaching-Regel
				// unten je zum Zug kommt -- Ergebnis war ein sofortiger Fehlschlag
				// statt eines Netzwerkversuchs. Ohne navigateFallback übernimmt
				// ausschließlich diese eine Regel jede Navigation: online wird
				// frisch geladen und die Antwort dabei in den "pages"-Cache gelegt,
				// offline greift automatisch der zuletzt gecachte Stand. Da die App
				// ohnehin rein clientseitig routet (identische Shell für jede
				// Route), reicht ein einziger gecachter Eintrag für alle
				// Navigationsziele.
				globPatterns: ['**/*.{js,css,ico,png,svg,webp}'],
				// @vite-pwa/sveltekit setzt navigateFallback sonst selbst auf "/",
				// sobald der Schlüssel im workbox-Objekt fehlt (eigener sinnvoller
				// SPA-Default für den Normalfall mit statischem HTML) -- hier
				// explizit auf undefined, um genau das zu unterdrücken (s.
				// Kommentar oben, warum das für diese App nicht funktioniert).
				navigateFallback: undefined,
				runtimeCaching: [
					{
						urlPattern: ({ request }) => request.mode === 'navigate',
						handler: 'NetworkFirst',
						options: { cacheName: 'pages' }
					}
				]
			}
		})
	]
});
