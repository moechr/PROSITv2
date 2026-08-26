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
# `tls internal` (Caddys selbstsignierte interne CA) statt eines echten
# Zertifikats: Die Site-Adresse ist hier die **virtuelle IP**, und ein
# öffentliches Zertifikat kann eine nackte IP nicht abdecken -- dasselbe
# Problem und dieselbe Lösung wie beim IP-Zugriff auf die Demo (siehe
# Caddyfile.demo). Für den echten Aufbau mit einem auf die VIP zeigenden
# Namen tritt hier das jeweilige echte Zertifikat an diese Stelle.
{$HA_SITE_ADDRESS} {
	tls internal

	# /api/events ausgenommen -- SSE ist ein offener Dauerstream einzelner
	# kleiner Events, Encoding würde hier nur puffern/verzögern (dasselbe
	# Argument wie im Produktivsystem, siehe infra/Caddyfile).
	@compressible not path /api/events
	encode @compressible zstd gzip

	handle_path /api/* {
		reverse_proxy {$HA_SERVER_HOST}:3000 {
			flush_interval -1
		}
	}

	reverse_proxy {$HA_WEB_HOST}:5183
}
