<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import SoldOutAlert from '$lib/components/SoldOutAlert.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import {
		frischStorniert,
		offeneRueckerstattungen,
		offeneZubereitung,
		unbezahlteZeilen,
		waiterHistory
	} from '$lib/waiterHistory.svelte';
	import { initWakeLock } from '$lib/wakeLock';

	let { children } = $props();

	// connectionStatus.init() läuft inzwischen im Root-Layout (Ebene 1: auch
	// die Login-Ansicht braucht den Banner), hier nur noch das, was
	// tatsächlich Bedienung-spezifisch ist.
	onMount(() => {
		outbox.init();
		waiterHistory.init();
		return initWakeLock();
	});

	let waitingCount = $derived(outbox.orders.filter((o) => o.state !== 'bestaetigt').length);

	/**
	 * Status-Icons am "Meine Bestellungen"-Button (hands-on gewünscht,
	 * 2026-08-26: "icons ergänzen die dem bediener zeigen sollen, wenn er
	 * noch was zu tun hat" -- und im selben Zuge: "wenn eine rückerstattung
	 * offen ist, soll auch gewarnt werden und auch wenn noch was nicht
	 * bezahlt ist und die sofortabrechnung aktiv ist"). Der Button soll schon
	 * VOR dem Öffnen zeigen, wenn dort etwas ansteht, statt dass die
	 * Bedienung jedes Mal nachsehen muss. `waitingCount` oben (Outbox: noch
	 * nicht/dauerhaft nicht gesendet) bleibt der bestehende, dringendste
	 * Fall -- diese vier ergänzen den serverseitigen Verlauf um das, was NACH
	 * dem Senden noch passieren kann. Details/Warum je Funktion siehe
	 * waiterHistory.svelte.ts.
	 */
	let unbezahltCount = $derived(
		catalog.eventSettings.sofortabrechnungEnabled ? unbezahlteZeilen(waiterHistory.orders) : 0
	);
	let rueckerstattungCount = $derived(
		offeneRueckerstattungen(waiterHistory.orders, waiterHistory.erledigteRueckerstattungen)
	);
	let storniertCount = $derived(frischStorniert(waiterHistory.orders));
	let inArbeitCount = $derived(offeneZubereitung(waiterHistory.orders));
	let irgendeinIcon = $derived(
		waitingCount > 0 || unbezahltCount > 0 || rueckerstattungCount > 0 || storniertCount > 0 || inArbeitCount > 0
	);
</script>

