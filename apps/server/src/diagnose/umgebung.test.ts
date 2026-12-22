import { describe, expect, it } from 'vitest';
import { umgebungOhneGeheimnisse } from '../routes/diagnose.js';

describe('umgebungOhneGeheimnisse', () => {
	it('lässt Werte von Geheimnissen weg, alles andere bleibt', () => {
		const env = umgebungOhneGeheimnisse({
			AUTH_TOKEN_SECRET: 'geheim',
			DATABASE_URL: 'postgres://prosit:pw@knoten:5432/prosit',
			PG_APP_PASSWORD: 'pw',
			PRINT_AGENT_TOKEN: 't',
			BACKUP_DIR: '/backups',
			KNOTEN_NAME: 'prosit-b'
		});
		expect(JSON.stringify(env)).not.toMatch(/geheim|pw|"t"/);
		expect(env.AUTH_TOKEN_SECRET).toBe('(gesetzt, Wert nicht enthalten)');
		expect(env.BACKUP_DIR).toBe('/backups');
		expect(env.KNOTEN_NAME).toBe('prosit-b');
	});
});
