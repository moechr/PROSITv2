<script lang="ts">
	import { page } from '$app/stores';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import AnsichtSperre from '$lib/components/AnsichtSperre.svelte';

	let { children } = $props();

	// Vereinheitlicht mit (bedienung)/(station)/(kasse): dasselbe Menü-Icon
	// (AppMenuButton.svelte) öffnet überall dasselbe SettingsSheet
	// (Ansichtswechsel, Einstellungen, Abmelden) -- jetzt fest oben links,
	// nicht mehr hier im Kopfbereich verankert (hands-on gemeldet,
	// 2026-08-24: "das hamburger menü springt in den einzelnen ansichten").

	// Reihenfolge nach Häufigkeit während des Fests: Speisekarte (Bestand
	// live nachjustieren) zuerst, "einmalig vor dem Fest eingerichtet und
	// selten wieder angefasst" (Personal/Räume/Stationen/Drucker/Bon-Layout/
	// Event) danach (hands-on gemeldet, 2026-08-07/08: "orientiere dich an
	// vielen Settings aus dem OrderSprinter und dem Bassist. Ich möchte auch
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
	const tabGroups = [
		[
			{ href: '/verwaltung/speisekarte', label: 'Speisekarte' },
			{ href: '/verwaltung/zuordnung', label: 'Zuordnung' }
		],
		[{ href: '/verwaltung/personal', label: 'Personal' }],
		[{ href: '/verwaltung/raeume', label: 'Räume & Tische' }],
		[
			{ href: '/verwaltung/stationen', label: 'Stationen' },
			{ href: '/verwaltung', label: 'Drucker' },
			{ href: '/verwaltung/bon', label: 'Bon-Layout' }
		],
		[{ href: '/verwaltung/event', label: 'Event' }],
		[{ href: '/verwaltung/auswertung', label: 'Auswertung' }],
		[{ href: '/verwaltung/geraete', label: 'Geräte' }],
		[{ href: '/verwaltung/sicherung', label: 'Sicherung' }]
	];
</script>

<AppMenuButton />

<AnsichtSperre view="verwaltung" titel="Verwaltung">
	<div class="shell">
		<header class="topbar">
			<h1>Verwaltung</h1>
		</header>

		<nav class="tabs">
			{#each tabGroups as group, i (i)}
				<div class="tab-group" class:clustered={group.length > 1}>
					{#each group as tab (tab.href)}
						<a href={tab.href} class:active={$page.url.pathname === tab.href}>{tab.label}</a>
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
		/* Reserviert Platz für das fest positionierte Menü-Icon oben links
		   (AppMenuButton.svelte) -- vorher stand hier stattdessen "Verwaltung"
		   direkt unter dem Icon. */
		padding-top: var(--chrome-height);
	}

	.topbar {
		padding: var(--space-4);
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
