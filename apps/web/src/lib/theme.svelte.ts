import { browser } from '$app/environment';

export type Theme = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'prosit-theme';

function applyTheme(value: Theme) {
	if (!browser) return;
	// 'system' heißt: kein Attribut gesetzt, tokens.css folgt dann allein der
	// prefers-color-scheme-Media-Query. 'light'/'dark' erzwingen das
	// jeweilige Schema unabhängig vom Betriebssystem (siehe tokens.css).
	if (value === 'system') {
		document.documentElement.removeAttribute('data-theme');
	} else {
		document.documentElement.setAttribute('data-theme', value);
	}
}

class ThemeStore {
	current = $state<Theme>('system');

	init() {
		if (!browser) return;
		const stored = localStorage.getItem(STORAGE_KEY);
		this.current = stored === 'light' || stored === 'dark' ? stored : 'system';
		applyTheme(this.current);
	}

	set(value: Theme) {
		this.current = value;
		applyTheme(value);
		if (browser) {
			if (value === 'system') localStorage.removeItem(STORAGE_KEY);
			else localStorage.setItem(STORAGE_KEY, value);
		}
	}
}

export const theme = new ThemeStore();
