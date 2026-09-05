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
# `script_user root root`, bewusst NICHT der `prosit`-Nutzer selbst (erster
# Instinkt: geringstmögliche Rechte -- real widerlegt): keepalived setzt beim
# Rechte-Wechsel für Skripte nur UID/GID, OHNE die ergänzenden Gruppen
# (initgroups) neu zu laden. `prosit` verliert dadurch seine Mitgliedschaft in
# der `docker`-Gruppe, und jeder `docker compose`-Aufruf in vrrp-check.sh/
# vrrp-notify.sh scheitert lautlos gegen den Docker-Socket -- real so
# aufgefallen: das Track-Script lief zwar wieder, meldete aber dauerhaft
# "eigene Dienste nicht aktiv", obwohl sie liefen. `root` braucht für den
# Docker-Socket keine Gruppenmitgliedschaft, das Problem entfällt.
#
# Ohne eigene `script_user`-Angabe sucht keepalived stattdessen einen eigens
# dafür vorgesehenen `keepalived_script`-Systemnutzer, den ha-vrrp-setup.sh
# nicht anlegt ("Script user 'keepalived_script' does not exist").
# `enable_script_security` ist die zugehörige, ausdrückliche Bestätigung
# ("ja, ich habe die Dateiberechtigungen der Skripte geprüft") -- ohne sie
# beschwert sich keepalived bei jedem Start ("SECURITY VIOLATION"), auch
# wenn es die Skripte trotzdem ausführt.
global_defs {
	enable_script_security
	script_user root root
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
