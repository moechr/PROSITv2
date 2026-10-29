<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import { page } from '$app/stores';
	import { catalog } from '$lib/catalog.svelte';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import AnsichtSperre from '$lib/components/AnsichtSperre.svelte';
	import ZertifikatHinweis from '$lib/components/ZertifikatHinweis.svelte';

	let { children } = $props();

	// Vereinheitlicht mit (bedienung)/(station)/(kasse): dasselbe Menü-Icon
	// (AppMenuButton.svelte) öffnet überall dasselbe SettingsSheet
	// (Ansichtswechsel, Einstellungen, Abmelden). Sitzt seit 2026-08-25
	// direkt in dieser Topbar, nicht mehr fest schwebend (hands-on
	// gewünscht: "das hamburgermenü kann eigentlich immer in die topbar -
	// nicht nur in der bestellansicht").

	// Reihenfolge nach Häufigkeit während des Fests: Speisekarte (Bestand
	// live nachjustieren) zuerst, "einmalig vor dem Fest eingerichtet und
	// selten wieder angefasst" (Personal/Räume/Stationen/Drucker/Bon-Layout/
	// Event) danach (hands-on gemeldet, 2026-08-07/08: "orientiere dich an
	// vielen Settings aus vergleichbaren Systemen. Ich möchte auch
	// alles Mögliche konfigurieren können").
	//
	// Zusätzlich in thematische Gruppen gefasst (hands-on gewünscht,
	// 2026-08-24: "thematisch gehören die Speisekarte und Zuordnung
	// zusammen. Ebenso Stationen, Drucker und Bon-Layout"). Bewusst NUR
	// visuelles Clustering, keine zweistufige Navigation mit
	// ein-/ausblendendem Untermenü: jeder einzelne Tab bleibt als eigenes,
	// jederzeit erreichbares `<a>` mit unverändertem Label/href bestehen --
	// mehrere e2e-Specs klicken genau diese Labels direkt an
	// (`getByRole('link', { name: 'Drucker' })` u. a.), ohne die
	// zugehörige Gruppe vorher zu "öffnen". Ein Untermenü, das "Drucker"
	// erst nach Klick auf "Stationen" zeigt, hätte diese Tests brechen
	// lassen. "Drucker" bleibt dabei unter `/verwaltung` (Startseite) --
	// reine Nav-Optik, keine Routenänderung.
	const ALLE_TAB_GRUPPEN: { href: string; label: TextSchluessel }[][] = [
		[
			{ href: '/verwaltung/speisekarte', label: 'verwaltung.reiter.speisekarte' },
			{ href: '/verwaltung/zuordnung', label: 'verwaltung.reiter.zuordnung' }
		],
		[{ href: '/verwaltung/personal', label: 'verwaltung.reiter.personal' }],
		[{ href: '/verwaltung/raeume', label: 'verwaltung.reiter.raeume' }],
		[
			{ href: '/verwaltung/stationen', label: 'verwaltung.reiter.stationen' },
			{ href: '/verwaltung', label: 'verwaltung.reiter.drucker' },
			{ href: '/verwaltung/bon', label: 'verwaltung.reiter.bon' }
		],
		[{ href: '/verwaltung/event', label: 'verwaltung.reiter.event' }],
		[{ href: '/verwaltung/auswertung', label: 'verwaltung.reiter.auswertung' }],
		[{ href: '/verwaltung/geraete', label: 'verwaltung.reiter.geraete' }],
		[{ href: '/verwaltung/sicherung', label: 'verwaltung.reiter.sicherung' }]
	];

	/**
	 * Öffentliche Vorführung (Ebene 12, hands-on abgestimmt 2026-08-31,
	 * tabweise durchgegangen): Personal, Geräte und Sicherung komplett raus
	 * (Rechteänderung, Besucher-Metadaten, DB-Wiederherstellung/-Backup/
	 * -Logs), Drucker aus der Stationen-Gruppe raus (SSRF-Risiko über frei
	 * editierbaren Host/Port, "drucker auf jeden fall sperren"). Speisekarte,
	 * Zuordnung, Räume & Tische, Stationen, Bon-Layout, Event und Auswertung
	 * bleiben -- genau die Reiter, die weder Zugriffsrechte verschieben noch
	 * eine Verbindung nach außen öffnen. Der eigentliche Schutz sitzt
	 * serverseitig (`GESPERRT_IM_OEFFENTLICHEN_DEMO` in auth/requireAuth.ts);
	 * das Ausblenden hier verhindert nur, dass ein Besucher auf einen Reiter
	 * tippt, der ohnehin nur eine 403-Meldung zeigen würde.
	 */
	const GESPERRTE_HREFS_IM_OEFFENTLICHEN_DEMO = new Set([
		'/verwaltung/personal',
		'/verwaltung', // Drucker
		'/verwaltung/geraete',
		'/verwaltung/sicherung'
	]);

	let tabGroups = $derived(
		catalog.eventSettings.publicDemoEnabled
			? ALLE_TAB_GRUPPEN.map((group) => group.filter((tab) => !GESPERRTE_HREFS_IM_OEFFENTLICHEN_DEMO.has(tab.href))).filter(
					(group) => group.length > 0
				)
			: ALLE_TAB_GRUPPEN
	);
