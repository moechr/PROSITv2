import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.js';

describe('Konfiguration der Zentrale', () => {
	it('wirft unvollständige Einträge weg, statt am ganzen Rest zu scheitern', () => {
		// Eine von Hand bearbeitete Datei ist der Normalfall, nicht die
		// Ausnahme -- ein halber Eintrag darf nicht die übrigen Systeme
		// unerreichbar machen.
		const config = parseConfig(
			JSON.stringify({
				systeme: [
					{ id: 'a', name: 'Fest', url: 'http://10.0.0.5:3000/', token: 't', personName: 'Christoph' },
					{ id: 'b', name: 'Ohne Adresse' },
					{ name: 'Ohne Kennung', url: 'http://x' }
				]
			})
		);
		expect(config.systeme).toHaveLength(1);
		expect(config.systeme[0].name).toBe('Fest');
	});

	it('streift den abschließenden Schrägstrich ab -- sonst entstünde //health', () => {
		const config = parseConfig(JSON.stringify({ systeme: [{ id: 'a', name: 'F', url: 'http://x:3000//' }] }));
		expect(config.systeme[0].url).toBe('http://x:3000');
	});

	it('kommt mit einer leeren Datei zurecht', () => {
		expect(parseConfig('{}').systeme).toEqual([]);
	});
});
