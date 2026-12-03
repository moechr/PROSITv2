/**
 * Druck-Agent für den Film: holt die Aufträge jedes Druckers ab, rendert
 * sie und meldet sie als gedruckt zurück -- wie der echte Print-Agent.
 *
 * Gerendert wird mit DENSELBEN Server-Funktionen wie der echte Abholweg
 * (`renderJob` + `renderPreviewLines`, siehe routes/printing.ts, next-jobs
 * und bon-settings/preview). Der Bon im Film ist damit genau der, den ein
 * echter Drucker ausgäbe, nicht nachgezeichnet. Ohne Rückmeldung bliebe an
 * der Ausgabe außerdem "wartet auf Drucker" stehen.
 */
import { createRequire } from 'node:module';
import { renderJob, PRINT_JOB_COLUMNS, type PrintJobRow } from '../../server/src/printing/renderJob.js';
import { renderPreviewLines } from '../../server/src/printing/escposPreview.js';
import { loadBonSettings } from '../../server/src/printing/renderTicket.js';
import { zeichenProZeile } from '../../server/src/printing/escpos.js';

// pg liegt nur in apps/server/node_modules.
const pg = createRequire(new URL('../../server/package.json', import.meta.url))('pg');

export interface GedruckterBon {
	t: number;
	drucker: string;
	zeilen: unknown[];
	zeilenbreite: number;
}

export function starteDruckagent(opts: {
	datenbank: string;
	api: string;
	token: string;
	drucker: { id: string; name: string }[];
	jetzt: () => number;
}) {
	const pool = new pg.Pool({ connectionString: opts.datenbank });
	const bons: GedruckterBon[] = [];
	let laeuft = true;

	async function runde() {
		const { rows: ev } = await pool.query('select event_id from print_instances where id = $1', [opts.drucker[0].id]);
		const settings = await loadBonSettings(pool, ev[0].event_id);
		const breite = zeichenProZeile(settings.paperWidthMm, settings.font);
		while (laeuft) {
			for (const d of opts.drucker) {
				const { rows } = await pool.query<PrintJobRow>(
					`select ${PRINT_JOB_COLUMNS} from print_jobs
					 where print_instance_id = $1 and printed_at is null and expired_at is null
					 order by created_at`,
					[d.id]
				);
				for (const job of rows) {
					const ops = await renderJob(pool, job, settings);
					if (ops) bons.push({ t: opts.jetzt(), drucker: d.name, zeilen: renderPreviewLines(ops, breite), zeilenbreite: breite });
					// Über die API zurückmelden, nicht per SQL: nur so bekommt die
					// Ausgabe das SSE-Signal, dass sich ihr Druckstatus geändert hat.
					await fetch(`${opts.api}/print-jobs/${job.id}`, {
						method: 'DELETE',
						headers: { authorization: `Bearer ${opts.token}` }
					});
				}
			}
			await new Promise((r) => setTimeout(r, 120));
		}
	}

	const fertig = runde();
	return {
		bons,
		async stop() {
			laeuft = false;
			await fertig;
			await pool.end();
		}
	};
}
