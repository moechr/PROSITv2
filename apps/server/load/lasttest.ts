/**
 * Lasttest für PROSIT -- Einstieg. Anleitung: load/README.md.
 *
 *   npm run lasttest -- --api http://192.168.178.50:3000 --bedienungen 30 --wlan wackelig
 *
 * Läuft auf jedem Rechner mit Node, der den Server erreicht -- am besten
 * NICHT auf dem Server selbst, sonst misst man den Generator mit.
 */

import { parseArgs } from 'node:util';
import { FUNKPROFILE, type FunkprofilName } from './funk.js';
import { LASTPROFILE, type LastprofilName } from './geraete.js';
import { fahrplanLaden, fahrplanStarten } from './fahrplan.js';
import { Lauf } from './lauf.js';
import { adressen, steuerungStarten } from './steuerung.js';

const { values: a } = parseArgs({
	options: {
		api: { type: 'string', default: 'http://localhost:3000' },
		admin: { type: 'string' },
		bedienungen: { type: 'string', default: '30' },
		profil: { type: 'string', default: 'normal' },
		pause: { type: 'string' },
		wlan: { type: 'string', default: 'wackelig' },
		'wlan-anteil': { type: 'string', default: '0.5' },
		'wlan-stationen': { type: 'string', default: 'stabil' },
		dauer: { type: 'string' },
		fahrplan: { type: 'string' },
		drucker: { type: 'string', default: 'gemischt' },
		'drucker-host': { type: 'string' },
		'abhaken-arbeitsbon': { type: 'string', default: 'ja' },
		telemetrie: { type: 'string' },
		'telemetrie-takt': { type: 'string', default: '1' },
		port: { type: 'string', default: '4488' },
		notiz: { type: 'string', default: '' },
		'ja-testdaten': { type: 'boolean', default: false },
		unsicher: { type: 'boolean', default: false },
		hilfe: { type: 'boolean', short: 'h', default: false }
	}
});

function abbrechen(text: string): never {
	console.error(text);
	process.exit(1);
}

if (a.hilfe) {
	console.log(`Optionen (alle optional):
  --api URL               Server, z. B. http://192.168.178.50:3000 oder https://fest.example/api  [${a.api}]
  --admin NAME            Verwaltungsperson zum Einrichten; PIN über die Umgebungsvariable LAST_ADMIN_PIN
  --bedienungen N         virtuelle Bedienungen  [30]
  --profil NAME           ${Object.keys(LASTPROFILE).join(' | ')}  [normal]
  --pause SEK             mittlere Pause zwischen zwei Aktionen, statt laut Profil
  --wlan NAME             ${Object.keys(FUNKPROFILE).join(' | ')}: WLAN der gestörten Bedienungen  [wackelig]
  --wlan-anteil 0..1      Anteil gestörter Bedienungen, der Rest hat stabiles WLAN  [0.5]
  --wlan-stationen NAME   WLAN der Stationen  [stabil]
  --dauer MIN             nach so vielen Minuten selbst beenden; ohne: bis "Beenden" oder Strg+C
  --fahrplan DATEI        wechselnde Last nach Plan, z. B. load/fahrplan-festabend.json
  --drucker ART           gemischt | netz | agent | aus: virtuelle Drucker an Stationen mit Bon;
                          echte Drucker sind in jeder Art für den Lauf abgeklemmt  [gemischt]
  --drucker-host ADRESSE  Adresse dieses Rechners, wie der Server sie erreicht (für Netzwerkdrucker)
  --abhaken-arbeitsbon ja|nein  ob Stationen im Modus Arbeitsbon am Display abhaken  [ja]
  --telemetrie an|aus     Schalter "Messung im Betrieb" für den Lauf umstellen; ohne: lassen, wie er steht
  --telemetrie-takt N     Geräte melden N-fach so oft wie im Betrieb  [1]
  --port N                Steuerseite; 0 = keine  [4488]
  --notiz TEXT            kommt in den Bericht (Hardware, Aufbau, ...)
  --ja-testdaten          nötig, wenn --api nicht auf diesen Rechner zeigt
  --unsicher              selbstsigniertes Zertifikat akzeptieren (tls internal)`);
	process.exit(0);
}

