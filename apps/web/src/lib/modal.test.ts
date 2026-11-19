import { afterEach, describe, expect, it, vi } from 'vitest';
import { modal, offeneFenster } from './modal';

function aufbau() {
	document.body.innerHTML = `
		<div id="app">
			<header id="kopf"><button id="hinten">Hintergrund</button></header>
			<main id="inhalt">
				<div id="wurzel" class="modal-root">
					<div class="backdrop"></div>
					<div class="sheet" id="sheet"><h2>Titel</h2><button id="drin">Im Fenster</button></div>
				</div>
			</main>
		</div>
		<div id="tastatur" data-modal-ausnahme></div>
		<div id="toast"></div>`;
	return (id: string) => document.getElementById(id)!;
}

describe('modal', () => {
	afterEach(() => {
		document.body.innerHTML = '';
	});

	it('sperrt alles außerhalb des Fensters und gibt es danach wieder frei', () => {
		const el = aufbau();
		const handle = modal(el('wurzel'));
		expect(el('kopf').hasAttribute('inert')).toBe(true);
		expect(el('toast').hasAttribute('inert')).toBe(true);
		expect(el('tastatur').hasAttribute('inert'), 'Ausnahme wurde gesperrt').toBe(false);
		expect(el('inhalt').hasAttribute('inert'), 'Pfad zum Fenster wurde gesperrt').toBe(false);
		expect(el('sheet').hasAttribute('inert')).toBe(false);
		expect(el('sheet').getAttribute('role')).toBe('dialog');
		expect(el('sheet').getAttribute('aria-modal')).toBe('true');
		expect(el('sheet').getAttribute('aria-label')).toBe('Titel');
		expect(document.activeElement).toBe(el('sheet'));

		handle.destroy();
		expect(el('kopf').hasAttribute('inert')).toBe(false);
		expect(el('toast').hasAttribute('inert')).toBe(false);
		expect(offeneFenster()).toBe(0);
	});

	it('Escape schließt nur das oberste Fenster', () => {
		const el = aufbau();
		const aussen = vi.fn();
		const innen = vi.fn();
		const a = modal(el('wurzel'), { onClose: aussen });
		const inner = document.createElement('div');
		inner.innerHTML = '<div class="backdrop"></div><div class="confirm-popup"><p>Sicher?</p></div>';
		el('sheet').appendChild(inner);
		const b = modal(inner, { onClose: innen });

		expect(el('drin').hasAttribute('inert'), 'Äußeres Fenster bleibt bedienbar').toBe(true);
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		expect(innen).toHaveBeenCalledTimes(1);
		expect(aussen).not.toHaveBeenCalled();

		b.destroy();
		expect(el('drin').hasAttribute('inert')).toBe(false);
		expect(el('kopf').hasAttribute('inert'), 'Äußeres Fenster hat seine Sperre verloren').toBe(true);
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		expect(aussen).toHaveBeenCalledTimes(1);
		a.destroy();
		expect(el('kopf').hasAttribute('inert')).toBe(false);
	});

	it('bringt den Fokus beim Schließen zurück', () => {
		const el = aufbau();
		el('hinten').focus();
		const handle = modal(el('wurzel'));
		expect(document.activeElement).toBe(el('sheet'));
		handle.destroy();
		expect(document.activeElement).toBe(el('hinten'));
	});
});
