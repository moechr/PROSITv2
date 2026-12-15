# PROSIT -- Windows-Station einrichten (Gegenstueck zu setup-station.sh)
#
# Am einfachsten: Ordner infra\windows auf den PC kopieren und
# Station-einrichten.cmd doppelklicken. Oder von Hand:
#
#   powershell -ExecutionPolicy Bypass -File setup-station.ps1 -Adresse prosit1.moehome.de
#
# Vorher, wie bei Linux-Stationen:
#   1. Verwaltung -> Geraete: Geraeteprofil fuer den HOSTNAMEN dieses PCs anlegen
#      (Ansicht, Ausgabestelle, optional Auto-Login-Person und Druck-Agent).
#   2. Aufbaufenster oeffnen. Das Skript und der erste Kiosk-Start muessen
#      hineinfallen: Erst dabei holt sich der Browser seine Anmeldung.
#
# Was das Skript tut (alles wiederholbar, ein zweiter Lauf ueberschreibt nur):
#   - Name der Adresse auf die VIP legen (hosts), falls kein DNS ihn kennt
#   - optional Stamm-CA importieren (nur bei FEST_TLS=internal noetig)
#   - Profil vom Server holen und anzeigen
#   - Kiosk: Edge im Vollbild, eigenes Browserprofil, startet bei der Anmeldung,
#     wartet beim Kaltstart auf den Server und kommt nach Absturz/Schliessen wieder
#   - Bildschirm und Standby nie aus, kein Neustart durch Windows Update,
#     solange jemand angemeldet ist, Uhrzeit vom Cluster
#   - Druck-Agent, wenn das Profil einen vorsieht (braucht Node.js)
#   - mit -AutoAnmeldung: Windows meldet den Kiosk-Benutzer selbst an
#
# Mit -Probelauf wird nur geprueft und angezeigt, nichts geaendert.
#
# Kodierung: reines ASCII wie die anderen .ps1 im Repo. Windows PowerShell 5.1
# liest Dateien ohne BOM als ANSI, Umlaute kaemen verstuemmelt an.
param(
	# Name, unter dem die Stationen den Server erreichen (HA_DOMAIN bzw. FEST_DOMAIN).
	# Ein Name, keine IP: Ohne Namen schickt der Browser kein SNI, Caddy bricht ab.
	[string]$Adresse,
	# IP, auf die der Name zeigen soll (VIP), wenn das Netz kein DNS dafuer hat.
	[string]$Vip,
	# Stamm-CA als .crt, nur bei eigenem Zertifikat (FEST_TLS=internal).
	[string]$RootCa,
	# Windows-Benutzer, unter dem der Kiosk laeuft. Vorgabe: wer das Skript startet.
	[string]$KioskBenutzer,
	# Windows meldet den Kiosk-Benutzer beim Einschalten selbst an (fragt nach dem Passwort).
	[switch]$AutoAnmeldung,
	# Nur pruefen und anzeigen, nichts aendern. Braucht keine Administratorrechte.
	[switch]$Probelauf,
	# Abweichende Adressen, nur fuer Sonderaufbauten (Vorgabe: https://<Adresse>/api und https://<Adresse>).
	[string]$Server,
	[string]$Web,
	# Am Ende auf Enter warten (setzt Station-einrichten.cmd und die Rechteerhoehung).
	[switch]$Warten
)
$ErrorActionPreference = 'Stop'
$Basis = Join-Path $env:ProgramData 'PROSIT'