const api = a.api.replace(/\/+$/, '');
const host = new URL(api).hostname;
if (!['localhost', '127.0.0.1', '::1'].includes(host) && !a['ja-testdaten']) {
	abbrechen(
		`Der Lasttest schreibt echte Bestellungen und Zahlungen in die Datenbank von ${host}, und sie landen in der Auswertung.\n` +
			'Nur gegen eine Testinstallation laufen lassen oder danach "Nächstes Fest" anlegen. Bestätigen mit --ja-testdaten.'
	);
}
if (a.unsicher) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
if (!(a.profil in LASTPROFILE)) abbrechen(`Unbekanntes Profil ${a.profil}.`);
for (const w of [a.wlan, a['wlan-stationen']]) if (!(w in FUNKPROFILE)) abbrechen(`Unbekanntes WLAN-Profil ${w}.`);
if (!['gemischt', 'netz', 'agent', 'aus'].includes(a.drucker)) abbrechen(`Unbekannte Druckerart ${a.drucker}.`);
if (!['ja', 'nein'].includes(a['abhaken-arbeitsbon'])) abbrechen('--abhaken-arbeitsbon ist ja oder nein.');
if (a.telemetrie && !['an', 'aus'].includes(a.telemetrie)) abbrechen('--telemetrie ist an oder aus.');
if (!(Number(a['telemetrie-takt']) >= 1)) abbrechen('--telemetrie-takt ist eine Zahl ab 1.');

const fahrplan = a.fahrplan ? await fahrplanLaden(a.fahrplan).catch((err: Error) => abbrechen(err.message)) : null;

const lauf = new Lauf(
	{
		api,
		adminName: a.admin ?? null,
		adminPin: process.env.LAST_ADMIN_PIN ?? null,
		notiz: a.notiz,
		drucker: a.drucker as 'gemischt' | 'netz' | 'agent' | 'aus',
		druckerHost: a['drucker-host'] ?? null,
		abhakenArbeitsbon: a['abhaken-arbeitsbon'] === 'ja',
		telemetrie: a.telemetrie ? a.telemetrie === 'an' : null,
		telemetrieTakt: Number(a['telemetrie-takt'])
	},
	{
		bedienungen: Number(a.bedienungen),
		last: a.profil as LastprofilName,
		pauseSek: a.pause ? Number(a.pause) : null,
		wlan: a.wlan as FunkprofilName,
		wlanAnteil: Number(a['wlan-anteil']),
		wlanStationen: a['wlan-stationen'] as FunkprofilName
	}
);

// Ein unerwarteter Fehler irgendwo in einem Gerät soll den Lauf nicht beenden,
// sondern sichtbar werden -- der Bericht am Ende ist mehr wert als ein Abbruch.
process.on('unhandledRejection', (err) => lauf.notiere(`Unerwarteter Fehler: ${err instanceof Error ? err.message : String(err)}`));

const port = Number(a.port);
let endet = false;
async function beenden() {
	if (endet) return;
	endet = true;
	clearInterval(konsole);
	await lauf.beenden();
	if (!port) process.exit(0);
	console.log('Fertig. Die Steuerseite zeigt den Bericht weiter an; Strg+C beendet.');
}

process.on('SIGINT', () => {
	if (endet) process.exit(0);
	console.log('\nStrg+C: Lauf wird beendet (noch einmal Strg+C bricht sofort ab).');
	void beenden();
});

if (port) {
	steuerungStarten(lauf, port, () => void beenden());
	console.log(`Steuerseite: ${adressen(port).join('  ')}`);
}

const konsole = setInterval(() => console.log(lauf.konsolenzeile()), 10_000);

try {
	await lauf.einrichten();
} catch (err) {
	abbrechen(err instanceof Error ? err.message : String(err));
}
if (a.dauer) setTimeout(() => void beenden(), Number(a.dauer) * 60_000);
if (fahrplan) {
	lauf.notiere(`Fahrplan "${fahrplan.name}" mit ${fahrplan.schritte.length} Schritten`);
	fahrplanStarten(lauf, fahrplan.schritte, () => void beenden());
}
