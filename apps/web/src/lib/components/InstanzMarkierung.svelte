<script lang="ts">
	import { browser } from '$app/environment';
	import { t } from '$lib/i18n/index.svelte';
	import { instanz } from '$lib/instanz.svelte';

	/**
	 * Markierung jeder Instanz, die nicht der Festbetrieb ist
	 * (Feedback Weihnachtsfeier 2026-12-19, siehe instanz.svelte.ts).
	 *
	 * Drei Teile, keiner verschiebt die Höhe der Ansicht (ausdrücklich
	 * gewünscht -- ein eigener Streifen oben im Seitenfluss war der erste
	 * Entwurf und schob alles nach unten):
	 * - Die Kopfzeile jeder Ansicht (`header.topbar`) ist apricot getönt und
	 *   trägt die Plakette "Kein Produktivsystem" (global in tokens.css,
	 *   gesteuert über `data-instanz` am <html>).
	 * - Ansichten ohne Kopfzeile (Anmeldung) zeigen dieselbe Plakette unten
	 *   am Bildschirmrand. Sie fängt keinen Tipp ab.
	 * - Der Fenstertitel (und die Farbe der Statusleiste) unterscheidet die
	 *   Übungs-App auch im App-Umschalter des Handys von der echten.
	 *
	 * Welche Art es ist (Übung, Demo, Test), steht bewusst nicht mehr da: Für
	 * die Bedienung zählt nur, dass es nicht die echte ist.
	 *
	 * Festbetrieb (`art === null`): nichts davon, nicht einmal ein leeres
	 * Element.
	 */
	let art = $derived(instanz.art);

	const MARKIERUNG_FARBE = '#993c1d';

	$effect(() => {
		if (!browser || !art) return;
		const wurzel = document.documentElement;
		wurzel.dataset.instanz = art;
		// Als CSS-String für die Plakette an der Kopfzeile (tokens.css).
		wurzel.style.setProperty('--instanz-text', JSON.stringify(t('instanz.hinweis')));
		const praefix = `${t('instanz.hinweis')} · `;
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
			delete wurzel.dataset.instanz;
			wurzel.style.removeProperty('--instanz-text');
			beobachter.disconnect();
			if (document.title.startsWith(praefix)) document.title = document.title.slice(praefix.length);
			if (themaMeta && themaVorher) themaMeta.content = themaVorher;
		};
	});
</script>

{#if art}
	<!-- Für Screenreader und Tests; sichtbar ist der Text an der Kopfzeile. -->
	<p class="nur-vorlesen" role="alert" data-testid="instanz-markierung" data-instanz={art}>
		{t('instanz.hinweis')}
	</p>
	<!-- Auf Seiten ohne Kopfzeile (Anmeldung) steht der Text unten am Rand. -->
	<span class="rand-plakette" aria-hidden="true">{t('instanz.hinweis')}</span>
{/if}

<style>
	.nur-vorlesen {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	/* Nur dort, wo keine Kopfzeile die Plakette schon trägt. Liegt über dem
	   Inhalt, verschiebt aber nichts. */
	.rand-plakette {
		position: fixed;
		left: 50%;
		bottom: 0;
		z-index: 2147483000;
		transform: translateX(-50%);
		pointer-events: none;
		white-space: nowrap;
		padding: 3px 14px calc(3px + env(safe-area-inset-bottom));
		border-radius: 10px 10px 0 0;
		background: var(--instanz-plakette);
		color: var(--instanz-schrift);
		font-size: 0.75rem;
		font-weight: 700;
		letter-spacing: 0.02em;
	}

	:global(body:has(header.topbar)) .rand-plakette {
		display: none;
	}
</style>
