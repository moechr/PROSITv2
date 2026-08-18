import type { APIRequestContext } from '@playwright/test';

/**
 * Trial-Branch "experiment/token-auth" (hands-on gewünscht 2026-08-18) --
 * `POST /orders` verlangt jetzt ein gültiges Token (siehe
 * apps/server/src/auth/requireAuth.ts). Specs, die eine Bestellung direkt
 * über die API statt über die echte Login-Seite aufgeben (Fixture-Aufbau,
 * nicht Prüfgegenstand), brauchen dafür ein echtes Token -- dieselbe
 * Anmeldung, die die Bedienung sonst über `/` bekäme.
 */

const API_BASE = 'http://localhost:3000';

/** `Authorization`-Header für die angegebene Person (Default: "Manuel", ohne hinterlegten PIN in der Dev-DB). */
export async function bearerHeader(request: APIRequestContext, staffName = 'Manuel'): Promise<{ Authorization: string }> {
	const { staff } = await request.get(`${API_BASE}/staff`).then((r) => r.json());
	const person = staff.find((s: { name: string }) => s.name === staffName);
	if (!person) throw new Error(`Testperson "${staffName}" nicht gefunden -- Seed/Dev-DB prüfen.`);

	const res = await request.post(`${API_BASE}/login`, { data: { staffId: person.id } });
	const { token } = await res.json();
	return { Authorization: `Bearer ${token}` };
}
