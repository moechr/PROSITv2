/**
 * Ist diese Instanz der Festbetrieb -- oder eine Übung, Demo, Entwicklung?
 *
 * Feedback Weihnachtsfeier 2026-12-19: Eine Bedienung hatte die
 * Übungsinstanz als App auf dem Handy und hat den ganzen Abend dorthin
 * bestellt; in der Küche kam nichts an. Jede Instanz, die nicht der
 * Festbetrieb ist, meldet sich deshalb über `/health` als solche, und die
 * Web-App zeigt das in jeder Ansicht unübersehbar an.
 *
 * Gesteuert über `PROSIT_INSTANZ` (uebung | demo | entwicklung | test).
 * **Ohne Variable = Festbetrieb, keine Markierung** -- so muss am Festserver
 * nichts gesetzt werden und nichts kann dort versehentlich "Übung" zeigen.
 * `fest` bzw. `produktiv` heißen ausdrücklich dasselbe. Ein unbekannter Wert
 * markiert als `test`: wer etwas setzt, will eine Markierung, und ein
 * Tippfehler soll sie nicht stillschweigend abschalten.
 *
 * Eine öffentliche Vorführung (`PUBLIC_DEMO=true`) ist auch ohne eigene
 * Angabe nie der Festbetrieb und gilt als `demo`.
 *
 * Bei jedem Aufruf frisch gelesen (billig), damit Tests die Variable setzen
 * können.
 */
export type InstanzArt = 'uebung' | 'demo' | 'entwicklung' | 'test';

const BEKANNT: readonly InstanzArt[] = ['uebung', 'demo', 'entwicklung', 'test'];
const FESTBETRIEB = ['', 'fest', 'produktiv'];

export function instanzArt(env: NodeJS.ProcessEnv = process.env): InstanzArt | null {
	const roh = (env.PROSIT_INSTANZ ?? '').trim().toLowerCase();
	if (FESTBETRIEB.includes(roh)) return env.PUBLIC_DEMO === 'true' ? 'demo' : null;
	return (BEKANNT as readonly string[]).includes(roh) ? (roh as InstanzArt) : 'test';
}