function Sagen([string]$Text) { Write-Host ''; Write-Host "==> $Text" -ForegroundColor Cyan }
function Hinweis([string]$Text) { Write-Host "    Hinweis: $Text" -ForegroundColor Yellow }
function Abbruch([string]$Text) { throw $Text }
function Schritt([string]$Text, [scriptblock]$Tun) {
	if ($Probelauf) { Write-Host "    (Probelauf, nicht ausgefuehrt) $Text" -ForegroundColor DarkGray; return }
	Write-Host "    $Text"
	& $Tun
}
function Schreibe-Utf8([string]$Pfad, [string]$Text) {
	# Ohne BOM: Node liest config.json mit JSON.parse, ein BOM bricht das.
	[System.IO.File]::WriteAllText($Pfad, $Text, (New-Object System.Text.UTF8Encoding($false)))
}
function Ist-Admin {
	$p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
	return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# ------------------------------------------------------------ Rechte holen
# Der Kiosk-Benutzer wird VOR der Erhoehung festgehalten: Fragt die UAC nach
# einem anderen Administratorkonto, liefe sonst alles fuer den falschen Benutzer.
if (-not $Probelauf -and -not (Ist-Admin)) {
	if (-not $KioskBenutzer) { $KioskBenutzer = "$env:USERDOMAIN\$env:USERNAME" }
	$argumente = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-KioskBenutzer', "`"$KioskBenutzer`"", '-Warten')
	foreach ($k in $PSBoundParameters.Keys) {
		if ($k -in @('KioskBenutzer', 'Warten')) { continue }
		$v = $PSBoundParameters[$k]
		if ($v -is [System.Management.Automation.SwitchParameter]) { if ($v.IsPresent) { $argumente += "-$k" } }
		else { $argumente += "-$k"; $argumente += "`"$v`"" }
	}
	Write-Host 'Fordere Administratorrechte an (neues Fenster) ...'
	Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList ($argumente -join ' ')
	exit 0
}

try {
	# ------------------------------------------------------------ Benutzer
	if (-not $KioskBenutzer) {
		# Bereits als Administrator gestartet: der Benutzer an der Konsole, nicht das Admin-Konto.
		$KioskBenutzer = (Get-CimInstance Win32_ComputerSystem).UserName
		if (-not $KioskBenutzer) { $KioskBenutzer = "$env:USERDOMAIN\$env:USERNAME" }
	}
	try {
		$KioskSid = (New-Object Security.Principal.NTAccount($KioskBenutzer)).Translate([Security.Principal.SecurityIdentifier]).Value
	} catch { Abbruch "Windows-Benutzer '$KioskBenutzer' gibt es nicht. Mit -KioskBenutzer PC\name angeben." }

	$Hostname = $env:COMPUTERNAME.ToLowerInvariant()
	Sagen "Hostname: $Hostname   Kiosk-Benutzer: $KioskBenutzer"
	if ($Hostname -notmatch '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$') {
		Abbruch "Der Hostname '$Hostname' passt nicht zu einem Geraeteprofil (nur Kleinbuchstaben, Ziffern, Bindestriche). Umbenennen mit: Rename-Computer -NewName kueche-1 -Restart"
	}

	# ------------------------------------------------------------ Adresse
	if (-not $Adresse) { $Adresse = Read-Host 'Adresse des Servers (Name, z. B. prosit1.moehome.de)' }
	$Adresse = ($Adresse.Trim() -replace '^[a-zA-Z]+://', '') -replace '[/:].*$', ''
	if (-not $Adresse) { Abbruch 'Keine Adresse angegeben.' }
	if ($Adresse -match '^\d+\.\d+\.\d+\.\d+$') {
		Abbruch "Bitte den NAMEN angeben, nicht die IP ($Adresse). Die IP gehoert nach -Vip."
	}
	if (-not $Server) { $Server = "https://$Adresse/api" }
	if (-not $Web) { $Web = "https://$Adresse" }
	$Server = $Server.TrimEnd('/'); $Web = $Web.TrimEnd('/')
	$Ziel = "$Web/?geraet=$Hostname"

	Sagen "Namensaufloesung: $Adresse"
	$aufgeloest = @()
	try { $aufgeloest = @([System.Net.Dns]::GetHostAddresses($Adresse) | Where-Object { $_.AddressFamily -eq 'InterNetwork' } | ForEach-Object { $_.IPAddressToString }) } catch { }
	if ($aufgeloest.Count -gt 0) { Write-Host "    loest auf nach: $($aufgeloest -join ', ')" } else { Write-Host '    loest nicht auf' }
	if (-not $Vip -and $aufgeloest.Count -eq 0) {
		$Vip = Read-Host "Der Name ist im Netz unbekannt. IP, auf die er zeigen soll (VIP, z. B. 10.10.10.10)"
	}
	if ($Vip -and -not ($aufgeloest.Count -eq 1 -and $aufgeloest[0] -eq $Vip)) {
		$hosts = Join-Path $env:windir 'System32\drivers\etc\hosts'
		Schritt "hosts-Eintrag: $Vip $Adresse" {
			$zeilen = @(Get-Content -Path $hosts -ErrorAction SilentlyContinue | Where-Object { $_ -notmatch ('^\s*[0-9a-fA-F.:]+\s+' + [regex]::Escape($Adresse) + '(\s|$)') })
			$zeilen += "$Vip`t$Adresse`t# PROSIT (setup-station.ps1)"
			Set-Content -Path $hosts -Value $zeilen -Encoding ASCII
			ipconfig /flushdns | Out-Null
		}
	}

	# ------------------------------------------------------------ Zertifikat
	if ($RootCa) {
		if (-not (Test-Path $RootCa)) { Abbruch "Stamm-CA nicht gefunden: $RootCa" }
		Schritt "Stamm-CA importieren: $RootCa" {
			Import-Certificate -FilePath $RootCa -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
		}
	}

	# ------------------------------------------------------------ Server da?
	# Mit Zertifikatspruefung, so wie Edge sie macht: Was hier scheitert, scheitert dort auch.
	[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
	Sagen "Server pruefen: $Server/health"
	try {
		Invoke-WebRequest -UseBasicParsing -Uri "$Server/health" -TimeoutSec 10 | Out-Null
		Write-Host '    antwortet'
	} catch {
		$grund = $_.Exception.Message
		if ($Probelauf) { Hinweis "Server nicht erreichbar: $grund" }
		else {
			Abbruch ("Server nicht erreichbar: $grund`n" +
				"  * Zertifikatsfehler? Bei FEST_TLS=internal die Stamm-CA mit -RootCa angeben.`n" +
				"  * Keine Verbindung? Netzkabel, -Vip und ob der Cluster laeuft pruefen.")
		}
	}

	# ------------------------------------------------------------ Profil
	# Dieselbe Anfrage wie setup-station.sh. Sie traegt auch die Geraetezuordnung
	# (Ausgabestelle beim Einschalten) auf dem Server ein.
	Sagen 'Geraeteprofil holen'
	$Profil = $null
	try {
		$Profil = Invoke-RestMethod -Uri "$Server/provision/$Hostname" -TimeoutSec 15
	} catch {
		$meldung = $_.ErrorDetails.Message
		try { $meldung = ($meldung | ConvertFrom-Json).message } catch { }
		if (-not $meldung) { $meldung = $_.Exception.Message }
		$text = "Kein Profil abrufbar: $meldung`n" +
			"  * Aufbaufenster offen? (Verwaltung -> Geraete)`n" +
			"  * Profil fuer den Hostnamen '$Hostname' angelegt?"
		if ($Probelauf) { Hinweis $text } else { Abbruch $text }
	}
	$AgentGewuenscht = $false
	if ($Profil) {
		$anmeldung = 'keine (Anmeldemaske am Geraet)'
		if ($Profil.autoLogin) { $anmeldung = $Profil.autoLogin.name }
		$station = '-'
		if ($Profil.stationName) { $station = $Profil.stationName }
		$AgentGewuenscht = [bool]$Profil.agentEnabled
		Write-Host "    Rolle: $($Profil.role)   Ausgabestelle: $station   Anmeldung: $anmeldung   Druck-Agent: $AgentGewuenscht"
	}

	# ------------------------------------------------------------ Kiosk
	Sagen "Kiosk einrichten: $Ziel"
	$Edge = $null
	try { $Edge = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe' -ErrorAction Stop).'(default)' } catch { }
	if (-not $Edge) {
		$Edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
			Where-Object { Test-Path $_ } | Select-Object -First 1
	}
	if (-not $Edge) { Abbruch 'Microsoft Edge nicht gefunden.' }
	Write-Host "    Edge: $Edge"

	# Das Startskript des Kiosks. Laeuft als Kiosk-Benutzer bei jeder Anmeldung.
	# Eigenes Browserprofil (--user-data-dir): Darin liegt die Anmeldung der App
	# (localStorage). Nicht InPrivate/public-browsing, sonst ist sie nach jedem
	# Neustart weg.
	$kioskSkript = @"
# PROSIT Kiosk -- erzeugt von setup-station.ps1, Aenderungen dort machen.
`$Ziel = '$Ziel'
`$Health = '$Server/health'
`$Edge = '$Edge'
`$Profil = Join-Path `$env:LOCALAPPDATA 'PROSIT\kiosk-profil'

# Log: Ohne das sah man am 2026-12-11 nach dem Neustart nur "es passiert
# nichts", waehrend das Skript still auf den Server wartete.
`$Log = Join-Path `$env:LOCALAPPDATA 'PROSIT\kiosk.log'
New-Item -ItemType Directory -Force -Path (Split-Path `$Log) | Out-Null
if ((Test-Path `$Log) -and (Get-Item `$Log).Length -gt 1MB) { Remove-Item `$Log -Force }
function Notiz([string]`$Text) { Add-Content -Path `$Log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + `$Text) }
Notiz "Start, warte auf `$Health"

