<script lang="ts">
	import { betrag, t, tischName, uhrzeit } from '$lib/i18n/index.svelte';
	import type { Verlauf, VerlaufPosition } from '$lib/admin/api';
	import { dauerText, stundeKurz } from '$lib/verlaufTexte';
	import { stundenmarken, tischZeilen, zeitraum, type TischZeile } from '$lib/verlauf';
	import DiagrammTipp from './DiagrammTipp.svelte';

	/** Welcher Tisch hat wann und wie viel bestellt. `positionen` sind die des gewählten Festtags, nie leer. */
	let { verlauf, positionen }: { verlauf: Verlauf; positionen: VerlaufPosition[] } = $props();

	const RAND = { links: 48, rechts: 8 };
	const ZEILE = 26;

	let breite = $state(0);
	let gewaehlt = $state<TischZeile | null>(null);

	let zeilen = $derived(tischZeilen(positionen, verlauf.tische));
	let raeume = $derived(
		[...new Set(zeilen.map((z) => z.raum))].map((name) => {
			const tische = zeilen.filter((z) => z.raum === name);
			const wert = tische.reduce((n, z) => n + z.wert, 0);
			return { name, tische, wert, jeTisch: wert / tische.length, bestellungen: tische.reduce((n, z) => n + z.bestellungen.length, 0) };
		})
	);
	/** Raumüberschrift und Tische untereinander; bei nur einem Raum ohne Überschrift. */
	let reihen = $derived(raeume.flatMap((r) => [...(raeume.length > 1 ? [r.name] : []), ...r.tische]));
	let nachWert = $derived([...zeilen].sort((a, b) => b.wert - a.wert));

	let raum = $derived(zeitraum(positionen));
	let innen = $derived(Math.max(1, breite - RAND.links - RAND.rechts));
	const x = (zeit: number) => RAND.links + ((zeit - raum.von) / (raum.bis - raum.von)) * innen;
	let schmal = $derived(breite < 480);
	let marken = $derived(stundenmarken(raum, innen, schmal ? 28 : 56));
	let hoehe = $derived(reihen.length * ZEILE + 28);

	const kurz = (name: string) => name.replace(/^Tisch (?=\d)/, '');
	/** Links neben der Zeitleiste ist nur Platz für die Nummer, Namen ohne Nummer werden gekürzt. */
	const marke = (name: string) => kurz(name).match(/^\d+/)?.[0] ?? (name.length > 6 ? name.slice(0, 5) + '…' : name);

	function zeige(ev: PointerEvent & { currentTarget: HTMLElement }) {
		const reihe = reihen[Math.floor((ev.clientY - ev.currentTarget.getBoundingClientRect().top) / ZEILE)];
		gewaehlt = typeof reihe === 'object' ? reihe : null;
	}

	function weg(ev: PointerEvent) {
		if (ev.pointerType === 'mouse') gewaehlt = null;
	}

	let tippOben = $derived.by(() => {
		if (!gewaehlt) return 0;
		const i = reihen.findIndex((r) => typeof r === 'object' && r.index === gewaehlt?.index);
		// Unter der Zeile, in den letzten Zeilen darüber -- sonst ragt der Kasten aus dem Diagramm.
		return i > reihen.length - 6 ? Math.max(0, i * ZEILE - 112) : (i + 1) * ZEILE;
	});
</script>

