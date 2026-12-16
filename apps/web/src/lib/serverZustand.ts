/**
 * Server-Ampel der Verwaltung (Merkliste "Server-Infos", Stufe 1, 2026-12-16).
 *
 * Der Server liefert nur Rohdaten (GET /server-zustand, routes/serverZustand.ts),
 * HIER steht die eine Regel, was davon gelb oder rot ist. Als reine Funktion,
 * damit sie ohne Server und Browser prüfbar ist.
 *
 * Bewusst nicht doppelt zum HaBanner: Der warnt ALLE Geräte bei Notbetrieb.
 * Die Ampel ist der ruhige Blick der Verwaltung auf alles, was sonst still
 * kaputtgeht: Spiegelung nicht synchron, Platte voll, Sicherung hängt,
 * Tablet fehlt, Zertifikat läuft ab.
 */
export type Stufe = 'ok' | 'warn' | 'crit';

export interface ServerZustand {
	knoten: string | null;
	gitSha: string | null;
	jetzt: number;
	gestartetAm: number;
	ha: { lage: 'einzelbetrieb' | 'ok' | 'ohne_reserve' | 'schreibgeschuetzt' | 'unbekannt'; standbys: number; synchron: number };
	platte: { belegtProzent: number; freiBytes: number } | null;
	dbBytes: number | null;
	sicherung: {
		eingeschaltet: boolean;
		intervallMinuten: number;
		letzteAm: number | null;
		fehlerAm: number | null;
		fehler: string | null;
	};
	geraete: { online: number; fehlend: string[] };
	zertifikat: { gueltigBis: string; restTage: number } | null;
}

export type PunktSchluessel =
	| 'ampel.ha.einzel'
	| 'ampel.ha.ok'
	| 'ampel.ha.nichtSynchron'
	| 'ampel.ha.ohneReserve'
	| 'ampel.ha.schreibgeschuetzt'
	| 'ampel.ha.unbekannt'
	| 'ampel.platte'
	| 'ampel.sicherung.aus'
	| 'ampel.sicherung.fehler'
	| 'ampel.sicherung.ersteFolgt'
	| 'ampel.sicherung.keine'
	| 'ampel.sicherung.alt'
	| 'ampel.sicherung.ok'
	| 'ampel.geraete.ok'
	| 'ampel.geraete.fehlen'
	| 'ampel.zertifikat.ok'
	| 'ampel.zertifikat.bald'
	| 'ampel.zertifikat.abgelaufen';

export interface Punkt {
	bereich: 'ha' | 'platte' | 'sicherung' | 'geraete' | 'zertifikat';
	stufe: Stufe;
	schluessel: PunktSchluessel;
	werte: Record<string, string | number>;
}

const RANG: Record<Stufe, number> = { ok: 0, warn: 1, crit: 2 };

function gb(bytes: number): string {
	return `${(bytes / 1024 ** 3).toFixed(bytes < 10 * 1024 ** 3 ? 1 : 0)} GB`;
}

export function punkteAus(z: ServerZustand): Punkt[] {
	const p: Punkt[] = [];

	const ha = z.ha;
	if (ha.lage === 'einzelbetrieb') p.push({ bereich: 'ha', stufe: 'ok', schluessel: 'ampel.ha.einzel', werte: {} });
	else if (ha.lage === 'ok' && ha.synchron > 0) p.push({ bereich: 'ha', stufe: 'ok', schluessel: 'ampel.ha.ok', werte: {} });
	else if (ha.lage === 'ok') p.push({ bereich: 'ha', stufe: 'warn', schluessel: 'ampel.ha.nichtSynchron', werte: {} });
	else if (ha.lage === 'ohne_reserve') p.push({ bereich: 'ha', stufe: 'crit', schluessel: 'ampel.ha.ohneReserve', werte: {} });
	else if (ha.lage === 'schreibgeschuetzt') p.push({ bereich: 'ha', stufe: 'crit', schluessel: 'ampel.ha.schreibgeschuetzt', werte: {} });
	else p.push({ bereich: 'ha', stufe: 'warn', schluessel: 'ampel.ha.unbekannt', werte: {} });

	if (z.platte) {
		const prozent = z.platte.belegtProzent;
		p.push({
			bereich: 'platte',
			stufe: prozent >= 95 ? 'crit' : prozent >= 85 ? 'warn' : 'ok',
			schluessel: 'ampel.platte',
			werte: { prozent, frei: gb(z.platte.freiBytes) }
		});
	}

	const s = z.sicherung;
	const intervallMs = Math.max(1, s.intervallMinuten) * 60_000;
	if (!s.eingeschaltet) {
		p.push({ bereich: 'sicherung', stufe: 'warn', schluessel: 'ampel.sicherung.aus', werte: {} });
	} else if (s.fehlerAm != null && (s.letzteAm == null || s.fehlerAm > s.letzteAm)) {
		p.push({ bereich: 'sicherung', stufe: 'crit', schluessel: 'ampel.sicherung.fehler', werte: { fehler: s.fehler ?? '' } });
	} else if (s.letzteAm == null) {
		// Frisch gestartet: Die erste Sicherung kommt erst nach einem Intervall.
		const wartet = z.jetzt - z.gestartetAm < 2 * intervallMs;
		p.push({
			bereich: 'sicherung',
			stufe: wartet ? 'ok' : 'warn',
			schluessel: wartet ? 'ampel.sicherung.ersteFolgt' : 'ampel.sicherung.keine',
			werte: {}
		});
	} else if (z.jetzt - s.letzteAm > 2 * intervallMs) {
		p.push({
			bereich: 'sicherung',
			stufe: 'warn',
			schluessel: 'ampel.sicherung.alt',
			werte: { minuten: Math.round((z.jetzt - s.letzteAm) / 60_000) }
		});
	} else {
		p.push({ bereich: 'sicherung', stufe: 'ok', schluessel: 'ampel.sicherung.ok', werte: { am: s.letzteAm } });
	}

	const g = z.geraete;
	if (g.fehlend.length > 0) {
		p.push({
			bereich: 'geraete',
			stufe: 'warn',
			schluessel: 'ampel.geraete.fehlen',
			werte: { anzahl: g.fehlend.length, namen: g.fehlend.join(', ') }
		});
	} else {
		p.push({ bereich: 'geraete', stufe: 'ok', schluessel: 'ampel.geraete.ok', werte: { anzahl: g.online } });
	}

	if (z.zertifikat) {
		const tage = z.zertifikat.restTage;
		p.push({
			bereich: 'zertifikat',
			stufe: tage <= 0 ? 'crit' : tage < 14 ? 'warn' : 'ok',
			schluessel: tage <= 0 ? 'ampel.zertifikat.abgelaufen' : tage < 14 ? 'ampel.zertifikat.bald' : 'ampel.zertifikat.ok',
			werte: { tage }
		});
	}

	return p;
}

/** Die schlechteste Stufe aller Punkte -- das ist die Farbe der Ampel. */
export function gesamtStufe(punkte: Punkt[]): Stufe {
	return punkte.reduce<Stufe>((schlimmste, p) => (RANG[p.stufe] > RANG[schlimmste] ? p.stufe : schlimmste), 'ok');
}
