/**
 * Startet den gebauten Node-Server (`npm run start`) auf einem EIGENEN Port,
 * getrennt vom Dev-Server.
 *
 * Vorher lauschten beide auf 5183, also nie beide gleichzeitig. Der Preis
 * dafür war hoch: wer am Handy testet und nebenbei etwas ändert, muss ständig
 * umschalten -- und wenn man das vergisst, prüft man am falschen Stand. Genau
 * das ist am 2026-08-13 zweimal passiert: ein Probelauf traf den
 * Produktions-Build statt des Dev-Servers, und ich habe daraufhin einen
 * Fehler gesucht, den es nicht gab.
 *
 * Jetzt: Dev-Server 5183, Produktions-Build 4180, Build-Testsuite 4173. Caddy
 * (infra/Caddyfile) zeigt auf 4180 -- das Handy bekommt also immer den
 * gebauten Stand, unabhängig davon, was gerade in der Entwicklung läuft.
 *
 * Als Skript statt `PORT=4180 node build/index.js` im npm-Skript: unter
 * Windows kennt cmd diese Schreibweise nicht.
 */
import { spawnSync } from 'node:child_process';

const PORT = process.env.PORT ?? '4180';

const ergebnis = spawnSync(process.execPath, ['build/index.js'], {
	stdio: 'inherit',
	env: { ...process.env, PORT }
});
process.exit(ergebnis.status ?? 1);
