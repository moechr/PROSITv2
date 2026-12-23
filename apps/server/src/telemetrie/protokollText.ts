import { ortsZeit } from '../zeit.js';

/**
 * Die Geräteprotokolle als lesbarer Text fürs Diagnosepaket, nach Gerät und
 * Uhrzeit sortiert.
 */

export interface TelemetrieZeile {
	art: string;
	von: Date;
	eingetroffen: Date;
	device_id: string;
	geraet_name: string | null;
	rolle: string | null;
	person: string | null;
	daten: Record<string, unknown>;
}

function wert(v: unknown): string {
	return typeof v === 'string' ? v.replace(/\s+/g, ' ') : JSON.stringify(v);
}

export function protokollText(zeilen: TelemetrieZeile[]): string {
	const protokolle = zeilen
		.filter((z) => z.art === 'protokoll')
		.sort((a, b) => a.device_id.localeCompare(b.device_id) || a.von.getTime() - b.von.getTime());
	if (protokolle.length === 0) return 'Keine Geräteprotokolle vorhanden.\n';

	const text: string[] = [];
	for (const p of protokolle) {
		const { ereignisse, grund, geraet } = p.daten as { ereignisse?: unknown; grund?: unknown; geraet?: unknown };
		text.push(`=== ${p.geraet_name ?? p.person ?? 'ohne Namen'} (${p.device_id}) ===`);
		text.push(`Anlass: ${wert(grund ?? '-')} · Person: ${p.person ?? '-'} · Rolle: ${p.rolle ?? '-'}`);
		text.push(`Eingetroffen: ${ortsZeit(p.eingetroffen)}`);
		if (geraet) text.push(`Gerät: ${wert(geraet)}`);
		for (const e of Array.isArray(ereignisse) ? ereignisse : []) {
			const { t, was, ...rest } = (e ?? {}) as Record<string, unknown>;
			const zeit = typeof t === 'number' && Math.abs(t) < 8.64e15 ? ortsZeit(new Date(t)) : '?';
			const angaben = Object.entries(rest).map(([k, v]) => `${k}=${wert(v)}`);
			text.push(`  ${zeit}  ${wert(was ?? '?')}${angaben.length > 0 ? '  ' + angaben.join('  ') : ''}`);
		}
		text.push('');
	}
	return text.join('\n') + '\n';
}
