# Stationen per Netzboot installieren (PXE)

Stand 2026-10-30. Gehört zu [konzept-cluster.md](konzept-cluster.md), Abschnitt 2: Alle Stationen
werden gleich installiert, die Rolle ist nur Konfiguration.

## Ablauf

1. Gerät per **Kabel** ins Festnetz (10.10.10.0/24), im UEFI den Netzwerk-Boot (IPv4 PXE) an erste
   Stelle. Secure Boot darf an bleiben.
2. Starten. Das GRUB-Menü von prosit-a erscheint. Unbekannte Geräte starten nach 10 s von der Platte.
   Über „MAC-Adresse anzeigen" bekommt man die Adresse für Schritt 3.
3. Auf prosit-a eintragen und Einträge erzeugen:

   ```bash
   sudo nano /srv/prosit-pxe/maschinen.conf
   sudo /srv/prosit-pxe/maschinen-erzeugen.sh
   ```

4. In der Verwaltung unter **Geräte** ein Geräteprofil zum Hostnamen anlegen und das
   **Aufbaufenster** öffnen.
5. Gerät neu starten. Es installiert sich ohne Rückfrage (Platte wird gelöscht), startet neu und
   richtet sich beim Erststart selbst ein: Offline-Paketquelle, Chromium, bei Kandidat/Replikat
   Docker, dann `setup-station.sh` mit dem Profil. Fortschritt: `journalctl -fu prosit-erststart`
   auf dem Gerät oder auf dessen Bildschirm.

Jede Maschine wird **nur einmal** installiert. Danach ist ihr Eintrag gesperrt
(`/srv/prosit-pxe/http/maschinen/<mac>.cfg.erledigt`). Noch einmal installieren:
`sudo /srv/prosit-pxe/maschinen-erzeugen.sh --neu <hostname>`.

Zugang zu den installierten Geräten: SSH als `prosit` mit denselben Schlüsseln wie auf prosit-a.
Das Konsolen-Passwort steht in `/srv/prosit-pxe/zugang` (nur root).

## Aufbau

| Teil | Wo | Aufgabe |
| --- | --- | --- |
| dnsmasq (Proxy-DHCP + TFTP) | `/etc/dnsmasq.d/prosit-pxe.conf` | Hängt an die DHCP-Antwort des Routers nur den Bootloader an. Der Router bleibt DHCP-Server. |
| shim + GRUB | `/srv/prosit-pxe/tftp` | Von Ubuntu signiert, deshalb geht es mit Secure Boot. Alte Geräte ohne UEFI bekommen GRUB für BIOS (`tftp/grub/i386-pc`). |
| HTTP :8088 (`prosit-pxe-http`) | `/srv/prosit-pxe/http` | Kernel, Initrd, ISO, Autoinstall je Host, Paketspiegel, Snaps, `/fertig/<mac>` |
| Autoinstall | `http/seed/<host>/user-data` | Ubuntu 24.04, LVM auf der größten Platte, Benutzer `prosit`, SSH nur mit Schlüssel |
| `late.sh` | im Installer | Erststart anlegen, Platte vor Netzboot setzen, Installation als erledigt melden |
| `prosit-erststart` | auf dem Gerät | Spiegel als Quelle, Snaps, Docker, `setup-station.sh`. Wiederholt sich jede Minute, bis es klappt. |

Quellen im Repo: `infra/pxe/`.

## Erstes Gerät vom Stick

Gibt es noch keinen PXE-Server (prosit-a wurde am 2026-12-10 anderweitig gebraucht), kommt das
erste Gerät vom USB-Stick. Es wird danach selbst PXE-Server für alle weiteren. Dafür ein Hauptgerät
nehmen, kein Gerät, das später wieder wegkommt: Mit ihm verschwände der Bootserver.

1. Ubuntu-ISO bootfähig auf den Stick bringen: mit Rufus im **ISO-Modus** (FAT32) oder ohne Rufus
   mit `infra\stick\ubuntu-auf-stick.ps1` als Administrator. Das Skript **löscht den ganzen Stick**
   und verlangt deshalb Disk-Nummer und Größe in Bytes aus `Get-Disk`:

   ```powershell
   powershell -ExecutionPolicy Bypass -File infra\stick\ubuntu-auf-stick.ps1 -DiskNummer 2 -Groesse 61524148224 -Iso $HOME\Downloads\ubuntu-24.04.4-live-server-amd64.iso
   ```
