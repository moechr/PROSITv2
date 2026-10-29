import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		/**
		 * Testdateien NACHEINANDER statt parallel (2026-09-11 aufgeklärt).
		 *
		 * Die Datenbank-Tests laufen gegen dieselbe Entwicklungs-Datenbank, und
		 * der Server nimmt überall das JÜNGSTE Event als das aktuelle
		 * (`currentEventId`). 18 Testdateien legen dafür ihr eigenes Event an,
		 * einige verlassen sich darauf, dass es das jüngste ist
		 * (provisioning.test.ts, deviceRoles.test.ts). Laufen zwei Dateien
		 * gleichzeitig, stiehlt die später gestartete der anderen das
		 * "aktuelle Event" -- die Routen arbeiten dann im falschen, und es
		 * scheitern wechselnd 1-6 Tests mit 403/404, die einzeln immer grün
		 * sind. Lange als "zeitweiser Ausreißer" mitgeschleppt.
		 *
		 * Nacheinander ist der ganze Lauf sogar schneller (gemessen: 22 s statt
		 * gut 60 s parallel), weil die Dateien nicht mehr um dieselbe Datenbank
		 * konkurrieren.
		 */
		fileParallelism: false,
		/**
		 * Die Tests erwarten ein Ereignis direkt nach der Aktion; die Drosselung
		 * der Ereignisse (events/bus.ts) prüft bus.drossel.test.ts eigens.
		 */
		env: { PROSIT_EREIGNIS_ABSTAND_MS: '0' }
	}
});
