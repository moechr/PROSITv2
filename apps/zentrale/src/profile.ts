import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { profileDir } from './config.js';

/**
 * Der Profilspeicher liegt auf dem **Notebook**, nicht auf einem Server.
 *
 * Das ist eine bewusste Entscheidung gegen die naheliegende Alternative
 * (Profile serverseitig ablegen, Liste in der Verwaltung): Ein Profil auf dem
 * Festserver hilft genau dann nicht, wenn man es braucht -- beim Aufbau eines
 * frisch aufgesetzten oder gerade geleerten Systems. Und zwei Speicherorte für
 * dieselbe Sache wären ein zweiter Ort, der veralten kann. Die Datei-Form hat
 * nebenbei den Vorteil, dass ein Profil kopierbar, versionierbar und ohne
 * dieses Werkzeug lesbar ist.
 *
 * Dateiname = Profilname. Kein Index, keine Datenbank -- ein Verzeichnis mit
 * JSON-Dateien ist hier die ehrlichere Form.
 */

export interface ProfilEintrag {
	name: string;
	dateiname: string;
	groesse: number;
	gespeichertAm: number;
}

/**
 * Aus einem eingegebenen Namen einen Dateinamen machen.
 *
 * Streng, absichtlich: Der Name kommt aus einem Textfeld, und ein Pfad, der
 * daraus `../` übernimmt, schriebe irgendwohin. Deshalb eine Positivliste
 * statt einer Sperrliste.
 */
export function dateinameFuer(name: string): string {
	const sauber = name
		.trim()
		.replace(/[^\p{L}\p{N} _-]/gu, '')
		.replace(/\s+/g, '-')
		.slice(0, 60);
	if (!sauber) throw new Error('Bitte einen Namen für das Profil angeben.');
	return `${sauber}.json`;
}

export function nameAusDateiname(dateiname: string): string {
	return dateiname.replace(/\.json$/i, '');
}

export async function profileListe(dir = profileDir()): Promise<ProfilEintrag[]> {
	let dateien: string[];
	try {
		dateien = await readdir(dir);
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
		throw err;
	}

	const eintraege: ProfilEintrag[] = [];
	for (const dateiname of dateien.filter((d) => d.toLowerCase().endsWith('.json'))) {
		const info = await stat(join(dir, dateiname));
		eintraege.push({
			name: nameAusDateiname(dateiname),
			dateiname,
			groesse: info.size,
			gespeichertAm: info.mtimeMs
		});
	}
	// Neueste zuerst -- beim Aufbau greift man fast immer zum letzten Stand.
	return eintraege.sort((a, b) => b.gespeichertAm - a.gespeichertAm);
}

export async function profilSpeichern(name: string, profil: unknown, dir = profileDir()): Promise<ProfilEintrag> {
	const dateiname = dateinameFuer(name);
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, dateiname), JSON.stringify(profil, null, 2) + '\n', 'utf8');
	const info = await stat(join(dir, dateiname));
	return { name: nameAusDateiname(dateiname), dateiname, groesse: info.size, gespeichertAm: info.mtimeMs };
}

export async function profilLesen(dateiname: string, dir = profileDir()): Promise<unknown> {
	// Erneut über `dateinameFuer`, nicht roh durchgereicht: Auch ein Lesepfad
	// aus einem Textfeld darf nicht aus dem Verzeichnis herausführen.
	const sicher = dateinameFuer(nameAusDateiname(dateiname));
	return JSON.parse(await readFile(join(dir, sicher), 'utf8')) as unknown;
}

export async function profilLoeschen(dateiname: string, dir = profileDir()): Promise<void> {
	const sicher = dateinameFuer(nameAusDateiname(dateiname));
	await rm(join(dir, sicher), { force: true });
}
