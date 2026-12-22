<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import { page } from '$app/stores';
	import { catalog } from '$lib/catalog.svelte';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import AnsichtSperre from '$lib/components/AnsichtSperre.svelte';
	import ZertifikatHinweis from '$lib/components/ZertifikatHinweis.svelte';
	import ServerAmpel from '$lib/components/admin/ServerAmpel.svelte';
	import { hilfeSpalte } from '$lib/hilfe.svelte';

	let { children } = $props();

	// Vereinheitlicht mit (bedienung)/(station)/(kasse): dasselbe Menü-Icon
	// (AppMenuButton.svelte) öffnet überall dasselbe SettingsSheet
	// (Ansichtswechsel, Einstellungen, Abmelden). Sitzt seit 2026-08-25
	// direkt in dieser Topbar, nicht mehr fest schwebend (hands-on
	// gewünscht: "das hamburgermenü kann eigentlich immer in die topbar -
	// nicht nur in der bestellansicht").

	// Drei Gruppen nach Aufgabe statt einer Reiterleiste mit elf Reitern
	// (docs/konzept-verwaltung-mobil.md, Ansatz 1): was man am Fest braucht,
	// was man vorher einrichtet, und das System. Am Desktop als Seitenleiste,
	// auf dem Handy als Kachel-Übersicht. Labels und hrefs bleiben wie
	// bisher -- mehrere e2e-Specs klicken genau diese Links an
	// (`getByRole('link', { name: 'Drucker' })` u. a.). "Drucker" bleibt
	// unter `/verwaltung` (Startseite nach dem Anmelden).
	interface Bereich {
		href: string;
		label: TextSchluessel;
		hinweis: TextSchluessel;
	}
	const ALLE_GRUPPEN: { label: TextSchluessel; bereiche: Bereich[] }[] = [
		{
			label: 'verwaltung.gruppe.betrieb',
			bereiche: [
				{ href: '/verwaltung/speisekarte', label: 'verwaltung.reiter.speisekarte', hinweis: 'verwaltung.kachel.speisekarte' },
				{ href: '/verwaltung/auswertung', label: 'verwaltung.reiter.auswertung', hinweis: 'verwaltung.kachel.auswertung' },
				{ href: '/verwaltung/geraete', label: 'verwaltung.reiter.geraete', hinweis: 'verwaltung.kachel.geraete' },
				{ href: '/verwaltung', label: 'verwaltung.reiter.drucker', hinweis: 'verwaltung.kachel.drucker' }
			]
		},
		{
			label: 'verwaltung.gruppe.einrichtung',
			bereiche: [
				{ href: '/verwaltung/zuordnung', label: 'verwaltung.reiter.zuordnung', hinweis: 'verwaltung.kachel.zuordnung' },
				{ href: '/verwaltung/stationen', label: 'verwaltung.reiter.stationen', hinweis: 'verwaltung.kachel.stationen' },
				{ href: '/verwaltung/bon', label: 'verwaltung.reiter.bon', hinweis: 'verwaltung.kachel.bon' },
				{ href: '/verwaltung/raeume', label: 'verwaltung.reiter.raeume', hinweis: 'verwaltung.kachel.raeume' },
				{ href: '/verwaltung/personal', label: 'verwaltung.reiter.personal', hinweis: 'verwaltung.kachel.personal' },
				{ href: '/verwaltung/event', label: 'verwaltung.reiter.event', hinweis: 'verwaltung.kachel.event' }
			]
		},
		{
			label: 'verwaltung.gruppe.system',
			bereiche: [{ href: '/verwaltung/sicherung', label: 'verwaltung.reiter.sicherung', hinweis: 'verwaltung.kachel.sicherung' }]
		}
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

	let gruppen = $derived(
		catalog.eventSettings.publicDemoEnabled
			? ALLE_GRUPPEN.map((g) => ({ ...g, bereiche: g.bereiche.filter((b) => !GESPERRTE_HREFS_IM_OEFFENTLICHEN_DEMO.has(b.href)) })).filter(
					(g) => g.bereiche.length > 0
				)
			: ALLE_GRUPPEN
	);

	/**
	 * Nur auf dem Handy: Kachel-Übersicht statt Seiteninhalt. Gleich nach dem
	 * Anmelden landet man auf `/verwaltung` -- dort zuerst die Übersicht
	 * zeigen, sonst stünde man ungefragt in den Druckereinstellungen.
	 */
	let uebersicht = $state(false);
	$effect(() => {
		if (window.matchMedia('(max-width: 767px)').matches && window.location.pathname === '/verwaltung') uebersicht = true;
	});

	function oeffne() {
		uebersicht = false;
		window.scrollTo({ top: 0 });
	}
</script>

<AnsichtSperre view="verwaltung" titel={t('ansicht.verwaltung')}>
	<div class="shell">
		<header class="topbar">
			<AppMenuButton />
			<h1>{t('ansicht.verwaltung')}</h1>
			<ServerAmpel />
		</header>

		<ZertifikatHinweis />

		<div class="body" class:mit-hilfe={hilfeSpalte.eintraege.length > 0}>
			<nav class="bereiche" class:offen={uebersicht} aria-label={t('verwaltung.bereiche')}>
				{#each gruppen as g (g.label)}
					<section class="gruppe">
						<h2>{t(g.label)}</h2>
						<ul>
							{#each g.bereiche as b (b.href)}
								<li>
									<a
										href={b.href}
										class:active={$page.url.pathname === b.href}
										aria-current={$page.url.pathname === b.href ? 'page' : undefined}
										onclick={oeffne}
									>
										<span class="label">{t(b.label)}</span>
										<span class="kachel-hinweis">{t(b.hinweis)}</span>
									</a>
								</li>
							{/each}
						</ul>
					</section>
				{/each}
			</nav>

			<div class="content" class:verdeckt={uebersicht}>
				<button class="alle" onclick={() => ((uebersicht = true), window.scrollTo({ top: 0 }))}>‹ {t('verwaltung.alleBereiche')}</button>
				{@render children()}
			</div>

			<!-- Erklärtext der Seite, ab 1280 px rechts daneben (Seitenkopf.svelte). -->
			{#if hilfeSpalte.eintraege.length > 0}
				<aside class="hilfe-spalte" aria-label={t('hilfe.titel')}>
					<h2>
						<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
							<circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.5" />
							<path d="M8 7v4M8 4.6v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
						</svg>
						{t('hilfe.titel')}
					</h2>
					{#each hilfeSpalte.eintraege as eintrag (eintrag)}
						{#if eintrag.titel}<h3>{eintrag.titel}</h3>{/if}
						{#if eintrag.text}<p>{eintrag.text}</p>{/if}
						{@render eintrag.inhalt?.()}
					{/each}
				</aside>
			{/if}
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

	.body {
		max-width: 92rem;
		margin-inline: auto;
	}

	.gruppe h2 {
		margin: 0 0 var(--space-2);
		font-size: 0.75rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--color-text-muted);
	}

	.gruppe ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.bereiche a {
		display: flex;
		flex-direction: column;
		text-decoration: none;
		color: var(--color-text);
	}

	.label {
		font-weight: 600;
	}

	/* Handy: entweder die Kacheln oder die Seite, oben ein Weg zurück. */
	@media (max-width: 767px) {
		.bereiche {
			display: none;
			padding: var(--space-4);
		}

		.bereiche.offen {
			display: flex;
			flex-direction: column;
			gap: var(--space-5);
		}

		.content.verdeckt {
			display: none;
		}

		/* Alle Kacheln gleich groß, über alle Gruppen hinweg: feste Höhe statt
		   "so hoch wie der Hinweis", der je nach Text ein- oder zweizeilig ist. */
		.gruppe ul {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			/* Mindesthöhe für alle gleich; nur auf sehr schmalen Handys darf eine
			   Reihe wachsen, statt dass Text über den Rand läuft. */
			grid-auto-rows: minmax(6.5rem, auto);
			gap: var(--space-2);
		}

		.gruppe li {
			display: flex;
		}

		.bereiche a {
			flex: 1;
			gap: 0.2em;
			hyphens: auto;
			padding: var(--space-3);
			border: 1px solid var(--color-border);
			border-radius: var(--radius);
			background: var(--color-surface);
		}

		.kachel-hinweis {
			font-size: 0.8rem;
			color: var(--color-text-muted);
		}

		.alle {
			min-height: var(--tap-min);
			margin: calc(-1 * var(--space-2)) 0 var(--space-2);
			padding: 0;
			border: none;
			background: none;
			color: var(--color-accent);
			font: inherit;
			font-weight: 600;
			cursor: pointer;
		}
	}

	/* Tablet und Desktop: Seitenleiste links, Inhalt rechts. */
	@media (min-width: 768px) {
		.body {
			display: grid;
			grid-template-columns: 13rem minmax(0, 1fr);
			align-items: start;
			padding-left: var(--space-4);
		}

		.bereiche {
			position: sticky;
			top: 0;
			display: flex;
			flex-direction: column;
			gap: var(--space-5);
			padding: var(--space-4) var(--space-3) var(--space-4) 0;
			border-right: 1px solid var(--color-border);
			max-height: 100vh;
			overflow-y: auto;
		}

		.bereiche a {
			justify-content: center;
			min-height: 2.5rem;
			padding: 0 var(--space-3);
			border-radius: var(--radius-sm);
			color: var(--color-text-muted);
		}

		.bereiche a:hover {
			background: var(--color-surface);
			color: var(--color-text);
		}

		.bereiche a.active {
			background: var(--color-accent);
			color: var(--color-accent-contrast);
		}

		.kachel-hinweis,
		.alle {
			display: none;
		}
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
	.hilfe-spalte {
		display: none;
	}

	@media (min-width: 1280px) {
		.body.mit-hilfe {
			grid-template-columns: 13rem minmax(0, 1fr) 17rem;
		}

		.hilfe-spalte {
			position: sticky;
			top: 0;
			display: block;
			padding: var(--space-4) var(--space-4) var(--space-4) var(--space-4);
			border-left: 1px solid var(--color-border);
			/* Lange Texte für sich scrollen, sonst wäre ihr Ende nur am
			   Seitenende zu erreichen. */
			max-height: 100vh;
			overflow-y: auto;
			font-size: 0.85rem;
			line-height: 1.5;
			color: var(--color-text-muted);
		}

		.hilfe-spalte h2 {
			display: flex;
			align-items: center;
			gap: var(--space-2);
			margin: 0 0 var(--space-3);
			font-size: 0.75rem;
			font-weight: 700;
			text-transform: uppercase;
			letter-spacing: 0.05em;
		}

		.hilfe-spalte h3 {
			margin: var(--space-4) 0 var(--space-1);
			font-size: 0.85rem;
			font-weight: 700;
			color: var(--color-text);
		}

		.hilfe-spalte :global(p) {
			margin: 0 0 var(--space-3);
		}
	}

	.content {
		padding: var(--space-4);
		min-width: 0;
		width: 100%;
	}
</style>
