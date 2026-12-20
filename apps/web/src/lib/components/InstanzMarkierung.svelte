<script lang="ts">
	import { browser } from '$app/environment';
	import { t } from '$lib/i18n/index.svelte';
	import { instanz, INSTANZ_NAME } from '$lib/instanz.svelte';

	/**
	 * Unübersehbare Markierung jeder Instanz, die nicht der Festbetrieb ist
	 * (Feedback Weihnachtsfeier 2026-12-19, siehe instanz.svelte.ts).
	 *
	 * Drei Teile, keiner verschiebt die Höhe der Ansicht (ausdrücklich
	 * gewünscht -- ein eigener Streifen oben im Seitenfluss war der erste
	 * Entwurf und schob alles nach unten):
	 * - Die Kopfzeile jeder Ansicht (`header.topbar`) bekommt Warnband-Optik
	 *   und eine Plakette "ÜBUNG – Bestellungen gehen nicht an die Küche"
	 *   (global in tokens.css, gesteuert über `data-instanz` am <html>).
	 * - Der Rahmen um den ganzen Bildschirm bleibt immer stehen, auch auf der
	 *   Anmeldeseite, in der Kiosk-Ansicht und in jedem Dialog. Er liegt über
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
		const wurzel = document.documentElement;
		wurzel.dataset.instanz = art;
		// Als CSS-String für die Plakette an der Kopfzeile (tokens.css).
		wurzel.style.setProperty('--instanz-text', JSON.stringify(`${name} – ${t('instanz.hinweis')}`));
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
		{name} – {t('instanz.hinweis')}
	</p>
	<div class="instanz-rahmen" aria-hidden="true">
		<!-- Auf Seiten ohne Kopfzeile (Anmeldung) steht der Text unten am Rahmen. -->
		<span class="rahmen-plakette">{name} – {t('instanz.hinweis')}</span>
	</div>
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

	.instanz-rahmen {
		position: fixed;
		inset: 0;
		z-index: 2147483000;
		pointer-events: none;
		border: 6px solid transparent;
		border-image: repeating-linear-gradient(-45deg, #000 0 12px, #f5b700 12px 24px) 6;
	}

	/* Unten mittig auf dem Rahmen, nur dort, wo keine Kopfzeile die Plakette
	   schon trägt. Liegt über dem Inhalt, verschiebt aber nichts. */
	.rahmen-plakette {
		position: absolute;
		left: 50%;
		bottom: -6px;
		transform: translateX(-50%);
		white-space: nowrap;
		padding: 2px 10px;
		border-radius: 999px 999px 0 0;
		background: #000;
		color: #ffd54a;
		font-size: 0.75rem;
		font-weight: 700;
		letter-spacing: 0.04em;
	}

	:global(body:has(header.topbar)) .rahmen-plakette {
		display: none;
	}
</style>
