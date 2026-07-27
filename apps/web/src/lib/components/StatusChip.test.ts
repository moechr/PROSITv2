import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import StatusChip from './StatusChip.svelte';

describe('StatusChip', () => {
	it.each([
		['ok', 'bestätigt'],
		['warn', 'wird gesendet'],
		['crit', 'ausverkauft']
	] as const)('rendert Variante %s mit Label %s', (variant, label) => {
		render(StatusChip, { props: { variant, label } });
		const chip = screen.getByText(label);
		expect(chip.className).toContain(variant);
	});
});
