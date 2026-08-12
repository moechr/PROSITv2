/**
 * Baut den Produktions-Build für die Build-Testsuite (`npm run build:e2e`).
 *
 * Zwei Dinge, die ein blosses `vite build --mode e2e` in package.json nicht
 * könnte:
 *
 * 1. **Eigenes Zielverzeichnis** (`build-e2e/`, via `BUILD_OUT`, siehe
 *    svelte.config.js): sonst überschreibt jeder Testlauf den ausgelieferten
 *    Build in `build/` -- und wer gerade per Handy testet, steht plötzlich
 *    vor einem toten Server. Eine Umgebungsvariable direkt im npm-Skript
 *    funktioniert unter Windows nicht (cmd kennt `VAR=x cmd` nicht).
 * 2. **Vorher aufräumen**: der Adapter löscht sein Zielverzeichnis selbst,
 *    scheitert unter Windows aber mit ENOTEMPTY, wenn eine Datei daraus noch
 *    offen ist (laufender Server, Virenscanner). Zwei Anläufe mit kurzer
 *    Pause reichen erfahrungsgemäß.
 *
 * `--mode e2e` selbst sorgt dafür, dass `.env.production` NICHT gelesen wird
 * -- der Testbau soll gegen den lokalen Server laufen, nicht gegen die
 * gehostete Demo-Domain.
 */
import { rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const ZIEL = 'build-e2e';

/**
 * Windows gibt Verzeichnisse verzoegert frei -- nach einem gerade beendeten
 * Server oder waehrend der Virenscanner noch darin liest, kommt EPERM/ENOTEMPTY
 * zurueck, obwohl kein Prozess mehr laeuft. Ein paar Sekunden Geduld loesen
 * das; nur wenn es dabei bleibt, haelt wirklich noch jemand die Dateien.
 */
for (let versuch = 1; ; versuch++) {
	try {
		rmSync(ZIEL, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
		break;
	} catch (err) {
		if (versuch >= 5) {
			console.error(
				`${ZIEL} laesst sich nicht loeschen. Laeuft noch ein "node ${ZIEL}/index.js" aus einem abgebrochenen Testlauf?`
			);
			throw err;
		}
		console.warn(`${ZIEL} liess sich nicht loeschen (${(err as Error).message}) -- neuer Versuch`);
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
	}
}

const ergebnis = spawnSync('npx', ['vite', 'build', '--mode', 'e2e'], {
	stdio: 'inherit',
	shell: true,
	env: { ...process.env, BUILD_OUT: ZIEL }
});
process.exit(ergebnis.status ?? 1);
