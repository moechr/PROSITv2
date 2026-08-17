/**
 * Die Seite der Agent-Oberfläche -- als String, damit der Agent ohne
 * Build-Schritt und ohne mitzuliefernde Dateien auskommt (er soll auf einen
 * fremden Rechner kopiert und gestartet werden können). Alles inline, keine
 * externen Abhängigkeiten.
 */
export const PAGE_HTML = String.raw`<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>PROSIT Druck-Agent</title>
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
	.stats { display: flex; flex-wrap: wrap; gap: 1.5rem; }
	.stat .value { font-size: 1.6rem; font-weight: 700; }
	.stat .label { color: var(--muted); font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; }
	.stat.ok .value { color: var(--ok); }
	.stat.crit .value { color: var(--crit); }
	table { width: 100%; border-collapse: collapse; }
	td, th { text-align: left; padding: .35rem .5rem; border-bottom: 1px solid var(--border); }
	th { color: var(--muted); font-weight: 600; font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; }
	tr:last-child td { border-bottom: 0; }
	code { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; }
	/* Protokoll: neueste oben, feste Höhe mit eigenem Scroll -- die Seite
	   selbst soll nicht endlos wachsen. */
	#log { max-height: 26rem; overflow-y: auto; }
	#log td { vertical-align: top; }
	.t { color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
	.lvl { font-weight: 700; white-space: nowrap; }
	.lvl.print { color: var(--ok); }
	.lvl.error { color: var(--crit); }
	.lvl.info { color: var(--muted); }
	.pr { color: var(--accent); white-space: nowrap; }
	label { display: block; margin-bottom: .7rem; }
	label > span { display: block; font-size: .85rem; color: var(--muted); margin-bottom: .2rem; }
	input, select {
		width: 100%; padding: .5rem; font-size: 1rem; color: var(--text);
		background: var(--bg); border: 1px solid var(--border); border-radius: 6px;
	}
	button, .actions a {
		padding: .55rem 1.1rem; font-size: 1rem; font-weight: 600; cursor: pointer;
		background: var(--accent); color: #fff; border: 0; border-radius: 6px;
		text-decoration: none; display: inline-block;
	}
	button.secondary, .actions a.secondary { background: none; color: var(--accent); border: 1px solid var(--accent); }
	button:disabled { opacity: .5; cursor: default; }
	.msg { padding: .6rem .8rem; border-radius: 6px; margin-bottom: .8rem; }
	.msg.err { background: color-mix(in srgb, var(--crit) 15%, transparent); color: var(--crit); }
	.msg.ok { background: color-mix(in srgb, var(--ok) 15%, transparent); color: var(--ok); }
	.hint { color: var(--muted); font-size: .85rem; }
	.row { display: flex; gap: .8rem; align-items: end; flex-wrap: wrap; }
	.row > label { flex: 1; min-width: 12rem; margin-bottom: 0; }
	.hidden { display: none; }
	/* Verbindungsbanner: soll auffallen, ohne dass man hinsehen muss --
	   der Agent laeuft in einer Ecke, niemand starrt auf diesen Bildschirm. */
	#conn { display: flex; align-items: center; gap: .6rem; font-weight: 700; }
	#conn.ok { color: var(--ok); }
	#conn.unknown { color: var(--muted); }
	#conn.unstable { background: color-mix(in srgb, var(--warn) 18%, transparent); color: var(--warn); border-color: var(--warn); }
	#conn.down { background: color-mix(in srgb, var(--crit) 18%, transparent); color: var(--crit); border-color: var(--crit); animation: pulse 1.4s ease-in-out infinite; }
	@keyframes pulse { 50% { opacity: .55; } }
	.dot { width: .8rem; height: .8rem; border-radius: 50%; background: currentColor; flex: none; }
	#conn .detail { font-weight: 400; font-size: .9rem; opacity: .85; }
	/* Druckerzustand -- eine Zeile je Drucker, gleiche Farbsprache wie oben. */
	#printerConn { display: flex; flex-direction: column; gap: .5rem; }
	.pconn { display: flex; align-items: center; gap: .6rem; font-weight: 700; }
	.pconn.ok { color: var(--ok); }
	.pconn.error { color: var(--crit); animation: pulse 1.4s ease-in-out infinite; }
	.pconn .detail { font-weight: 400; font-size: .9rem; opacity: .85; }
	#printerConn.hat-fehler { background: color-mix(in srgb, var(--crit) 18%, transparent); border-color: var(--crit); }
	.actions { display: flex; gap: .6rem; flex-wrap: wrap; margin-top: .8rem; }
	/* Aufklappbarer Bon im Protokoll */
	.bon-toggle {
		background: none; border: 0; padding: 0; margin: 0; cursor: pointer;
		font: inherit; color: inherit; text-align: left;
	}
	.bon-toggle:hover { color: var(--accent); }
	.bon {
		margin: .4rem 0 .2rem; padding: .5rem .7rem; white-space: pre;
		background: var(--bg); border: 1px solid var(--border); border-radius: 6px;
		font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
		font-size: .8rem; overflow-x: auto;
	}
</style>
</head>
<body>
<h1>PROSIT Druck-Agent</h1>
<p class="sub" id="sub">verbinde…</p>

<!-- Einrichtung: nur sichtbar, solange es noch keine Konfiguration gibt -->
<section id="setup" class="hidden">
	<h2>Einrichtung</h2>
	<div id="setupMsg"></div>
	<div class="row">
		<label><span>Adresse des PROSIT-Servers</span>
			<input id="serverUrl" value="http://localhost:3000" /></label>
		<button class="secondary" id="loadPrinters">Drucker laden</button>
	</div>
	<div id="mapping" class="hidden">
		<p class="hint">Für jeden Server-Drucker mit der Anbindung „Lokaler Druck-Agent“ das Gerät auf diesem Rechner wählen. Mehrere sind möglich.</p>
		<div id="mapRows"></div>
		<div class="row">
			<label><span>Kopplungscode (Verwaltung → Drucker → „Agent koppeln“)</span>
				<input id="code" placeholder="z. B. QZ3QM8" autocomplete="off" /></label>
			<label><span>Name dieses Agenten</span><input id="agentName" /></label>
		</div>
		<button id="doPair">Koppeln und starten</button>
	</div>
</section>

<!-- Betrieb -->
<section id="conn" class="hidden ok"><span class="dot"></span><span id="connText"></span><span class="detail" id="connDetail"></span></section>

<!-- Zweites Glied der Kette. Der Kasten darüber sagt nur, ob der SERVER
     erreichbar ist -- ob auch Papier herauskommt, ist eine andere Frage, und
     sie war bisher nirgends beantwortet. -->
<section id="printerConn" class="hidden"></section>

<section id="statusBox" class="hidden">
	<h2>Status</h2>
	<div class="stats">
		<div class="stat ok"><div class="value" id="cPrinted">0</div><div class="label">gedruckt</div></div>
		<div class="stat crit"><div class="value" id="cFailed">0</div><div class="label">fehlgeschlagen</div></div>
		<div class="stat"><div class="value" id="cPolls">0</div><div class="label">Abrufe</div></div>
		<div class="stat"><div class="value" id="cUptime">–</div><div class="label">läuft seit</div></div>
	</div>
	<p class="hint" id="serverInfo"></p>
	<table id="printerTable"><thead><tr><th>Server-Drucker</th><th>Ziel auf diesem Rechner</th></tr></thead><tbody></tbody></table>
	<div class="actions">
		<button class="secondary" id="btnRemap">Drucker ändern</button>
		<button class="secondary" id="btnReset">Zurücksetzen</button>
		<button class="secondary" id="btnSim">Abriss simulieren</button>
		<a class="secondary" href="/api/log" download>Log herunterladen</a>
	</div>
	<div id="remapBox" class="hidden">
		<p class="hint">Neue Zuordnung wählen — die Kopplung bleibt bestehen, ein Code wird nicht gebraucht.</p>
		<div id="remapRows"></div>
		<button id="doRemap">Übernehmen</button>
	</div>
	<div id="adminMsg"></div>
</section>

<section id="logBox" class="hidden">
	<h2>Datenverkehr</h2>
	<div id="log"><table><tbody id="logBody"></tbody></table></div>
</section>

<script>
const $ = (id) => document.getElementById(id);
const fmtTime = (ms) => new Date(ms).toLocaleTimeString('de-DE');

function renderEntry(e) {
	const tr = document.createElement('tr');
	// Eintraege mit vollem Bon-Klartext lassen sich aufklappen -- die Zeile
	// bleibt knapp, der ganze Bon ist trotzdem einen Klick entfernt.
	const msg = e.detail
		? '<button class="bon-toggle" title="Bon anzeigen">▸ ' + escapeHtml(e.message) + '</button><pre class="bon hidden">' + escapeHtml(e.detail) + '</pre>'
		: escapeHtml(e.message);
	tr.innerHTML =
		'<td class="t">' + fmtTime(e.at) + '</td>' +
		'<td class="lvl ' + e.level + '">' + (e.level === 'print' ? 'DRUCK' : e.level === 'error' ? 'FEHLER' : 'INFO') + '</td>' +
		'<td class="pr">' + (e.printer ? escapeHtml(e.printer) : '') + '</td>' +
		'<td>' + msg + '</td>';
	const toggle = tr.querySelector('.bon-toggle');
	if (toggle) {
		toggle.addEventListener('click', () => {
			const pre = tr.querySelector('.bon');
			const open = pre.classList.toggle('hidden');
			toggle.textContent = (open ? '▸ ' : '▾ ') + e.message;
		});
	}
	// Neueste oben -- beim Zuschauen interessiert das Letzte, nicht das Erste.
	$('logBody').prepend(tr);
	while ($('logBody').children.length > 300) $('logBody').lastElementChild.remove();
}

function escapeHtml(s) {
	return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

// Die Auswahlliste eines Druckers. An zwei Stellen gebraucht (Einrichtung und
// spaeteres Aendern) -- zusammengefasst, damit die beiden nicht auseinander
// laufen und ein neues Ziel nur einmal ergaenzt werden muss.
function targetOptions(localPrinters, current) {
	return ['<option value="">— nicht zuordnen —</option>']
		.concat(localPrinters.map((lp) => {
			const v = 'os:' + lp.name;
			const detail = lp.detail ? ' [' + escapeHtml(lp.detail) + ']' : '';
			return '<option value="' + escapeHtml(v) + '"' + (v === current ? ' selected' : '') + '>' + escapeHtml(lp.name) + detail + '</option>';
		}))
		.concat([
			'<option value="__tcp__"' + (String(current).startsWith('tcp:') ? ' selected' : '') + '>Netzwerkdrucker direkt (Adresse:Port)' + (String(current).startsWith('tcp:') ? ' — ' + escapeHtml(current) : '') + '</option>',
			'<option value="__file__"' + (String(current).startsWith('file:') ? ' selected' : '') + '>in eine Datei schreiben (zum Ausprobieren)</option>'
		])
		.join('');
}

// Liest die getroffene Auswahl aus. Die beiden Sonderfaelle fragen nach, weil
// sie eine freie Eingabe brauchen; abgebrochene Eingaben werden uebersprungen
// statt als leeres Ziel gespeichert.
function collectTargets(rows) {
	const printers = [];
	for (const sel of rows.querySelectorAll('select')) {
		let target = sel.value;
		if (!target) continue;
		if (target === '__file__') {
			const path = prompt('Pfad der Datei für „' + sel.dataset.name + '“:');
			if (!path) continue;
			target = 'file:' + path;
		}
		if (target === '__tcp__') {
			const addr = prompt('Adresse und Port für „' + sel.dataset.name + '“ (z. B. 127.0.0.1:9100):', sel.dataset.tcp || '127.0.0.1:9100');
			if (!addr) continue;
			target = 'tcp:' + addr.trim();
		}
		printers.push({ printInstanceId: sel.dataset.id, printInstanceName: sel.dataset.name, target });
	}
	return printers;
}

// Sekundengenau, auch nach Stunden -- beim Beobachten eines Fehlers will man
// wissen, ob der Agent gerade neu gestartet ist oder seit Stunden laeuft.
function uptime(startedAt) {
	const total = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const sec = total % 60;
	const pad = (n) => String(n).padStart(2, '0');
	return h > 0 ? h + ':' + pad(m) + ':' + pad(sec) : m + ':' + pad(sec);
}

let counters = null;
function paintCounters() {
	if (!counters) return;
	$('cPrinted').textContent = counters.printed;
	$('cFailed').textContent = counters.failed;
	$('cPolls').textContent = counters.polls;
	$('cUptime').textContent = uptime(counters.startedAt);
}
setInterval(paintCounters, 1000);
// Auch ohne neue Logzeilen nachfassen: ein Verbindungsabriss aeussert sich
// gerade dadurch, dass NICHTS mehr passiert.
setInterval(() => {
	fetch('/api/status').then((r) => r.json()).then((s) => { counters = s.counters; paintCounters(); if (s.configured && s.health) { paintHealth(s.health); paintPrinterHealth(s.printerHealth); paintSim(s.simulatedOffline); } }).catch(() => {});
}, 5000);

async function refreshStatus() {
	const s = await fetch('/api/status').then((r) => r.json());
	counters = s.counters;
	paintCounters();

	if (!s.configured) {
		$('sub').textContent = 'Noch nicht eingerichtet — Konfiguration: ' + s.configPath;
		$('setup').classList.remove('hidden');
		$('statusBox').classList.add('hidden');
		$('logBox').classList.add('hidden');
		return;
	}

	$('sub').textContent = 'verbunden mit ' + s.serverUrl;
	$('setup').classList.add('hidden');
	$('statusBox').classList.remove('hidden');
	$('logBox').classList.remove('hidden');
	$('conn').classList.remove('hidden');
	$('serverInfo').textContent = 'Konfiguration: ' + s.configPath;
	paintHealth(s.health);
	paintPrinterHealth(s.printerHealth);
	paintSim(s.simulatedOffline);

	const tbody = $('printerTable').querySelector('tbody');
	tbody.innerHTML = '';
	for (const p of s.printers) {
		const tr = document.createElement('tr');
		tr.innerHTML = '<td>' + escapeHtml(p.printInstanceName) + '</td><td><code>' + escapeHtml(p.target) + '</code></td>';
		tbody.appendChild(tr);
	}

	$('logBody').innerHTML = '';
	for (const e of s.entries) renderEntry(e);
}

// Live-Protokoll
const es = new EventSource('/events');
es.onmessage = (ev) => {
	const entry = JSON.parse(ev.data);
	renderEntry(entry);
	fetch('/api/status').then((r) => r.json()).then((s) => { counters = s.counters; paintCounters(); if (s.health) { paintHealth(s.health); paintPrinterHealth(s.printerHealth); } });
};

// Verbindungszustand. Wird auch in den Tab-Titel geschrieben: der Agent
// laeuft nebenher, oft hinter anderen Fenstern -- am Titel sieht man den
// Ausfall auch ohne die Seite im Vordergrund.
function paintHealth(h) {
	const box = $('conn');
	box.classList.remove('ok', 'unknown', 'unstable', 'down');
	box.classList.add(h.state);
	const seit = h.lastOkAt ? ' · zuletzt erreichbar ' + fmtTime(h.lastOkAt) : '';
	if (h.state === 'unknown') {
		// Vor dem ersten geglückten Abruf ist "in Ordnung" eine Behauptung ohne
		// Grundlage -- sie stand hier früher trotzdem.
		$('connText').textContent = 'Noch keine Antwort vom Server';
		$('connDetail').textContent = 'Der erste Abruf läuft noch.';
		document.title = 'PROSIT Druck-Agent';
	} else if (h.state === 'down') {
		$('connText').textContent = 'Keine Verbindung zum Server';
		$('connDetail').textContent = h.consecutiveFailures + ' Fehlversuche in Folge' + seit + (h.lastError ? ' · ' + h.lastError : '');
		document.title = '⛔ Keine Verbindung — PROSIT Druck-Agent';
	} else if (h.state === 'unstable') {
		$('connText').textContent = 'Verbindung wackelig';
		$('connDetail').textContent = h.recentFailures + ' Aussetzer in den letzten 2 Minuten' + seit;
		document.title = '⚠ Verbindung wackelig — PROSIT Druck-Agent';
	} else {
		$('connText').textContent = 'Verbindung in Ordnung';
		$('connDetail').textContent = seit;
		document.title = 'PROSIT Druck-Agent';
	}
}

/**
 * Zustand der Ausgabe je Drucker. Bewusst ein EIGENER Kasten neben dem
 * Verbindungskasten und nicht in ihm: "Server erreichbar" und "Drucker druckt"
 * sind zwei verschiedene Aussagen, und die zweite ist die, wegen der jemand
 * an der Ausgabe steht.
 */
function paintPrinterHealth(list) {
	const box = $('printerConn');
	if (!list || list.length === 0) {
		box.classList.add('hidden');
		return;
	}
	box.classList.remove('hidden');
	const fehler = list.filter((p) => p.state === 'error');
	box.classList.toggle('hat-fehler', fehler.length > 0);
	box.innerHTML = '';
	for (const p of list) {
		const zeile = document.createElement('div');
		zeile.className = 'pconn ' + p.state;
		const text =
			p.state === 'error'
				? 'Drucker „' + p.name + '“ gibt nichts aus — seit ' + fmtTime(p.since)
				: 'Drucker „' + p.name + '“ druckt';
		const detail =
			p.state === 'error'
				? p.detail ?? ''
				: p.lastPrintedAt
					? 'zuletzt gedruckt ' + fmtTime(p.lastPrintedAt)
					: 'noch nichts zu drucken gehabt';
		zeile.innerHTML =
			'<span class="dot"></span><span>' + escapeHtml(text) + '</span><span class="detail">' + escapeHtml(detail) + '</span>';
		box.appendChild(zeile);
	}
	// Der Tab-Titel ist oft alles, was man sieht -- ein toter Drucker gehört
	// dort genauso hinein wie ein toter Server.
	if (fehler.length > 0) document.title = '⛔ Drucker gibt nichts aus — PROSIT Druck-Agent';
}

// Simulierter Abriss. Wichtig zu wissen: die Drosselung in den
// Entwicklerwerkzeugen wirkt NUR auf Browser -> diese Seite. Der Agent
// spricht in einem eigenen Prozess mit dem Server, davon merkt der Browser
// nichts -- deshalb dieser Schalter.
function paintSim(on) {
	$('btnSim').textContent = on ? 'Simulation beenden' : 'Abriss simulieren';
	$('btnSim').style.borderColor = on ? 'var(--crit)' : '';
	$('btnSim').style.color = on ? 'var(--crit)' : '';
}

$('btnSim').addEventListener('click', async () => {
	const s = await fetch('/api/status').then((r) => r.json());
	const res = await fetch('/api/simulate', {
		method: 'POST', headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ offline: !s.simulatedOffline })
	});
	const body = await res.json();
	paintSim(body.simulatedOffline);
});

// ---- Drucker aendern / Zuruecksetzen ----
$('btnRemap').addEventListener('click', async () => {
	$('adminMsg').innerHTML = '';
	const s = await fetch('/api/status').then((r) => r.json());
	const data = await fetch('/api/printers?serverUrl=' + encodeURIComponent(s.serverUrl)).then((r) => r.json());
	if (data.remoteError) {
		$('adminMsg').innerHTML = '<div class="msg err">Server nicht erreichbar: ' + escapeHtml(data.remoteError) + '</div>';
		return;
	}
	$('remapRows').innerHTML = '';
	for (const rp of data.remote) {
		const current = (s.printers.find((p) => p.printInstanceId === rp.id) || {}).target || '';
		const label = document.createElement('label');
		// Die aktuelle Adresse als Vorbelegung mitgeben -- beim Umstellen soll
		// niemand sie aus dem Kopf neu eintippen muessen.
		const tcp = String(current).startsWith('tcp:') ? escapeHtml(current.slice(4)) : '';
		label.innerHTML = '<span>' + escapeHtml(rp.name) + '</span><select data-id="' + rp.id + '" data-name="' + escapeHtml(rp.name) + '" data-tcp="' + tcp + '">' + targetOptions(data.local, current) + '</select>';
		$('remapRows').appendChild(label);
	}
	$('remapBox').classList.remove('hidden');
});

$('doRemap').addEventListener('click', async () => {
	const printers = collectTargets($('remapRows'));
	const res = await fetch('/api/remap', {
		method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ printers })
	});
	const body = await res.json();
	if (!res.ok) {
		$('adminMsg').innerHTML = '<div class="msg err">' + escapeHtml(body.error) + '</div>';
		return;
	}
	$('remapBox').classList.add('hidden');
	$('adminMsg').innerHTML = '<div class="msg ok">Zuordnung übernommen — läuft bereits mit den neuen Druckern.</div>';
	await refreshStatus();
});

$('btnReset').addEventListener('click', async () => {
	// Einzeilig gehalten: die Seite steckt in einem String.raw-Template, ein
	// "\n" im Quelltext würde dort zu einem echten Zeilenumbruch mitten im
	// JS-String -- und damit zum Syntaxfehler, der das GANZE Seitenskript
	// lahmlegt (real passiert, 2026-08-10: Banner und Zähler blieben leer).
	if (!confirm('Diesen Agenten auf diesem Rechner zurücksetzen? Die Kopplung am Server bleibt bestehen — für eine neue Kopplung dort zusätzlich den Agenten entfernen und einen neuen Code erzeugen.')) return;
	await fetch('/api/reset', { method: 'POST' });
	$('remapBox').classList.add('hidden');
	$('conn').classList.add('hidden');
	await refreshStatus();
});

// ---- Einrichtung ----
let remotePrinters = [];
let localPrinters = [];

$('loadPrinters').addEventListener('click', async () => {
	$('setupMsg').innerHTML = '';
	const serverUrl = $('serverUrl').value.trim();
	const data = await fetch('/api/printers?serverUrl=' + encodeURIComponent(serverUrl)).then((r) => r.json());
	localPrinters = data.local;
	remotePrinters = data.remote;
	$('agentName').value = $('agentName').value || data.suggestedName;

	if (data.remoteError) {
		$('setupMsg').innerHTML = '<div class="msg err">Server nicht erreichbar: ' + escapeHtml(data.remoteError) + '</div>';
		return;
	}
	if (remotePrinters.length === 0) {
		$('setupMsg').innerHTML =
			'<div class="msg err">Am Server steht kein Drucker auf „Lokaler Druck-Agent“. Bitte in der Verwaltung unter „Drucker“ umstellen.</div>';
		return;
	}
	// Kein eingerichteter Drucker ist kein Abbruchgrund mehr: ein
	// Netzwerkdrucker laesst sich direkt ueber Adresse und Port ansprechen.
	if (localPrinters.length === 0) {
		$('setupMsg').innerHTML =
			'<div class="msg">Auf diesem Rechner ist kein Drucker eingerichtet — es bleibt der Weg über Adresse und Port.</div>';
	}

	$('mapRows').innerHTML = '';
	for (const rp of remotePrinters) {
		const label = document.createElement('label');
		label.innerHTML = '<span>' + escapeHtml(rp.name) + '</span><select data-id="' + rp.id + '" data-name="' + escapeHtml(rp.name) + '" data-tcp="">' + targetOptions(localPrinters, '') + '</select>';
		$('mapRows').appendChild(label);
	}
	$('mapping').classList.remove('hidden');
});

$('doPair').addEventListener('click', async () => {
	$('setupMsg').innerHTML = '';
	const printers = collectTargets($('mapRows'));
	if (printers.length === 0) {
		$('setupMsg').innerHTML = '<div class="msg err">Mindestens einen Drucker zuordnen.</div>';
		return;
	}

	$('doPair').disabled = true;
	try {
		const res = await fetch('/api/pair', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				serverUrl: $('serverUrl').value.trim(),
				code: $('code').value.trim(),
				name: $('agentName').value.trim(),
				printers
			})
		});
		const body = await res.json();
		if (!res.ok) {
			$('setupMsg').innerHTML = '<div class="msg err">' + escapeHtml(body.error || 'Kopplung fehlgeschlagen') + '</div>';
			return;
		}
		$('setupMsg').innerHTML = '<div class="msg ok">Gekoppelt — der Agent druckt jetzt.</div>';
		await refreshStatus();
	} finally {
		$('doPair').disabled = false;
	}
});

refreshStatus();
</script>
</body>
</html>`;
