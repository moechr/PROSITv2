<script lang="ts">
	import { browser } from '$app/environment';
	import { t } from '$lib/i18n/index.svelte';
	import { instanz, INSTANZ_NAME } from '$lib/instanz.svelte';

	/**
	 * Unübersehbare Markierung jeder Instanz, die nicht der Festbetrieb ist
	 * (Feedback Weihnachtsfeier 2026-12-19, siehe instanz.svelte.ts).
	 *
	 * Drei Teile, weil jeder für sich eine Lücke hätte:
	 * - Der Streifen oben trägt den Text -- aber er scrollt mit weg.
	 * - Der Rahmen um den ganzen Bildschirm bleibt immer stehen, auch in der
	 *   Kiosk-Ansicht, auf dem Zahlenfeld und in jedem Dialog. Er liegt über
	 *   allem, fängt aber keinen Tipp ab.
	 * - Der Fenstertitel (und die Farbe der Statusleiste) unterscheidet die
	 *   Übungs-App auch im App-Umschalter des Handys von der echten.
	 *
	 * Festbetrieb (`art === null`): nichts davon, nicht einmal ein leeres
	 * Element.
	 */
	let art = $derived(instanz.art);
	let name = $derived(art ? t(INSTANZ_NAME[art]) : '');

	const MARKIERUNG_FARBE = '#e0a100';

	$effect(() => {
		if (!browser || !art) return;
		const praefix = `${name} · `;
		const markieren = () => {
			if (!document.title.startsWith(praefix)) document.title = praefix + (document.title || 'PROSIT');
		};
		markieren();
		// Die Seiten setzen ihren Titel selbst (<svelte:head>) -- nachziehen,
		// sobald sich einer ändert.
		const beobachter = new MutationObserver(markieren);
		beobachter.observe(document.head, { subtree: true, childList: true, characterData: true });

		const themaMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
		const themaVorher = themaMeta?.content;
		if (themaMeta) themaMeta.content = MARKIERUNG_FARBE;

		return () => {
			beobachter.disconnect();
			if (document.title.startsWith(praefix)) document.title = document.title.slice(praefix.length);
			if (themaMeta && themaVorher) themaMeta.content = themaVorher;
		};
	});
</script>

{#if art}
	<div class="instanz-streifen" role="alert" data-testid="instanz-markierung" data-instanz={art}>
		<strong>{name}</strong> – {t('instanz.hinweis')}
	</div>
	<div class="instanz-rahmen" aria-hidden="true"></div>
{/if}

<style>
	/* Warnband-Optik (gelb/schwarz schräg gestreift): nichts sonst in der App
	   sieht so aus, auch keine der Warnfarben (warn/crit), mit denen es sonst
	   verwechselt würde. */
	.instanz-streifen {
		position: relative;
		z-index: 1000;
		padding: var(--space-2) var(--space-3);
		padding-top: calc(var(--space-2) + env(safe-area-inset-top, 0px));
		text-align: center;
		font-weight: 700;
		font-size: 1rem;
		line-height: 1.3;
		color: #000;
		background: repeating-linear-gradient(-45deg, #f5b700 0 18px, #ffd54a 18px 36px);
		border-bottom: 4px solid #000;
	}

	.instanz-streifen strong {
		display: inline-block;
		padding: 0 0.4em;
		background: #000;
		color: #ffd54a;
		letter-spacing: 0.08em;
	}

	.instanz-rahmen {
		position: fixed;
		inset: 0;
		z-index: 2147483000;
		pointer-events: none;
		border: 6px solid transparent;
		border-image: repeating-linear-gradient(-45deg, #000 0 12px, #f5b700 12px 24px) 6;
	}
</style>
