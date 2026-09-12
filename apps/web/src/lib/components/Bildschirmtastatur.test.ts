import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$app/navigation', () => ({ afterNavigate: () => {} }));

import { kiosk } from '../kiosk.svelte';
import { session } from '../session.svelte';
import Bildschirmtastatur from './Bildschirmtastatur.svelte';

/**
 * Die Bildschirmtastatur der Stationsdisplays (hands-on gewünscht,
 * 2026-09-06: "auch eine tastatur die ausklappt sollte es geben").
 *
 * Unter dem Kiosk-Compositor gibt es nachweislich keine System-Tastatur --
 * ohne diese hier ließe sich an einem Stationsdisplay nicht einmal die PIN
 * eingeben.
 */

function feld(attribute: Record<string, string> = {}): HTMLInputElement {
	const el = document.createElement('input');
	for (const [k, v] of Object.entries(attribute)) el.setAttribute(k, v);
	document.body.append(el);
	return el;
}

async function fokussieren(el: HTMLElement) {
	el.focus();
	await tick();
}

const tastatur = () => screen.queryByRole('group', { name: 'Bildschirmtastatur' });

afterEach(() => {
	kiosk.aktiv = false;
	session.language = null;
	document.body.innerHTML = '';
});

describe('Bildschirmtastatur', () => {
	it('klappt im Kiosk auf, sobald ein Textfeld den Fokus bekommt', async () => {
		kiosk.aktiv = true;
		render(Bildschirmtastatur);
		expect(tastatur()).toBeNull();

		await fokussieren(feld());
		expect(tastatur()).not.toBeNull();
	});

	it('bleibt außerhalb des Kiosks zu -- ein Tablet hat seine eigene', async () => {
		render(Bildschirmtastatur);
		await fokussieren(feld());
		expect(tastatur()).toBeNull();
	});

	it('tippt in das fokussierte Feld und lässt den Fokus dort', async () => {
		kiosk.aktiv = true;
		render(Bildschirmtastatur);
		const el = feld();
		await fokussieren(el);

		await fireEvent.click(screen.getByRole('button', { name: 'b' }));
		await fireEvent.click(screen.getByRole('button', { name: 'i' }));
		expect(el.value).toBe('bi');
		expect(document.activeElement).toBe(el);
	});

	it('schreibt nach der Umschalttaste genau einen Großbuchstaben', async () => {
		kiosk.aktiv = true;
		render(Bildschirmtastatur);
		const el = feld();
		await fokussieren(el);

		await fireEvent.click(screen.getByRole('button', { name: 'Großbuchstabe' }));
		await fireEvent.click(screen.getByRole('button', { name: 'A' }));
		await fireEvent.click(screen.getByRole('button', { name: 'n' }));
		expect(el.value).toBe('An');
	});

	it('zeigt für eine PIN den Ziffernblock', async () => {
		kiosk.aktiv = true;
		render(Bildschirmtastatur);
		const el = feld({ type: 'password', inputmode: 'numeric' });
		await fokussieren(el);

		expect(screen.queryByRole('button', { name: 'q' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: '4' }));
		await fireEvent.click(screen.getByRole('button', { name: '2' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Zeichen löschen' }));
		expect(el.value).toBe('4');
	});

	it('meldet "Fertig" wie Enter und klappt zu', async () => {
		kiosk.aktiv = true;
		render(Bildschirmtastatur);
		const el = feld();
		const enter = vi.fn();
		el.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') enter();
		});
		await fokussieren(el);

		await fireEvent.click(screen.getByRole('button', { name: 'Fertig' }));
		expect(enter).toHaveBeenCalledOnce();
		expect(tastatur()).toBeNull();
	});

	it('zeigt auf Englisch QWERTY und englische Beschriftungen', async () => {
		// Wer die Oberfläche auf Englisch benutzt, sucht Y und Z sonst an der
		// falschen Stelle -- und Umlaute braucht er nicht.
		session.language = 'en';
		kiosk.aktiv = true;
		render(Bildschirmtastatur);
		const el = feld();
		await fokussieren(el);

		expect(screen.getByRole('group', { name: 'On-screen keyboard' })).not.toBeNull();
		expect(screen.queryByRole('button', { name: 'ü' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'y' }));
		expect(el.value).toBe('y');
		expect(screen.getByRole('button', { name: 'Done' })).not.toBeNull();
		expect(screen.getByRole('button', { name: 'Space' })).not.toBeNull();
	});
});
