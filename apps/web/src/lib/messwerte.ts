import { browser } from '$app/environment';
import { apiBase } from './api';
import { authHeaders } from './auth';
import { deviceId, deviceName } from './deviceId';
import { session } from './session.svelte';
import { telemetrie } from './telemetrie';

/**
 * Messmodus für den Lasttest (apps/server/load/README.md): Das Gerät schreibt
 * mit, wie lange jede Anfrage aus SEINER Sicht dauert -- mit dem echten WLAN
 * dazwischen, nicht nur die Zeit im Server -- und meldet das alle 30 Sekunden
 * an `POST /messwerte`. Die Auswertung holt der Lastgenerator am Ende des
 * Laufs, oder man ruft sie von Hand ab (`GET /messwerte/auswertung`).
 *
 * Eingeschaltet per `?messen=1` an irgendeiner Adresse der App, aus per
 * `?messen=0`. Der Schalter bleibt im Gerät gespeichert, damit er ein Neuladen
 * übersteht. Ausgeschaltet kostet das nichts: `messwertMerken` kehrt sofort
 * zurück, es läuft kein Timer.
 *
 * Gemessen wird bis zum Beginn der Antwort (Kopfzeilen da), ohne das
 * Herunterladen des Inhalts -- genau das, was `fetchWithTimeout` sieht.
 */

const SCHALTER = 'prosit.messmodus';
const SENDEN_ALLE_MS = 30_000;
/** Ohne Netz sammelt sich etwas an; mehr als das braucht keine Auswertung. */
const MAX_PUFFER = 2000;

interface Messwert {
	pfad: string;
	methode: string;
	status: number;
	ms: number;
}

function schalterLesen(): boolean {
	if (!browser) return false;
	try {
		const wert = new URLSearchParams(location.search).get('messen');
		if (wert === '1') localStorage.setItem(SCHALTER, '1');
		if (wert === '0') localStorage.removeItem(SCHALTER);
		return localStorage.getItem(SCHALTER) === '1';
	} catch {
		return false;
	}
}

const an = schalterLesen();
let puffer: Messwert[] = [];
let timer: ReturnType<typeof setInterval> | null = null;

export function messmodusAn(): boolean {
	return an;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Macht aus einer Adresse ein Pfadmuster, damit gleichartige Anfragen
 * zusammengezählt werden: `/tables/<uuid>/bill` → `/tables/:id/bill`. Den
 * Präfix der API (`/api` hinter Caddy) lässt es weg, damit die Muster zu
 * denen des Lastgenerators passen.
 */
export function pfadmuster(url: string, basis: string = apiBase): string {
	let pfad: string;
	let basisPfad: string;
	try {
		pfad = new URL(url, 'http://geraet').pathname;
		basisPfad = new URL(basis, 'http://geraet').pathname.replace(/\/+$/, '');
	} catch {
		return url.split('?')[0];
	}
	if (basisPfad && pfad.startsWith(`${basisPfad}/`)) pfad = pfad.slice(basisPfad.length);
	return pfad.replace(UUID, ':id').replace(/^\/waiters\/[^/]+/, '/waiters/:name');
}

function merken(wert: Messwert) {
	puffer.push(wert);
	if (puffer.length > MAX_PUFFER) puffer.splice(0, puffer.length - MAX_PUFFER);
	timer ??= setInterval(() => void senden(), SENDEN_ALLE_MS);
}

/** Aus `fetchWithTimeout`: jede Anfrage, mit `status` 0, wenn keine Antwort kam. */
export function messwertMerken(methode: string, url: string, status: number, ms: number): void {
	if (!an || url.includes('/messwerte')) return;
	merken({ pfad: pfadmuster(url), methode: methode.toUpperCase(), status, ms: Math.round(ms) });
}

const gesehen = new Set<string>();
let ersterAbruf = true;

/**
 * Aus der Stationsansicht nach jedem Abruf: Wie lange hat eine Bestellung vom
 * Eintreffen beim Server bis auf diesen Bildschirm gebraucht? `sichtbarAb` ist
 * der Bestellzeitpunkt plus das Änderungsfenster der Station -- das Fenster
 * ist gewollt und gehört nicht in die Messung. `jetzt` ist die Serverzeit
 * (clockSync), damit eine falsch gehende Geräteuhr nicht mitmisst.
 *
 * Der erste Abruf nach dem Laden zählt nicht: Was dann schon da ist, wurde
 * nicht gerade eben bestellt, sondern war nur vorher nicht zu sehen.
 */
export function stationsZeilenGesehen(zeilen: { lineId: string; sichtbarAb: number }[], jetzt: number): void {
	if (!an && !telemetrie.aktiv) return;
	if (gesehen.size > 5000) {
		gesehen.clear();
		ersterAbruf = true;
	}
	for (const zeile of zeilen) {
		if (gesehen.has(zeile.lineId)) continue;
		gesehen.add(zeile.lineId);
		const dauer = jetzt - zeile.sichtbarAb;
		if (ersterAbruf || dauer < 0) continue;
		telemetrie.anzeige(dauer);
		if (an) merken({ pfad: 'Anzeige an der Station', methode: 'SSE', status: 200, ms: Math.round(dauer) });
	}
	ersterAbruf = false;
}

async function senden() {
	// Auch ohne Anmeldung: Kiosk-Stationen zeigen ihre Ansicht ohne Token.
	const kopf = authHeaders();
	if (puffer.length === 0) return;
	const werte = puffer.splice(0, 1000);
	const abbruch = new AbortController();
	const frist = setTimeout(() => abbruch.abort(), 8000);
	try {
		const res = await fetch(`${apiBase}/messwerte`, {
			method: 'POST',
			headers: { ...kopf, 'Content-Type': 'application/json' },
			body: JSON.stringify({
				deviceId: deviceId(),
				name: deviceName() ?? session.currentUser ?? null,
				rolle: location.pathname.split('/')[1] || null,
				werte
			}),
			signal: abbruch.signal
		});
		// Ein 4xx kommt beim nächsten Mal genauso zurück -- verwerfen statt stauen.
		if (res.status >= 500) puffer = [...werte, ...puffer].slice(-MAX_PUFFER);
	} catch {
		puffer = [...werte, ...puffer].slice(-MAX_PUFFER);
	} finally {
		clearTimeout(frist);
	}
}
