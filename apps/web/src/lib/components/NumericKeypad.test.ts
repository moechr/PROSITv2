import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import NumericKeypad from './NumericKeypad.svelte';

describe('NumericKeypad', () => {
	it('liefert den eingetippten Wert erst nach OK', async () => {
		const onConfirm = vi.fn();
		render(NumericKeypad, { props: { onConfirm } });

		await fireEvent.click(screen.getByText('1'));
		await fireEvent.click(screen.getByText('2'));
		expect(onConfirm).not.toHaveBeenCalled();

		await fireEvent.click(screen.getByText('OK'));
		expect(onConfirm).toHaveBeenCalledWith('12');
	});

	it('Löschen entfernt die letzte Ziffer', async () => {
		const onConfirm = vi.fn();
		render(NumericKeypad, { props: { onConfirm } });

		await fireEvent.click(screen.getByText('1'));
		await fireEvent.click(screen.getByText('2'));
		await fireEvent.click(screen.getByLabelText('Löschen'));
		await fireEvent.click(screen.getByText('OK'));

		expect(onConfirm).toHaveBeenCalledWith('1');
	});

	it('bestätigt einen leeren Wert nicht', async () => {
		const onConfirm = vi.fn();
		render(NumericKeypad, { props: { onConfirm } });

		await fireEvent.click(screen.getByText('OK'));
		expect(onConfirm).not.toHaveBeenCalled();
	});

	it('respektiert maxLength', async () => {
		const onConfirm = vi.fn();
		render(NumericKeypad, { props: { onConfirm, maxLength: 2 } });

		await fireEvent.click(screen.getByText('1'));
		await fireEvent.click(screen.getByText('2'));
		await fireEvent.click(screen.getByText('3'));
		await fireEvent.click(screen.getByText('OK'));

		expect(onConfirm).toHaveBeenCalledWith('12');
	});
});
