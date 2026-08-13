/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />
// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	/**
	 * Kennung des Builds, zur Bauzeit eingesetzt (vite.config.ts, `define`).
	 * Im Dev-Server nicht gesetzt -- der Zugriff darauf ist deshalb überall
	 * abgesichert (siehe lib/appUpdate.ts).
	 */
	const __BUILD_KENNUNG__: string | undefined;
	const __BUILD_ZEIT__: string | undefined;

	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
