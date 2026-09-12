import 'fake-indexeddb/auto';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/svelte';

// Ein deutsches Gerät, ausdrücklich: jsdom meldet sich als en-US, und seit der
// Zweisprachigkeit richtet sich die Oberfläche vor der Anmeldung nach der
// Browsersprache (lib/i18n). Ohne das liefen alle Komponententests, die nach
// deutschen Texten suchen, gegen eine englische Oberfläche. Muss VOR jedem
// Import der App-Module passieren -- die Sprache wird beim Laden ermittelt.
Object.defineProperty(navigator, 'languages', { value: ['de-DE', 'de'], configurable: true });
Object.defineProperty(navigator, 'language', { value: 'de-DE', configurable: true });

afterEach(() => {
	cleanup();
});