</script>

<AnsichtSperre view="verwaltung" titel={t('ansicht.verwaltung')}>
	<div class="shell">
		<header class="topbar">
			<AppMenuButton />
			<h1>{t('ansicht.verwaltung')}</h1>
		</header>

		<ZertifikatHinweis />

		<nav class="tabs">
			{#each tabGroups as group, i (i)}
				<div class="tab-group" class:clustered={group.length > 1}>
					{#each group as tab (tab.href)}
						<a href={tab.href} class:active={$page.url.pathname === tab.href}>{t(tab.label)}</a>
					{/each}
				</div>
			{/each}
		</nav>

		<div class="content">
			{@render children()}
		</div>
	</div>
</AnsichtSperre>

<style>
	.shell {
		min-height: 100vh;
	}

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

	/* overflow-x statt Umbruch (hands-on gemeldet, 2026-08-07/08): mit
	   inzwischen deutlich mehr als den ursprünglichen zwei Reitern passen
	   nicht mehr alle nebeneinander auf schmale Bildschirme -- lieber
	   horizontal scrollbar als umbrechend/gequetscht. */
	.tabs {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: 0 var(--space-4);
		border-bottom: 1px solid var(--color-border);
		overflow-x: auto;
	}

	.tab-group {
		display: flex;
		flex-shrink: 0;
	}

	/* Gemeinsamer Pill-Hintergrund für zusammengehörige Reiter (Speisekarte+
	   Zuordnung; Stationen+Drucker+Bon-Layout) -- macht die thematische
	   Zusammengehörigkeit auf einen Blick sichtbar, ohne Labels/hrefs oder
	   die Erreichbarkeit einzelner Tabs zu verändern (siehe Begründung bei
	   tabGroups oben). Einzelne Tabs bleiben optisch unverändert. */
	.tab-group.clustered {
		gap: 2px;
		padding: 2px;
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		border-radius: 999px;
		margin: var(--space-2) 0;
	}

	.tabs a {
		flex-shrink: 0;
		padding: var(--space-3) var(--space-4);
		text-decoration: none;
		font-weight: 600;
		color: var(--color-text-muted);
		white-space: nowrap;
		border-bottom: 3px solid transparent;
	}

	.tab-group.clustered a {
		padding: var(--space-2) var(--space-3);
		border-radius: 999px;
		border-bottom: none;
	}

	.tabs a.active {
		color: var(--color-accent);
		border-bottom-color: var(--color-accent);
	}

	.tab-group.clustered a.active {
		color: var(--color-accent-contrast);
		background: var(--color-accent);
	}

	/* Deutlich breiter als zuvor (40rem) -- auf Desktop-Bildschirmen blieb
	   der Großteil der Fläche ungenutzt (hands-on gemeldet, 2026-08-24: "die
	   texte nutzen nur einen teil der bildschirmbreite... sollte aber für
	   desktop umgebungen optimiert sein"). `margin-inline: auto` zentriert
	   statt bei sehr breiten Fenstern einseitig auszufransen; `width: 100%`
	   sorgt dafür, dass es auf schmalen/Tablet-Bildschirmen weiterhin die
	   volle verfügbare Breite nutzt (responsiv, siehe Begründung oben).
	   Keine der Unterseiten setzt selbst eine eigene Breitenbegrenzung --
	   ihre bestehenden flex-wrap-Zeilenlisten reflowen dadurch automatisch
	   breiter statt umzubrechen. */
	.content {
		padding: var(--space-4);
		max-width: 76rem;
		width: 100%;
		margin-inline: auto;
	}
</style>
