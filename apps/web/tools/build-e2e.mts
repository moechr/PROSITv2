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

for (let versuch = 1; ; versuch++) {
	try {
		rmSync(ZIEL, { recursive: true, force: true });
		break;
	} catch (err) {
		if (versuch >= 3) throw err;
		console.warn(`${ZIEL} liess sich nicht loeschen (${(err as Error).message}) -- neuer Versuch`);
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
	}
}

const ergebnis = spawnSync('npx', ['vite', 'build', '--mode', 'e2e'], {
	stdio: 'inherit',
	shell: true,
	env: { ...process.env, BUILD_OUT: ZIEL }
});
process.exit(ergebnis.status ?? 1);
