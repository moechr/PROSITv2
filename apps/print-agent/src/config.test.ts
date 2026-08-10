import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.js';

describe('parseConfig', () => {
	it('liest eine vollständige Konfiguration', () => {
		const config = parseConfig(
			JSON.stringify({
				serverUrl: 'http://192.168.1.10:3000',
				token: 'geheim',
				agentId: 'agent-1',
				printers: [{ printInstanceId: 'i1', printInstanceName: 'Theke', target: 'os:EPSON TM-T88V' }]
			})
		);
		expect(config.serverUrl).toBe('http://192.168.1.10:3000');
		expect(config.printers).toHaveLength(1);
	});

	it('schneidet abschließende Schrägstriche der Serveradresse ab', () => {
		// Sonst entstünden Aufrufe wie ".../3000//print-instances".
		expect(parseConfig('{"serverUrl":"http://x:3000/","token":"t","agentId":"a"}').serverUrl).toBe('http://x:3000');
	});

	it('verträgt eine fehlende Druckerliste', () => {
		expect(parseConfig('{"serverUrl":"http://x:3000","token":"t","agentId":"a"}').printers).toEqual([]);
	});

	it('meldet eine unvollständige Konfiguration klar', () => {
		// Ohne Token käme sonst erst beim ersten Abruf ein wirrer 401/500 --
		// besser sofort beim Start sagen, was fehlt.
		expect(() => parseConfig('{"serverUrl":"http://x:3000"}')).toThrow(/unvollständig/i);
	});
});
