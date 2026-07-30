import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
	server: {
		// Caddy (infra/Caddyfile) reicht Requests mit dem ursprünglichen Host-
		// Header durch (prosit.moehome.de), nicht mit localhost:5183 — Vites
		// Host-Header-Schutz (gegen DNS-Rebinding) lehnt sonst alles ab, was
		// nicht explizit erlaubt ist.
		allowedHosts: ['prosit.moehome.de']
	},
	plugins: [
		sveltekit(),
		VitePWA({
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
				globPatterns: ['**/*.{js,css,html,ico,png,svg,webp}']
			}
		})
	]
});
