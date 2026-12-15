@echo off
rem PROSIT -- Windows-Station einrichten. Doppelklick genuegt: fragt nach der
rem Adresse und holt sich die Administratorrechte selbst (UAC).
rem Vorher: Geraeteprofil fuer den Hostnamen anlegen und Aufbaufenster oeffnen.
rem Weitere Schalter werden durchgereicht, z. B.:
rem   Station-einrichten.cmd -Adresse prosit1.moehome.de -Vip 10.10.10.10 -AutoAnmeldung
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-station.ps1" -Warten %*
