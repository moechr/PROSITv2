import PDFDocument from 'pdfkit';
import { FEST_ZEITZONE } from '../zeit.js';
import { achsenwerte, berichtTage, MINUTE, STUNDE, VIERTELSTUNDE, type BerichtTag } from './berichtDaten.js';
import type { ReportSummary } from './buildReportSummary.js';
import type { Verlauf } from './buildVerlauf.js';

/**
 * Festbericht als PDF mit allen Kennzahlen der Auswertung. Auf dem Server
 * gezeichnet statt über den Druckdialog des Browsers, damit er auf jedem Gerät
 * gleich aussieht und auch am Handy mit einem Tipp fertig ist.
 *
 * Schrift ist das eingebaute Helvetica: braucht keine Schriftdatei, kennt aber
 * nur westeuropäische Zeichen (`druckbar` fängt den Rest ab).
 */
export type BerichtSprache = 'de' | 'en';

export interface BerichtOptionen {
	festname: string;
	sprache: BerichtSprache;
	/** Kasseneingänge je Bedienung mit Namen und Trinkgeld, abwählbar zum Weitergeben. */
	mitBedienungen: boolean;
	erstellt: Date;
}

const TEXTE = {
	de: {
		bericht: 'Festbericht',
		erstellt: 'Erstellt am',
		seite: (n: number, von: number) => `Seite ${n} von ${von}`,
		bezahlt: 'Bezahlt',
		offen: 'Noch offen',
		bestellungen: 'Bestellungen',
		spitze: 'Stärkste Viertelstunde',
		verlauf: 'Wann wurde bestellt?',
		verlaufText: 'Bestellwert je Viertelstunde. Stornos zählen nicht mit.',
		stau: 'Wo hat es sich gestaut?',
		stauText: 'Bestellte, noch nicht fertige Artikel.',
		stauOhne: (s: string) => ` Ohne ${s}: Dort schließt schon der Bondruck den Artikel ab.`,
		station: 'Ausgabestelle',
		meisteOffen: 'Meiste offen',
		um: 'um',
		typisch: 'Wartezeit typisch',
		langsam: 'Langsamste 10 % ab',
		verkauf: 'Was wurde verkauft?',
		verkaufText: 'Menge nach Bestellung, Erlös nach Bezahlung. Dauer von der Bestellung bis fertig.',
		erloes: 'Erlös',
		anteil: 'Anteil',
		kategorie: 'Kategorie',
		artikel: 'Artikel',
		menge: 'Menge',
		tische: 'Tische über den Abend',
		tischeText: 'Von der ersten bis zur letzten Bestellung, jeder Punkt ist eine Bestellung. Pause: längster Abstand dazwischen.',
		tisch: 'Tisch',
		anzahl: 'Best.',
		wert: 'Bestellwert',
		rang: 'Rang',
		kasse: 'Kasseneingänge je Bedienung',
		bedienung: 'Bedienung',
		betrag: 'Betrag',
		trinkgeld: 'Trinkgeld',
		vorgaenge: 'Vorgänge',
		ohneKategorie: 'Ohne Kategorie',
		uebrige: 'Übrige',
		bestellwert: 'Bestellwert',
		artikelGesamt: 'Artikel',
		zahlungen: 'Zahlungen',
		trinkgeldGesamt: 'Trinkgeld',
		jeStunde: 'Wartezeit je Stunde',
		bestelltAb: 'Bestellt ab',
		laengste: 'Längste',
		vorhersage: 'Wie gut war die Wartezeit-Vorhersage?',
		vorhersageText: 'Vergleich der Schätzung beim Bestellen mit der tatsächlichen Dauer bis fertig, Durchschnittswerte.',
		ausgewertet: 'Ausgewertete Positionen',
		vorhergesagt: 'Vorhergesagt',
		tatsaechlich: 'Tatsächlich',
		abweichung: 'Abweichung',
		dauerArtikel: 'Ø Dauer',
		bestand: 'Bestand',
		raeume: 'Räume',
		raum: 'Raum',
		jeTisch: 'je Tisch',
		pause: 'Pause',
		leer: 'Noch keine Bestellungen.',
		minuten: (m: number) => (m < 60 ? `${m} Min` : `${Math.floor(m / 60)} Std. ${m % 60} Min`)
	},
	en: {
		bericht: 'Event report',
		erstellt: 'Created on',
		seite: (n: number, von: number) => `Page ${n} of ${von}`,
		bezahlt: 'Paid',
		offen: 'Outstanding',
		bestellungen: 'Orders',
		spitze: 'Busiest quarter hour',
		verlauf: 'When were orders placed?',
		verlaufText: 'Order value per quarter hour. Cancelled items are not counted.',
		stau: 'Where did orders pile up?',
		stauText: 'Items ordered but not yet ready.',
		stauOhne: (s: string) => ` Without ${s}: printing the ticket already completes the item there.`,
		station: 'Station',
		meisteOffen: 'Most open',
		um: 'at',
		typisch: 'Typical wait',
		langsam: 'Slowest 10% from',
		verkauf: 'What was sold?',
		verkaufText: 'Quantity as ordered, revenue as paid. Time from order until ready.',
		erloes: 'Revenue',
		anteil: 'Share',
		kategorie: 'Category',
		artikel: 'Product',
		menge: 'Quantity',
		tische: 'Tables over the evening',
		tischeText: 'From the first to the last order; each dot is one order. Gap: longest time in between.',
		tisch: 'Table',
		anzahl: 'Orders',
		wert: 'Order value',
		rang: 'Rank',
		kasse: 'Takings per waiter',
		bedienung: 'Waiter',
		betrag: 'Amount',
		trinkgeld: 'Tip',
		vorgaenge: 'Payments',
		ohneKategorie: 'No category',
		uebrige: 'Other',
		bestellwert: 'Order value',
		artikelGesamt: 'Items',
		zahlungen: 'Payments',
		trinkgeldGesamt: 'Tips',
		jeStunde: 'Wait per hour',
		bestelltAb: 'Ordered from',
		laengste: 'Longest',
		vorhersage: 'How good was the wait estimate?',
		vorhersageText: 'The estimate at order time compared with the actual time until ready, averages.',
		ausgewertet: 'Items evaluated',
		vorhergesagt: 'Predicted',
		tatsaechlich: 'Actual',
		abweichung: 'Deviation',
		dauerArtikel: 'Avg. time',
		bestand: 'Stock',
		raeume: 'Rooms',
		raum: 'Room',
		jeTisch: 'per table',
		pause: 'Gap',
		leer: 'No orders yet.',
		minuten: (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`)
	}
} as const;

/** Wie im Browser (tokens.css): feste Reihenfolge, benachbarte auch bei Farbsehschwäche unterscheidbar. */
const REIHEN = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const AKZENT = '#2b3a67';
const BALKEN = '#aab0c2';
const TEXT = '#1b1b18';
const GRAU = '#6b6862';
const LINIE = '#dedcd6';
const FLAECHE = '#f7f6f3';

const LINKS = 48;
const OBEN = 48;
const BREITE = 595.28 - 2 * LINKS;
/** Darunter steht nur noch die Fußzeile. */
const UNTEN = 841.89 - 64;

/** Was Helvetica (WinAnsi) nicht kennt: Akzent weglassen, sonst "?". */
export function druckbar(text: string): string {
	return [...text.normalize('NFC')]
		.map((z) => {
			if (/[\u0020-\u007e\u00a0-\u00ff€‚„…–—‘’“”•™ŠšŽžŒœŸƒ†‡‰‹›]/.test(z)) return z;
			const grund = z.normalize('NFD')[0];
			return /[\u0020-\u007e]/.test(grund) ? grund : '?';
		})
		.join('');
}

interface Spalte {
	titel: string;
	breite: number;
	rechts?: boolean;
}

export async function berichtPdf(summary: ReportSummary, verlauf: Verlauf, optionen: BerichtOptionen): Promise<Buffer> {
	const { sprache } = optionen;
	const x = TEXTE[sprache];
	const gebiet = sprache === 'en' ? 'en-GB' : 'de-DE';
	const uhr = new Intl.DateTimeFormat(gebiet, { timeZone: FEST_ZEITZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
	const uhrzeit = (ms: number) => uhr.format(ms);
	const zahl = (n: number, stellen = 0) => n.toLocaleString(gebiet, { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
	const euro = (n: number, stellen = 2) => (sprache === 'en' ? `€${zahl(n, stellen)}` : `${zahl(n, stellen)} €`);
	const dauer = (ms: number | null) => (ms === null ? '–' : x.minuten(Math.round(ms / MINUTE)));
	const abend = (datum: string) =>
		new Date(`${datum}T12:00:00Z`).toLocaleDateString(gebiet, { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });

	const tage = berichtTage(verlauf, optionen.erstellt.getTime(), REIHEN.length);
	const kategorieName = (platz: number) =>
		verlauf.kategorien.length >= REIHEN.length && platz === REIHEN.length - 1 ? x.uebrige : (verlauf.kategorien[platz] ?? x.ohneKategorie);

	const doc = new PDFDocument({
		size: 'A4',
		// Ränder 0: Umbruch macht der Bericht selbst, sonst hängt pdfkit an der Fußzeile leere Seiten an.
		margin: 0,
		bufferPages: true,
		info: { Title: `${x.bericht} ${optionen.festname}`, Creator: 'PROSIT', CreationDate: optionen.erstellt }
	});
	const teile: Buffer[] = [];
	const fertig = new Promise<Buffer>((resolve, reject) => {
		doc.on('data', (teil: Buffer) => teile.push(teil));
		doc.on('end', () => resolve(Buffer.concat(teile)));
		doc.on('error', reject);
	});

	let y = OBEN;

	/** Einzeilig, zu Langes mit "…" gekürzt. `oben` ist die Oberkante der Zeile. */
	function schreibe(
		text: string,
		links: number,
		oben: number,
		{ groesse = 9, farbe = TEXT, fett = false, breite, seite = 'left' }: { groesse?: number; farbe?: string; fett?: boolean; breite?: number; seite?: 'left' | 'right' | 'center' } = {}
	) {
		doc.font(fett ? 'Helvetica-Bold' : 'Helvetica').fontSize(groesse).fillColor(farbe);
		let t = druckbar(text);
		if (breite !== undefined && doc.widthOfString(t) > breite) {
			while (t.length > 1 && doc.widthOfString(`${t}…`) > breite) t = t.slice(0, -1);
			t = `${t.trimEnd()}…`;
		}
		const w = doc.widthOfString(t);
		const ab = breite === undefined ? (seite === 'right' ? -w : seite === 'center' ? -w / 2 : 0) : seite === 'right' ? breite - w : seite === 'center' ? (breite - w) / 2 : 0;
		doc.text(t, links + ab, oben, { lineBreak: false });
	}

	function linie(x1: number, y1: number, x2: number, y2: number, farbe = LINIE) {
		doc.moveTo(x1, y1).lineTo(x2, y2).lineWidth(0.6).strokeColor(farbe).stroke();
	}

	function neueSeite() {
		doc.addPage();
		y = OBEN;
	}

	/** Neue Seite, wenn der nächste Block nicht mehr ganz passt. */
	function platz(hoehe: number) {
		if (y + hoehe > UNTEN) neueSeite();
	}

	function ueberschrift(titel: string, text: string, braucht: number) {
		platz(braucht + 36);
		schreibe(titel, LINKS, y, { groesse: 13, fett: true });
		schreibe(text, LINKS, y + 17, { farbe: GRAU, breite: BREITE });
		y += 36;
	}

	function zwischentitel(titel: string) {
		platz(16 + 17 + 2 * 15);
		schreibe(titel, LINKS, y, { groesse: 10, fett: true });
		y += 16;
	}

	function legende(eintraege: { name: string; farbe: string }[]) {
		let links = LINKS;
		for (const e of eintraege) {
			const breite = doc.font('Helvetica').fontSize(8.5).widthOfString(druckbar(e.name)) + 26;
			if (links > LINKS && links + breite > LINKS + BREITE) {
				links = LINKS;
				y += 13;
			}
			doc.roundedRect(links, y + 0.5, 8, 8, 2).fill(e.farbe);
			schreibe(e.name, links + 12, y, { groesse: 8.5 });
			links += breite;
		}
		y += 16;
	}

	function tabellenkopf(spalten: Spalte[]) {
		let links = LINKS;
		for (const s of spalten) {
			schreibe(s.titel, links, y, { groesse: 8, farbe: GRAU, fett: true, breite: s.rechts ? s.breite : s.breite - 6, seite: s.rechts ? 'right' : 'left' });
			links += s.breite;
		}
		y += 13;
		linie(LINKS, y, LINKS + BREITE, y);
		y += 4;
	}

	function tabelle(spalten: Spalte[], zeilen: string[][], fett = (_: number) => false) {
		platz(17 + 2 * 15);
		tabellenkopf(spalten);
		zeilen.forEach((zeile, i) => {
			if (y + 15 > UNTEN) {
				neueSeite();
				tabellenkopf(spalten);
			}
			let links = LINKS;
			spalten.forEach((s, k) => {
				schreibe(zeile[k], links, y, { breite: s.rechts ? s.breite : s.breite - 6, seite: s.rechts ? 'right' : 'left', fett: fett(i) });
				links += s.breite;
			});
			y += 11;
			linie(LINKS, y, LINKS + BREITE, y);
			y += 4;
		});
		y += 16;
	}

	/** Rahmen mit Werteachse und Stunden; liefert die Umrechnung auf Punkte. */
	function diagramm(tag: BerichtTag, hoehe: number, max: number, format: (n: number) => string) {
		const links = LINKS + 40;
		const breite = BREITE - 40;
		const oben = y + 12;
		const unten = oben + hoehe;
		const werte = achsenwerte(max);
		const spitze = werte[werte.length - 1];
		const vy = (n: number) => unten - (n / spitze) * hoehe;
		const vx = (ms: number) => links + ((ms - tag.von) / (tag.bis - tag.von)) * breite;
		for (const w of werte) {
			linie(links, vy(w), links + breite, vy(w));
			schreibe(format(w), links - 6, vy(w) - 4, { groesse: 7.5, farbe: GRAU, seite: 'right' });
		}
		stunden(tag, vx, unten + 5);
		y = unten + 36;
		return { vx, vy, unten };
	}

	function stunden(tag: BerichtTag, vx: (ms: number) => number, oben: number) {
		const anzahl = (tag.bis - tag.von) / STUNDE;
		const schritt = Math.ceil(anzahl / 14);
		for (let i = 0; i <= anzahl; i += schritt) schreibe(uhrzeit(tag.von + i * STUNDE), vx(tag.von + i * STUNDE), oben, { groesse: 7.5, farbe: GRAU, seite: i === anzahl ? 'right' : 'center' });
	}

	// ---- Kopf
	doc.rect(0, 0, 595.28, 6).fill(AKZENT);
	schreibe(x.bericht.toUpperCase(), LINKS, y, { groesse: 9, fett: true, farbe: AKZENT });
	schreibe(optionen.festname, LINKS, y + 14, { groesse: 24, fett: true, breite: BREITE });
	if (tage.length > 0) {
		const zeitraum = tage.length === 1 ? abend(tage[0].datum) : `${abend(tage[0].datum)} – ${abend(tage[tage.length - 1].datum)}`;
		schreibe(zeitraum, LINKS, y + 44, { groesse: 11, farbe: GRAU, breite: BREITE });
	}
	y += 72;

	// ---- Kennzahlen
	const viertelstunde = (tag: BerichtTag) => `${uhrzeit(tag.von + tag.spitze * VIERTELSTUNDE)}–${uhrzeit(tag.von + (tag.spitze + 1) * VIERTELSTUNDE)}`;
	const summe = (saeule: number[]) => saeule.reduce((a, b) => a + b, 0);
	const staerkster = tage.reduce<BerichtTag | null>((a, b) => (a && summe(a.saeulen[a.spitze]) >= summe(b.saeulen[b.spitze]) ? a : b), null);
	const kacheln: [string, string][] = [
		[x.bezahlt, euro(summary.revenue.total)],
		[x.offen, euro(summary.revenue.outstanding)],
		[x.trinkgeldGesamt, euro(summary.cashierTotals.reduce((n, k) => n + k.tipAmount, 0))],
		[x.zahlungen, zahl(summary.cashierTotals.reduce((n, k) => n + k.paymentCount, 0))],
		[x.bestellwert, euro(tage.reduce((n, t) => n + t.wert, 0))],
		[x.bestellungen, zahl(tage.reduce((n, t) => n + t.bestellungen, 0))],
		[x.artikelGesamt, zahl(tage.reduce((n, t) => n + t.artikel, 0))],
		[x.spitze, staerkster ? viertelstunde(staerkster) : '–']
	];
	const kachel = (BREITE - 3 * 10) / 4;
	kacheln.forEach(([titel, wert], i) => {
		const links = LINKS + (i % 4) * (kachel + 10);
		const oben = y + Math.floor(i / 4) * 58;
		doc.roundedRect(links, oben, kachel, 48, 5).fill(FLAECHE);
		schreibe(titel, links + 10, oben + 10, { groesse: 8, farbe: GRAU, breite: kachel - 16 });
		schreibe(wert, links + 10, oben + 24, { groesse: 14, fett: true, breite: kachel - 16 });
	});
	y += 130;

	if (tage.length === 0) schreibe(x.leer, LINKS, y, { groesse: 11, farbe: GRAU });

	// ---- Verlauf und Stau, je Abend
	const abendZusatz = (tag: BerichtTag) => (tage.length > 1 ? ` · ${abend(tag.datum)}` : '');
	for (const tag of tage) {
		ueberschrift(x.verlauf + abendZusatz(tag), x.verlaufText, 230);
		legende(tag.reihen.map((r) => ({ name: kategorieName(r), farbe: REIHEN[r] })));
		const summen = tag.saeulen.map(summe);
		const d = diagramm(tag, 150, summen[tag.spitze], (n) => euro(n, 0));
		const dicke = Math.min(16, (d.vx(tag.von + VIERTELSTUNDE) - d.vx(tag.von)) * 0.72);
		tag.saeulen.forEach((saeule, i) => {
			const links = d.vx(tag.von + (i + 0.5) * VIERTELSTUNDE) - dicke / 2;
			let sockel = 0;
			saeule.forEach((wert, k) => {
				if (wert <= 0) return;
				const unten = d.vy(sockel) - (sockel > 0 ? 1 : 0);
				sockel += wert;
				const oben = Math.min(unten - 0.5, d.vy(sockel));
				doc.rect(links, oben, dicke, unten - oben).fill(REIHEN[tag.reihen[k]]);
			});
		});
		schreibe(euro(summen[tag.spitze], 0), d.vx(tag.von + (tag.spitze + 0.5) * VIERTELSTUNDE), d.vy(summen[tag.spitze]) - 11, { groesse: 8, fett: true, seite: 'center' });

		if (tag.stau.length > 0) {
			ueberschrift(x.stau + abendZusatz(tag), x.stauText + (tag.ohneStau.length > 0 ? x.stauOhne(tag.ohneStau.join(', ')) : ''), 210);
			if (tag.stau.length > 1) legende(tag.stau.map((s) => ({ name: s.name, farbe: REIHEN[s.platz] })));
			const s = diagramm(tag, 110, Math.max(...tag.stau.map((st) => st.max)), (n) => zahl(n));
			for (const st of tag.stau) {
				st.werte.forEach((wert, i) => (i === 0 ? doc.moveTo(s.vx(tag.zeitpunkte[i]), s.vy(wert)) : doc.lineTo(s.vx(tag.zeitpunkte[i]), s.vy(wert))));
				doc.lineWidth(1.5).lineJoin('round').strokeColor(REIHEN[st.platz]).stroke();
			}
			tabelle(
				[
					{ titel: x.station, breite: BREITE - 330 },
					{ titel: x.meisteOffen, breite: 110, rechts: true },
					{ titel: x.typisch, breite: 110, rechts: true },
					{ titel: x.langsam, breite: 110, rechts: true }
				],
				tag.stau.map((st) => [st.name, st.max > 0 ? `${zahl(st.max)} ${x.um} ${uhrzeit(st.maxUm)}` : '0', dauer(st.typisch), dauer(st.langsam)])
			);
			zwischentitel(x.jeStunde);
			tabelle(
				[
					{ titel: x.bestelltAb, breite: 90 },
					{ titel: x.station, breite: BREITE - 360 },
					{ titel: x.menge, breite: 70, rechts: true },
					{ titel: x.typisch, breite: 110, rechts: true },
					{ titel: x.laengste, breite: 90, rechts: true }
				],
				tag.stau.flatMap((st) => st.stunden.map((h) => [uhrzeit(h.stunde), st.name, zahl(h.menge), dauer(h.typisch), dauer(h.laengste)]))
			);
		}
	}

	// ---- Wartezeit-Vorhersage
	const guete = summary.waitEstimateAccuracy;
	if (guete) {
		ueberschrift(x.vorhersage, x.vorhersageText, 17 + 2 * 15);
		tabelle(
			[
				{ titel: x.ausgewertet, breite: BREITE - 330 },
				{ titel: x.vorhergesagt, breite: 110, rechts: true },
				{ titel: x.tatsaechlich, breite: 110, rechts: true },
				{ titel: x.abweichung, breite: 110, rechts: true }
			],
			[[zahl(guete.sampleSize), dauer(guete.meanPredictedSeconds * 1000), dauer(guete.meanActualSeconds * 1000), dauer(guete.meanAbsoluteErrorSeconds * 1000)]]
		);
	}

	// ---- Verkauf
	const gesamt = summary.revenue.total;
	// Auch Artikel ohne Verkauf, wenn sie einen Bestand oder eine Dauer haben -- sonst fehlte genau das, was übrig blieb.
	const artikel = new Map([...summary.stock, ...summary.throughput, ...summary.quantities].map((a) => [a.productId, a]));
	if (artikel.size > 0) {
		ueberschrift(x.verkauf, x.verkaufText, 120);
		const groesste = Math.max(1, ...summary.revenue.byCategory.map((k) => k.amount));
		for (const k of summary.revenue.byCategory) {
			platz(18);
			schreibe(kategorieAnzeige(k.label), LINKS, y, { breite: 110 });
			doc.roundedRect(LINKS + 118, y - 0.5, Math.max(2, (k.amount / groesste) * (BREITE - 118 - 120)), 10, 2).fill(AKZENT);
			schreibe(euro(k.amount), LINKS + BREITE - 112, y, { breite: 66, seite: 'right', fett: true });
			schreibe(`${zahl(gesamt > 0 ? (k.amount / gesamt) * 100 : 0)} %`, LINKS + BREITE - 40, y, { breite: 40, seite: 'right', farbe: GRAU });
			y += 18;
		}
		y += 12;

		const erloes = new Map(summary.revenue.byProduct.map((p) => [p.key, p.amount]));
		const rang = (name: string) => {
			const i = verlauf.kategorien.indexOf(name);
			return i === -1 ? verlauf.kategorien.length : i;
		};
		const menge = new Map(summary.quantities.map((a) => [a.productId, a.qty]));
		const zubereitung = new Map(summary.throughput.map((a) => [a.productId, a.avgPrepSeconds]));
		const bestand = new Map(summary.stock.map((a) => [a.productId, a.stock]));
		const sortiert = [...artikel.values()].sort(
			(a, b) => rang(a.categoryName) - rang(b.categoryName) || (menge.get(b.productId) ?? 0) - (menge.get(a.productId) ?? 0)
		);
		const mitBestand = bestand.size > 0;
		tabelle(
			[
				{ titel: x.artikel, breite: BREITE - (mitBestand ? 355 : 305) },
				{ titel: x.kategorie, breite: 80 },
				{ titel: x.station, breite: 80 },
				{ titel: x.menge, breite: 40, rechts: true },
				{ titel: x.erloes, breite: 60, rechts: true },
				{ titel: x.dauerArtikel, breite: 45, rechts: true },
				...(mitBestand ? [{ titel: x.bestand, breite: 50, rechts: true }] : [])
			],
			sortiert.map((a) => {
				const sekunden = zubereitung.get(a.productId);
				const uebrig = bestand.get(a.productId);
				return [
					a.productName,
					kategorieAnzeige(a.categoryName),
					a.stationName ?? '–',
					zahl(menge.get(a.productId) ?? 0),
					euro(erloes.get(a.productId) ?? 0),
					sekunden === undefined ? '–' : sekunden < 60 ? `${Math.round(sekunden)} s` : dauer(sekunden * 1000),
					...(mitBestand ? [uebrig === undefined ? '–' : zahl(uebrig)] : [])
				];
			})
		);
	}

	/** Die Auswertung liefert den Ersatznamen immer deutsch. */
	function kategorieAnzeige(name: string): string {
		return name === TEXTE.de.ohneKategorie ? x.ohneKategorie : name;
	}

	// ---- Tische, je Abend
	const ZEILE = 15;
	for (const tag of tage) {
		if (tag.tische.length === 0) continue;
		const raeume = [...new Set(tag.tische.map((t) => t.raum))];
		const mehrereRaeume = raeume.length > 1;
		if (mehrereRaeume) {
			ueberschrift(x.raeume + abendZusatz(tag), '', 17 + 2 * 15);
			y -= 14;
			tabelle(
				[
					{ titel: x.raum, breite: BREITE - 270 },
					{ titel: x.wert, breite: 100, rechts: true },
					{ titel: x.jeTisch, breite: 90, rechts: true },
					{ titel: x.bestellungen, breite: 80, rechts: true }
				],
				raeume.map((raum) => {
					const eigene = tag.tische.filter((t) => t.raum === raum);
					const wert = eigene.reduce((n, t) => n + t.wert, 0);
					return [raum, euro(wert), euro(wert / eigene.length), zahl(eigene.reduce((n, t) => n + t.bestellungen.length, 0))];
				})
			);
		}
		ueberschrift(x.tische + abendZusatz(tag), x.tischeText, 17 + 4 * ZEILE);
		const zeilen = tag.tische.flatMap((t, i) => (mehrereRaeume && t.raum !== tag.tische[i - 1]?.raum ? [t.raum, t] : [t]));
		const links = LINKS + 82;
		const breite = BREITE - 82 - 208;
		const vx = (ms: number) => links + ((ms - tag.von) / (tag.bis - tag.von)) * breite;
		const rechts = LINKS + BREITE - 200;

		const kopf = () => {
			const grau = { groesse: 8, farbe: GRAU, fett: true, seite: 'right' as const };
			schreibe(x.tisch, LINKS, y, { ...grau, seite: 'left' });
			const anzahl = (tag.bis - tag.von) / STUNDE;
			const schritt = Math.ceil(anzahl / 6);
			for (let i = 0; i <= anzahl; i += schritt) schreibe(uhrzeit(tag.von + i * STUNDE), vx(tag.von + i * STUNDE), y, { groesse: 7, farbe: GRAU, seite: 'center' });
			schreibe(x.anzahl, rechts, y, { ...grau, breite: 36 });
			schreibe(x.pause, rechts + 36, y, { ...grau, breite: 64 });
			schreibe(x.wert, rechts + 100, y, { ...grau, breite: 68 });
			schreibe(x.rang, rechts + 168, y, { ...grau, breite: 32 });
			y += 13;
			linie(LINKS, y, LINKS + BREITE, y);
			y += 3;
		};
		kopf();
		for (const z of zeilen) {
			// Eine Raumüberschrift nicht allein unten stehen lassen.
			if (y + (typeof z === 'string' ? 2 : 1) * ZEILE > UNTEN) {
				neueSeite();
				kopf();
			}
			if (typeof z === 'string') {
				schreibe(z, LINKS, y + 3, { fett: true });
				y += ZEILE;
				continue;
			}
			// "Tisch 100 · Musik": Hat der Tisch einen Namen, reicht die Nummer davor.
			const name = z.name.replace(/^Tisch (?=\d+ ·)/, '').replace(/^Tisch (?=\d)/, `${x.tisch} `);
			schreibe(name, LINKS, y + 3, { breite: 72 });
			const von = vx(z.bestellungen[0]) - 3;
			doc.roundedRect(von, y + 2.5, vx(z.bestellungen[z.bestellungen.length - 1]) + 3 - von, 9, 2.5).fill(BALKEN);
			for (const b of z.bestellungen) doc.circle(vx(b), y + 7, 1.7).fill(TEXT);
			schreibe(zahl(z.bestellungen.length), rechts, y + 3, { breite: 36, seite: 'right' });
			schreibe(dauer(z.pause), rechts + 36, y + 3, { breite: 64, seite: 'right' });
			schreibe(euro(z.wert), rechts + 100, y + 3, { breite: 68, seite: 'right' });
			schreibe(`${z.rang}.`, rechts + 168, y + 3, { breite: 32, seite: 'right', fett: z.rang <= 3, farbe: z.rang <= 3 ? TEXT : GRAU });
			y += ZEILE;
		}
		y += 20;
	}

	// ---- Kasseneingänge
	if (optionen.mitBedienungen && summary.cashierTotals.length > 0) {
		ueberschrift(x.kasse, '', 17 + 2 * 15);
		y -= 14;
		tabelle(
			[
				{ titel: x.bedienung, breite: BREITE - 270 },
				{ titel: x.betrag, breite: 100, rechts: true },
				{ titel: x.trinkgeld, breite: 90, rechts: true },
				{ titel: x.vorgaenge, breite: 80, rechts: true }
			],
			summary.cashierTotals.map((k) => [k.waiterName, euro(k.amount), euro(k.tipAmount), zahl(k.paymentCount)])
		);
	}

	// ---- Fußzeile
	const { start, count } = doc.bufferedPageRange();
	const erstellt = optionen.erstellt.toLocaleString(gebiet, { timeZone: FEST_ZEITZONE, dateStyle: 'medium', timeStyle: 'short' });
	for (let i = 0; i < count; i++) {
		doc.switchToPage(start + i);
		linie(LINKS, 841.89 - 46, LINKS + BREITE, 841.89 - 46);
		schreibe(`${optionen.festname} · ${x.erstellt} ${erstellt} · PROSIT`, LINKS, 841.89 - 38, { groesse: 7.5, farbe: GRAU, breite: BREITE - 80 });
		schreibe(x.seite(i + 1, count), LINKS + BREITE, 841.89 - 38, { groesse: 7.5, farbe: GRAU, seite: 'right' });
	}

	doc.end();
	return fertig;
}
