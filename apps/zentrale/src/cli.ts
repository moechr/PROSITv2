import { ueberblick } from './client.js';
import { defaultConfigPath, loadConfig } from './config.js';
import { startUi } from './ui.js';

/**
 * PROSIT Zentrale (Ebene 11).
 *
 *   npm start        -- Oberfläche auf http://127.0.0.1:7080
 *   npm run status   -- einmalige Übersicht im Terminal (für "läuft alles?")
 *
 * Läuft auf dem Einrichtungs-Notebook. **Nicht** Teil des Festbetriebs: Es
 * gibt keinen Dienst auf dem Festserver, keine eingehende Verbindung von
 * außen, und dieses Gerät darf am Festtag ausgeschaltet sein.
 */

async function cmdStatus(): Promise<void> {
	const config = await loadConfig();
	if (config.systeme.length === 0) {
		console.log(`Noch kein System eingetragen (${defaultConfigPath()}).`);
		console.log('Mit `npm start` die Oberfläche öffnen und dort eines hinzufügen.');
		return;
	}

	for (const system of config.systeme) {
		const stand = await ueberblick(system);
		const kopf = stand.erreichbar ? 'läuft' : `NICHT ERREICHBAR (${stand.fehler ?? 'unbekannt'})`;
		console.log(`\n${system.name} — ${system.url}`);
		console.log(`  Zustand:   ${kopf}${stand.standby ? ' [Standby]' : ''}`);
		if (stand.gitSha) console.log(`  Stand:     ${stand.gitSha.slice(0, 10)}`);
		if (stand.rechteFehler) console.log(`  Zugang:    ${stand.rechteFehler}`);
		if (stand.geraete) {
			const fehlend = stand.geraete.zugeordnetOffline > 0 ? `, ${stand.geraete.zugeordnetOffline} zugeordnet aber nicht da` : '';
			console.log(`  Geräte:    ${stand.geraete.online}/${stand.geraete.gesamt} online${fehlend}`);
		}
		if (stand.sicherung) {
			console.log(
				stand.sicherung.enabled
					? `  Sicherung: alle ${stand.sicherung.intervalMinutes} min, zuletzt ${
							stand.sicherung.lastSuccessAt ? new Date(stand.sicherung.lastSuccessAt).toLocaleString('de-DE') : 'nie'
						}${stand.sicherung.lastError ? ` — FEHLER: ${stand.sicherung.lastError}` : ''}`
					: '  Sicherung: NICHT eingeschaltet'
			);
		}
		for (const d of stand.drucker ?? []) {
			const zustand = d.lastError
				? `FEHLER: ${d.lastError}`
				: d.transport === 'network' && d.addressConfirmedAt === null
					? 'Adresse ungeprüft'
					: 'in Ordnung';
			console.log(`  Drucker:   ${d.name} (${d.transport}) — ${zustand}, ${d.pendingJobs} in der Warteschlange`);
		}
	}
	console.log('');
}

async function cmdStart(): Promise<void> {
	const { url } = await startUi();
	console.log(`PROSIT Zentrale — Oberfläche unter ${url}`);
	console.log(`Konfiguration: ${defaultConfigPath()}`);
	console.log('Beenden mit Strg+C.');
}

const befehl = process.argv[2] ?? 'start';
const befehle: Record<string, () => Promise<void>> = { start: cmdStart, status: cmdStatus };

const gewaehlt = befehle[befehl];
if (!gewaehlt) {
	console.error(`Unbekannter Befehl "${befehl}". Bekannt: ${Object.keys(befehle).join(', ')}`);
	process.exit(1);
}

gewaehlt().catch((err) => {
	console.error(`Fehlgeschlagen: ${(err as Error).message}`);
	process.exit(1);
});
