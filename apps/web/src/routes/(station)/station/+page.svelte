<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import ListRow from '$lib/components/ListRow.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { deviceId } from '$lib/deviceId';
	import { fetchDeviceRole, stationsPfad } from '$lib/deviceRole';
	import { SUPERVISION_STATION_ID } from '$lib/orderstate/api';

	/**
	 * Ohne Netz und ohne gespeicherten Katalog stand hier dauerhaft "Lädt…"
	 * (hands-on gemeldet, 2026-08-13: "weil das menü fehlt oder nur 'lädt...'
	 * dransteht"). Ein Ladezustand, der nie endet, ist eine Sackgasse -- er
	 * sagt nicht, was los ist, und bietet nichts an. Die App versucht es im
	 * Hintergrund ohnehin weiter (catalog.svelte.ts, Backoff), der Weg zurück
	 * zur Anmeldung muss aber sichtbar sein.
	 */

	/**
	 * Feste Zuordnung (Ebene 11, Festprofil): Hat die Verwaltung diesem Gerät
	 * eine Ausgabestelle zugewiesen, geht es beim Öffnen direkt dorthin.
	 *
	 * **Nur beim Öffnen der App** (`type === 'enter'`), nicht bei jedem
	 * Aufrufen dieser Seite -- sonst käme man über Menü → Ausgabe nie mehr an
	 * die Liste, weil der Sprung sofort wieder zurückschösse. Damit gilt
	 * dieselbe Linie wie beim Tischauswahl-Modus: Der andere Weg bleibt
	 * erreichbar.
	 */
	let sprungGeprueft = $state(false);

	afterNavigate(async (nav) => {
		if (nav.type !== 'enter' || sprungGeprueft) return;
		sprungGeprueft = true;
		const zuordnung = await fetchDeviceRole(deviceId());
		if (zuordnung?.stationId) await goto(stationsPfad(zuordnung.stationId, zuordnung.stationAnsicht), { replaceState: true });
	});
</script>

<header class="topbar">
	<AppMenuButton />
	<h1>{t('ausgabe.waehlen')}</h1>
</header>

<div class="list">
	{#if !catalog.loaded && catalog.error}
		<p class="empty">
			{t('ausgabe.ladenFehler', { fehler: catalog.error })}
		</p>
		<div class="ausweg">
			<button onclick={() => catalog.init()}>{t('allgemein.erneutVersuchen')}</button>
			<button onclick={() => goto('/')}>{t('sperre.zurueck')}</button>
		</div>
	{:else if !catalog.loaded}
		<!-- `inset` wie in der Tischliste: `.list` rückt nicht selbst ein,
		     das macht jede Zeile für sich (siehe `.empty` unten). -->
		<Loading inset />
	{:else if catalog.stations.length === 0}
		<p class="empty">{t('ausgabe.keine')}</p>
	{:else}
		{#each catalog.stations as station (station.id)}
			<ListRow title={station.name} onclick={() => goto(`/station/${station.id}`)} />
		{/each}
		<!-- Supervision (Ebene 11, hands-on gemeldet, 2026-08-08: "die
		     supervisions ansicht soll auch mit aufgenommen werden") -- alle
		     Stationen gleichzeitig, handlungsfähig wie eine echte Station,
		     für Überblick oder kurzfristiges Einspringen. -->
		<ListRow title={t('station.alleSupervision')} onclick={() => goto(`/station/${SUPERVISION_STATION_ID}`)} />
	{/if}
</div>

<style>
	.topbar {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-4);
		/* Menü-Icon sitzt hier drin (AppMenuButton) -- ohne den Zuschlag
		   liefe es auf einem iPhone unter Kerbe/Dynamic Island (hands-on
		   gemeldet, 2026-08-25, Fix betrifft den ganzen App-Rand, nicht nur
		   unten). */
		padding-top: calc(var(--space-4) + var(--safe-top));
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.list {
		border-top: 1px solid var(--color-border);
	}

	.empty {
		padding: var(--space-4);
		color: var(--color-text-muted);
	}

	.ausweg {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		padding: 0 var(--space-4) var(--space-4);
	}

	.ausweg button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
</style>
