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

	describe('allowDecimal', () => {
		it('zeigt ohne allowDecimal keine Komma-Taste', () => {
			render(NumericKeypad, { props: { onConfirm: vi.fn() } });
			expect(screen.queryByText(',')).toBeNull();
		});

		it('normalisiert "12,5" zu "1250" (auf 2 Nachkommastellen aufgefüllt)', async () => {
			const onConfirm = vi.fn();
			render(NumericKeypad, { props: { onConfirm, allowDecimal: true, maxLength: 6 } });

			await fireEvent.click(screen.getByText('1'));
			await fireEvent.click(screen.getByText('2'));
			await fireEvent.click(screen.getByText(','));
			await fireEvent.click(screen.getByText('5'));
			await fireEvent.click(screen.getByText('OK'));

			expect(onConfirm).toHaveBeenCalledWith('1250');
		});

		it('erlaubt Komma-zuerst-Eingabe (",5" -> "50")', async () => {
			const onConfirm = vi.fn();
			render(NumericKeypad, { props: { onConfirm, allowDecimal: true, maxLength: 6 } });

			await fireEvent.click(screen.getByText(','));
			await fireEvent.click(screen.getByText('5'));
			await fireEvent.click(screen.getByText('OK'));

			expect(onConfirm).toHaveBeenCalledWith('50');
		});

		it('begrenzt auf 2 Nachkommastellen, auch mit viel Platz laut maxLength', async () => {
			const onConfirm = vi.fn();
			render(NumericKeypad, { props: { onConfirm, allowDecimal: true, maxLength: 6 } });

			await fireEvent.click(screen.getByText('1'));
			await fireEvent.click(screen.getByText(','));
			await fireEvent.click(screen.getByText('2'));
			await fireEvent.click(screen.getByText('3'));
			await fireEvent.click(screen.getByText('4')); // sollte ignoriert werden, schon 2 Nachkommastellen
			await fireEvent.click(screen.getByText('OK'));

			expect(onConfirm).toHaveBeenCalledWith('123');
		});

		it('ohne Komma-Eingabe bleibt der Wert unverändert (reine Ziffernfolge wie bisher)', async () => {
			const onConfirm = vi.fn();
			render(NumericKeypad, { props: { onConfirm, allowDecimal: true, maxLength: 6 } });

			await fireEvent.click(screen.getByText('1'));
			await fireEvent.click(screen.getByText('2'));
			await fireEvent.click(screen.getByText('5'));
			await fireEvent.click(screen.getByText('0'));
			await fireEvent.click(screen.getByText('OK'));

			expect(onConfirm).toHaveBeenCalledWith('1250');
		});

		it('zweites Komma wird ignoriert', async () => {
			const onConfirm = vi.fn();
			render(NumericKeypad, { props: { onConfirm, allowDecimal: true } });

			await fireEvent.click(screen.getByText('1'));
			await fireEvent.click(screen.getByText(','));
			await fireEvent.click(screen.getByText('5'));
			await fireEvent.click(screen.getByText(',')); // ignoriert, Komma schon gesetzt
			await fireEvent.click(screen.getByText('0'));
			await fireEvent.click(screen.getByText('OK'));

			expect(onConfirm).toHaveBeenCalledWith('150');
		});
	});
});
