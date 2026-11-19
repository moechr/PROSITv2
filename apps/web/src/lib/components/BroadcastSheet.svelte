<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { onDestroy, onMount, tick } from 'svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import { session } from '$lib/session.svelte';
	import { broadcast, formatBroadcastTime } from '$lib/broadcast.svelte';

	let { onClose }: { onClose: () => void } = $props();

	let text = $state('');
	let sending = $state(false);
	let sendError = $state<string | null>(null);
	let listEl = $state<HTMLElement | undefined>();

	onMount(() => {
		broadcast.load();
		broadcast.markRead();
		// Solange die Inbox offen ist, kein zusätzliches Toast obendrauf --
		// eine neu eintreffende Nachricht landet ohnehin schon live in der
		// hier sichtbaren Liste (siehe $effect unten).
		broadcast.setInboxOpen(true);
	});

	onDestroy(() => broadcast.setInboxOpen(false));

	async function scrollToBottom() {
		await tick();
		listEl?.scrollTo({ top: listEl.scrollHeight });
	}

	$effect(() => {
		// Neu ankommende Nachricht (SSE-Refetch währenddessen offen) -> ans Ende
		// mitscrollen, wie bei jedem Chat.
		void broadcast.messages.length;
		scrollToBottom();
	});

	async function send() {
		const message = text.trim();
		if (!message) return;
		sending = true;
		sendError = null;
		try {
			await broadcast.send(session.currentUser ?? t('allgemein.unbekannt'), message);
			text = '';
			broadcast.markRead();
		} catch (err) {
			sendError = err instanceof Error ? err.message : t('nachrichten.sendenFehler');
		} finally {
			sending = false;
		}
	}

</script>

<div class="modal-root" use:modal={{ onClose: onClose }}>
<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet">
	<header>
		<h2>{t('nachrichten.titel')}</h2>
		<button class="close" onclick={onClose} aria-label={t('nachrichten.schliessen')}>✕</button>
	</header>

	{#if broadcast.error}
		<p class="error">{broadcast.error}</p>
	{/if}

	<div class="messages" bind:this={listEl}>
		{#if broadcast.messages.length === 0}
			<p class="muted">{t('nachrichten.keine')}</p>
		{:else}
			{#each broadcast.messages as msg (msg.id)}
				<div class="message">
					<div class="meta">
						<span class="sender">{msg.senderName}</span>
						<span class="time">{formatBroadcastTime(msg.createdAt)}</span>
					</div>
					<p class="text">{msg.message}</p>
				</div>
			{/each}
		{/if}
	</div>

	<form class="composer" onsubmit={(e) => (e.preventDefault(), send())}>
		<input type="text" placeholder={t('nachrichten.platzhalter')} bind:value={text} aria-label={t('nachrichten.feld')} maxlength="500" />
		<button type="submit" disabled={sending || !text.trim()}>{t('nachrichten.senden')}</button>
	</form>
	{#if sendError}
		<p class="error">{sendError}</p>
	{/if}
</div>
</div>

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.4);
		z-index: 50;
	}

	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 51;
		max-height: min(32rem, 80vh);
		display: flex;
		flex-direction: column;
		background: var(--color-surface);
		border-radius: var(--radius) var(--radius) 0 0;
		padding: var(--space-4);
		/* Sonst hinter dem Home-Indicator-Streifen eines iPhones versteckt
		   (hands-on gemeldet, 2026-08-25). */
		padding-bottom: calc(var(--space-4) + var(--safe-bottom));
		box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.2);
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: var(--space-2);
	}

	h2 {
		margin: 0;
		font-size: 1.1rem;
	}

	/* Eingerahmt statt nur ein gedämpftes Zeichen auf der Sheet-Fläche
	   (hands-on gemeldet, 2026-08-29: "bei den Nachrichten sieht man den
	   schließen button 'x' schlecht. ggfs einrahmen") -- ohne Rahmen und
	   Hintergrund war der einzige Weg aus dem Sheet kaum als Knopf zu
	   erkennen. Die Tippfläche war schon vorher groß genug, sichtbar war sie
	   nur nicht. Volle Textfarbe statt `--color-text-muted`: gedämpft
	   signalisiert "nebensächlich", das trifft auf den Schließen-Knopf eines
	   Dialogs nicht zu. */
	.close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: var(--tap-min);
		min-width: var(--tap-min);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: 1.1rem;
		line-height: 1;
		cursor: pointer;
	}

	.muted {
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
		font-size: 0.85rem;
	}

	.messages {
		flex: 1;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-2) 0;
		margin-bottom: var(--space-3);
	}

	.message {
		padding: var(--space-2) var(--space-3);
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.meta {
		display: flex;
		justify-content: space-between;
		gap: var(--space-2);
		margin-bottom: var(--space-1);
	}

	.sender {
		font-weight: 600;
		font-size: 0.8rem;
		color: var(--color-accent);
	}

	.time {
		font-size: 0.75rem;
		color: var(--color-text-muted);
	}

	.text {
		margin: 0;
		word-break: break-word;
	}

	.composer {
		display: flex;
		gap: var(--space-2);
		flex-shrink: 0;
	}

	.composer input {
		flex: 1;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.composer button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.composer button:disabled {
		opacity: 0.5;
		cursor: default;
	}
</style>
