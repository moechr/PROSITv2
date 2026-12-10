# PROSIT -- Ubuntu-ISO bootfaehig auf einen USB-Stick bringen (wie Rufus im ISO-Modus)
#
#   Als Administrator:
#   powershell -ExecutionPolicy Bypass -File infra\stick\ubuntu-auf-stick.ps1 -DiskNummer 2 -Groesse 61524148224 -Iso C:\...\ubuntu-24.04.4-live-server-amd64.iso
#
# LOESCHT DEN GANZEN STICK. Damit nicht versehentlich eine falsche Platte
# getroffen wird, muessen Nummer UND Groesse in Bytes stimmen (aus Get-Disk),
# und die Platte muss am USB haengen.
#
# Ergebnis: GPT, eine FAT32-Partition "PROSIT" (16 GB) mit dem Inhalt des ISO.
# Ubuntu startet davon per UEFI, wie von einem mit Rufus im ISO-Modus
# geschriebenen Stick. Danach stick-vorbereiten.ps1 (ohne Adminrechte).
param(
	[Parameter(Mandatory = $true)][int]$DiskNummer,
	[Parameter(Mandatory = $true)][long]$Groesse,
	[Parameter(Mandatory = $true)][string]$Iso,
	[string]$Log = ''
)
$ErrorActionPreference = 'Stop'
if ($Log) { Start-Transcript -Path $Log -Force | Out-Null }
try {
	$Disk = Get-Disk -Number $DiskNummer
	if ($Disk.BusType -ne 'USB') { throw "Disk $DiskNummer haengt nicht am USB ($($Disk.BusType)). Abbruch." }
	if ($Disk.Size -ne $Groesse) { throw "Disk $DiskNummer hat $($Disk.Size) Bytes, erwartet $Groesse. Abbruch." }
	if ($Disk.IsBoot -or $Disk.IsSystem) { throw "Disk $DiskNummer ist System- oder Startplatte. Abbruch." }
	if (-not (Test-Path $Iso)) { throw "ISO nicht gefunden: $Iso" }
	Write-Host "Ziel: Disk $DiskNummer, $($Disk.FriendlyName), $([math]::Round($Disk.Size/1GB,1)) GB"

	Write-Host 'Stick leeren ...'
	if ($Disk.PartitionStyle -ne 'RAW') { Clear-Disk -Number $DiskNummer -RemoveData -RemoveOEM -Confirm:$false }
	# Wechseldatenträger bleiben nach Clear-Disk teils initialisiert (GPT), dann
	# scheitert Initialize-Disk. Nur initialisieren, was wirklich RAW ist.
	$Disk = Get-Disk -Number $DiskNummer
	if ($Disk.PartitionStyle -eq 'RAW') { Initialize-Disk -Number $DiskNummer -PartitionStyle GPT }
	elseif ($Disk.PartitionStyle -ne 'GPT') { Set-Disk -Number $DiskNummer -PartitionStyle GPT }
	Get-Partition -DiskNumber $DiskNummer -ErrorAction SilentlyContinue | Remove-Partition -Confirm:$false -ErrorAction SilentlyContinue
	$Part = New-Partition -DiskNumber $DiskNummer -Size 16GB -AssignDriveLetter
	$Vol = Format-Volume -Partition $Part -FileSystem FAT32 -NewFileSystemLabel 'PROSIT' -Confirm:$false
	$Ziel = "$($Part.DriveLetter):\"
	Write-Host "FAT32-Partition $Ziel angelegt"

	Write-Host 'ISO einhaengen und Inhalt kopieren ...'
	$Bild = Mount-DiskImage -ImagePath $Iso -PassThru
	try {
		$Quelle = "$(($Bild | Get-Volume).DriveLetter):\"
		robocopy $Quelle $Ziel /E /COPY:DT /R:1 /W:1 /NP /NFL /NDL | Out-Host
		if ($LASTEXITCODE -ge 8) { throw "robocopy meldet Fehler (Code $LASTEXITCODE)." }
	} finally {
		Dismount-DiskImage -ImagePath $Iso | Out-Null
	}
	if (-not (Test-Path "$Ziel\EFI\BOOT\BOOTX64.EFI") -or -not (Test-Path "$Ziel\casper\vmlinuz")) {
		throw 'Nach dem Kopieren fehlen EFI\BOOT\BOOTX64.EFI oder casper\vmlinuz.'
	}
	Write-Host "FERTIG: Ubuntu liegt auf $Ziel"
} catch {
	Write-Host "FEHLER: $($_.Exception.Message)"
	exit 1
} finally {
	if ($Log) { Stop-Transcript | Out-Null }
}
