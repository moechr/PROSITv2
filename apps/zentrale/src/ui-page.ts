/**
 * Die Seite der Zentrale -- als String, damit das Werkzeug ohne Build-Schritt
 * und ohne mitzuliefernde Dateien auskommt (gleiche Bauart wie die Oberfläche
 * des Druck-Agenten, siehe apps/print-agent/src/ui-page.ts). Alles inline,
 * keine externen Abhängigkeiten: Das Notebook steht beim Aufbau womöglich in
 * einem Netz ohne Internet.
 */
export const PAGE_HTML = String.raw`<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>PROSIT Zentrale</title>
<style>
	:root {
		color-scheme: light dark;
		--bg: #f4f5f8; --surface: #fff; --text: #16181d; --muted: #626878;
		--border: #d8dbe3; --accent: #2f4bd8; --accent-soft: #e8ecfd;
		--ok: #1a7f4b; --warn: #a8600a; --crit: #b3261e;
	}
	@media (prefers-color-scheme: dark) {
		:root {
			--bg: #14161b; --surface: #1c1f26; --text: #e9ebf0; --muted: #9aa2b4;
			--border: #2c313c; --accent: #8ea4ff; --accent-soft: #232a44;
			--ok: #57c98a; --warn: #e0a458; --crit: #ef7a72;
		}
	}
	* { box-sizing: border-box; }
	body {
		margin: 0; padding: 1.5rem; background: var(--bg); color: var(--text);
		font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
	}
	h1 { margin: 0 0 .2rem; font-size: 1.3rem; }
	h2 { margin: 0 0 .6rem; font-size: 1rem; }
	.sub { margin: 0 0 1.2rem; color: var(--muted); font-size: .9rem; }
	section {
		background: var(--surface); border: 1px solid var(--border);
		border-radius: 10px; padding: 1rem; margin-bottom: 1rem;
	}
	.system { border-left: 4px solid var(--border); }
	.system.an { border-left-color: var(--ok); }
	.system.aus { border-left-color: var(--crit); }
	.kopf { display: flex; align-items: baseline; gap: .6rem; flex-wrap: wrap; }
	.kopf h2 { margin: 0; }
	.marke {
		font-size: .7rem; font-weight: 700; text-transform: uppercase; letter-spacing: .04em;
		padding: .1rem .4rem; border-radius: 4px; background: var(--accent-soft); color: var(--accent);
	}
	.marke.aus { background: transparent; color: var(--crit); }
	.marke.warn { background: transparent; color: var(--warn); }
	.adresse { color: var(--muted); font-size: .85rem; }
	.zeilen { display: grid; grid-template-columns: max-content 1fr; gap: .2rem .8rem; margin-top: .7rem; font-size: .9rem; }
	.zeilen dt { color: var(--muted); }
	.zeilen dd { margin: 0; }
	.warnung { color: var(--warn); }
	.fehler { color: var(--crit); }
	.gut { color: var(--ok); }
	button {
		min-height: 2.2rem; padding: 0 .8rem; border-radius: 7px; border: 1px solid var(--border);
		background: var(--surface); color: var(--text); font: inherit; cursor: pointer;
	}
	button.haupt { background: var(--accent); border-color: transparent; color: #fff; font-weight: 600; }
	button:disabled { opacity: .55; cursor: default; }
	.knopfreihe { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .8rem; }
	label { display: block; margin-bottom: .7rem; }
	label > span { display: block; font-size: .85rem; color: var(--muted); margin-bottom: .2rem; }
	input, select {
		width: 100%; min-height: 2.2rem; padding: 0 .6rem; border-radius: 7px;
		border: 1px solid var(--border); background: var(--bg); color: var(--text); font: inherit;
	}
	.spalten { display: flex; gap: .8rem; flex-wrap: wrap; }
	.spalten > label { flex: 1; min-width: 12rem; }
	table { width: 100%; border-collapse: collapse; font-size: .9rem; }
	td, th { text-align: left; padding: .3rem .5rem; border-bottom: 1px solid var(--border); }
	th { color: var(--muted); font-weight: 600; font-size: .78rem; text-transform: uppercase; letter-spacing: .04em; }
	tr:last-child td { border-bottom: 0; }
	code { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: .85em; }
	.meldung { margin-top: .8rem; padding: .6rem .8rem; border-radius: 7px; background: var(--accent-soft); }
	.meldung.fehler { background: transparent; border: 1px solid var(--crit); }
	.leer { color: var(--muted); }
	.marke.gut-marke { background: transparent; color: var(--ok); }
	/* Kraeftiger als jede andere Meldung hier: Split-Brain ist der einzige
	   Zustand in dieser Uebersicht, bei dem Zuwarten Daten kostet. */
	.alarm {
		border: 2px solid var(--crit); border-radius: 8px; padding: .7rem .9rem;
		margin-bottom: 1rem; color: var(--crit); font-size: .9rem; line-height: 1.45;
	}
	.alarm code { color: inherit; }
</style>
</head>
<body>
<h1>PROSIT Zentrale</h1>
<p class="sub">
	Einrichtung und Überwachung — läuft auf diesem Notebook, nicht auf einem Festserver.
	Am Festtag darf dieses Gerät ausgeschaltet sein.
</p>

<section>
	<h2>Systeme</h2>
	<div id="systeme"><p class="leer">Wird geladen…</p></div>
	<div class="knopfreihe">
		<button onclick="aktualisieren()">Neu abfragen</button>
	</div>
</section>

<section>
	<h2>System hinzufügen</h2>
	<div class="spalten">
		<label><span>Name</span><input id="neu-name" placeholder="z. B. Fest-Server" /></label>
		<label><span>Adresse</span><input id="neu-url" placeholder="http://192.168.178.50:3000" /></label>
		<label><span>SSH-Zugang (optional, nur für die HA-Knöpfe)</span><input id="neu-ssh" placeholder="prosit@10.10.10.11" /></label>
	</div>
	<div class="knopfreihe"><button class="haupt" onclick="systemAnlegen()">Hinzufügen</button></div>
	<div id="neu-meldung"></div>
</section>

<section>
	<h2>Festprofile auf diesem Notebook</h2>
	<p class="sub">
		Gezogene Stände. Zusammengestellt wird ein Profil in der ganz normalen Verwaltung — auf der Werkbank
		(einer PROSIT-Instanz auf diesem Notebook) oder auf dem System selbst. Dieses Werkzeug transportiert nur.
	</p>
	<div id="profile"><p class="leer">Wird geladen…</p></div>
</section>

<script>
	let stand = { systeme: [], profile: [] };

	function esc(text) {
		return String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
	}

	function zeit(ms) {
		if (!ms) return '—';
		const dif = Date.now() - ms;
		if (dif < 60000) return 'gerade eben';
		if (dif < 3600000) return 'vor ' + Math.round(dif / 60000) + ' min';
		if (dif < 86400000) return 'vor ' + Math.round(dif / 3600000) + ' h';
		return new Date(ms).toLocaleString('de-DE');
	}

	async function api(pfad, init) {
		const res = await fetch(pfad, init);
		const daten = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(daten.error || ('Fehler ' + res.status));
		return daten;
	}

	async function aktualisieren() {
		stand = await api('/api/stand');
		zeichnen();
	}

	function druckerZeile(d) {
		const alarm = d.lastError ? '<span class="fehler">' + esc(d.lastError) + '</span>'
			: d.addressConfirmedAt === null && d.transport === 'network' ? '<span class="warnung">Adresse ungeprüft</span>'
			: '<span class="gut">in Ordnung</span>';
		return '<tr><td>' + esc(d.name) + '</td><td>' + esc(d.transport) + '</td><td>' + esc(d.host || '—')
			+ '</td><td>' + d.pendingJobs + '</td><td>' + alarm + '</td></tr>';
	}

	/**
	 * Die Rolle AUSDRUECKLICH benennen -- auch "Primary". Vorher stand hier nur
	 * ein Abzeichen bei Standby; "nichts" hiess also sowohl "Primary, alles
	 * gut" als auch "Rolle unklar". Genau deshalb sah der Split-Brain vom
	 * 2026-09-05 in dieser Uebersicht aus wie Normalbetrieb: zwei Karten ohne
	 * jedes Abzeichen.
	 */
	function rollenMarke(u) {
		if (!u.erreichbar) return '';
		switch (u.lage) {
			case 'ok':
				return '<span class="marke gut-marke">Primary · Reserve da</span>';
			case 'ohne_reserve':
				return '<span class="marke warn">Primary · OHNE RESERVE</span>';
			case 'schreibgeschuetzt':
				return '<span class="marke">Standby · schreibgeschützt</span>';
			case 'einzelbetrieb':
				return '<span class="marke">Einzelbetrieb</span>';
			default:
				return '<span class="marke warn">Rolle unbekannt</span>';
		}
	}

	/**
	 * Zwei Primaries gleichzeitig = Split-Brain. Das ist der eine Zustand, bei
	 * dem Zusehen teuer wird: Beide nehmen Bestellungen an, und was auf dem
	 * einen landet, fehlt dem anderen fuer immer. Die Zentrale ist die einzige
	 * Stelle, die beide Knoten NEBENEINANDER sieht -- ein einzelner Knoten kann
	 * diese Aussage gar nicht treffen.
	 */
	function splitBrainWarnung() {
		const primaries = stand.systeme.filter(
			(s) => s.ueberblick.erreichbar && (s.ueberblick.lage === 'ok' || s.ueberblick.lage === 'ohne_reserve')
		);
		if (primaries.length < 2) return '';
		const namen = primaries.map((s) => esc(s.name)).join(' und ');
		return '<div class="alarm"><strong>Split-Brain:</strong> ' + namen
			+ ' sind gleichzeitig Primary. Beide nehmen Schreibzugriffe an, die der jeweils andere nie sieht.'
			+ ' Den Knoten OHNE die virtuelle IP stilllegen und als Standby neu aufbauen'
			+ ' (dort <code>sh infra/ha-rebuild-standby.sh --ja-wirklich</code> ausführen) --'
			+ ' vorher prüfen, welcher der beiden die neueren Bestellungen hat.</div>';
	}

	/**
	 * Welche Vorgaenge in DIESER Lage sinnvoll sind -- und nur die.
	 *
	 * Ein "Zum Primary befoerdern" auf einem Knoten, der bereits Primary ist,
	 * waere bestenfalls wirkungslos und schlimmstenfalls ein Fehlgriff um
	 * Mitternacht. Umgekehrt gilt aber auch: Der Knoten, der einen Handgriff
	 * braucht, ist nach einem Failover genau der, dessen API schweigt. Frueher
	 * zeigte die Uebersicht dann GAR KEINEN Knopf und man musste auf die
	 * Kommandozeile ausweichen. Deshalb entscheidet hier nicht die
	 * API-Antwort, sondern der beste verfuegbare Kenntnisstand: /health, sonst
	 * die SSH-Auskunft.
	 */
	function haKnoepfe(s) {
		if (!s.sshHost) return '';
		const u = s.ueberblick;
		const z = s.zustand;
		const knopf = (v) => '<button onclick="haVorgang(' + "'" + s.id + "', '" + v + '\')">' + esc((stand.vorgaenge[v] || {}).titel || v) + '</button>';
		let html = '';
		if (u.erreichbar) {
			if (u.lage === 'schreibgeschuetzt') html += knopf('failover');
			if (u.lage === 'ok' || u.lage === 'ohne_reserve') html += knopf('standbyAufbauen');
			html += knopf('diensteStoppen');
		} else if (z && z.erreichbar) {
			// Stillgelegter Knoten: Der uebliche Weg zurueck ist der Wiederaufbau
			// als Standby. "Dienste starten" steht daneben, weil es Faelle gibt,
			// in denen der dortige Datenbestand noch gebraucht wird -- etwa um
			// vor dem Verwerfen nachzusehen, was nur hier liegt.
			html += knopf('standbyAufbauen');
			html += knopf('diensteStarten');
		}
		if (z && z.erreichbar) {
			html += z.keepalived === 'active' ? knopf('keepalivedStoppen') : knopf('keepalivedStarten');
		}
		return html;
	}

	function systemKarte(s) {
		const u = s.ueberblick;
		const klasse = u.erreichbar ? 'an' : 'aus';
		let html = '<section class="system ' + klasse + '"><div class="kopf"><h2>' + esc(s.name) + '</h2>';
		html += u.erreichbar ? '<span class="marke">läuft</span>' : '<span class="marke aus">API antwortet nicht</span>';
		// Schweigt die API, hat die Zentrale ueber SSH nachgesehen. Das ist der
		// wichtigste Fall ueberhaupt: Nach jedem Failover wird der abgeloeste
		// Knoten stillgelegt, seine API ist dann tot -- und genau er braucht
		// einen Handgriff.
		if (!u.erreichbar && s.zustand && s.zustand.erreichbar) {
			html += '<span class="marke warn">Maschine läuft, Dienste liegen still</span>';
		}
		html += rollenMarke(u);
		if (!s.token) html += '<span class="marke warn">kein Zugang</span>';
		html += '<span class="adresse">' + esc(s.url) + '</span></div>';

		html += '<dl class="zeilen">';
		if (u.fehler) html += '<dt>Fehler</dt><dd class="fehler">' + esc(u.fehler) + '</dd>';
		if (u.gitSha) html += '<dt>Stand</dt><dd><code>' + esc(u.gitSha.slice(0, 24)) + '</code></dd>';
		if (u.gestartetAm) html += '<dt>Läuft seit</dt><dd>' + zeit(u.gestartetAm) + '</dd>';
		if (s.personName) html += '<dt>Zugang</dt><dd>' + esc(s.personName) + '</dd>';
		if (u.rechteFehler) html += '<dt>Zugang</dt><dd class="fehler">' + esc(u.rechteFehler) + '</dd>';
		if (u.geraete) {
			let text = u.geraete.online + ' von ' + u.geraete.gesamt + ' online';
			if (u.geraete.zugeordnetOffline > 0) {
				text += ' <span class="warnung">· ' + u.geraete.zugeordnetOffline + ' zugeordnet, aber nicht da</span>';
			}
			html += '<dt>Geräte</dt><dd>' + text + '</dd>';
		}
		if (u.sicherung) {
			const si = u.sicherung;
			let text = si.enabled
				? 'alle ' + si.intervalMinutes + ' min → ' + esc(si.directory || '')
				: '<span class="warnung">nicht eingeschaltet</span>';
			if (si.enabled) text += ', zuletzt ' + zeit(si.lastSuccessAt);
			if (si.lastError) text += ' <span class="fehler">· ' + esc(si.lastError) + '</span>';
			html += '<dt>Sicherung</dt><dd>' + text + '</dd>';
		}
		if (!u.erreichbar && s.zustand) {
			const z = s.zustand;
			html += '<dt>Über SSH</dt>';
			if (!z.erreichbar) {
				html += '<dd class="fehler">' + esc(z.fehler || 'nicht erreichbar') + '</dd>';
			} else {
				html += '<dd class="gut">Maschine erreichbar</dd>';
				html += '<dt>Laufende Dienste</dt><dd>' + (z.dienste.length ? esc(z.dienste.join(', ')) : '<span class="warnung">keine</span>') + '</dd>';
				html += '<dt>keepalived</dt><dd>' + esc(z.keepalived || '–') + '</dd>';
				html += '<dt>Virtuelle IP</dt><dd>' + (z.haeltVip ? 'liegt hier' : 'liegt nicht hier') + '</dd>';
				html += '<dt>Datenbank</dt><dd>' + (z.inRecovery === 't' ? 'Standby (schreibgeschützt)' : z.inRecovery === 'f' ? 'Primary (schreibend)' : 'antwortet nicht') + '</dd>';
			}
		}
		html += '</dl>';

		if (u.drucker && u.drucker.length > 0) {
			html += '<table><thead><tr><th>Drucker</th><th>Anbindung</th><th>Adresse</th><th>Warteschlange</th><th>Zustand</th></tr></thead><tbody>';
			html += u.drucker.map(druckerZeile).join('');
			html += '</tbody></table>';
		}

		html += '<div class="knopfreihe">';
		if (!s.token) html += '<button class="haupt" onclick="anmelden(\'' + s.id + '\')">Zugang hinterlegen</button>';
		if (s.token) html += '<button onclick="profilZiehen(\'' + s.id + '\')">Profil ziehen</button>';
		html += haKnoepfe(s);
		if (s.token && stand.profile.length > 0) html += '<button onclick="profilAusrollen(\'' + s.id + '\')">Profil ausrollen</button>';
		html += '<button onclick="systemEntfernen(\'' + s.id + '\')">Entfernen</button>';
		html += '</div><div id="meldung-' + s.id + '"></div></section>';
		return html;
	}

	function zeichnen() {
		document.getElementById('systeme').innerHTML = stand.systeme.length === 0
			? '<p class="leer">Noch kein System eingetragen.</p>'
			: splitBrainWarnung() + stand.systeme.map(systemKarte).join('');

		document.getElementById('profile').innerHTML = stand.profile.length === 0
			? '<p class="leer">Noch kein Profil gezogen.</p>'
			: '<table><thead><tr><th>Profil</th><th>Gespeichert</th><th>Größe</th><th></th></tr></thead><tbody>'
				+ stand.profile.map((p) =>
					'<tr><td>' + esc(p.name) + '</td><td>' + zeit(p.gespeichertAm) + '</td><td>'
					+ Math.round(p.groesse / 1024) + ' kB</td><td><button onclick="profilLoeschen(\'' + esc(p.dateiname) + '\')">Löschen</button></td></tr>'
				).join('')
				+ '</tbody></table>';
	}

	function melden(id, text, istFehler) {
		const ziel = document.getElementById('meldung-' + id) || document.getElementById('neu-meldung');
		ziel.innerHTML = '<p class="meldung' + (istFehler ? ' fehler' : '') + '">' + esc(text) + '</p>';
	}

	async function systemAnlegen() {
		const name = document.getElementById('neu-name').value.trim();
		const url = document.getElementById('neu-url').value.trim();
		const sshHost = document.getElementById('neu-ssh').value.trim();
		try {
			await api('/api/systeme', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, url, sshHost }) });
			document.getElementById('neu-name').value = '';
			document.getElementById('neu-url').value = '';
			document.getElementById('neu-ssh').value = '';
			document.getElementById('neu-meldung').innerHTML = '';
			await aktualisieren();
		} catch (err) {
			document.getElementById('neu-meldung').innerHTML = '<p class="meldung fehler">' + esc(err.message) + '</p>';
		}
	}

	async function systemEntfernen(id) {
		if (!confirm('Dieses System aus der Liste entfernen? Auf dem System selbst ändert das nichts.')) return;
		await api('/api/systeme/' + id, { method: 'DELETE' });
		await aktualisieren();
	}

	async function anmelden(id) {
		try {
			const { personen } = await api('/api/systeme/' + id + '/personen');
			const mitVerwaltung = personen.filter((p) => p.allowedViews.length === 0 || p.allowedViews.includes('verwaltung'));
			if (mitVerwaltung.length === 0) return melden(id, 'Auf diesem System hat niemand Verwaltungsrecht.', true);
			const namen = mitVerwaltung.map((p, i) => (i + 1) + ') ' + p.name).join('\n');
			const wahl = prompt('Als wen anmelden?\n\n' + namen + '\n\nNummer eingeben:');
			if (!wahl) return;
			const person = mitVerwaltung[Number(wahl) - 1];
			if (!person) return melden(id, 'Keine gültige Nummer.', true);
			const pin = prompt('PIN (leer lassen, wenn keiner hinterlegt ist):') || undefined;
			await api('/api/systeme/' + id + '/anmelden', {
				method: 'POST', headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ staffId: person.id, pin })
			});
			await aktualisieren();
		} catch (err) {
			melden(id, err.message, true);
		}
	}

	/**
	 * Beide Vorgaenge sind einschneidend und werden deshalb ausgeschrieben
	 * bestaetigt, nicht mit einem beilaeufigen "OK?": Der Wiederaufbau verwirft
	 * einen kompletten Datenbestand, die Befoerderung legt den Partner still.
	 */
	async function haVorgang(id, vorgang) {
		const system = stand.systeme.find((s) => s.id === id);
		const v = stand.vorgaenge[vorgang] || {};
		if (!v.einschneidend) {
			melden(id, 'Läuft …', false);
			try {
				const erg = await api('/api/systeme/' + id + '/ha', {
					method: 'POST', headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ vorgang })
				});
				melden(id, erg.ausgabe || (erg.ok ? 'Fertig.' : 'Fehlgeschlagen.'), !erg.ok);
				await aktualisieren();
			} catch (err) {
				melden(id, err.message, true);
			}
			return;
		}
		const text = vorgang === 'failover'
			? 'Knoten "' + system.name + '" zum Primary befördern?\n\nDer bisherige Primary wird dabei stillgelegt. Vorher nachsehen, ob der wirklich weg ist -- ein Failover gegen einen lebenden Partner erzeugt zwei Datenbestände.'
			: 'Knoten "' + system.name + '" als Standby neu aufbauen?\n\nDer dortige Datenbestand wird VERWORFEN und frisch vom Partner kopiert. Bestellungen, die nur dort liegen, sind danach weg.';
		if (!confirm(text)) return;
		melden(id, 'Läuft … (kann einige Minuten dauern, Fenster offen lassen)', false);
		try {
			const erg = await api('/api/systeme/' + id + '/ha', {
				method: 'POST', headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ vorgang })
			});
			melden(id, erg.ausgabe || (erg.ok ? 'Fertig.' : 'Fehlgeschlagen.'), !erg.ok);
			await aktualisieren();
		} catch (err) {
			melden(id, err.message, true);
		}
	}

	async function profilZiehen(id) {
		const name = prompt('Profil speichern unter welchem Namen?', 'Fest ' + new Date().toLocaleDateString('sv-SE'));
		if (!name) return;
		try {
			await api('/api/systeme/' + id + '/profil-ziehen', {
				method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name })
			});
			await aktualisieren();
			melden(id, 'Profil "' + name + '" gespeichert.', false);
		} catch (err) {
			melden(id, err.message, true);
		}
	}

	async function profilAusrollen(id) {
		const namen = stand.profile.map((p, i) => (i + 1) + ') ' + p.name).join('\n');
		const wahl = prompt('Welches Profil ausrollen?\n\n' + namen + '\n\nNummer eingeben:');
		if (!wahl) return;
		const profil = stand.profile[Number(wahl) - 1];
		if (!profil) return melden(id, 'Keine gültige Nummer.', true);
		const system = stand.systeme.find((s) => s.id === id);
		if (!confirm('Profil "' + profil.name + '" auf "' + system.name + '" ausrollen?\n\nDie dortige Einrichtung wird ersetzt.')) return;
		try {
			await api('/api/systeme/' + id + '/profil-ausrollen', {
				method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dateiname: profil.dateiname })
			});
			await aktualisieren();
			melden(id, 'Ausgerollt. Jetzt in der Verwaltung des Systems die Druckeradressen prüfen (Testdruck).', false);
		} catch (err) {
			melden(id, err.message, true);
		}
	}

	async function profilLoeschen(dateiname) {
		if (!confirm('Profil löschen?')) return;
		await api('/api/profile/' + encodeURIComponent(dateiname), { method: 'DELETE' });
		await aktualisieren();
	}

	aktualisieren();
	// Ruhiger Takt: Es geht um Zustände, die Minuten anhalten -- und um ein
	// Notebook, das nebenbei läuft, nicht um eine Betriebsanzeige.
	setInterval(aktualisieren, 20000);
</script>
</body>
</html>`;