2. Auf dem Notebook die PROSIT-Teile dazulegen, ohne zu formatieren:

   ```powershell
   powershell -ExecutionPolicy Bypass -File infra\stick\stick-vorbereiten.ps1 -Laufwerk E: -Iso $HOME\Downloads\ubuntu-24.04.4-live-server-amd64.iso
   ```

   Das legt `autoinstall.yaml` (mit den SSH-Schlüsseln des Notebooks) und den Ordner `prosit\` an:
   Repo als Bundle, `erstgeraet.sh`, das ISO als Datei für den Spiegel, `LIESMICH.txt`.
   Nur committete Stände kommen mit.
3. Am Gerät wie in `infra/stick/LIESMICH.txt`: vom Stick starten, Autoinstall bestätigen, Benutzer
   `prosit` und Hostname eingeben. Die größte Platte wird gelöscht.
4. Per SSH anmelden und `sudo sh /opt/prosit-stick/erstgeraet.sh`. Es holt das Repo nach
   `/opt/prosit` und zeigt die nächsten Schritte, die wie im folgenden Abschnitt einmal Internet
   über das Notebook brauchen.
5. **Adressen:** Die eigene Adresse vergibt der Router fest per DHCP-Reservierung (OpenWrt:
   Netzwerk → DHCP und DNS → Statische Leases). Die VIP darf nicht im DHCP-Bereich liegen.
   Solange es keinen zweiten Server-Knoten gibt, entfällt `ha-vrrp-setup.sh` (keepalived braucht
   einen Partner). Die VIP kommt stattdessen als zweite Adresse in netplan:

   ```yaml
   network:
     version: 2
     ethernets:
       kabel:
         match: {name: "en*"}
         dhcp4: true
         addresses: [10.10.10.10/24]
   ```

   In `infra/.env.ha` vor `ha-setup.sh` **`HA_A_HTTPS_PORT=443`** setzen: `setup-station.sh` und die
   Stationen erwarten `https://<HA_DOMAIN>` ohne Port. Die Web-App bekommt die Adresse beim Bauen
   fest eingebaut (`VITE_API_BASE_URL`). Wer den Port danach ändert, muss `web-a` neu bauen
   (`docker compose ... up -d --build web-a`), sonst zeigt die App „Keine Verbindung“ und unten
   den alten Port (real 2026-12-10).

   `match` statt Schnittstellenname, weil USB-Netzwerkadapter nach ihrer MAC heißen
   (`enxa845e91086cb`). Mit dem Cluster übernimmt vip-manager die VIP.

## prosit-a einrichten

Braucht **einmal** Internet, um den Spiegel zu füllen. Im Festnetz hat nur das Notebook welches:

```bash
python infra/pxe/tunnel-proxy.py
```

```bash
ssh -R 3128:127.0.0.1:3128 prosit@10.10.10.11
```

In dieser SSH-Sitzung auf prosit-a:

```bash
sudo http_proxy=http://127.0.0.1:3128 https_proxy=http://127.0.0.1:3128 sh /opt/prosit/infra/pxe/spiegel-bauen.sh ~/ubuntu-24.04.4-live-server-amd64.iso
sudo sh /opt/prosit/infra/pxe/pxe-setup.sh
```

`spiegel-bauen.sh` rechnet gegen den Paketstand des ISO aus, welche `.deb` eine Station zusätzlich
braucht, und lädt nur die. Die Snaps (Chromium mit Basen und Inhaltsgebern) exportiert es aus dem
snapd von prosit-a, ohne Download. Zum Auffrischen einfach wiederholen.

## Grenzen

- **BIOS-Geräte** (kein UEFI einstellbar, Meldung `PXE-E76`) starten über GRUB für i386-pc. Sie
  fragen bei jedem Start erst das Netz: Nach der Installation im BIOS die Platte vor den
  Netzwerkstart setzen, sonst wartet jeder Start 10 Sekunden im Menü.
- **Arbeitsspeicher:** Der Ubuntu-Installer lädt das ganze ISO (3,4 GB) in den RAM. Unter etwa 6 GB
  RAM scheitert die Installation.
- **Nur am Kabel.** PXE über WLAN gibt es nicht.
- **Kandidaten bekommen Docker, aber noch keinen Knoten-Stack.** Der kommt mit
  `infra/knoten-setup.sh` und Patroni/etcd (konzept-cluster.md, Abschnitt 4).
- **Keine Zeitquelle im Festnetz** (konzept-cluster.md, Abschnitt 6). Die Geräte laufen auf ihrer
  eigenen Uhr.