<div class="shell">
	<div class="content">
		{@render children()}
	</div>
	<nav class="bottom-nav">
		<a href="/tables" class:active={$page.url.pathname.startsWith('/tables')}><span class="label">Tische</span></a>
		<a href="/my-orders" class:active={$page.url.pathname === '/my-orders'}>
			<span class="label">Meine Bestellungen</span>
			{#if irgendeinIcon}
				<!-- Eigene Zeile UNTER dem Namen (nicht daneben schwebend) -- eine
				     seitliche Platzierung neben dem ohnehin schon zweizeilig
				     umbrechenden Namen sah uneinheitlich verrutscht aus (hands-on
				     gemeldet, 2026-08-26: "das schaut komisch aus"). Nur gerendert,
				     wenn wirklich etwas ansteht -- sonst bleiben beide Tabs exakt
				     gleich hoch wie zuvor, keine leere Zeile aus reiner Vorsicht. -->
				<span class="status-icons">
					{#if waitingCount > 0}
						<span class="badge" title="Noch nicht beim Server angekommen oder braucht eine Entscheidung">{waitingCount}</span>
					{/if}
					{#if unbezahltCount > 0}
						<span
							class="icon icon-crit"
							title="{unbezahltCount} unbezahlte Position{unbezahltCount === 1 ? '' : 'en'} trotz Sofortabrechnung"
						>€</span>
					{/if}
					{#if rueckerstattungCount > 0}
						<!-- ↩ ("zurückgeben") statt erneut € -- sonst nicht von
						     "unbezahlt" zu unterscheiden, obwohl es das Gegenteil
						     bedeutet: hier schuldet der Verein dem Gast Geld, nicht
						     umgekehrt. Bewusst ebenfalls "kritisch" eingefärbt (bleibt
						     stehen, bis in Meine Bestellungen abgehakt -- echtes Geld,
						     keine Kleinigkeit). -->
						<span
							class="icon icon-crit"
							title="{rueckerstattungCount} offene Rückerstattung{rueckerstattungCount === 1 ? '' : 'en'} -- bereits bezahlt, aber storniert"
						>↩</span>
					{/if}
					{#if storniertCount > 0}
						<!-- Eigenes ×-Symbol statt nochmal ↩ (das steht jetzt für die
						     Rückerstattung) -- rein informativ, deshalb "warn" statt
						     "crit" und ohne Abhak-Zwang (siehe frischStorniert). -->
						<span class="icon icon-warn" title="{storniertCount} Position{storniertCount === 1 ? '' : 'en'} kürzlich storniert">
							<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">
								<path d="M6 6l12 12M18 6L6 18" />
							</svg>
						</span>
					{/if}
					{#if inArbeitCount > 0}
						<!-- Uhr als eigenes SVG statt Text/Emoji (hands-on gemeldet,
						     2026-08-26: "ich möchte symbolisch alle aktionen sehen die
						     anstehen" -- "…" allein sagte nichts über die Bedeutung aus).
						     SVG statt Emoji-Zeichen: rendert überall exakt gleich groß/
						     einfarbig (erbt `currentColor`), keine
						     Font-/Emoji-Darstellungsunterschiede je Plattform -- gleiche
						     Technik wie die übrigen Icons dieser App (AppMenuButton.svelte
						     u. a.). Die Zahl bleibt im `title` erhalten. -->
						<span class="icon icon-muted" title="{inArbeitCount} Position{inArbeitCount === 1 ? '' : 'en'} noch in Zubereitung">
							<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
								<circle cx="12" cy="12" r="9" />
								<path d="M12 7v5l3.5 3.5" />
							</svg>
						</span>
					{/if}
				</span>
			{/if}
		</a>
	</nav>
</div>

<SoldOutAlert />

<style>
	.shell {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
		/* EINE Zahl an EINER Stelle statt zweimal getrennt gepflegt (echter Bug,
		   hands-on gemeldet 2026-08-26: "die beiden button unten doch wieder
		   weiter runter beim iphone" -- `.content`s Reserve unten rechnete noch
		   mit der alten, kürzeren `--tap-min`-Höhe, während die Nav-Leiste
		   durch die neue Status-Icons-Zeile schon höher war. Jetzt reserviert
		   `.content` genau so viel, wie `.bottom-nav a` tatsächlich hoch ist --
		   großzügig genug für zwei Zeilen "Meine Bestellungen" PLUS die
		   Icon-Zeile darunter, per Playwright am schmalsten Fall (390px, alle
		   fünf Marker gleichzeitig) nachgemessen statt nur geschätzt. */
		--nav-content-height: 76px;
	}

	.content {
		flex: 1;
		/* Muss um denselben Betrag wachsen, um den die Leiste unten durch
		   --safe-bottom höher wird -- sonst verschwindet der letzte Inhalt
		   genau in dem neu entstandenen Zwischenraum. */
		padding-bottom: calc(var(--nav-content-height) + var(--space-4) + var(--safe-bottom));
	}

	.bottom-nav {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		display: flex;
		background: var(--color-surface);
		border-top: 1px solid var(--color-border);
		/* Wächst um die Aussparung unten (Home-Indicator-Streifen), statt die
		   Beschriftung "Tische"/"Meine Bestellungen" darunter zu verstecken
		   (hands-on gemeldet, 2026-08-25: "unten wird manchmal text
		   beschnitten"). Der Hintergrund reicht damit bis in die Aussparung,
		   kein sichtbarer Schnitt/Spalt am unteren Rand. */
		padding-bottom: var(--safe-bottom);
	}

	.bottom-nav a {
		flex: 1;
		min-height: var(--nav-content-height);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.2em;
		border: none;
		text-decoration: none;
		background: none;
		color: var(--color-text-muted);
		font-weight: 600;
		font-size: 0.95rem;
		text-align: center;
		cursor: pointer;
	}

	/* Sichtbare Trennung zwischen den beiden Menü-Tabs. Das frühere dritte
	   Element (Einstellungs-Icon) sitzt jetzt in der Topbar jeder Seite
	   (AppMenuButton.svelte, hands-on gemeldet 2026-08-24/25) statt hier im
	   Bottom-Nav -- es "sprang" sonst zwischen den Ansichten.
	   Bewusst NICHT `var(--color-border)` (hands-on gemeldet, 2026-08-26: "im
	   darkmode sieht man da sonst fast keinen unterschied") -- im Dark Mode
	   liegen `--color-border` und der `--color-surface`-Hintergrund dahinter
	   fast auf derselben Helligkeit, die Trennlinie verschwand praktisch.
	   `color-mix` mit der Textfarbe hält den Kontrast in JEDEM Theme
	   verlässlich sichtbar, ohne für Light/Dark zwei eigene Werte pflegen zu
	   müssen (gleiche Technik schon in StationSummary.svelte im Einsatz). */
	.bottom-nav a + a {
		border-left: 1px solid color-mix(in srgb, var(--color-text) 20%, transparent);
	}

	.bottom-nav a.active {
		color: var(--color-accent);
		background: var(--color-accent-soft);
	}

	/* Mehrere kleine Marker statt nur einer Zahl -- eng gepackt, damit sie bei
	   bis zu vier gleichzeitigen (Badge + 3 Icons) nicht den ohnehin schon
	   knappen Platz im Bottom-Nav-Tab sprengen (dieses Projekt hat genau das
	   an dieser Stelle schon zweimal gefixt, siehe project_prosit_todo_liste
	   in den Session-Notizen -- deshalb hier per Playwright auf 390px
	   verifiziert statt nur angenommen). */
	.status-icons {
		display: inline-flex;
		align-items: center;
		gap: 0.25em;
	}

	.badge,
	.icon {
		border-radius: 999px;
		min-width: 1.5em;
		height: 1.5em;
		padding: 0 0.35em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.78rem;
		font-weight: 700;
		line-height: 1;
	}

	.badge {
		background: var(--color-warn);
		color: white;
	}

	/* € (unbezahlt trotz Sofortabrechnung) und ↩ (kürzlich storniert) --
	   beide serverseitig bestätigte Zustände, die die Bedienung nicht selbst
	   ausgelöst hat und die sonst leicht untergehen. */
	.icon-crit {
		background: var(--color-crit-bg);
		color: var(--color-crit);
		border: 1px solid var(--color-crit);
	}

	.icon-warn {
		background: var(--color-warn-bg);
		color: var(--color-warn);
		border: 1px solid var(--color-warn);
	}

	/* Rein informativ (noch in Zubereitung) -- bewusst zurückhaltend, keine
	   Handlung der Bedienung nötig, siehe waiterHistory.svelte.ts. */
	.icon-muted {
		background: var(--color-bg);
		color: var(--color-text-muted);
		border: 1px solid var(--color-border);
		font-weight: 600;
	}
</style>
