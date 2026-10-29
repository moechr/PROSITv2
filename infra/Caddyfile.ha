# Reverse-Proxy je Knoten des Aktiv/Passiv-Paars (Ebene 10, Redundanz).
# Dieselbe Datei wird von caddy-a und caddy-b benutzt; welcher Knoten gemeint
# ist, steckt allein in den Umgebungsvariablen (HA_SERVER_HOST/HA_WEB_HOST aus
# docker-compose.ha.yml) -- zwei fast identische Dateien nebeneinander würden
# garantiert auseinanderdriften.
#
# Ein Origin für beide Container, /api/* an Fastify, alles andere an SvelteKit
# -- exakt das Muster aus infra/Caddyfile (Produktivsystem) und
# infra/Caddyfile.demo.
#
# `tls internal` (Caddys selbstsignierte interne CA) als DEFAULT -- passend
# für die Einzelrechner-Übung (ha-drill.sh, HA_SITE_ADDRESS = die reine
# HA_VIP-IP, ein öffentliches Zertifikat kann eine nackte IP ohnehin nicht
# abdecken). NICHT ausreichend für echten Zwei-Rechner-Betrieb mit
# HA_DOMAIN: caddy-a und caddy-b erzeugen dabei je eine EIGENE interne CA --
# ein Gerät, das die Warnung bei Knoten A einmal akzeptiert hat, kennt Bs CA
# nicht, bekäme die Warnung also bei JEDEM Failover erneut. Genau das
# widerspricht dem Sinn der virtuellen IP (ein Failover soll unsichtbar
# bleiben).
#
# Für echten Betrieb deshalb diese eine Zeile ersetzen durch:
#     tls /certs/fullchain.pem /certs/privkey.pem
# -- `/certs` ist der feste Container-Mountpunkt (siehe HA_CERT_DIR-Volume
# bei caddy-a/caddy-b in docker-compose.ha.yml, gleiches Muster wie
# DEMO_CERT_DIR in Caddyfile.demo). Die Zertifikatsdateien selbst liefert
# `infra/ha-cert-setup.sh` (acme.sh + Hetzner-DNS-01, siehe dort)
# unabhängig von Caddys eigenem ACME beschafftes, echtes Zertifikat. NICHT
# über Caddys eingebautes `dns hetzner`-Plugin lösbar (siehe
# docs/architecture.md, Ebene 12: `caddy-dns/hetzner` v2 hat einen real
# bestätigten, offenen Upstream-Bug beim TXT-Record-Anlegen) -- deshalb ein
# komplett anderes Werkzeug (acme.sh) statt eines eigenen Caddy-Builds mit
# demselben kaputten Plugin. Bewusst NICHT als Default hier eingetragen:
# Diese eine Datei bedient auch ha-drill.sh unverändert, das keine echten
# Zertifikatsdateien hat.
{$HA_SITE_ADDRESS} {
	tls internal

	# /api/events ausgenommen -- SSE ist ein offener Dauerstream einzelner
	# kleiner Events, Encoding würde hier nur puffern/verzögern (dasselbe
	# Argument wie im Produktivsystem, siehe infra/Caddyfile).
	@compressible not path /api/events
	encode @compressible zstd gzip

	handle_path /api/* {
		reverse_proxy {$HA_SERVER_HOST}:3000 {
			# Präfix, das handle_path abschneidet -- für Adressen, die der Server
			# selbst ausgibt (setup-station.sh, siehe routes/provisioning.ts).
			header_up X-Forwarded-Prefix /api
			flush_interval -1
		}
	}

	reverse_proxy {$HA_WEB_HOST}:5183
}
