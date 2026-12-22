<script lang="ts">
	import { browser } from '$app/environment';
	import { apiBase } from '$lib/api';
	import { fetchWithTimeout } from '$lib/fetchWithTimeout';
	import { t, uhrzeit } from '$lib/i18n/index.svelte';
	import { gesamtStufe, punkteAus, type Punkt, type ServerZustand, type Stufe } from '$lib/serverZustand';

	/**
	 * Server-Ampel in der Kopfzeile der Verwaltung (Merkliste "Server-Infos",
	 * Stufe 1, entschieden 2026-12-16): ein Punkt, der grün, gelb oder rot ist,
	 * und auf Tippen die Liste dahinter. Bewusst in der Kopfzeile statt auf
	 * einer eigenen Seite, die am Fest niemand öffnet.
	 */
	const TAKT_MS = 30_000;
	const LINKS: Partial<Record<Punkt['bereich'], string>> = {
		sicherung: '/verwaltung/sicherung',
		geraete: '/verwaltung/geraete'
	};

	let zustand = $state<ServerZustand | null>(null);
	let fehler = $state(false);
	let offen = $state(false);
	let wurzel: HTMLDivElement | undefined = $state();

	let punkte = $derived(zustand ? punkteAus(zustand) : []);
	let stufe = $derived<Stufe | 'grau'>(zustand ? gesamtStufe(punkte) : 'grau');

	async function abfragen() {
		try {
			const res = await fetchWithTimeout(`${apiBase}/server-zustand`, {}, 8000);
			if (!res.ok) throw new Error(String(res.status));
			zustand = (await res.json()) as ServerZustand;
			fehler = false;
		} catch {
			fehler = true;
		}
	}

	$effect(() => {
		if (!browser) return;
		void abfragen();
		const timer = setInterval(() => void abfragen(), TAKT_MS);
		return () => clearInterval(timer);
	});

	function text(p: Punkt): string {
		const werte = { ...p.werte, ...(typeof p.werte.am === 'number' ? { am: uhrzeit(p.werte.am) } : {}) };
		// Schlüssel und Werte kommen paarweise aus punkteAus() -- die Typen der
		// einzelnen Texte lassen sich über die Union nicht mehr nachweisen.
		return (t as (k: string, w?: unknown) => string)(p.schluessel, werte);
	}

	function draussen(e: MouseEvent) {
		if (offen && wurzel && !wurzel.contains(e.target as Node)) offen = false;
	}
</script>

<svelte:window onclick={draussen} onkeydown={(e) => e.key === 'Escape' && (offen = false)} />

<div class="ampel" bind:this={wurzel}>
	<button
		class="knopf"
		aria-expanded={offen}
		aria-controls="server-ampel-liste"
		onclick={() => (offen = !offen)}
		data-stufe={stufe}
	>
		<span class="punkt" aria-hidden="true"></span>
		{t('ampel.knopf')}
		<span class="sr-only">: {stufe === 'grau' ? t('ampel.nichtErreichbar') : t(`ampel.gesamt.${stufe}`)}</span>
	</button>

	{#if offen}
		<div class="liste" id="server-ampel-liste" role="region" aria-label={t('ampel.titel')}>
			<h2>{t('ampel.titel')}</h2>
			{#if zustand?.knoten}
				<p class="klein">{t('ampel.knoten', { name: zustand.knoten })}</p>
			{/if}
			{#if fehler}
				<p class="hinweis">{t('ampel.nichtErreichbar')}</p>
			{/if}
			<ul>
				{#each punkte as p (p.bereich)}
					<li data-stufe={p.stufe}>
						<span class="punkt" aria-hidden="true"></span>
						{#if LINKS[p.bereich]}
							<a href={LINKS[p.bereich]} onclick={() => (offen = false)}>{text(p)}</a>
						{:else}
							<span>{text(p)}</span>
						{/if}
					</li>
				{/each}
			</ul>
			{#if zustand}
				<p class="klein">{t('ampel.stand', { zeit: uhrzeit(zustand.jetzt, true) })}</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	.ampel {
		position: relative;
		margin-left: auto;
	}

	.knopf {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: 999px;
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.punkt {
		flex-shrink: 0;
		width: 0.8rem;
		height: 0.8rem;
		border-radius: 50%;
		background: var(--color-text-muted);
	}

	[data-stufe='ok'] > .punkt {
		background: var(--color-ok);
	}

	[data-stufe='warn'] > .punkt {
		background: var(--color-warn);
	}

	[data-stufe='crit'] > .punkt {
		background: var(--color-crit);
	}

	.knopf[data-stufe='warn'] {
		border-color: var(--color-warn);
	}

	.knopf[data-stufe='crit'] {
		border: 2px solid var(--color-crit);
		background: var(--color-crit-bg);
		color: var(--color-crit);
	}

	.liste {
		position: absolute;
		top: calc(100% + var(--space-2));
		right: 0;
		z-index: 50;
		width: min(24rem, calc(100vw - 2 * var(--space-4)));
		padding: var(--space-3) var(--space-4);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
		box-shadow: 0 10px 28px rgb(0 0 0 / 18%);
	}

	h2 {
		margin: 0 0 var(--space-1);
		font-size: 1rem;
	}

	ul {
		list-style: none;
		margin: var(--space-2) 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	li {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		font-size: 0.9rem;
		line-height: 1.35;
	}

	li .punkt {
		transform: translateY(0.1rem);
	}

	li a {
		color: inherit;
		text-underline-offset: 0.15em;
	}

	li[data-stufe='crit'] {
		color: var(--color-crit);
		font-weight: 600;
	}

	.klein {
		margin: 0;
		font-size: 0.78rem;
		color: var(--color-text-muted);
	}

	.hinweis {
		margin: 0;
		color: var(--color-crit);
		font-size: 0.85rem;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
