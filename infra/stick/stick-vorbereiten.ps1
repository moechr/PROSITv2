# PROSIT -- USB-Stick fuer die Erstinstallation eines Geraets vorbereiten (Windows)
#
#   powershell -ExecutionPolicy Bypass -File infra\stick\stick-vorbereiten.ps1 -Laufwerk E: -Iso C:\...\ubuntu-24.04.4-live-server-amd64.iso
#
# Voraussetzung: Das Ubuntu-ISO ist schon mit Rufus im ISO-Modus (FAT32) auf
# den Stick geschrieben. Dieses Skript formatiert nichts, es legt nur dazu:
#
#   \autoinstall.yaml     Installation ohne Rueckfragen ausser Benutzer/Passwort
#   \prosit\repo.bundle   das Repo (Branch siehe -Branch, dazu master)
#   \prosit\branch        welcher Branch ausgecheckt wird
#   \prosit\erstgeraet.sh Einrichtung nach dem ersten Start
#   \prosit\ubuntu-*.iso  das ISO noch einmal als Datei, fuer den PXE-Spiegel
#   \prosit\LIESMICH.txt
#
# Ablauf am Geraet: docs/pxe.md, Abschnitt "Erstes Geraet vom Stick".
param(
	[Parameter(Mandatory = $true)][string]$Laufwerk,
	[Parameter(Mandatory = $true)][string]$Iso,
	[string]$Branch = 'feature/cluster',
	[string[]]$Schluessel = @("$env:USERPROFILE\.ssh\id_ed25519.pub")
)
$ErrorActionPreference = 'Stop'
$Repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$Wurzel = $Laufwerk.TrimEnd('\') + '\'

function Schreibe-Lf([string]$Pfad, [string]$Text) {
	# Shell-Skripte und YAML mit LF: Ein CR am Zeilenende bricht sh auf dem Geraet.
	[System.IO.File]::WriteAllText($Pfad, ($Text -replace "`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))
}

# --- Pruefen: richtiger Stick, genug Platz
if (-not (Test-Path "$Wurzel\casper\vmlinuz") -or -not (Test-Path "$Wurzel\EFI\BOOT")) {
	throw "Auf $Wurzel liegt kein Ubuntu-Installer (casper\vmlinuz, EFI\BOOT fehlen). Erst das ISO mit Rufus im ISO-Modus schreiben."
}
$Vol = Get-Volume -DriveLetter $Laufwerk.TrimEnd(':', '\')
if ($Vol.DriveType -ne 'Removable') { throw "$Laufwerk ist kein Wechseldatentraeger ($($Vol.DriveType)). Abbruch." }
if (-not (Test-Path $Iso)) { throw "ISO nicht gefunden: $Iso" }
$IsoGroesse = (Get-Item $Iso).Length
if ($Vol.SizeRemaining -lt $IsoGroesse + 300MB) { throw "Zu wenig Platz auf $Laufwerk ($([math]::Round($Vol.SizeRemaining/1GB,1)) GB frei)." }
if ($Vol.FileSystem -like 'FAT*' -and $IsoGroesse -ge 4GB) { throw "Das ISO ist groesser als 4 GB und passt nicht auf FAT32." }

# --- SSH-Schluessel
$Zeilen = foreach ($s in $Schluessel) {
	if (-not (Test-Path $s)) { throw "Schluessel nicht gefunden: $s" }
	Get-Content $s | Where-Object { $_ -match '^ssh-' } | ForEach-Object { '      - "' + (($_ -split ' ')[0..1] -join ' ') + '"' }
}
if (-not $Zeilen) { throw 'Kein oeffentlicher SSH-Schluessel gefunden.' }

# --- autoinstall.yaml
$Vorlage = Get-Content "$PSScriptRoot\autoinstall.yaml" -Raw -Encoding UTF8
Schreibe-Lf "$Wurzel\autoinstall.yaml" ($Vorlage -replace '@SSH_SCHLUESSEL@', ($Zeilen -join "`n"))
Write-Host "autoinstall.yaml geschrieben ($(@($Zeilen).Count) Schluessel)"

# --- Repo als Bundle
$Ziel = "$Wurzel\prosit"
New-Item -ItemType Directory -Force $Ziel | Out-Null
git -C $Repo rev-parse --verify --quiet "refs/heads/$Branch" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Branch $Branch gibt es nicht." }
$Offen = git -C $Repo status --porcelain
if ($Offen) { Write-Warning "Nicht committete Aenderungen kommen NICHT mit auf den Stick:`n$Offen" }
git -C $Repo bundle create "$Ziel\repo.bundle" $Branch master
if ($LASTEXITCODE -ne 0) { throw 'git bundle fehlgeschlagen.' }
Schreibe-Lf "$Ziel\branch" "$Branch`n"
Write-Host "repo.bundle geschrieben (Branch $Branch, Stand $(git -C $Repo rev-parse --short $Branch))"

# --- Einrichtungsskript und Anleitung
Schreibe-Lf "$Ziel\erstgeraet.sh" (Get-Content "$PSScriptRoot\erstgeraet.sh" -Raw -Encoding UTF8)
Schreibe-Lf "$Ziel\LIESMICH.txt" (Get-Content "$PSScriptRoot\LIESMICH.txt" -Raw -Encoding UTF8)

# --- ISO als Datei
$IsoZiel = Join-Path $Ziel (Split-Path $Iso -Leaf)
if ((Test-Path $IsoZiel) -and (Get-Item $IsoZiel).Length -eq $IsoGroesse) {
	Write-Host 'ISO liegt schon auf dem Stick.'
} else {
	Write-Host "Kopiere ISO ($([math]::Round($IsoGroesse/1GB,1)) GB) ..."
	Copy-Item $Iso $IsoZiel -Force
}

Write-Host ''
Write-Host "Fertig. Stick $Laufwerk ist bereit fuer die Erstinstallation."