{#if zeilen.length === 0}
	<p class="muted">{t('auswertung.keineTische')}</p>
{:else}
	{#if raeume.length > 1}
		<section>
			<h3>{t('auswertung.raeume')}</h3>
			<table>
				<thead>
					<tr>
						<th>{t('auswertung.raum')}</th>
						<th class="num">{t('auswertung.bestellwert')}</th>
						<th class="num">{t('auswertung.jeTisch')}</th>
						<th class="num">{t('auswertung.bestellungen')}</th>
					</tr>
				</thead>
				<tbody>
					{#each raeume as r (r.name)}
						<tr><td>{r.name}</td><td class="num">{betrag(r.wert)}</td><td class="num">{betrag(r.jeTisch)}</td><td class="num">{r.bestellungen}</td></tr>
					{/each}
				</tbody>
			</table>
		</section>
	{/if}

	<section>
		<h3>{t('auswertung.tischeZeit')}</h3>
		<p class="muted">{t('auswertung.tischeZeitHinweis')}</p>
		<!-- Zeiger-Werte sind nur Komfort: Dieselben Zahlen stehen in der Tabelle darunter. -->
		<div
			class="diagramm"
			role="img"
			aria-label={t('auswertung.tischeZeit')}
			bind:clientWidth={breite}
			onpointermove={zeige}
			onpointerdown={zeige}
			onpointerleave={weg}
		>
			<svg viewBox="0 0 {breite} {hoehe}" height={hoehe}>
				{#each marken as stunde (stunde)}
					<line class="gitter" x1={x(stunde)} x2={x(stunde)} y1="0" y2={hoehe - 24} />
					<text x={x(stunde)} y={hoehe - 6} text-anchor={stunde === raum.bis ? 'end' : 'middle'}>{schmal ? stundeKurz(stunde) : uhrzeit(stunde)}</text>
				{/each}
				{#each reihen as r, i (typeof r === 'string' ? r : r.index)}
					{#if typeof r === 'string'}
						<text class="stark" x="0" y={i * ZEILE + 18}>{r}</text>
					{:else}
						{@const von = x(r.bestellungen[0])}
						{@const bis = x(r.bestellungen.at(-1)!)}
						<text class:stark={gewaehlt?.index === r.index} x="0" y={i * ZEILE + 17}>{marke(r.name)}</text>
						<rect class="balken" class:gewaehlt={gewaehlt?.index === r.index} x={von - 6} y={i * ZEILE + 5} width={bis - von + 12} height="16" rx="4" />
						{#each r.bestellungen as b, k (k)}<circle cx={x(b)} cy={i * ZEILE + 13} r="3" />{/each}
					{/if}
				{/each}
			</svg>
			{#if gewaehlt}
				<DiagrammTipp
					anteil={x((gewaehlt.bestellungen[0] + gewaehlt.bestellungen.at(-1)!) / 2) / breite}
					oben={tippOben}
					titel={tischName(gewaehlt.name)}
					zeilen={[
						{ wert: betrag(gewaehlt.wert), name: t('auswertung.bestellwert') },
						{ wert: String(gewaehlt.bestellungen.length), name: t('auswertung.bestellungen') },
						{ wert: `${uhrzeit(gewaehlt.bestellungen[0])}–${uhrzeit(gewaehlt.bestellungen.at(-1)!)}` }
					]}
				/>
			{/if}
		</div>
		<details>
			<summary>{t('auswertung.tischeTabelle', { anzahl: zeilen.length })}</summary>
			<table>
				<thead>
					<tr>
						<th>{t('auswertung.tisch')}</th>
						<th class="num">{t('auswertung.bestellwert')}</th>
						<th class="num">{t('auswertung.bestellungen')}</th>
						<th class="num">{t('auswertung.erste')}</th>
						<th class="num">{t('auswertung.letzte')}</th>
						<th class="num">{t('auswertung.laengstePause')}</th>
					</tr>
				</thead>
				<tbody>
					{#each nachWert as z (z.index)}
						<tr>
							<td>{kurz(z.name)}</td>
							<td class="num">{betrag(z.wert)}</td>
							<td class="num">{z.bestellungen.length}</td>
							<td class="num">{uhrzeit(z.bestellungen[0])}</td>
							<td class="num">{uhrzeit(z.bestellungen.at(-1)!)}</td>
							<td class="num">{z.pause === null ? '–' : dauerText(z.pause)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</details>
	</section>
{/if}

<style>
	section {
		margin-bottom: var(--space-6);
	}

	h3 {
		margin: 0;
		font-size: 0.95rem;
	}

	.muted {
		margin: 0 0 var(--space-3);
		color: var(--color-text-muted);
		font-size: 0.85rem;
	}

	.diagramm {
		position: relative;
		touch-action: pan-y;
	}

	svg {
		display: block;
		width: 100%;
	}

	text {
		fill: var(--color-text-muted);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	text.stark {
		fill: var(--color-text);
		font-weight: 600;
	}

	.gitter {
		stroke: var(--color-border);
	}

	.balken {
		fill: var(--color-accent);
		fill-opacity: 0.35;
	}

	.balken.gewaehlt {
		fill-opacity: 0.6;
	}

	circle {
		fill: var(--color-text);
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.88rem;
	}

	th,
	td {
		padding: var(--space-2) var(--space-1);
		border-bottom: 1px solid var(--color-border);
		text-align: left;
		vertical-align: bottom;
	}

	th {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-text-muted);
		hyphens: auto;
	}

	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	details {
		margin-top: var(--space-2);
	}

	summary {
		padding: var(--space-2) 0;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-accent);
		cursor: pointer;
	}
</style>
