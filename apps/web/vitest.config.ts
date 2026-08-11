import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [sveltekit()],
	resolve: {
		conditions: ['browser']
	},
	test: {
		environment: 'jsdom',
		// `demo/` gehört dazu: die Fensteranordnung ist reine Rechnerei und
		// damit prüfbar -- und der einzige Teil des Demo-Betriebs, bei dem ein
		// Fehler still bleibt (überlappende Fenster fallen erst auf, wenn schon
		// acht Stück offen sind).
		include: ['src/**/*.{test,spec}.{js,ts}', 'demo/**/*.{test,spec}.{js,ts}'],
		setupFiles: ['src/test-setup.ts']
	}
});
