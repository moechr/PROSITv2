<script lang="ts">
	import { friendlyError } from '$lib/friendlyError';
	import { fetchBonSettings, previewBonSettings, saveBonSettings, type BonSettings } from '$lib/admin/api';

	/**
	 * Erstwurf des Bon-Layout-Editors (Ebene 8, "grafisch zusammenklicken"
	 * ist der Zielzustand, siehe docs/architecture.md) -- hier bewusst ein
	 * einfaches Formular mit Live-Vorschau statt eines echten
	 * Drag-and-Drop-Editors, um den Kernnutzen (Kopf-/Fußtext, welche Felder
	 * gezeigt werden) schnell nutzbar zu machen. Die Vorschau nutzt exakt
	 * denselben Renderer wie der echte Druck (`renderTicket()`/`escposPreview.ts`
	 * auf dem Server) -- "was du hier siehst, wird auch so gedruckt".
	 */
	let settings = $state<BonSettings>({ headerText: '', footerText: '', showPrices: true, showWaiter: true, asciiOnly: true });
	let preview = $state('');
	let loading = $state(true);
	let saveState = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
	let error = $state<string | null>(null);

	async function load() {
		loading = true;
		try {
			settings = await fetchBonSettings();
			error = null;
			await refreshPreview();
		} catch (err) {
			error = friendlyError(err, 'Einstellungen konnten nicht geladen werden');
		} finally {
			loading = false;
		}
	}

	load();

	let previewTimer: ReturnType<typeof setTimeout> | null = null;
	async function refreshPreview() {
		try {
			preview = await previewBonSettings(settings);
		} catch {
			// Vorschau ist eine Nebensache -- ein Fehlschlag hier soll das
			// eigentliche Bearbeiten/Speichern nicht blockieren oder verbergen.
		}
	}

	/** Live-Vorschau bei jeder Änderung, leicht entprellt gegen einen Tastenanschlag-pro-Request. */
	function onFieldChange() {
		if (previewTimer) clearTimeout(previewTimer);
		previewTimer = setTimeout(refreshPreview, 250);
	}

	async function save() {
		saveState = 'saving';
		try {
			await saveBonSettings(settings);
			saveState = 'saved';
			setTimeout(() => {
				if (saveState === 'saved') saveState = 'idle';
			}, 2000);
		} catch (err) {
			error = friendlyError(err, 'Einstellungen konnten nicht gespeichert werden');
			saveState = 'error';
		}
	}
</script>

<svelte:head>
	<title>Verwaltung · Bon-Layout</title>
</svelte:head>

{#if error}
	<p class="error">{error}</p>
{/if}

{#if loading}
	<p class="muted">Lädt…</p>
{:else}
	<div class="layout">
		<form class="fields" onsubmit={(e) => (e.preventDefault(), save())}>
			<label class="field">
				<span>Kopftext</span>
				<input type="text" bind:value={settings.headerText} oninput={onFieldChange} placeholder="z. B. Vereinsname/Festtitel" />
			</label>

			<label class="field">
				<span>Fußtext</span>
				<input type="text" bind:value={settings.footerText} oninput={onFieldChange} placeholder="z. B. Danke für den Besuch!" />
			</label>

			<label class="checkbox">
				<input type="checkbox" bind:checked={settings.showPrices} onchange={onFieldChange} />
				Preis anzeigen
			</label>

			<label class="checkbox">
				<input type="checkbox" bind:checked={settings.showWaiter} onchange={onFieldChange} />
				Name der Bedienung anzeigen
			</label>

			<label class="checkbox">
				<input type="checkbox" bind:checked={settings.asciiOnly} onchange={onFieldChange} />
				Umlaute umschreiben (ae/oe/ue/ss)
			</label>
			<p class="hint ascii-hint">
				Sicher auf jedem Drucker, weil dann nur einfache Zeichen gesendet werden. Ausschalten, wenn das Gerät Umlaute
				korrekt darstellt — dann steht „Grüße“ statt „Gruesse“ auf dem Bon. Emoji und typografische Zeichen werden in
				beiden Fällen ersetzt, die kann kein Bondrucker.
			</p>

			<button type="submit" disabled={saveState === 'saving'}>
				{#if saveState === 'saving'}
					Speichert…
				{:else if saveState === 'saved'}
					Gespeichert ✓
				{:else}
					Speichern
				{/if}
			</button>
		</form>

		<div class="preview-panel">
			<h2>Vorschau</h2>
			<p class="hint">Mit Beispieldaten, exakt derselbe Renderer wie beim echten Druck.</p>
			<pre class="preview">{preview}</pre>
		</div>
	</div>
{/if}

<style>
	.muted {
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.layout {
		display: grid;
		grid-template-columns: 1fr;
		gap: var(--space-5);
	}

	@media (min-width: 700px) {
		.layout {
			grid-template-columns: 1fr 1fr;
		}
	}

	.fields {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.field input[type='text'] {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
		color: var(--color-text);
	}

	.checkbox {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-weight: 600;
		cursor: pointer;
	}

	.checkbox input {
		width: 1.3rem;
		height: 1.3rem;
	}

	.fields button {
		align-self: flex-start;
		min-height: var(--tap-min);
		padding: 0 var(--space-5);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 700;
		cursor: pointer;
	}

	.fields button:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.preview-panel h2 {
		font-size: 1.05rem;
		margin: 0 0 var(--space-1);
	}

	.hint {
		margin: 0 0 var(--space-2);
		font-size: 0.82rem;
		color: var(--color-text-muted);
	}

	/* Bon-Optik: schmale, monospace "Papierrolle" -- visuell erkennbar als
	   Beleg-Vorschau, nicht als beliebiger Textblock. */
	.preview {
		margin: 0;
		padding: var(--space-4) var(--space-3);
		background: #fff;
		color: #111;
		border-radius: var(--radius-sm);
		box-shadow: 0 2px 10px rgb(0 0 0 / 15%);
		font-family: 'Courier New', monospace;
		font-size: 0.8rem;
		line-height: 1.4;
		white-space: pre-wrap;
		max-width: 22rem;
	}
</style>