# Erst starten, wenn der Server antwortet (wie prosit-kiosk.service unter
# Linux, Vorfall 2026-12-11 beim Kaltstart des Clusters). Hoechstens drei
# Minuten, gemessen an der Uhr und nicht an Versuchen (sonst summieren sich
# Zeitlimit und Pause auf fuenf); danach ist die zwischengespeicherte App
# besser als nichts. Zertifikat egal, es geht nur um "antwortet ueberhaupt".
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Net.ServicePointManager]::ServerCertificateValidationCallback = { `$true }
`$bis = (Get-Date).AddMinutes(3)
`$da = `$false
while (-not `$da -and (Get-Date) -lt `$bis) {
	try { Invoke-WebRequest -UseBasicParsing -Uri `$Health -TimeoutSec 3 | Out-Null; `$da = `$true } catch { Start-Sleep -Seconds 2 }
}
if (`$da) { Notiz 'Server antwortet' } else { Notiz 'Server antwortet nach 3 Minuten nicht, starte trotzdem' }

function Finde-Kiosk {
	# Der Browser-Hauptprozess dieses Profils (die Kindprozesse tragen --type=).
	Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" |
		Where-Object { `$_.CommandLine -and `$_.CommandLine.Contains(`$Profil) -and -not `$_.CommandLine.Contains('--type=') } |
		Select-Object -First 1
}

`$Argumente = "--kiosk ```"`$Ziel```" --edge-kiosk-type=fullscreen --no-first-run --no-default-browser-check --noerrdialogs --disable-infobars ```"--user-data-dir=`$Profil```""
while (`$true) {
	`$p = Finde-Kiosk
	if (-not `$p) {
		Notiz 'Edge starten'
		try { Start-Process -FilePath `$Edge -ArgumentList `$Argumente | Out-Null } catch { Notiz "Edge-Start fehlgeschlagen: `$(`$_.Exception.Message)" }
		Start-Sleep -Seconds 5
		`$p = Finde-Kiosk
		if (-not `$p) { Notiz 'Kein Edge-Hauptprozess mit dem Kiosk-Profil gefunden' }
	}
	# Laeuft schon einer, wird nur gewartet: Ein zweiter Start gaebe bloss ein
	# weiteres Fenster, und die Schleife wuerde Fenster stapeln.
	if (`$p) { Wait-Process -Id `$p.ProcessId -ErrorAction SilentlyContinue }
	Start-Sleep -Seconds 5
}
"@
	$kioskPfad = Join-Path $Basis 'kiosk.ps1'
	Schritt "Startskript: $kioskPfad" {
		New-Item -ItemType Directory -Force -Path $Basis | Out-Null
		Schreibe-Utf8 $kioskPfad $kioskSkript
	}

	# Edge-Richtlinien fuer den ganzen PC: keine Begruessung ueber der App, kein
	# Edge, der nach dem Schliessen im Hintergrund weiterlaeuft (sonst merkt das
	# Startskript nie, dass das Fenster weg ist), keine Uebersetzungsleiste.
	Schritt 'Edge-Richtlinien: keine Erstlauf-Seite, kein Hintergrundbetrieb, keine Uebersetzung' {
		$rl = 'HKLM:\SOFTWARE\Policies\Microsoft\Edge'
		New-Item -Path $rl -Force | Out-Null
		foreach ($e in @(@('HideFirstRunExperience', 1), @('StartupBoostEnabled', 0), @('BackgroundModeEnabled', 0), @('TranslateEnabled', 0))) {
			New-ItemProperty -Path $rl -Name $e[0] -Value $e[1] -PropertyType DWord -Force | Out-Null
		}
	}

	function Aufgabe-Bei-Anmeldung([string]$Name, [string]$Skript) {
		$aktion = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Skript`""
		$ausloeser = New-ScheduledTaskTrigger -AtLogOn -User $KioskBenutzer
		$wer = New-ScheduledTaskPrincipal -UserId $KioskBenutzer -LogonType Interactive -RunLevel Limited
		$wie = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable
		Register-ScheduledTask -TaskName $Name -TaskPath '\PROSIT\' -Action $aktion -Trigger $ausloeser -Principal $wer -Settings $wie -Force | Out-Null
	}
	Schritt "Aufgabe 'PROSIT\Kiosk' bei Anmeldung von $KioskBenutzer" { Aufgabe-Bei-Anmeldung 'Kiosk' $kioskPfad }

	# ------------------------------------------------------------ Dauerbetrieb
	Sagen 'Dauerbetrieb'
	Schritt 'Bildschirm, Standby und Ruhezustand: nie' {
		foreach ($s in @('monitor-timeout-ac', 'monitor-timeout-dc', 'standby-timeout-ac', 'standby-timeout-dc', 'hibernate-timeout-ac', 'hibernate-timeout-dc')) {
			powercfg /change $s 0 | Out-Null
		}
	}
	Schritt 'Windows Update: kein automatischer Neustart, solange jemand angemeldet ist' {
		$au = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU'
		New-Item -Path $au -Force | Out-Null
		New-ItemProperty -Path $au -Name NoAutoRebootWithLoggedOnUsers -Value 1 -PropertyType DWord -Force | Out-Null
	}
	# Die Knoten nehmen Zeitanfragen aus ihrem /24 an (chrony "allow", knoten-setup.sh).
	$ntp = $Adresse
	if ($Vip) { $ntp = $Vip }
	Schritt "Uhrzeit von $ntp" {
		Set-Service w32time -StartupType Automatic
		Start-Service w32time -ErrorAction SilentlyContinue
		w32tm /config "/manualpeerlist:$ntp,0x8" /syncfromflags:manual /update | Out-Null
		w32tm /resync /nowait | Out-Null
	}

	# ------------------------------------------------------------ Druck-Agent
	if ($AgentGewuenscht) {
		Sagen 'Druck-Agent'
		$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
		if (-not $npm) {
			Hinweis 'Node.js fehlt. Node.js LTS installieren (https://nodejs.org), dann dieses Skript noch einmal starten. Der Kiosk ist trotzdem eingerichtet.'
		} else {
			$agentCode = Join-Path $Basis 'druck-agent'
			# Eigenes APPDATA fuer den Agenten: Konfiguration und Log liegen damit an
			# einem festen Ort, unabhaengig davon, unter welchem Konto dieses Skript laeuft.
			$agentDaten = Join-Path $Basis 'druck-agent-daten'
			Schritt "Zugang holen, Code nach $agentCode, npm ci" {
				$zugang = Invoke-RestMethod -Method Post -Uri "$Server/provision/$Hostname/agent" -TimeoutSec 15
				New-Item -ItemType Directory -Force -Path $agentCode, (Join-Path $agentDaten 'prosit-print-agent') | Out-Null
				$paket = Join-Path $env:TEMP 'prosit-print-agent-bundle.tar.gz'
				Invoke-WebRequest -UseBasicParsing -Uri "$Server/print-agent-bundle.tar.gz" -OutFile $paket
				tar -xzf $paket -C $agentCode
				if ($LASTEXITCODE -ne 0) { Abbruch 'Druck-Agent-Paket liess sich nicht entpacken.' }
				Remove-Item $paket -Force
				Push-Location $agentCode
				try { & $npm.Source ci --no-audit --no-fund; if ($LASTEXITCODE -ne 0) { Abbruch 'npm ci fuer den Druck-Agenten schlug fehl (Internet noetig).' } }
				finally { Pop-Location }
				# Nur Adresse und Zugang, die Druckerzuordnung holt sich der Agent vom Server.
				$konfig = @{ serverUrl = $Server; token = $zugang.token; agentId = $zugang.agentId; printers = @() } | ConvertTo-Json
				Schreibe-Utf8 (Join-Path $agentDaten 'prosit-print-agent\config.json') $konfig
				# Im Datenordner steht der Token: nur Administratoren, SYSTEM und der Kiosk-Benutzer.
				icacls $agentDaten /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' "*${KioskSid}:(OI)(CI)M" | Out-Null
				icacls $agentCode /grant "*${KioskSid}:(OI)(CI)M" | Out-Null
			}
			$agentSkript = @"
# PROSIT Druck-Agent -- erzeugt von setup-station.ps1, Aenderungen dort machen.
`$env:APPDATA = '$agentDaten'
Set-Location '$agentCode'
while (`$true) {
	& '$($npm.Source)' start *> `$null
	Start-Sleep -Seconds 10
}
"@
			$agentPfad = Join-Path $Basis 'druck-agent.ps1'
			Schritt "Startskript: $agentPfad, Aufgabe 'PROSIT\Druck-Agent'" {
				Schreibe-Utf8 $agentPfad $agentSkript
				Aufgabe-Bei-Anmeldung 'Druck-Agent' $agentPfad
			}
			Hinweis 'Einen USB-Bondrucker erst in Windows einrichten (Einstellungen -> Drucker & Scanner). Der Agent meldet ihn dem Server, zuordnen unter Verwaltung -> Geraete.'
		}
	}

	# ------------------------------------------------------------ Auto-Anmeldung
	if ($AutoAnmeldung) {
		Sagen "Automatische Anmeldung fuer $KioskBenutzer"
		if (-not $Probelauf) {
			$sicher = Read-Host "Passwort von $KioskBenutzer (leer, wenn das Konto keines hat)" -AsSecureString
			$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sicher)
			try { $klartext = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
		}
		Schritt 'Passwort als LSA-Geheimnis ablegen (wie Sysinternals Autologon, nicht im Klartext in der Registry)' {
			Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ProsLsa {
	[StructLayout(LayoutKind.Sequential)] struct UStr { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }
	[StructLayout(LayoutKind.Sequential)] struct ObjAttr { public int Length; public IntPtr RootDirectory; public IntPtr ObjectName; public uint Attributes; public IntPtr SecurityDescriptor; public IntPtr SecurityQualityOfService; }
	[DllImport("advapi32.dll")] static extern uint LsaOpenPolicy(IntPtr system, ref ObjAttr attr, uint access, out IntPtr handle);
	[DllImport("advapi32.dll")] static extern uint LsaStorePrivateData(IntPtr handle, ref UStr key, ref UStr data);
	[DllImport("advapi32.dll")] static extern uint LsaClose(IntPtr handle);
	[DllImport("advapi32.dll")] static extern uint LsaNtStatusToWinError(uint status);
	static UStr Mache(string s) { UStr u = new UStr(); u.Buffer = Marshal.StringToHGlobalUni(s); u.Length = (ushort)(s.Length * 2); u.MaximumLength = (ushort)(s.Length * 2 + 2); return u; }
	public static void Speichern(string key, string value) {
		ObjAttr attr = new ObjAttr(); attr.Length = Marshal.SizeOf(typeof(ObjAttr));
		IntPtr h;
		uint st = LsaOpenPolicy(IntPtr.Zero, ref attr, 0x000F0FFF, out h);
		if (st != 0) throw new System.ComponentModel.Win32Exception((int)LsaNtStatusToWinError(st));
		UStr k = Mache(key); UStr v = Mache(value);
		try {
			st = LsaStorePrivateData(h, ref k, ref v);
			if (st != 0) throw new System.ComponentModel.Win32Exception((int)LsaNtStatusToWinError(st));
		} finally { LsaClose(h); Marshal.ZeroFreeGlobalAllocUnicode(k.Buffer); Marshal.ZeroFreeGlobalAllocUnicode(v.Buffer); }
	}
}
'@
			[ProsLsa]::Speichern('DefaultPassword', $klartext)
			$klartext = $null
			$teile = $KioskBenutzer.Split('\', 2)
			$wl = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
			Set-ItemProperty -Path $wl -Name AutoAdminLogon -Value '1'
			Set-ItemProperty -Path $wl -Name DefaultDomainName -Value $teile[0]
			Set-ItemProperty -Path $wl -Name DefaultUserName -Value $teile[1]
			Remove-ItemProperty -Path $wl -Name DefaultPassword -ErrorAction SilentlyContinue
			Remove-ItemProperty -Path $wl -Name AutoLogonCount -ErrorAction SilentlyContinue
			# Sonst verlangt Windows 10 ab 2004 bei "nur Windows Hello" trotzdem eine Anmeldung.
			$pl = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device'
			New-Item -Path $pl -Force | Out-Null
			New-ItemProperty -Path $pl -Name DevicePasswordLessBuildVersion -Value 0 -PropertyType DWord -Force | Out-Null
		}
	}

	# ------------------------------------------------------------ Erster Start
	# Muss ins offene Aufbaufenster fallen: Erst jetzt holt sich der Browser das
	# Auto-Login (?geraet=...). Spaeter reicht die gespeicherte Anmeldung.
	Sagen 'Erster Start'
	$angemeldet = (Get-CimInstance Win32_ComputerSystem).UserName
	if ($angemeldet -and $angemeldet -ieq $KioskBenutzer) {
		Schritt 'Kiosk jetzt starten' {
			Start-ScheduledTask -TaskPath '\PROSIT\' -TaskName 'Kiosk'
			if ($AgentGewuenscht -and (Get-ScheduledTask -TaskPath '\PROSIT\' -TaskName 'Druck-Agent' -ErrorAction SilentlyContinue)) {
				Start-ScheduledTask -TaskPath '\PROSIT\' -TaskName 'Druck-Agent'
			}
		}
		Write-Host '    Steht die Ausgabestelle da, das Aufbaufenster wieder schliessen.'
	} else {
		Hinweis "$KioskBenutzer ist gerade nicht angemeldet. Solange das Aufbaufenster offen ist, als $KioskBenutzer anmelden (oder neu starten); der Kiosk startet dann von selbst."
	}

	Sagen 'Fertig'
	Write-Host '    Kiosk verlassen fuer Wartung: Strg+Alt+Entf -> Task-Manager -> "Windows PowerShell" (PROSIT) beenden, dann Edge schliessen.'
	Write-Host '    Pruefen wie bei Linux-Stationen: Strom aus und an, die Kueche muss von selbst wieder dastehen.'
} catch {
	Write-Host ''
	Write-Host "Abbruch: $($_.Exception.Message)" -ForegroundColor Red
	if ($Warten) { Read-Host 'Enter zum Schliessen' | Out-Null }
	exit 1
}
if ($Warten) { Read-Host 'Enter zum Schliessen' | Out-Null }
