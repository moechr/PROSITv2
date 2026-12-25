import { untrack } from 'svelte';
import { browser } from '$app/environment';
import { apiBase } from './api';
import { BUILD_KENNUNG } from './appUpdate';
import { clockSync } from './clockSync.svelte';
import { deviceId, deviceName } from './deviceId';
import { newId } from './id';
import { i18n } from './i18n/index.svelte';
import { pfadmuster } from './messwerte';
import { outbox } from './outbox/outbox.svelte';
import { session } from './session.svelte';
import { telemetrie, type SendeErgebnis } from './telemetrie';

/** Verbindet die Telemetrie (telemetrie.ts) mit der App und dem Browser. */

const SENDEFRIST_MS = 3000;

/** "iOS 18.1", "Android 15" usw. samt Browser -- grob, kein Fingerabdruck. */
export function plattform(ua: string): string {
	const system =
		/(?:iPhone|iPad).*? OS (\d+[_\d]*)/.exec(ua)?.[1].replace(/_/g, '.').replace(/^/, 'iOS ') ??
		/Android \d+(?:\.\d+)?/.exec(ua)?.[0] ??
		(/Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'unbekannt');
	const app =
		/(Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|Chrome)\/(\d+)/.exec(ua)?.slice(1, 3).join(' ') ??
		/Version\/([\d.]+).*Safari/.exec(ua)?.[1].replace(/^/, 'Safari ') ??
		'';
	return app ? `${system} · ${app}` : system;
}

async function senden(meldung: unknown): Promise<SendeErgebnis> {
	const abbruch = new AbortController();
	const frist = setTimeout(() => abbruch.abort(), SENDEFRIST_MS);
	try {
		// Bewusst nicht über fetchWithTimeout: Die Messung misst sich nicht selbst.
		const res = await fetch(`${apiBase}/telemetrie`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(meldung),
			signal: abbruch.signal
		});
		if (res.ok) {
			const antwort = await res.json();
			return Array.isArray(antwort?.erledigt) && Array.isArray(antwort?.offen) ? antwort : null;
		}
		return res.status === 400 || res.status === 413 ? 'abgelehnt' : null;
	} catch {
		return null;
	} finally {
		clearTimeout(frist);
	}
}

let gestartet = false;

export function telemetrieStarten(): void {
	if (!browser || gestartet) return;
	gestartet = true;
	try {
		telemetrie.verbinden({
			// Der Zugriff allein wirft schon, wenn der Browser den Speicher sperrt.
			speicher: window.localStorage,
			uhr: () => Date.now(),
			// `untrack`: Läuft ein Aufruf in einem $effect der App, darf die Messung
			// ihm keine zusätzliche Abhängigkeit unterschieben.
			versatz: () => untrack(() => (clockSync.abgeglichen ? clockSync.offsetMs : null)),
			sichtbar: () => document.visibilityState === 'visible',
			online: () => navigator.onLine,
			ausgangLeer: () => untrack(() => !outbox.orders.some((o) => o.state === 'wartend' || o.state === 'uebertragen')),
			person: () => untrack(() => session.currentUser),
			name: () => deviceName(),
			rolle: () => location.pathname.split('/')[1] || null,
			deviceId,
			geraet: () => ({
				app: BUILD_KENNUNG,
				plattform: plattform(navigator.userAgent),
				startbildschirm: 'standalone' in document.documentElement.dataset,
				fenster: `${window.innerWidth}x${window.innerHeight}`,
				sprache: untrack(() => i18n.sprache)
			}),
			muster: (url) => pfadmuster(url),
			neueId: newId,
			zufall: Math.random,
			spaeter: (fn, ms) => void setTimeout(fn, ms),
			senden
		});
	} catch {
		return;
	}

	window.addEventListener('error', (e) =>
		telemetrie.fehler(e.error ?? e.message, e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined)
	);
	window.addEventListener('unhandledrejection', (e) => telemetrie.fehler(e.reason));
	window.addEventListener('online', () => telemetrie.netz(true));
	window.addEventListener('offline', () => telemetrie.netz(false));
	window.addEventListener('pagehide', () => telemetrie.hintergrund());
	document.addEventListener('visibilitychange', () =>
		document.visibilityState === 'visible' ? telemetrie.vordergrund() : telemetrie.hintergrund()
	);
}
