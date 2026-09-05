# Vorlage für /etc/keepalived/keepalived.conf (Ebene 10, Redundanz -- siehe
# docs/architecture.md). Von infra/ha-vrrp-setup.sh per envsubst gefüllt,
# NICHT von Hand editieren -- Änderungen gehören in infra/.env.ha, sonst
# laufen beide Knoten wieder auseinander (siehe Kommentar oben in
# infra/.env.ha.example).
#
# EINE Vorlage für beide Knoten, wie bei Caddyfile.ha -- welcher Knoten
# gemeint ist, steckt allein in den envsubst-Werten (HA_VRRP_STATE/
# HA_VRRP_PRIORITY), nicht in zwei separat gepflegten Dateien.
#
# Unicast statt Multicast-VRRP: Multicast ist auf typischer
# Vereinsheim-/Festzelt-Netzwerktechnik (Consumer-APs/-Switches mit IGMP
# Snooping, teils falsch konfiguriert) unzuverlässig -- ein VRRP-Advertisement,
# das den anderen Knoten nicht erreicht, sieht für keepalived exakt aus wie
# ein toter Peer. Unicast_peer adressiert den Partner direkt, wie ein
# normales Netzwerkpaket.
#
# `script_user`: vrrp-check.sh/vrrp-notify.sh brauchen kein root (nur
# `docker compose`, `ping`, `ssh` -- alles als der Nutzer selbst möglich, der
# in der docker-Gruppe steckt, siehe ha-vrrp-setup.sh). Ohne diese Zeile sucht
# keepalived einen eigens dafür vorgesehenen `keepalived_script`-Systemnutzer,
# den ha-vrrp-setup.sh nicht anlegt -- real aufgefallen beim ersten Start
# ("Script user 'keepalived_script' does not exist"). HA_SCRIPT_USER/
# HA_SCRIPT_GROUP kommen per `id -un`/`id -gn` aus ha-vrrp-setup.sh, NICHT
# hartcodiert als "prosit prosit" -- Subiquitys Installer vergibt der
# primären Gruppe manchmal den Hostnamen statt des Benutzernamens (real so
# auf einem der beiden ersten Knoten passiert: Nutzer `prosit`, Gruppe
# `prosit-a`). Ein falscher Gruppenname lässt keepalived den GESAMTEN
# `script_user`-Block verwerfen -- nicht nur eine Warnung, sondern der
# Track-Script (der Split-Brain-Wächter!) läuft dann gar nicht erst.
# `enable_script_security` ist die zugehörige, ausdrückliche Bestätigung
# ("ja, ich habe die Dateiberechtigungen der Skripte geprüft") -- ohne sie
# beschwert sich keepalived bei jedem Start ("SECURITY VIOLATION"), auch
# wenn es die Skripte trotzdem ausführt.
global_defs {
	enable_script_security
	script_user ${HA_SCRIPT_USER} ${HA_SCRIPT_GROUP}
}

vrrp_script chk_prosit {
	script "${HA_VRRP_CHECK_SCRIPT}"
	interval 2
	timeout 3
	fall 2
	rise 2
}

vrrp_instance PROSIT {
	interface ${HA_VRRP_INTERFACE}
	state ${HA_VRRP_STATE}
	# Muss auf beiden Knoten IDENTISCH sein -- der virtuelle Router, den beide
	# gemeinsam verwalten.
	virtual_router_id ${HA_VRRP_ROUTER_ID}
	priority ${HA_VRRP_PRIORITY}
	advert_int 1

	# KEIN Zurückschnappen: Kommt Knoten A nach einem Ausfall wieder ans Netz,
	# soll er NICHT automatisch die VIP zurückreißen, nur weil seine Priorität
	# höher ist. Genau das würde den bisherigen Primary B mitten im Betrieb
	# stilllegen, obwohl A seit dem Ausfall gar nicht mehr weiß, was auf B
	# passiert ist (siehe infra/ha-failover.sh-Runbook: "A NICHT einfach
	# wieder einschalten"). Ein Rückwechsel passiert bewusst nie automatisch,
	# nur über einen bewusst ausgelösten, eigenen Vorgang.
	nopreempt

	unicast_src_ip ${HA_VRRP_LOCAL_IP}
	unicast_peer {
		${HA_VRRP_PEER_IP}
	}

	authentication {
		auth_type PASS
		auth_pass ${HA_VRRP_AUTH_PASS}
	}

	virtual_ipaddress {
		${HA_VIP}/${HA_VRRP_PREFIX}
	}

	track_script {
		chk_prosit
	}

	notify "${HA_VRRP_NOTIFY_SCRIPT}"
}
